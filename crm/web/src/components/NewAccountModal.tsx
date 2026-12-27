import { useState, type FormEvent } from "react";
import { AlertTriangle, X } from "lucide-react";
import { CrmApiError, crmApi } from "../api/client";
import { BRAZIL_UFS, ufToRegion } from "../lib/roi";
import type {
  CrmDeal,
  EcommercePlatform,
  OutreachChannel,
} from "../types/crm";

interface NewAccountModalProps {
  onClose: () => void;
  onCreated: (deal: CrmDeal) => void;
}

export function NewAccountModal({ onClose, onCreated }: NewAccountModalProps) {
  const [companyName, setCompanyName] = useState("");
  const [domain, setDomain] = useState("");
  const [cnpj, setCnpj] = useState("");
  const [platform, setPlatform] = useState<EcommercePlatform>("shopify");
  const [city, setCity] = useState("");
  const [stateUf, setStateUf] = useState("SP");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [channel, setChannel] = useState<OutreachChannel>("email");
  const [estimatedMrr, setEstimatedMrr] = useState("550");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const derivedRegion = ufToRegion(stateUf);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const normalizedDomain = domain
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/^www\./, "")
        .replace(/\/.*$/, "");

      const res = await crmApi.createAccountAndDeal({
        company_name: companyName.trim(),
        domain: normalizedDomain,
        cnpj: cnpj.trim() || undefined,
        platform,
        city: city.trim() || undefined,
        state_uf: stateUf || undefined,
        region: derivedRegion ?? undefined,
        contact_name: contactName.trim() || undefined,
        contact_email: contactEmail.trim() || undefined,
        contact_phone: contactPhone.trim() || undefined,
        channel,
        estimated_mrr_brl: Number(estimatedMrr) || 550,
      });

      onCreated(res.deal);
      onClose();
    } catch (err) {
      if (err instanceof CrmApiError && err.status === 409) {
        setError(
          err.message ||
            "Esta loja (domínio ou CNPJ) já está protegida na carteira de outro representante.",
        );
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Não foi possível cadastrar a conta.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-account-title"
    >
      <div className="omafit-card w-full max-w-xl max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h2 id="new-account-title" className="text-lg font-bold">
              Nova Conta &amp; Deal
            </h2>
            <p className="text-xs text-omafit-muted">
              Domínio e CNPJ são verificados automaticamente para proteção de
              carteira.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-omafit-muted hover:text-omafit-ink"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl bg-omafit-error-bg border border-omafit-error-ink/20 px-4 py-3 text-sm text-omafit-error-ink flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                Nome da loja *
              </label>
              <input
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Ex.: Maroni Menswear"
                className="omafit-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                Domínio *
              </label>
              <input
                required
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="maroni.com.br"
                className="omafit-input"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                CNPJ
              </label>
              <input
                value={cnpj}
                onChange={(e) => setCnpj(e.target.value)}
                placeholder="00.000.000/0001-00"
                className="omafit-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                Plataforma
              </label>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value as EcommercePlatform)}
                className="omafit-input"
              >
                <option value="shopify">Shopify</option>
                <option value="nuvemshop">Nuvemshop</option>
                <option value="vtex">VTEX</option>
                <option value="tray">Tray</option>
                <option value="woocommerce">WooCommerce</option>
                <option value="other">Outra</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                Canal de origem
              </label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as OutreachChannel)}
                className="omafit-input"
              >
                <option value="email">E-mail</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="linkedin">LinkedIn</option>
                <option value="instagram">Instagram</option>
                <option value="phone">Telefone</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                Cidade
              </label>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="São Paulo"
                className="omafit-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                UF
              </label>
              <select
                value={stateUf}
                onChange={(e) => setStateUf(e.target.value)}
                className="omafit-input"
              >
                {BRAZIL_UFS.map((uf) => (
                  <option key={uf} value={uf}>
                    {uf}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                Região (auto)
              </label>
              <input
                readOnly
                value={derivedRegion ?? ""}
                className="omafit-input bg-omafit-bg/60 text-omafit-muted"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                Contato / Decisor
              </label>
              <input
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Nome do fundador"
                className="omafit-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                E-mail do contato
              </label>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="contato@loja.com.br"
                className="omafit-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                WhatsApp
              </label>
              <input
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+55 11 99999-9999"
                className="omafit-input"
              />
            </div>
          </div>

          <div className="max-w-xs">
            <label className="block text-xs font-semibold text-omafit-muted mb-1">
              MRR estimado (R$)
            </label>
            <input
              type="number"
              min={0}
              value={estimatedMrr}
              onChange={(e) => setEstimatedMrr(e.target.value)}
              className="omafit-input"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="omafit-btn-secondary"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="omafit-btn-primary"
            >
              {submitting ? "Salvando..." : "Cadastrar e Proteger Carteira"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
