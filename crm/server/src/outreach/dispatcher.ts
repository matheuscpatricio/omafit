import nodemailer from "nodemailer";
import type { CrmConfig } from "../config.js";
import { CrmError } from "../errors.js";
import type { CrmOutreach } from "../types.js";

export interface DispatchResult { providerMessageId: string | null; provider: string }

export interface OutreachDispatcher {
  send(item: CrmOutreach): Promise<DispatchResult>;
}

const OPT_OUT_FOOTER_EMAIL = "\n\n---\nSe não quiser mais receber nossos contatos, responda \"SAIR\".";

export class ProviderDispatcher implements OutreachDispatcher {
  constructor(private readonly cfg: CrmConfig) {}

  async send(item: CrmOutreach): Promise<DispatchResult> {
    if (item.channel === "email") return this.sendEmail(item);
    return this.sendWhatsapp(item);
  }

  private async sendEmail(item: CrmOutreach): Promise<DispatchResult> {
    const from = this.cfg.emailFrom;
    const body = item.message_body + OPT_OUT_FOOTER_EMAIL;
    if (this.cfg.resendApiKey && from) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${this.cfg.resendApiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from, to: [item.recipient], subject: item.subject ?? "Omafit", text: body }),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok) throw new CrmError(502, "PROVIDER_ERROR", `Resend rejected the e-mail (${res.status})`);
      return { providerMessageId: json.id ?? null, provider: "resend" };
    }
    const z = this.cfg.zoho;
    if (z.host && z.user && z.password && from) {
      const transport = nodemailer.createTransport({
        host: z.host, port: z.port, secure: z.port === 465, auth: { user: z.user, pass: z.password },
      });
      const info = await transport.sendMail({ from, to: item.recipient, subject: item.subject ?? "Omafit", text: body });
      return { providerMessageId: info.messageId ?? null, provider: "zoho_smtp" };
    }
    throw new CrmError(503, "PROVIDER_NOT_CONFIGURED", "E-mail provider not configured (set CRM_EMAIL_FROM and RESEND_API_KEY or ZOHO_SMTP_*)");
  }

  private async sendWhatsapp(item: CrmOutreach): Promise<DispatchResult> {
    const w = this.cfg.whatsapp;
    if (!w.token || !w.phoneNumberId) {
      throw new CrmError(503, "PROVIDER_NOT_CONFIGURED", "WhatsApp Cloud API not configured (set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID)");
    }
    const to = item.recipient.replace(/\D/g, "");
    const payload = item.template_name
      ? { messaging_product: "whatsapp", to, type: "template", template: { name: item.template_name, language: { code: w.templateLanguage } } }
      : { messaging_product: "whatsapp", to, type: "text", text: { body: item.message_body } };
    const res = await fetch(`https://graph.facebook.com/${w.apiVersion}/${w.phoneNumberId}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${w.token}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[] };
    if (!res.ok) throw new CrmError(502, "PROVIDER_ERROR", `WhatsApp Cloud API rejected the message (${res.status})`);
    return { providerMessageId: json.messages?.[0]?.id ?? null, provider: "whatsapp_cloud" };
  }
}
