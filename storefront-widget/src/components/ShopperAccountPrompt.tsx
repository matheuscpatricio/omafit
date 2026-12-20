import React, { useEffect, useState } from 'react';
import {
  buildShopperAccountConsents,
  normalizeShopperEmailInput,
  requestShopperAccountOtp,
  SHOPPER_OTP_RESEND_COOLDOWN_SECONDS,
  verifyShopperAccountOtp,
  writeOpaqueShopperToken,
  type ShopperSessionSummary,
} from '../utils/shopperAccount';

export interface ShopperAccountPromptProps {
  language: 'pt' | 'es' | 'en';
  primaryColor: string;
  shopDomain: string;
  publicId: string;
  deviceId: string;
  platform: 'shopify' | 'nuvemshop';
  tryonSessionId?: string | null;
  verifiedShopper: ShopperSessionSummary | null;
  resultReady?: boolean;
  onVerified: (shopper: ShopperSessionSummary, opaqueToken: string) => void;
  onSkip: () => void;
  onRevealResult?: () => void;
}

const COPY = {
  pt: {
    welcomeBack: (email: string) => `Bem-vindo de volta, ${email}`,
    welcomeSub: 'Suas medidas serão vinculadas automaticamente à sua conta Omafit.',
    title: 'Salve suas medidas na sua conta Omafit',
    subtitle: 'Use seu e-mail para guardar seu perfil e receber um código de 6 dígitos.',
    emailPlaceholder: 'seu@email.com',
    agenticLabel:
      'Autorizo a Omafit a compartilhar minhas medidas com agentes de compra que eu usar (compras agênticas). Posso revogar quando quiser.',
    sendCode: 'Enviar código',
    sending: 'Enviando...',
    skip: 'Continuar sem salvar',
    otpSent: 'Enviamos um código de 6 dígitos se o e-mail for válido.',
    otpPlaceholder: 'Código de 6 dígitos',
    verify: 'Confirmar código',
    verifying: 'Confirmando...',
    resend: 'Reenviar código',
    resendWait: (s: number) => `Reenviar em ${s}s`,
    verifiedDone: 'Conta verificada! Suas medidas foram salvas.',
    resultReadyBanner: 'Seu resultado já está pronto!',
    revealResult: 'Ver meu resultado',
    errInvalidEmail: 'Digite um e-mail válido.',
    errDisposable: 'Use um e-mail pessoal ou profissional (e-mails descartáveis não são aceitos).',
    errRateLimit: 'Muitas tentativas seguidas. Aguarde alguns minutos ou continue sem salvar.',
    errInvalidCode: 'Código inválido ou expirado. Tente novamente.',
    errNetwork: 'Não foi possível conectar agora. Tente novamente ou continue sem salvar.',
  },
  en: {
    welcomeBack: (email: string) => `Welcome back, ${email}`,
    welcomeSub: 'Your measurements will be linked automatically to your Omafit account.',
    title: 'Save your measurements to your Omafit account',
    subtitle: 'Enter your email to save your profile and receive a 6-digit verification code.',
    emailPlaceholder: 'you@email.com',
    agenticLabel:
      'I authorize Omafit to share my measurements with shopping agents I use (agentic shopping). I can revoke this anytime.',
    sendCode: 'Send code',
    sending: 'Sending...',
    skip: 'Continue without saving',
    otpSent: 'We sent a 6-digit code if the email is valid.',
    otpPlaceholder: '6-digit code',
    verify: 'Verify code',
    verifying: 'Verifying...',
    resend: 'Resend code',
    resendWait: (s: number) => `Resend in ${s}s`,
    verifiedDone: 'Account verified! Your measurements were saved.',
    resultReadyBanner: 'Your try-on result is ready!',
    revealResult: 'View my result',
    errInvalidEmail: 'Please enter a valid email address.',
    errDisposable: 'Please use a regular email address (disposable emails are not allowed).',
    errRateLimit: 'Too many attempts. Please wait a few minutes or continue without saving.',
    errInvalidCode: 'Invalid or expired code. Please try again.',
    errNetwork: 'Could not connect right now. Try again or continue without saving.',
  },
  es: {
    welcomeBack: (email: string) => `Bienvenido de nuevo, ${email}`,
    welcomeSub: 'Tus medidas se vincularán automáticamente a tu cuenta Omafit.',
    title: 'Guarda tus medidas en tu cuenta Omafit',
    subtitle: 'Usa tu correo para guardar tu perfil y recibir un código de 6 dígitos.',
    emailPlaceholder: 'tu@correo.com',
    agenticLabel:
      'Autorizo a Omafit a compartir mis medidas con agentes de compra que yo use (compras agénticas). Puedo revocarlo cuando quiera.',
    sendCode: 'Enviar código',
    sending: 'Enviando...',
    skip: 'Continuar sin guardar',
    otpSent: 'Enviamos un código de 6 dígitos si el correo es válido.',
    otpPlaceholder: 'Código de 6 dígitos',
    verify: 'Confirmar código',
    verifying: 'Confirmando...',
    resend: 'Reenviar código',
    resendWait: (s: number) => `Reenviar en ${s}s`,
    verifiedDone: '¡Cuenta verificada! Tus medidas fueron guardadas.',
    resultReadyBanner: '¡Tu resultado ya está listo!',
    revealResult: 'Ver mi resultado',
    errInvalidEmail: 'Ingresa un correo válido.',
    errDisposable: 'Usa un correo habitual (no se aceptan correos desechables).',
    errRateLimit: 'Demasiados intentos. Espera unos minutos o continúa sin guardar.',
    errInvalidCode: 'Código inválido o vencido. Intenta de nuevo.',
    errNetwork: 'No pudimos conectar ahora. Intenta de nuevo o continúa sin guardar.',
  },
} as const;

export const ShopperAccountPrompt: React.FC<ShopperAccountPromptProps> = ({
  language,
  primaryColor,
  shopDomain,
  publicId,
  deviceId,
  platform,
  tryonSessionId,
  verifiedShopper,
  resultReady = false,
  onVerified,
  onSkip,
  onRevealResult,
}) => {
  const c = COPY[language] || COPY.pt;
  const [email, setEmail] = useState('');
  const [agenticShare, setAgenticShare] = useState(false); // Unchecked by default (AC-2)
  const [stage, setStage] = useState<'email' | 'otp' | 'verified'>('email');
  const [otpCode, setOtpCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setInterval(() => setCooldown((s) => (s > 1 ? s - 1 : 0)), 1000);
    return () => clearInterval(id);
  }, [cooldown]);

  if (verifiedShopper) {
    return (
      <div
        className="mt-4 mx-auto max-w-md rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-left"
        data-testid="shopper-account-welcome-back"
      >
        <p className="text-sm font-semibold text-emerald-900">
          {c.welcomeBack(verifiedShopper.email_masked)}
        </p>
        <p className="text-xs text-emerald-800 mt-0.5">{c.welcomeSub}</p>
      </div>
    );
  }

  const handleRequestOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErrorMsg(null);
    const normalized = normalizeShopperEmailInput(email);
    if (!normalized) {
      setErrorMsg(c.errInvalidEmail);
      return;
    }
    setBusy(true);
    const res = await requestShopperAccountOtp({
      shopDomain,
      publicId,
      deviceId,
      email: normalized,
    });
    setBusy(false);

    if (!res.ok) {
      if (res.status === 429 || res.errorCode === 'rate_limit_exceeded') {
        setErrorMsg(c.errRateLimit);
      } else if (res.errorCode === 'disposable_email_not_allowed') {
        setErrorMsg(c.errDisposable);
      } else if (res.errorCode === 'invalid_email') {
        setErrorMsg(c.errInvalidEmail);
      } else {
        setErrorMsg(c.errNetwork);
      }
      return;
    }

    setStage('otp');
    setCooldown(res.data?.cooldown_seconds || SHOPPER_OTP_RESEND_COOLDOWN_SECONDS);
  };

  const handleVerifyOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErrorMsg(null);
    const normalized = normalizeShopperEmailInput(email);
    const cleanCode = otpCode.replace(/\D/g, '');
    if (!normalized || cleanCode.length < 6) {
      setErrorMsg(c.errInvalidCode);
      return;
    }

    setBusy(true);
    const consents = buildShopperAccountConsents({
      agenticShareChecked: agenticShare,
      platform,
    });
    const res = await verifyShopperAccountOtp({
      shopDomain,
      publicId,
      deviceId,
      email: normalized,
      code: cleanCode,
      consents,
      tryonSessionId,
      locale: language === 'en' ? 'en-US' : language === 'es' ? 'es-ES' : 'pt-BR',
      platform,
    });
    setBusy(false);

    if (!res.ok || !res.data?.session_token || !res.data?.shopper) {
      if (res.status === 401 || res.errorCode === 'invalid_or_expired_code') {
        setErrorMsg(c.errInvalidCode);
      } else {
        setErrorMsg(c.errNetwork);
      }
      return;
    }

    writeOpaqueShopperToken(res.data.session_token);
    setStage('verified');
    onVerified(res.data.shopper, res.data.session_token);
  };

  return (
    <div
      className="mt-4 mx-auto w-full max-w-md rounded-xl border border-gray-200 bg-white p-4 text-left shadow-sm"
      data-testid="shopper-account-prompt"
    >
      {resultReady && onRevealResult ? (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
          <span className="text-xs font-medium text-emerald-900">{c.resultReadyBanner}</span>
          <button
            type="button"
            onClick={onRevealResult}
            className="shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold text-white"
            style={{ backgroundColor: primaryColor }}
          >
            {c.revealResult}
          </button>
        </div>
      ) : null}

      {stage === 'verified' ? (
        <p className="text-sm font-medium text-emerald-800">{c.verifiedDone}</p>
      ) : stage === 'email' ? (
        <form onSubmit={handleRequestOtp} className="space-y-3">
          <div>
            <h4 className="text-sm font-semibold text-gray-900">{c.title}</h4>
            <p className="text-xs text-gray-600 mt-0.5">{c.subtitle}</p>
          </div>
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={c.emailPlaceholder}
            disabled={busy}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-gray-500 focus:outline-none"
          />
          <label className="flex items-start gap-2 text-xs text-gray-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={agenticShare}
              onChange={(e) => setAgenticShare(e.target.checked)}
              disabled={busy}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300"
              data-testid="agentic-consent-checkbox"
            />
            <span>{c.agenticLabel}</span>
          </label>
          {errorMsg ? <p className="text-xs text-red-600">{errorMsg}</p> : null}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: primaryColor }}
            >
              {busy ? c.sending : c.sendCode}
            </button>
            <button
              type="button"
              onClick={onSkip}
              className="rounded-lg border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              {c.skip}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleVerifyOtp} className="space-y-3">
          <p className="text-xs font-medium text-gray-800">{c.otpSent}</p>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
            placeholder={c.otpPlaceholder}
            disabled={busy}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-center text-base font-mono tracking-widest text-gray-900 focus:border-gray-500 focus:outline-none"
          />
          {errorMsg ? <p className="text-xs text-red-600">{errorMsg}</p> : null}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: primaryColor }}
            >
              {busy ? c.verifying : c.verify}
            </button>
            <button
              type="button"
              disabled={busy || cooldown > 0}
              onClick={() => handleRequestOtp()}
              className="rounded-lg border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 disabled:opacity-50"
            >
              {cooldown > 0 ? c.resendWait(cooldown) : c.resend}
            </button>
          </div>
          <button
            type="button"
            onClick={onSkip}
            className="w-full text-center text-xs text-gray-500 underline hover:text-gray-700"
          >
            {c.skip}
          </button>
        </form>
      )}
    </div>
  );
};
