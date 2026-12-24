import React, { useEffect, useRef, useState } from 'react';
import { contrastTextOnHex } from '../utils/contrastText';
import {
  attemptGoogleFedCmSignIn,
  buildShopperAccountConsents,
  buildShopperOAuthPopupUrl,
  fetchShopperAuthProviders,
  generateOAuthNonce,
  getShopperOAuthOrigin,
  isOpaqueShopperToken,
  loadGoogleIdentityScript,
  preloadGoogleFedCmBridgeIframe,
  shouldUseGoogleFedCmBridge,
  formatShopperPhoneInput,
  getShopperCaptureMode,
  normalizeShopperEmailInput,
  normalizeShopperPhoneToE164,
  shouldPromptWhatsappAfterSocialLogin,
  resolveShopperOpenerOrigin,
  saveShopperEmailAsync,
  writeOpaqueShopperToken,
  type ShopperAuthProviders,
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
  captureEmailEnabled?: boolean;
  captureWhatsappEnabled?: boolean;
  verifiedShopper: ShopperSessionSummary | null;
  onVerified: (shopper: ShopperSessionSummary, opaqueToken: string) => void;
  onEmailSaved?: (emailMasked: string) => void;
  onSkip: () => void;
}

const COPY = {
  pt: {
    welcomeBack: (email: string) => `Bem-vindo de volta, ${email}`,
    welcomeSub: 'Suas medidas serão vinculadas automaticamente à sua conta Omafit.',
    title: 'Salve suas medidas na sua conta Omafit',
    subtitle: 'Entre em 1 clique sem sair desta página ou salve só com seu e-mail.',
    continueGoogle: 'Continuar com Google',
    continueApple: 'Continuar com Apple',
    orEmail: 'ou salve com seu e-mail',
    emailPlaceholder: 'seu@email.com',
    whatsappPlaceholder: 'WhatsApp (opcional) — ex: (11) 99999-9999',
    whatsappOnlyTitle: 'Salve seu WhatsApp',
    whatsappOnlySubtitle: 'Deixe seu WhatsApp para salvar seu provador e receber ofertas desta loja.',
    whatsappOnlyPlaceholder: 'WhatsApp — ex: (11) 99999-9999',
    savedPendingWhatsapp: (phone: string) =>
      `WhatsApp ${phone} salvo com sucesso! Você já pode ver o resultado do seu provador.`,
    socialConnectedBadge: (email: string) => `Conta conectada (${email})`,
    socialWhatsappTitle: 'Quer deixar seu WhatsApp?',
    socialWhatsappSubtitle: 'Receba ofertas e lembretes desta loja no WhatsApp (opcional).',
    socialWhatsappSave: 'Salvar WhatsApp',
    socialWhatsappSkip: 'Continuar sem WhatsApp',
    errInvalidWhatsapp: 'Digite um WhatsApp válido com DDD (ex: (11) 99999-9999 ou +55...).',
    agenticLabel:
      'Autorizo a Omafit a compartilhar minhas medidas com agentes de compra que eu usar (compras agênticas). Posso revogar quando quiser.',
    saveEmail: 'Salvar',
    saving: 'Salvando...',
    skip: 'Continuar sem salvar',
    savedPending: (email: string) =>
      `Medidas salvas para ${email}! Enviamos um link de confirmação por e-mail para você ativar sua conta quando quiser.`,
    errInvalidEmail: 'Digite um e-mail válido.',
    errDisposable: 'Use um e-mail pessoal ou profissional (e-mails descartáveis não são aceitos).',
    errRateLimit: 'Muitas tentativas seguidas. Aguarde alguns minutos ou continue sem salvar.',
    errPopup: 'Não foi possível abrir o login agora. Você pode salvar com e-mail ou continuar sem salvar.',
    errNetwork: 'Não foi possível conectar agora. Tente novamente ou continue sem salvar.',
  },
  en: {
    welcomeBack: (email: string) => `Welcome back, ${email}`,
    welcomeSub: 'Your measurements will be linked automatically to your Omafit account.',
    title: 'Save your measurements to your Omafit account',
    subtitle: 'Sign in with 1 click without leaving this page, or save with your email.',
    continueGoogle: 'Continue with Google',
    continueApple: 'Continue with Apple',
    orEmail: 'or save with email',
    emailPlaceholder: 'you@email.com',
    whatsappPlaceholder: 'WhatsApp (optional) — e.g. +1 555 123 4567',
    whatsappOnlyTitle: 'Save your WhatsApp',
    whatsappOnlySubtitle: 'Leave your WhatsApp to save your try-on and receive offers from this store.',
    whatsappOnlyPlaceholder: 'WhatsApp — e.g. +1 555 123 4567',
    savedPendingWhatsapp: (phone: string) =>
      `WhatsApp ${phone} saved! You can now view your try-on result.`,
    socialConnectedBadge: (email: string) => `Account connected (${email})`,
    socialWhatsappTitle: 'Want to add your WhatsApp?',
    socialWhatsappSubtitle: 'Receive offers and reminders from this store on WhatsApp (optional).',
    socialWhatsappSave: 'Save WhatsApp',
    socialWhatsappSkip: 'Continue without WhatsApp',
    errInvalidWhatsapp: 'Please enter a valid WhatsApp number with country code (e.g. +1 555 123 4567).',
    agenticLabel:
      'I authorize Omafit to share my measurements with shopping agents I use (agentic shopping). I can revoke this anytime.',
    saveEmail: 'Save',
    saving: 'Saving...',
    skip: 'Continue without saving',
    savedPending: (email: string) =>
      `Measurements saved for ${email}! We sent a confirmation link to your inbox to activate your account anytime.`,
    errInvalidEmail: 'Please enter a valid email address.',
    errDisposable: 'Please use a regular email address (disposable emails are not allowed).',
    errRateLimit: 'Too many attempts. Please wait a few minutes or continue without saving.',
    errPopup: 'Could not open sign-in popup right now. Save with email or continue without saving.',
    errNetwork: 'Could not connect right now. Try again or continue without saving.',
  },
  es: {
    welcomeBack: (email: string) => `Bienvenido de nuevo, ${email}`,
    welcomeSub: 'Tus medidas se vincularán automáticamente a tu cuenta Omafit.',
    title: 'Guarda tus medidas en tu cuenta Omafit',
    subtitle: 'Inicia sesión en 1 clic sin salir de esta página o guarda solo con tu correo.',
    continueGoogle: 'Continuar con Google',
    continueApple: 'Continuar con Apple',
    orEmail: 'o guarda con tu correo',
    emailPlaceholder: 'tu@correo.com',
    whatsappPlaceholder: 'WhatsApp (opcional) — ej: +34 600 123 456',
    whatsappOnlyTitle: 'Guarda tu WhatsApp',
    whatsappOnlySubtitle: 'Deja tu WhatsApp para guardar tu prueba y recibir ofertas de esta tienda.',
    whatsappOnlyPlaceholder: 'WhatsApp — ej: +34 600 123 456',
    savedPendingWhatsapp: (phone: string) =>
      `¡WhatsApp ${phone} guardado! Ya puedes ver el resultado de tu prueba.`,
    socialConnectedBadge: (email: string) => `Cuenta conectada (${email})`,
    socialWhatsappTitle: '¿Quieres dejar tu WhatsApp?',
    socialWhatsappSubtitle: 'Recibe ofertas y recordatorios de esta tienda por WhatsApp (opcional).',
    socialWhatsappSave: 'Guardar WhatsApp',
    socialWhatsappSkip: 'Continuar sin WhatsApp',
    errInvalidWhatsapp: 'Ingresa un WhatsApp válido con código de país (ej: +34 600 123 456).',
    agenticLabel:
      'Autorizo a Omafit a compartir mis medidas con agentes de compra que yo use (compras agénticas). Puedo revocarlo cuando quiera.',
    saveEmail: 'Guardar',
    saving: 'Guardando...',
    skip: 'Continuar sin guardar',
    savedPending: (email: string) =>
      `¡Medidas guardadas para ${email}! Enviamos un enlace de confirmación a tu correo para activar tu cuenta cuando quieras.`,
    errInvalidEmail: 'Ingresa un correo válido.',
    errDisposable: 'Usa un correo habitual (no se aceptan correos desechables).',
    errRateLimit: 'Demasiados intentos. Espera unos minutos o continúa sin guardar.',
    errPopup: 'No pudimos abrir el inicio de sesión ahora. Guarda con correo o continúa sin guardar.',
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
  captureEmailEnabled = true,
  captureWhatsappEnabled = true,
  verifiedShopper,
  onVerified,
  onEmailSaved,
  onSkip,
}) => {
  const c = COPY[language] || COPY.pt;
  const [providers, setProviders] = useState<ShopperAuthProviders>({
    google: true,
    apple: false,
    email: true,
    googleClientId: null,
  });
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const agenticShare = false; // Agentic sharing stays off without explicit opt-in
  const [savedEmailMasked, setSavedEmailMasked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingSocialWhatsapp, setPendingSocialWhatsapp] = useState<{
    shopper: ShopperSessionSummary;
    token: string;
  } | null>(null);
  const pendingOAuthNonceRef = useRef<string | null>(null);
  const pendingOAuthHadPhoneRef = useRef<boolean>(false);
  const popupWatchRef = useRef<number | null>(null);

  const clearPopupWatch = () => {
    if (popupWatchRef.current !== null) {
      window.clearInterval(popupWatchRef.current);
      popupWatchRef.current = null;
    }
  };

  useEffect(() => {
    let active = true;
    fetchShopperAuthProviders({ shopDomain, publicId }).then((p) => {
      if (!active) return;
      setProviders(p);
      if (p.google && p.googleClientId) {
        if (shouldUseGoogleFedCmBridge()) {
          void preloadGoogleFedCmBridgeIframe();
        } else {
          void loadGoogleIdentityScript();
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const expectedOrigin = getShopperOAuthOrigin();
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== expectedOrigin) return;
      const expectedNonce = pendingOAuthNonceRef.current;
      if (!expectedNonce || event.data?.oauth_nonce !== expectedNonce) return;
      if (event.data?.type === 'omafit-shopper-oauth-complete') {
        const token = event.data.session_token;
        const shopper = event.data.shopper as ShopperSessionSummary | undefined;
        if (isOpaqueShopperToken(token) && shopper) {
          clearPopupWatch();
          pendingOAuthNonceRef.current = null;
          const hadPhone = pendingOAuthHadPhoneRef.current;
          pendingOAuthHadPhoneRef.current = false;
          writeOpaqueShopperToken(token);
          setBusy(false);
          setErrorMsg(null);
          if (
            shouldPromptWhatsappAfterSocialLogin({
              captureWhatsappEnabled,
              submittedPhoneE164: hadPhone ? 'submitted' : null,
            })
          ) {
            setPendingSocialWhatsapp({ shopper, token });
          } else {
            onVerified(shopper, token);
          }
        }
      } else if (event.data?.type === 'omafit-shopper-oauth-error') {
        clearPopupWatch();
        pendingOAuthNonceRef.current = null;
        setBusy(false);
        setErrorMsg(c.errPopup);
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      clearPopupWatch();
      window.removeEventListener('message', onMessage);
    };
  }, [c.errPopup, captureWhatsappEnabled, onVerified]);

  if (pendingSocialWhatsapp) {
    const handleSavePostSocialWhatsapp = async (e?: React.FormEvent) => {
      e?.preventDefault();
      setErrorMsg(null);
      const phoneE164 = normalizeShopperPhoneToE164(whatsapp, language);
      if (!phoneE164) {
        setErrorMsg(c.errInvalidWhatsapp);
        return;
      }
      setBusy(true);
      const consents = buildShopperAccountConsents({
        agenticShareChecked: agenticShare,
        whatsappOptIn: true,
        shopDomain,
        platform,
      });
      const res = await saveShopperEmailAsync({
        shopDomain,
        publicId,
        deviceId,
        phoneE164,
        consents,
        tryonSessionId,
        locale: language === 'en' ? 'en-US' : language === 'es' ? 'es-ES' : 'pt-BR',
        platform,
      });
      setBusy(false);
      if (!res.ok) {
        if (res.status === 429 || res.errorCode === 'rate_limit_exceeded') {
          setErrorMsg(c.errRateLimit);
        } else if (res.errorCode === 'invalid_phone') {
          setErrorMsg(c.errInvalidWhatsapp);
        } else {
          setErrorMsg(c.errNetwork);
        }
        return;
      }
      const next = pendingSocialWhatsapp;
      setPendingSocialWhatsapp(null);
      onVerified(next.shopper, next.token);
    };

    return (
      <div
        className="omafit-shopper-account-card mt-5 mx-auto max-w-md rounded-2xl border border-black/[0.08] bg-white p-5 text-left shadow-[0_2px_12px_rgba(0,0,0,0.04)]"
        data-testid="shopper-social-whatsapp-step"
      >
        <div className="space-y-3.5">
          <div className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 border border-emerald-200/80">
            {c.socialConnectedBadge(pendingSocialWhatsapp.shopper.email_masked)}
          </div>
          <div>
            <h4 className="text-[15px] font-semibold tracking-[-0.025em] text-[#1D1D1F]">
              {c.socialWhatsappTitle}
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-[#6E6E73]">
              {c.socialWhatsappSubtitle}
            </p>
          </div>
          <form onSubmit={handleSavePostSocialWhatsapp} className="space-y-2.5">
            <div className="flex gap-2">
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={whatsapp}
                onChange={(e) => setWhatsapp(formatShopperPhoneInput(e.target.value, language))}
                placeholder={c.whatsappOnlyPlaceholder}
                disabled={busy}
                autoFocus
                data-testid="shopper-post-social-whatsapp-input"
                className="omafit-shopper-whatsapp-input min-w-0 flex-1 rounded-2xl border border-black/[0.08] bg-[#F5F5F7] px-3.5 py-2.5 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition-all duration-200 focus:border-black/25 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="shrink-0 rounded-full px-5 py-2.5 text-xs font-semibold transition-all duration-200 hover:brightness-95 disabled:opacity-60"
                style={{ backgroundColor: primaryColor, color: saveFg }}
              >
                {busy ? c.saving : c.socialWhatsappSave}
              </button>
            </div>
            {errorMsg ? <p className="text-xs text-red-600">{errorMsg}</p> : null}
          </form>
          <div className="pt-0.5 text-center">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const next = pendingSocialWhatsapp;
                setPendingSocialWhatsapp(null);
                onVerified(next.shopper, next.token);
              }}
              data-testid="shopper-post-social-whatsapp-skip"
              className="text-xs font-medium text-[#6E6E73] hover:text-[#1D1D1F] transition-colors"
            >
              {c.socialWhatsappSkip}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (verifiedShopper) {
    return (
      <div
        className="omafit-shopper-account-card omafit-shopper-account-card-saved mt-4 mx-auto max-w-md rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-left"
        data-testid="shopper-account-welcome-back"
      >
        <p className="text-sm font-semibold text-emerald-900">
          {c.welcomeBack(verifiedShopper.email_masked)}
        </p>
        <p className="text-xs text-emerald-800 mt-0.5">{c.welcomeSub}</p>
      </div>
    );
  }

  if (savedEmailMasked) {
    return (
      <div
        className="omafit-shopper-account-card omafit-shopper-account-card-saved mt-4 mx-auto max-w-md rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-left"
        data-testid="shopper-account-saved-pending"
      >
        <p className="text-xs font-medium text-emerald-900">
          {!captureEmailEnabled && captureWhatsappEnabled
            ? c.savedPendingWhatsapp(savedEmailMasked)
            : c.savedPending(savedEmailMasked)}
        </p>
      </div>
    );
  }

  const handleOAuthPopup = (provider: 'google' | 'apple') => {
    setErrorMsg(null);
    const nonce = generateOAuthNonce();
    pendingOAuthNonceRef.current = nonce;
    const optionalPhoneE164 = captureWhatsappEnabled ? normalizeShopperPhoneToE164(whatsapp, language) : null;
    pendingOAuthHadPhoneRef.current = Boolean(optionalPhoneE164);
    const url = buildShopperOAuthPopupUrl({
      provider,
      shopDomain,
      publicId,
      deviceId,
      platform,
      locale: language === 'en' ? 'en-US' : language === 'es' ? 'es-ES' : 'pt-BR',
      agenticShareChecked: agenticShare,
      tryonSessionId,
      openerOrigin: resolveShopperOpenerOrigin(shopDomain),
      oauthNonce: nonce,
      phoneE164: optionalPhoneE164,
    });
    const w = 500;
    const h = 640;
    const left = Math.max(0, Math.round((window.screen.width - w) / 2));
    const top = Math.max(0, Math.round((window.screen.height - h) / 2));
    const popup = window.open(
      url,
      `omafit_oauth_${provider}`,
      `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`,
    );
    if (!popup) {
      pendingOAuthNonceRef.current = null;
      setErrorMsg(c.errPopup);
      return;
    }
    setBusy(true);
    clearPopupWatch();
    popupWatchRef.current = window.setInterval(() => {
      if (popup.closed) {
        clearPopupWatch();
        pendingOAuthNonceRef.current = null;
        setBusy(false);
      }
    }, 400);
  };

  const handleGoogleSignIn = () => {
    setErrorMsg(null);
    if (!providers.googleClientId) {
      handleOAuthPopup('google');
      return;
    }
    setBusy(true);
    const optionalPhoneE164 = captureWhatsappEnabled ? normalizeShopperPhoneToE164(whatsapp, language) : null;
    const consents = buildShopperAccountConsents({
      agenticShareChecked: agenticShare,
      whatsappOptIn: Boolean(optionalPhoneE164),
      shopDomain,
      platform,
    });
    void attemptGoogleFedCmSignIn({
      googleClientId: providers.googleClientId,
      shopDomain,
      publicId,
      deviceId,
      platform,
      locale: language === 'en' ? 'en-US' : language === 'es' ? 'es-ES' : 'pt-BR',
      consents,
      phoneE164: optionalPhoneE164,
      tryonSessionId,
      onVerified: (shopper, token) => {
        setBusy(false);
        setErrorMsg(null);
        if (
          shouldPromptWhatsappAfterSocialLogin({
            captureWhatsappEnabled,
            submittedPhoneE164: optionalPhoneE164,
          })
        ) {
          setPendingSocialWhatsapp({ shopper, token });
        } else {
          onVerified(shopper, token);
        }
      },
      onFallbackPopup: () => {
        setBusy(false);
        handleOAuthPopup('google');
      },
      onCancelled: () => {
        setBusy(false);
      },
      onError: () => {
        setBusy(false);
        setErrorMsg(c.errPopup);
      },
    });
  };

  const captureMode = getShopperCaptureMode({ captureEmailEnabled, captureWhatsappEnabled });
  const isWhatsappOnly = captureMode === 'whatsapp_only';
  const showEmailCapture = captureMode === 'both' || captureMode === 'email_only';
  const showWhatsappCapture = captureMode === 'both' || captureMode === 'whatsapp_only';

  const handleSaveEmail = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErrorMsg(null);

    if (isWhatsappOnly) {
      const phoneE164 = normalizeShopperPhoneToE164(whatsapp, language);
      if (!phoneE164) {
        setErrorMsg(c.errInvalidWhatsapp);
        return;
      }
      setBusy(true);
      const consents = buildShopperAccountConsents({
        agenticShareChecked: agenticShare,
        whatsappOptIn: true,
        shopDomain,
        platform,
      });
      const res = await saveShopperEmailAsync({
        shopDomain,
        publicId,
        deviceId,
        phoneE164,
        consents,
        tryonSessionId,
        locale: language === 'en' ? 'en-US' : language === 'es' ? 'es-ES' : 'pt-BR',
        platform,
      });
      setBusy(false);

      if (!res.ok) {
        if (res.status === 429 || res.errorCode === 'rate_limit_exceeded') {
          setErrorMsg(c.errRateLimit);
        } else if (res.errorCode === 'invalid_phone') {
          setErrorMsg(c.errInvalidWhatsapp);
        } else {
          setErrorMsg(c.errNetwork);
        }
        return;
      }

      const masked = res.data?.phone_masked || res.data?.email_masked || phoneE164;
      setSavedEmailMasked(masked);
      onEmailSaved?.(masked);
      return;
    }

    const normalized = normalizeShopperEmailInput(email);
    if (!normalized) {
      setErrorMsg(c.errInvalidEmail);
      return;
    }

    const hasWhatsappInput = showWhatsappCapture && whatsapp.trim().length > 0;
    const phoneE164 = hasWhatsappInput ? normalizeShopperPhoneToE164(whatsapp, language) : null;
    if (hasWhatsappInput && !phoneE164) {
      setErrorMsg(c.errInvalidWhatsapp);
      return;
    }

    setBusy(true);
    const consents = buildShopperAccountConsents({
      agenticShareChecked: agenticShare,
      whatsappOptIn: Boolean(phoneE164),
      shopDomain,
      platform,
    });
    const res = await saveShopperEmailAsync({
      shopDomain,
      publicId,
      deviceId,
      email: normalized,
      phoneE164,
      consents,
      tryonSessionId,
      locale: language === 'en' ? 'en-US' : language === 'es' ? 'es-ES' : 'pt-BR',
      platform,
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

    const masked = res.data?.email_masked || normalized;
    setSavedEmailMasked(masked);
    onEmailSaved?.(masked);
  };

  if (captureMode === 'none') {
    return null;
  }

  const hasSocial = showEmailCapture && (providers.google || providers.apple);

  const saveFg = contrastTextOnHex(primaryColor || '#1D1D1F');

  return (
    <div
      className="omafit-shopper-account-card mx-auto mt-4 w-full max-w-md rounded-[22px] border border-black/[0.08] bg-white/95 p-5 text-left shadow-[0_12px_32px_-12px_rgba(0,0,0,0.08)] backdrop-blur-md"
      data-testid="shopper-account-prompt"
    >
      <div className="space-y-3.5">
        <div>
          <h4 className="text-[15px] font-semibold tracking-[-0.025em] text-[#1D1D1F]">
            {isWhatsappOnly ? c.whatsappOnlyTitle : c.title}
          </h4>
          <p className="mt-1 text-xs leading-relaxed text-[#6E6E73]">
            {isWhatsappOnly ? c.whatsappOnlySubtitle : c.subtitle}
          </p>
        </div>

        {hasSocial ? (
          <div className="flex flex-col gap-2">
            {providers.google ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="omafit-shopper-oauth-google flex h-11 w-full items-center justify-center gap-2 rounded-full border border-black/[0.1] bg-white px-4 text-xs font-semibold text-[#1D1D1F] shadow-sm transition-all duration-200 hover:bg-[#F5F5F7] disabled:opacity-60"
                data-testid="shopper-oauth-google"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                </svg>
                <span>{c.continueGoogle}</span>
              </button>
            ) : null}
            {providers.apple ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleOAuthPopup('apple')}
                className="omafit-shopper-oauth-apple flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#1D1D1F] px-4 text-xs font-semibold text-white transition-all duration-200 hover:bg-black disabled:opacity-60"
                data-testid="shopper-oauth-apple"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z"/>
                </svg>
                <span>{c.continueApple}</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {hasSocial ? (
          <div className="flex items-center gap-2.5">
            <div className="h-px flex-1 bg-black/[0.08]" />
            <span className="text-[11px] font-medium text-[#6E6E73]">{c.orEmail}</span>
            <div className="h-px flex-1 bg-black/[0.08]" />
          </div>
        ) : null}

        <form onSubmit={handleSaveEmail} className="space-y-2.5">
          {showEmailCapture && !showWhatsappCapture ? (
            <div className="flex gap-2">
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={c.emailPlaceholder}
                disabled={busy}
                className="omafit-shopper-email-input min-w-0 flex-1 rounded-2xl border border-black/[0.08] bg-[#F5F5F7] px-3.5 py-2.5 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition-all duration-200 focus:border-black/25 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="shrink-0 rounded-full px-5 py-2.5 text-xs font-semibold transition-all duration-200 hover:brightness-95 disabled:opacity-60"
                style={{ backgroundColor: primaryColor, color: saveFg }}
              >
                {busy ? c.saving : c.saveEmail}
              </button>
            </div>
          ) : null}
          {showEmailCapture && showWhatsappCapture ? (
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={c.emailPlaceholder}
              disabled={busy}
              className="omafit-shopper-email-input w-full rounded-2xl border border-black/[0.08] bg-[#F5F5F7] px-3.5 py-2.5 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition-all duration-200 focus:border-black/25 focus:bg-white focus:outline-none"
            />
          ) : null}
          {showWhatsappCapture ? (
            <div className="flex gap-2">
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={whatsapp}
                onChange={(e) => setWhatsapp(formatShopperPhoneInput(e.target.value, language))}
                placeholder={isWhatsappOnly ? c.whatsappOnlyPlaceholder : c.whatsappPlaceholder}
                disabled={busy}
                data-testid="shopper-whatsapp-input"
                className="omafit-shopper-whatsapp-input min-w-0 flex-1 rounded-2xl border border-black/[0.08] bg-[#F5F5F7] px-3.5 py-2.5 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition-all duration-200 focus:border-black/25 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="shrink-0 rounded-full px-5 py-2.5 text-xs font-semibold transition-all duration-200 hover:brightness-95 disabled:opacity-60"
                style={{ backgroundColor: primaryColor, color: saveFg }}
              >
                {busy ? c.saving : c.saveEmail}
              </button>
            </div>
          ) : null}

          {errorMsg ? <p className="text-xs font-medium text-[#FF3B30]">{errorMsg}</p> : null}

          <button
            type="button"
            onClick={onSkip}
            className="omafit-shopper-skip-btn flex h-10 w-full items-center justify-center rounded-full bg-black/[0.06] px-4 text-xs font-medium text-[#1D1D1F] transition-all duration-200 hover:bg-black/10"
          >
            {c.skip}
          </button>
        </form>
      </div>
    </div>
  );
};
