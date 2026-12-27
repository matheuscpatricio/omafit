import { useState, type FormEvent } from "react";
import { Mail, Lock, Sparkles } from "lucide-react";
import { isSupabaseConfigured, supabase } from "../lib/supabase";

interface LoginPageProps {
  onSuccess: () => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "magic">("password");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    if (!isSupabaseConfigured || !supabase) {
      setError(
        "Supabase Auth não configurado neste ambiente (defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY).",
      );
      return;
    }

    setLoading(true);
    try {
      if (mode === "magic") {
        const { error: otpError } = await supabase.auth.signInWithOtp({
          email: email.trim(),
          options: {
            shouldCreateUser: false,
            emailRedirectTo: window.location.origin,
          },
        });
        if (otpError) throw otpError;
        setMessage(
          "Link de acesso enviado para o seu e-mail. Abra o link para entrar no CRM.",
        );
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInError) throw signInError;
        onSuccess();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Credenciais inválidas ou conta sem convite ativo.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-omafit-bg flex items-center justify-center p-4">
      <div className="omafit-card w-full max-w-md p-7 sm:p-8">
        <div className="flex items-center gap-3 mb-6">
          <span className="w-10 h-10 rounded-xl bg-omafit-ink text-omafit-bg font-bold text-lg inline-flex items-center justify-center">
            O
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Omafit CRM</h1>
            <p className="text-xs text-omafit-muted">
              Acesso exclusivo por convite · Sócios &amp; Representantes
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-4 rounded-xl bg-omafit-error-bg border border-omafit-error-ink/20 px-4 py-3 text-sm text-omafit-error-ink">
            {error}
          </div>
        )}

        {message && (
          <div className="mb-4 rounded-xl bg-omafit-safe-bg border border-omafit-safe-ink/20 px-4 py-3 text-sm text-omafit-safe-ink">
            {message}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="login-email"
              className="block text-xs font-semibold text-omafit-muted mb-1"
            >
              E-mail corporativo
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-omafit-muted absolute left-3.5 top-3" />
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nome@omafit.co"
                className="omafit-input pl-10"
              />
            </div>
          </div>

          {mode === "password" && (
            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-omafit-muted mb-1"
              >
                Senha
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-omafit-muted absolute left-3.5 top-3" />
                <input
                  id="login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="omafit-input pl-10"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full omafit-btn-primary py-3"
          >
            {loading
              ? "Entrando..."
              : mode === "magic"
                ? "Enviar link de acesso por e-mail"
                : "Entrar no CRM"}
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-omafit-border flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={() =>
              setMode((m) => (m === "password" ? "magic" : "password"))
            }
            className="text-omafit-accent font-semibold hover:underline inline-flex items-center gap-1"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {mode === "password"
              ? "Entrar com link mágico"
              : "Entrar com senha"}
          </button>
          <span className="text-omafit-muted">crm.omafit.co</span>
        </div>
      </div>
    </div>
  );
}
