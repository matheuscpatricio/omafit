import type { CrmConfig } from "./config.js";
import { badRequest, conflict, CrmError, forbidden, notFound } from "./errors.js";
import { defaultAgentSenderName, parseAgentChatKey, toAgentMessageDto } from "./domain/agentChat.js";
import { computeAnalytics, type AnalyticsFilters } from "./domain/analytics.js";
import {
  computeMappingBatchCounts, normalizeMappingInputs, toMappingBatchDto, toMappingItemDto,
  type RawMappingItemInput,
} from "./domain/mapping.js";
import { isOptedOut } from "./domain/optout.js";
import {
  deriveBrazilRegion, normalizeCnpj, normalizeDomain, normalizeEmail, normalizePhoneE164, normalizeStateUf,
} from "./domain/normalize.js";
import { checkPortfolioProtection } from "./domain/portfolio.js";
import { simulateRoi, type RoiInput } from "./domain/roi.js";
import { decryptToken, encryptToken, signState, verifyState } from "./crypto.js";
import { isAdmin } from "./auth.js";
import {
  buildGoogleAuthUrl, getValidAccessToken, type CalendarProvider, type GoogleOAuthConfig,
} from "./calendar/google.js";
import { computeAvailableSlots, type Slot } from "./calendar/slots.js";
import type { OutreachDispatcher } from "./outreach/dispatcher.js";
import type { CrmRepository } from "./repo/types.js";
import {
  DEAL_STAGES, DEFAULT_BUSINESS_HOURS, MAPPING_ITEM_STATUSES,
  type AccountChannel, type Actor, type BusinessHours, type CrmAccount, type CrmDeal, type CrmMappingItem, type CrmOutreach, type CrmUser,
  type AgentChatKey, type DealStage, type MappingItemStatus, type Platform, type QualifiedBy,
} from "./types.js";

export interface ServiceDeps {
  repo: CrmRepository;
  config: CrmConfig;
  calendar: CalendarProvider;
  dispatcher: OutreachDispatcher;
  now?: () => Date;
}

export interface LeadInput {
  name?: string | null;
  domain?: string | null;
  website?: string | null;
  cnpj?: string | null;
  platform?: Platform | null;
  decisionMakerName?: string | null;
  decisionMakerEmail?: string | null;
  decisionMakerPhone?: string | null;
  city?: string | null;
  stateUf?: string | null;
  channel?: AccountChannel | null;
  ownerUserId?: string | null;
  protectedUntil?: string | null;
}

const PLATFORMS: Platform[] = ["shopify", "nuvemshop", "vtex", "other"];
const CHANNELS: AccountChannel[] = ["direct", "representative", "agency"];

export class CrmService {
  constructor(private readonly deps: ServiceDeps) {}

  get repo() { return this.deps.repo; }
  now() { return this.deps.now ? this.deps.now() : new Date(); }

  private encryptionKey(): string {
    const k = this.deps.config.tokenEncryptionKey;
    if (!k) throw new CrmError(503, "ENCRYPTION_NOT_CONFIGURED", "CRM_TOKEN_ENCRYPTION_KEY is not configured");
    return k;
  }

  private googleCfg(): GoogleOAuthConfig {
    return {
      clientId: this.deps.config.googleClientId,
      clientSecret: this.deps.config.googleClientSecret,
      redirectUri: this.deps.config.googleRedirectUri,
    };
  }

  // ---------------------------------------------------------------- access
  canAccessAccount(user: CrmUser, account: CrmAccount): boolean {
    return isAdmin(user) || (account.owner_user_id !== null && account.owner_user_id === user.id);
  }

  async canAccessDeal(user: CrmUser, deal: CrmDeal): Promise<boolean> {
    if (isAdmin(user) || deal.owner_user_id === user.id) return true;
    const acc = await this.repo.getAccount(deal.account_id);
    return !!acc && acc.owner_user_id === user.id;
  }

  async requireAccount(user: CrmUser, id: string): Promise<CrmAccount> {
    const acc = await this.repo.getAccount(id);
    if (!acc) throw notFound("Account not found");
    if (!this.canAccessAccount(user, acc)) throw notFound("Account not found");
    return acc;
  }

  async requireDeal(user: CrmUser, id: string): Promise<CrmDeal> {
    const deal = await this.repo.getDeal(id);
    if (!deal) throw notFound("Deal not found");
    if (!(await this.canAccessDeal(user, deal))) throw notFound("Deal not found");
    return deal;
  }

  // ---------------------------------------------------------------- opt-out
  async checkOptOut(account: CrmAccount | null, extra: { email?: string | null; phone?: string | null; domain?: string | null } = {}) {
    const optOuts = await this.repo.listOptOuts();
    return isOptedOut({ account, ...extra }, optOuts);
  }

  async assertNotOptedOut(account: CrmAccount | null, extra: { email?: string | null; phone?: string | null } = {}) {
    const r = await this.checkOptOut(account, extra);
    if (r.optedOut) throw conflict("OPTED_OUT", "Este contato pediu para não receber comunicações.", { matchedBy: r.matchedBy });
  }

  async registerOptOut(input: {
    accountId?: string | null; domain?: string | null; email?: string | null; phone?: string | null;
    reason?: string | null; source?: string | null;
  }, actor: Actor) {
    let account: CrmAccount | null = null;
    if (input.accountId) account = await this.repo.getAccount(input.accountId);
    const domain = input.domain ? normalizeDomain(input.domain) : account?.domain ?? null;
    const email = input.email ? normalizeEmail(input.email) : null;
    const phone = input.phone ? normalizePhoneE164(input.phone) : null;
    if (input.email && !email) throw badRequest("Invalid e-mail");
    if (input.phone && !phone) throw badRequest("Invalid phone");
    if (input.domain && !domain) throw badRequest("Invalid domain");
    if (!domain && !email && !phone) throw badRequest("At least one of accountId, domain, email or phone is required");

    const created = [];
    if (domain) created.push(await this.repo.insertOptOut({ domain, reason: input.reason ?? null, source: input.source ?? "manual" }));
    if (email) created.push(await this.repo.insertOptOut({ email, reason: input.reason ?? null, source: input.source ?? "manual" }));
    if (phone) created.push(await this.repo.insertOptOut({ phone_e164: phone, reason: input.reason ?? null, source: input.source ?? "manual" }));

    // Flag matching accounts.
    const accounts = await this.repo.listAccounts();
    const flagged: string[] = [];
    for (const a of accounts) {
      const match = (domain && a.domain === domain)
        || (email && a.decision_maker_email?.toLowerCase() === email)
        || (phone && normalizePhoneE164(a.decision_maker_phone) === phone)
        || (account && a.id === account.id);
      if (match && !a.opt_out) {
        await this.repo.updateAccount(a.id, { opt_out: true });
        flagged.push(a.id);
      } else if (match) {
        flagged.push(a.id);
      }
    }
    for (const id of flagged) {
      await this.repo.insertInteraction({
        account_id: id, author_type: actor.type === "agent" ? "agent" : "human", author_user_id: actor.userId,
        channel: "note", direction: "internal", content: `Opt-out registrado${input.reason ? `: ${input.reason}` : ""}`,
        metadata: { optOut: true, source: input.source ?? "manual" },
      });
    }
    // Cancel pending outreach for flagged accounts.
    const pending = await this.repo.listOutreach("pending_review");
    for (const o of pending) {
      if (flagged.includes(o.account_id)) await this.repo.updateOutreach(o.id, { status: "rejected", error_message: "OPTED_OUT" });
    }
    return { optOuts: created, flaggedAccountIds: flagged };
  }

  // ---------------------------------------------------------------- accounts / leads
  private protectionUntil(ownerRole: CrmUser["role"] | null | undefined): string | null {
    if (ownerRole !== "representative" && ownerRole !== "agency") return null;
    const days = this.deps.config.portfolioProtectionDays;
    return new Date(this.now().getTime() + days * 86_400_000).toISOString();
  }

  /**
   * Creates or updates a lead enforcing portfolio protection.
   * requesterUserId = the rep/agency on whose behalf the lead is registered (null for admin/agent pool).
   */
  async upsertLead(input: LeadInput, actor: Actor, requester: CrmUser | null) {
    const domain = normalizeDomain(input.domain ?? input.website);
    if (!domain) throw badRequest("A valid domain (or website) is required");
    let cnpj: string | null = null;
    if (input.cnpj) {
      cnpj = normalizeCnpj(input.cnpj);
      if (!cnpj) throw badRequest("CNPJ must have 14 digits");
    }
    if (input.platform && !PLATFORMS.includes(input.platform)) throw badRequest("Invalid platform");
    if (input.channel && !CHANNELS.includes(input.channel)) throw badRequest("Invalid channel");

    let ownerId: string | null = input.ownerUserId ?? null;
    if (requester && !isAdmin(requester)) ownerId = requester.id;
    const owner = ownerId ? await this.repo.findUserById(ownerId) : null;
    if (ownerId && !owner) throw badRequest("ownerUserId does not exist");

    const existing = await this.repo.findAccountsByDomainOrCnpj(domain, cnpj);
    const requesterForCheck = requester && !isAdmin(requester) ? requester.id : ownerId;
    const check = checkPortfolioProtection(existing, { domain, cnpj, requesterUserId: requesterForCheck }, this.now());
    if (!check.allowed) {
      throw conflict("PORTFOLIO_PROTECTED", "Este lojista já está na carteira protegida de outro responsável.", {
        protectedUntil: check.protectedUntil, matchedBy: check.matchedBy,
      });
    }

    const stateUf = input.stateUf ? normalizeStateUf(input.stateUf) : null;
    if (input.stateUf && !stateUf) throw badRequest("Invalid state UF");
    const phone = input.decisionMakerPhone ? normalizePhoneE164(input.decisionMakerPhone) : null;
    if (input.decisionMakerPhone && !phone) throw badRequest("Invalid decision maker phone");
    const email = input.decisionMakerEmail ? normalizeEmail(input.decisionMakerEmail) : null;
    if (input.decisionMakerEmail && !email) throw badRequest("Invalid decision maker e-mail");

    const patch: Partial<CrmAccount> = {};
    if (input.name) patch.name = input.name;
    if (input.platform) patch.platform = input.platform;
    if (input.decisionMakerName) patch.decision_maker_name = input.decisionMakerName;
    if (email) patch.decision_maker_email = email;
    if (phone) patch.decision_maker_phone = phone;
    if (input.city) patch.city = input.city;
    if (stateUf) { patch.state_uf = stateUf; patch.region = deriveBrazilRegion(stateUf); }
    if (cnpj) patch.cnpj = cnpj;
    if (input.channel) patch.channel = input.channel;

    const current = check.existing ? await this.repo.getAccount(check.existing.id) : null;
    if (current) {
      // Takeover allowed only when protection expired or account unowned.
      if (ownerId && current.owner_user_id !== ownerId && (check.reason === "protection_expired" || check.reason === "unowned")) {
        patch.owner_user_id = ownerId;
        patch.protected_until = input.protectedUntil ?? this.protectionUntil(owner?.role);
      }
      const account = Object.keys(patch).length ? await this.repo.updateAccount(current.id, patch) : current;
      const deals = await this.repo.listDeals({ accountId: account.id });
      let deal = deals[0] ?? null;
      if (!deal) deal = await this.repo.insertDeal({ account_id: account.id, owner_user_id: account.owner_user_id }, actor);
      return { account, deal, created: false };
    }

    const channel: AccountChannel = input.channel ?? (owner?.role === "representative" ? "representative" : owner?.role === "agency" ? "agency" : "direct");
    const account = await this.repo.insertAccount({
      name: input.name?.trim() || domain,
      domain,
      cnpj,
      platform: input.platform ?? "other",
      decision_maker_name: input.decisionMakerName ?? null,
      decision_maker_email: email,
      decision_maker_phone: phone,
      city: input.city ?? null,
      state_uf: stateUf,
      region: deriveBrazilRegion(stateUf),
      channel,
      owner_user_id: ownerId,
      protected_until: input.protectedUntil ?? this.protectionUntil(owner?.role),
    });
    const deal = await this.repo.insertDeal({ account_id: account.id, owner_user_id: ownerId }, actor);
    return { account, deal, created: true };
  }

  // ---------------------------------------------------------------- deals
  async changeStage(deal: CrmDeal, stage: DealStage, actor: Actor, extra: { lossReason?: string | null; qualifiedBy?: QualifiedBy | null } = {}) {
    if (!DEAL_STAGES.includes(stage)) throw badRequest("Invalid stage");
    if (stage === "lost" && !extra.lossReason && !deal.loss_reason) throw badRequest("lossReason is required when moving to lost");
    const patch: Partial<CrmDeal> = { stage };
    if (extra.lossReason !== undefined) patch.loss_reason = extra.lossReason;
    if (extra.qualifiedBy) patch.qualified_by = extra.qualifiedBy;
    else if (stage === "qualified" && !deal.qualified_by) patch.qualified_by = actor.type === "agent" ? "agent" : "human";
    if (stage === deal.stage && Object.keys(patch).length === 1) return deal;
    return this.repo.updateDeal(deal.id, patch, actor);
  }

  async saveRoi(deal: CrmDeal, input: RoiInput, diagnosis: string | null | undefined, actor: Actor) {
    let result;
    try {
      result = simulateRoi(input);
    } catch (e) {
      throw badRequest(e instanceof Error ? e.message : "Invalid ROI input");
    }
    const patch: Partial<CrmDeal> = {
      roi_assumptions: result.assumptions as unknown as Record<string, unknown>,
      roi_result: { ...result, assumptions: undefined } as unknown as Record<string, unknown>,
    };
    if (diagnosis !== undefined && diagnosis !== null) patch.preliminary_diagnosis = diagnosis;
    const order: DealStage[] = ["mapped", "qualified"];
    if (order.includes(deal.stage)) {
      patch.stage = "diagnosis_roi";
      if (!deal.qualified_by) patch.qualified_by = actor.type === "agent" ? "agent" : "human";
    }
    const updated = await this.repo.updateDeal(deal.id, patch, actor);
    return { deal: updated, roi: result };
  }

  // ---------------------------------------------------------------- outreach
  async queueOutreach(input: {
    accountId?: string | null; dealId?: string | null; channel: "email" | "whatsapp"; recipient?: string | null;
    subject?: string | null; messageBody: string; templateName?: string | null;
  }, actor: Actor) {
    let deal: CrmDeal | null = null;
    if (input.dealId) deal = await this.repo.getDeal(input.dealId);
    const accountId = input.accountId ?? deal?.account_id ?? null;
    if (!accountId) throw badRequest("accountId or dealId is required");
    const account = await this.repo.getAccount(accountId);
    if (!account) throw notFound("Account not found");
    if (input.channel !== "email" && input.channel !== "whatsapp") throw badRequest("channel must be email or whatsapp");
    if (!input.messageBody?.trim()) throw badRequest("messageBody is required");

    let recipient = input.recipient ?? null;
    if (!recipient) recipient = input.channel === "email" ? account.decision_maker_email : account.decision_maker_phone;
    if (!recipient) throw badRequest("recipient is required");
    if (input.channel === "email") {
      const e = normalizeEmail(recipient);
      if (!e) throw badRequest("Invalid recipient e-mail");
      recipient = e;
    } else {
      const p = normalizePhoneE164(recipient);
      if (!p) throw badRequest("Invalid recipient phone");
      recipient = p;
    }
    await this.assertNotOptedOut(account, input.channel === "email" ? { email: recipient } : { phone: recipient });

    const item = await this.repo.insertOutreach({
      account_id: account.id, deal_id: deal?.id ?? null, channel: input.channel, recipient,
      subject: input.subject ?? null, message_body: input.messageBody, template_name: input.templateName ?? null,
      created_by_type: actor.type === "agent" ? "agent" : "human",
    });
    return item;
  }

  async approveOutreach(id: string, admin: CrmUser, edits: { subject?: string | null; messageBody?: string | null } = {}) {
    const item = await this.repo.getOutreach(id);
    if (!item) throw notFound("Outreach item not found");
    if (item.status !== "pending_review" && item.status !== "failed" && item.status !== "approved") {
      throw conflict("INVALID_STATUS", `Cannot approve an item with status ${item.status}`);
    }
    const account = await this.repo.getAccount(item.account_id);
    await this.assertNotOptedOut(account, item.channel === "email" ? { email: item.recipient } : { phone: item.recipient });

    const approved = await this.repo.updateOutreach(id, {
      status: "approved",
      reviewed_by: admin.id,
      reviewed_at: this.now().toISOString(),
      ...(edits.subject !== undefined ? { subject: edits.subject } : {}),
      ...(edits.messageBody ? { message_body: edits.messageBody } : {}),
    });

    try {
      const result = await this.deps.dispatcher.send(approved);
      const sent = await this.repo.updateOutreach(id, {
        status: "sent", sent_at: this.now().toISOString(), provider_message_id: result.providerMessageId, error_message: null,
      });
      await this.repo.insertInteraction({
        account_id: sent.account_id, deal_id: sent.deal_id, author_type: sent.created_by_type, author_user_id: admin.id,
        channel: sent.channel, direction: "outbound", subject: sent.subject, content: sent.message_body,
        metadata: { outreachId: sent.id, provider: result.provider, providerMessageId: result.providerMessageId, approvedBy: admin.id },
      });
      return { item: sent, dispatched: true };
    } catch (e) {
      const err = e instanceof CrmError ? e : new CrmError(502, "PROVIDER_ERROR", e instanceof Error ? e.message : "Dispatch failed");
      if (err.code === "PROVIDER_NOT_CONFIGURED") {
        // Keep approved so it can be dispatched once the provider is configured.
        await this.repo.updateOutreach(id, { error_message: err.code });
        throw err;
      }
      await this.repo.updateOutreach(id, { status: "failed", error_message: err.message });
      throw err;
    }
  }

  async rejectOutreach(id: string, admin: CrmUser, reason?: string | null) {
    const item = await this.repo.getOutreach(id);
    if (!item) throw notFound("Outreach item not found");
    if (item.status === "sent") throw conflict("INVALID_STATUS", "Cannot reject an item that was already sent");
    return this.repo.updateOutreach(id, {
      status: "rejected", reviewed_by: admin.id, reviewed_at: this.now().toISOString(), error_message: reason ?? null,
    });
  }

  // ---------------------------------------------------------------- calendar
  async calendarStatus(userId: string) {
    const c = await this.repo.getCalendarConnection(userId);
    return c
      ? { connected: true, provider: c.provider, calendarEmail: c.calendar_email, calendarId: c.calendar_id, businessHours: c.business_hours }
      : { connected: false, provider: "google", calendarEmail: null, calendarId: null, businessHours: DEFAULT_BUSINESS_HOURS };
  }

  connectUrl(user: CrmUser): string {
    const state = signState({ uid: user.id }, this.encryptionKey(), 600, this.now().getTime());
    return buildGoogleAuthUrl(this.googleCfg(), state);
  }

  async handleGoogleCallback(code: string | null, state: string | null) {
    if (!code || !state) throw badRequest("Missing code or state");
    const key = this.encryptionKey();
    const parsed = verifyState<{ uid: string }>(state, key, this.now().getTime());
    if (!parsed?.uid) throw badRequest("Invalid or expired OAuth state");
    const user = await this.repo.findUserById(parsed.uid);
    if (!user || !user.active) throw forbidden("CRM user not found or inactive");
    const tokens = await this.deps.calendar.exchangeCode(code, this.googleCfg());
    const existing = await this.repo.getCalendarConnection(user.id);
    const refresh = tokens.refreshToken ?? (existing ? decryptToken(existing.encrypted_refresh_token, key) : null);
    if (!refresh) throw new CrmError(400, "OAUTH_NO_REFRESH_TOKEN", "Google did not return a refresh token; reconnect and grant offline access");
    await this.repo.upsertCalendarConnection({
      crm_user_id: user.id,
      calendar_email: tokens.email ?? existing?.calendar_email ?? user.email,
      calendar_id: existing?.calendar_id ?? "primary",
      encrypted_access_token: encryptToken(tokens.accessToken, key),
      encrypted_refresh_token: encryptToken(refresh, key),
      token_expires_at: new Date(this.now().getTime() + tokens.expiresIn * 1000).toISOString(),
      business_hours: existing?.business_hours ?? DEFAULT_BUSINESS_HOURS,
    });
    return { userId: user.id };
  }

  async updateBusinessHours(user: CrmUser, input: Partial<BusinessHours>) {
    const existing = await this.repo.getCalendarConnection(user.id);
    if (!existing) throw conflict("CALENDAR_NOT_CONNECTED", "Connect Google Calendar before configuring business hours");
    const merged: BusinessHours = { ...DEFAULT_BUSINESS_HOURS, ...existing.business_hours, ...input };
    if (!Array.isArray(merged.days) || merged.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw badRequest("days must be integers 0-6");
    if (!/^\d{2}:\d{2}$/.test(merged.start) || !/^\d{2}:\d{2}$/.test(merged.end)) throw badRequest("start/end must be HH:MM");
    if (merged.start >= merged.end) throw badRequest("start must be before end");
    if (!Number.isFinite(merged.slotMinutes) || merged.slotMinutes < 5 || merged.slotMinutes > 240) throw badRequest("slotMinutes must be between 5 and 240");
    try { new Intl.DateTimeFormat("en-US", { timeZone: merged.timezone }); } catch { throw badRequest("Invalid timezone"); }
    await this.repo.upsertCalendarConnection({ crm_user_id: user.id, business_hours: merged });
    return merged;
  }

  async disconnectCalendar(user: CrmUser) {
    const existing = await this.repo.getCalendarConnection(user.id);
    if (existing) {
      try { await this.deps.calendar.revoke(decryptToken(existing.encrypted_refresh_token, this.encryptionKey())); } catch { /* ignore */ }
      await this.repo.deleteCalendarConnection(user.id);
    }
    return { connected: false };
  }

  async availableSlots(ownerUserId: string, from?: string | null, to?: string | null, limit = 20): Promise<{ slots: Slot[]; timezone: string; ownerUserId: string }> {
    const conn = await this.repo.getCalendarConnection(ownerUserId);
    if (!conn) throw conflict("CALENDAR_NOT_CONNECTED", "O responsável ainda não conectou o Google Calendar.");
    const start = from ? new Date(from) : this.now();
    const end = to ? new Date(to) : new Date(start.getTime() + 7 * 86_400_000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw badRequest("Invalid from/to range");
    const token = await getValidAccessToken(conn, this.repo, this.deps.calendar, this.googleCfg(), this.encryptionKey(), this.now());
    const busy = await this.deps.calendar.freeBusy(token, conn.calendar_id, start, end);
    const hours = { ...DEFAULT_BUSINESS_HOURS, ...conn.business_hours };
    const slots = computeAvailableSlots(hours, busy, start, end, this.now()).slice(0, limit);
    return { slots, timezone: hours.timezone, ownerUserId };
  }

  /** Books a meeting on the responsible user's Google Calendar with a Meet link and moves the deal to meeting_booked. */
  async bookMeeting(deal: CrmDeal, input: { start: string; end?: string | null; attendeeEmail?: string | null; notes?: string | null }, actor: Actor) {
    const account = await this.repo.getAccount(deal.account_id);
    if (!account) throw notFound("Account not found");
    await this.assertNotOptedOut(account);
    const ownerId = deal.owner_user_id ?? account.owner_user_id;
    if (!ownerId) throw conflict("NO_OWNER", "Deal has no responsible user to host the meeting");
    const conn = await this.repo.getCalendarConnection(ownerId);
    if (!conn) throw conflict("CALENDAR_NOT_CONNECTED", "O responsável ainda não conectou o Google Calendar.");
    const start = new Date(input.start);
    if (Number.isNaN(start.getTime())) throw badRequest("Invalid start");
    const hours = { ...DEFAULT_BUSINESS_HOURS, ...conn.business_hours };
    const end = input.end ? new Date(input.end) : new Date(start.getTime() + hours.slotMinutes * 60_000);
    if (Number.isNaN(end.getTime()) || end <= start) throw badRequest("Invalid end");

    const token = await getValidAccessToken(conn, this.repo, this.deps.calendar, this.googleCfg(), this.encryptionKey(), this.now());
    const busy = await this.deps.calendar.freeBusy(token, conn.calendar_id, start, end);
    if (busy.some((b) => start.getTime() < new Date(b.end).getTime() && end.getTime() > new Date(b.start).getTime())) {
      throw conflict("SLOT_UNAVAILABLE", "O horário escolhido não está mais livre na agenda do responsável.");
    }
    const attendee = input.attendeeEmail ? normalizeEmail(input.attendeeEmail) : account.decision_maker_email;
    const event = await this.deps.calendar.createEvent(token, conn.calendar_id, {
      summary: `Demonstração Omafit — ${account.name}`,
      description: [`Reunião agendada pelo CRM Omafit.`, input.notes ?? "", deal.preliminary_diagnosis ? `Diagnóstico: ${deal.preliminary_diagnosis}` : ""].filter(Boolean).join("\n\n"),
      start: start.toISOString(), end: end.toISOString(), attendees: attendee ? [attendee] : [], timeZone: hours.timezone,
    });
    const updated = await this.repo.updateDeal(deal.id, {
      google_event_id: event.eventId, meet_url: event.meetUrl, meeting_scheduled_at: start.toISOString(), stage: "meeting_booked",
    }, actor);
    await this.repo.insertInteraction({
      account_id: account.id, deal_id: deal.id, author_type: actor.type === "agent" ? "agent" : "human", author_user_id: actor.userId,
      channel: "meeting", direction: "internal", subject: "Reunião agendada",
      content: `Demonstração agendada para ${start.toISOString()}${event.meetUrl ? ` — Meet: ${event.meetUrl}` : ""}`,
      metadata: { googleEventId: event.eventId, meetUrl: event.meetUrl, handoffTo: ownerId },
    });
    return { deal: updated, event: { googleEventId: event.eventId, meetUrl: event.meetUrl, start: start.toISOString(), end: end.toISOString() }, handoffTo: ownerId };
  }


  // ---------------------------------------------------------------- mapping queue
  async createMappingBatch(input: {
    name?: string | null;
    region?: string | null;
    notes?: string | null;
    ownerUserId?: string | null;
    autoQueueOutreach?: boolean;
    text?: string | null;
    items?: RawMappingItemInput[] | null;
  }, requester: CrmUser) {
    const parsed = normalizeMappingInputs({ text: input.text, items: input.items });
    if (parsed.length === 0) throw badRequest("Informe ao menos uma loja (URL ou domínio) para mapear.");
    if (parsed.length > 500) throw badRequest("Limite máximo de 500 lojas por lote.");

    let ownerUserId = requester.id;
    if (isAdmin(requester) && input.ownerUserId) {
      const target = await this.repo.findUserById(input.ownerUserId);
      if (!target) throw badRequest("ownerUserId does not exist");
      ownerUserId = target.id;
    }
    const owner = ownerUserId === requester.id ? requester : await this.repo.findUserById(ownerUserId);

    const now = this.now();
    const defaultName = `Lote ${now.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`;
    const batch = await this.repo.insertMappingBatch({
      name: input.name?.trim() || defaultName,
      owner_user_id: ownerUserId,
      created_by_user_id: requester.id,
      region: input.region?.trim() || owner?.region || null,
      notes: input.notes?.trim() || null,
      auto_queue_outreach: Boolean(input.autoQueueOutreach),
    });

    const optOuts = await this.repo.listOptOuts();
    const rowsToInsert: Array<Partial<CrmMappingItem> & { batch_id: string; owner_user_id: string; raw_input: string }> = [];

    for (const row of parsed) {
      if (!row.domain) {
        rowsToInsert.push({
          batch_id: batch.id,
          owner_user_id: ownerUserId,
          raw_input: row.rawInput,
          store_name: row.storeName,
          domain: null,
          website_url: row.websiteUrl,
          instagram_handle: row.instagramHandle,
          notes: row.notes,
          status: "error",
          error_message: "Domínio ou URL inválido.",
          completed_at: now.toISOString(),
        });
        continue;
      }

      const existing = await this.repo.findAccountsByDomainOrCnpj(row.domain, null);
      const opted = existing.some((a) => a.opt_out) || isOptedOut({ domain: row.domain }, optOuts).optedOut;
      if (opted) {
        rowsToInsert.push({
          batch_id: batch.id,
          owner_user_id: ownerUserId,
          raw_input: row.rawInput,
          store_name: row.storeName,
          domain: row.domain,
          website_url: row.websiteUrl,
          instagram_handle: row.instagramHandle,
          notes: row.notes,
          status: "opted_out",
          result_summary: "Domínio consta na lista de opt-out.",
          completed_at: now.toISOString(),
        });
        continue;
      }

      const protection = checkPortfolioProtection(existing, { domain: row.domain, cnpj: null, requesterUserId: ownerUserId }, now);
      if (!protection.allowed) {
        rowsToInsert.push({
          batch_id: batch.id,
          owner_user_id: ownerUserId,
          raw_input: row.rawInput,
          store_name: row.storeName,
          domain: row.domain,
          website_url: row.websiteUrl,
          instagram_handle: row.instagramHandle,
          notes: row.notes,
          status: "duplicate_protected",
          result_summary: "Loja já está na carteira protegida de outro responsável.",
          completed_at: now.toISOString(),
        });
        continue;
      }

      rowsToInsert.push({
        batch_id: batch.id,
        owner_user_id: ownerUserId,
        raw_input: row.rawInput,
        store_name: row.storeName,
        domain: row.domain,
        website_url: row.websiteUrl,
        instagram_handle: row.instagramHandle,
        notes: row.notes,
        status: "queued",
      });
    }

    const items = await this.repo.insertMappingItems(rowsToInsert);
    return {
      batch: toMappingBatchDto(batch, items, owner?.name ?? null),
      items: items.map(toMappingItemDto),
      summary: computeMappingBatchCounts(items),
    };
  }

  async listMappingBatches(requester: CrmUser, ownerUserIdFilter?: string | null) {
    const ownerUserId = isAdmin(requester) ? (ownerUserIdFilter ?? null) : requester.id;
    const [batches, users, items] = await Promise.all([
      this.repo.listMappingBatches({ ownerUserId }),
      this.repo.listUsers(),
      this.repo.listMappingItems({ ownerUserId }),
    ]);
    const userNames = new Map(users.map((u) => [u.id, u.name]));
    const itemsByBatch = new Map<string, CrmMappingItem[]>();
    for (const item of items) {
      const list = itemsByBatch.get(item.batch_id) ?? [];
      list.push(item);
      itemsByBatch.set(item.batch_id, list);
    }
    return {
      batches: batches.map((b) => toMappingBatchDto(b, itemsByBatch.get(b.id) ?? [], userNames.get(b.owner_user_id) ?? null)),
    };
  }

  async getMappingBatch(requester: CrmUser, batchId: string) {
    const batch = await this.repo.getMappingBatch(batchId);
    if (!batch) throw notFound("Mapping batch not found");
    if (!isAdmin(requester) && batch.owner_user_id !== requester.id) throw notFound("Mapping batch not found");
    const [items, owner] = await Promise.all([
      this.repo.listMappingItems({ batchId: batch.id }),
      this.repo.findUserById(batch.owner_user_id),
    ]);
    return {
      batch: toMappingBatchDto(batch, items, owner?.name ?? null),
      items: items.map(toMappingItemDto),
    };
  }

  async listMappingQueue(filter: {
    status?: MappingItemStatus | null;
    batchId?: string | null;
    ownerUserId?: string | null;
    limit?: number;
  }) {
    if (filter.status && !MAPPING_ITEM_STATUSES.includes(filter.status)) throw badRequest("Invalid mapping status");
    const status = filter.status ?? "queued";
    const limit = Math.min(Math.max(filter.limit ?? 25, 1), 100);
    const [items, batches, users] = await Promise.all([
      this.repo.listMappingItems({ status, batchId: filter.batchId ?? null, ownerUserId: filter.ownerUserId ?? null, limit }),
      this.repo.listMappingBatches({ ownerUserId: filter.ownerUserId ?? null }),
      this.repo.listUsers(),
    ]);
    const batchMap = new Map(batches.map((b) => [b.id, b]));
    const userMap = new Map(users.map((u) => [u.id, u]));
    return {
      items: items.map((item) => {
        const batch = batchMap.get(item.batch_id);
        const owner = userMap.get(item.owner_user_id);
        return {
          ...toMappingItemDto(item),
          batchName: batch?.name ?? null,
          batchRegion: batch?.region ?? null,
          autoQueueOutreach: batch?.auto_queue_outreach ?? false,
          ownerName: owner?.name ?? null,
          ownerEmail: owner?.email ?? null,
        };
      }),
      total: items.length,
    };
  }

  async claimMappingItem(filter: {
    itemId?: string | null;
    batchId?: string | null;
    ownerUserId?: string | null;
    claimedBy?: string | null;
  }) {
    const claimed = await this.repo.claimMappingItem(filter);
    if (!claimed) {
      if (filter.itemId) {
        const existing = await this.repo.getMappingItem(filter.itemId);
        if (!existing) throw notFound("Mapping item not found");
        throw conflict("ALREADY_CLAIMED", `Este item já está com status '${existing.status}' e não pode ser capturado.`);
      }
      return { item: null, batch: null };
    }
    const [batch, batchItems, owner] = await Promise.all([
      this.repo.getMappingBatch(claimed.batch_id),
      this.repo.listMappingItems({ batchId: claimed.batch_id }),
      this.repo.findUserById(claimed.owner_user_id),
    ]);
    return {
      item: {
        ...toMappingItemDto(claimed),
        batchName: batch?.name ?? null,
        batchRegion: batch?.region ?? null,
        autoQueueOutreach: batch?.auto_queue_outreach ?? false,
        ownerName: owner?.name ?? null,
        ownerEmail: owner?.email ?? null,
      },
      batch: batch ? toMappingBatchDto(batch, batchItems, owner?.name ?? null) : null,
    };
  }

  async completeMappingItem(input: {
    itemId: string;
    outcome?: "mapped" | "duplicate_protected" | "opted_out" | "error";
    resultSummary?: string | null;
    errorMessage?: string | null;
    name?: string | null;
    domain?: string | null;
    website?: string | null;
    cnpj?: string | null;
    platform?: Platform | null;
    decisionMakerName?: string | null;
    decisionMakerEmail?: string | null;
    decisionMakerPhone?: string | null;
    city?: string | null;
    stateUf?: string | null;
    channel?: AccountChannel | null;
    preliminaryDiagnosis?: string | null;
    outreach?: {
      channel: "email" | "whatsapp";
      recipient?: string | null;
      subject?: string | null;
      messageBody: string;
      templateName?: string | null;
    } | null;
  }, actor: Actor) {
    const item = await this.repo.getMappingItem(input.itemId);
    if (!item) throw notFound("Mapping item not found");

    const outcome = input.outcome ?? "mapped";
    const nowIso = this.now().toISOString();

    if (outcome !== "mapped") {
      const updated = await this.repo.updateMappingItem(item.id, {
        status: outcome,
        result_summary: input.resultSummary ?? item.result_summary,
        error_message: outcome === "error" ? (input.errorMessage ?? input.resultSummary ?? "Erro no mapeamento.") : null,
        completed_at: nowIso,
      });
      return { item: toMappingItemDto(updated), account: null, deal: null, outreach: null };
    }

    const domain = normalizeDomain(input.domain ?? input.website ?? item.domain ?? item.website_url);
    if (!domain) throw badRequest("A valid domain is required to complete mapping");

    // Re-check opt-out before creating lead or outreach.
    const existing = await this.repo.findAccountsByDomainOrCnpj(domain, input.cnpj ? normalizeCnpj(input.cnpj) : null);
    const optCheck = await this.checkOptOut(existing[0] ?? null, {
      domain,
      email: input.decisionMakerEmail ?? null,
      phone: input.decisionMakerPhone ?? null,
    });
    if (optCheck.optedOut) {
      const updated = await this.repo.updateMappingItem(item.id, {
        status: "opted_out",
        domain,
        result_summary: input.resultSummary ?? "Domínio/contato consta na lista de opt-out.",
        error_message: null,
        completed_at: nowIso,
      });
      return { item: toMappingItemDto(updated), account: null, deal: null, outreach: null };
    }

    let leadResult: { account: CrmAccount; deal: CrmDeal; created: boolean };
    try {
      leadResult = await this.upsertLead({
        name: input.name?.trim() || item.store_name || domain,
        domain,
        cnpj: input.cnpj ?? null,
        platform: input.platform ?? null,
        decisionMakerName: input.decisionMakerName ?? null,
        decisionMakerEmail: input.decisionMakerEmail ?? null,
        decisionMakerPhone: input.decisionMakerPhone ?? null,
        city: input.city ?? null,
        stateUf: input.stateUf ?? null,
        channel: input.channel ?? null,
        ownerUserId: item.owner_user_id,
      }, actor, null);
    } catch (e) {
      if (e instanceof CrmError && e.code === "PORTFOLIO_PROTECTED") {
        const updated = await this.repo.updateMappingItem(item.id, {
          status: "duplicate_protected",
          domain,
          result_summary: input.resultSummary ?? "Loja já está na carteira protegida de outro responsável.",
          error_message: null,
          completed_at: nowIso,
        });
        return { item: toMappingItemDto(updated), account: null, deal: null, outreach: null };
      }
      throw e;
    }

    let deal = leadResult.deal;
    if (input.preliminaryDiagnosis?.trim()) {
      deal = await this.repo.updateDeal(deal.id, { preliminary_diagnosis: input.preliminaryDiagnosis.trim() }, actor);
    }

    const noteParts = [
      input.resultSummary?.trim() ? `Mapeamento concluído: ${input.resultSummary.trim()}` : null,
      item.instagram_handle ? `Instagram: ${item.instagram_handle}` : null,
    ].filter(Boolean);
    if (noteParts.length > 0) {
      await this.repo.insertInteraction({
        account_id: leadResult.account.id,
        deal_id: deal.id,
        author_type: actor.type === "agent" ? "agent" : "human",
        author_user_id: actor.userId,
        channel: "note",
        direction: "internal",
        subject: "Mapeamento de loja",
        content: noteParts.join("\n"),
        metadata: { mappingBatchId: item.batch_id, mappingItemId: item.id },
      });
    }

    let outreach: CrmOutreach | null = null;
    if (input.outreach) {
      outreach = await this.queueOutreach({
        accountId: leadResult.account.id,
        dealId: deal.id,
        channel: input.outreach.channel,
        recipient: input.outreach.recipient ?? null,
        subject: input.outreach.subject ?? null,
        messageBody: input.outreach.messageBody,
        templateName: input.outreach.templateName ?? null,
      }, actor);
    }

    const updated = await this.repo.updateMappingItem(item.id, {
      status: "mapped",
      domain: leadResult.account.domain,
      store_name: leadResult.account.name,
      account_id: leadResult.account.id,
      deal_id: deal.id,
      outreach_id: outreach?.id ?? null,
      result_summary: input.resultSummary?.trim() || "Loja mapeada e deal criado no pipeline.",
      error_message: null,
      completed_at: nowIso,
    });

    return {
      item: toMappingItemDto(updated),
      account: leadResult.account,
      deal,
      outreach,
    };
  }

  // ------------------------------------------------------- partner agent chat
  async listAgentChatMessages(user: CrmUser, agentKeyRaw?: string | null) {
    if (!isAdmin(user)) throw forbidden("Apenas sócios têm acesso ao chat dos agentes.");
    let agentKeys: AgentChatKey[] | null = null;
    if (agentKeyRaw !== undefined && agentKeyRaw !== null && agentKeyRaw.trim() !== "") {
      const parsed = parseAgentChatKey(agentKeyRaw);
      if (!parsed) throw badRequest("Agente inválido. Escolha Ronald, Dexter ou Todos os agentes.");
      agentKeys = [parsed];
    }
    const rows = await this.repo.listAgentMessages({ agentKeys });
    return { messages: rows.map(toAgentMessageDto) };
  }

  async createPartnerAgentMessage(
    user: CrmUser,
    input: { agentKey?: unknown; body?: unknown; isPinned?: unknown; replyToId?: string | null },
  ) {
    if (!isAdmin(user)) throw forbidden("Apenas sócios podem enviar instruções aos agentes.");
    const agentKey = parseAgentChatKey(input.agentKey);
    if (!agentKey) throw badRequest("Escolha um agente válido (Ronald, Dexter ou Todos os agentes).");
    const bodyText = typeof input.body === "string" ? input.body.trim() : "";
    if (!bodyText) throw badRequest("Escreva uma instrução antes de enviar.");
    if (bodyText.length > 8000) throw badRequest("A mensagem ultrapassou o limite de 8.000 caracteres.");

    if (input.replyToId) {
      const ref = await this.repo.getAgentMessage(input.replyToId);
      if (!ref) throw notFound("Mensagem de referência não encontrada.");
    }

    const created = await this.repo.insertAgentMessage({
      agent_key: agentKey,
      sender_type: "partner",
      sender_user_id: user.id,
      sender_name: user.name?.trim() || user.email,
      body: bodyText,
      status: "pending",
      is_pinned: Boolean(input.isPinned),
      reply_to_id: input.replyToId ?? null,
    });
    return { message: toAgentMessageDto(created) };
  }

  async updateAgentChatMessage(
    user: CrmUser,
    id: string,
    input: { isPinned?: unknown },
  ) {
    if (!isAdmin(user)) throw forbidden("Apenas sócios podem alterar orientações dos agentes.");
    if (typeof input.isPinned !== "boolean") {
      throw badRequest("Informe se deseja fixar ou desafixar esta orientação.");
    }
    const existing = await this.repo.getAgentMessage(id);
    if (!existing) throw notFound("Mensagem não encontrada.");
    const updated = await this.repo.updateAgentMessage(id, { is_pinned: input.isPinned });
    return { message: toAgentMessageDto(updated) };
  }

  async listAgentInstructionsForMcp(filter: {
    agentKey?: AgentChatKey | null;
    includeAcknowledged?: boolean;
    includeHistory?: boolean;
    limit?: number;
  }) {
    const requestedKey: AgentChatKey = filter.agentKey ?? "all";
    const targetKeys: AgentChatKey[] | null =
      requestedKey === "all" ? null : [requestedKey, "all"];
    const statuses: Array<"pending" | "acknowledged"> =
      filter.includeAcknowledged === false ? ["pending"] : ["pending", "acknowledged"];
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);

    const [pendingRows, pinnedRows, historyRows] = await Promise.all([
      this.repo.listAgentMessages({
        agentKeys: targetKeys,
        senderType: "partner",
        statuses,
        limit,
      }),
      this.repo.listAgentMessages({
        agentKeys: targetKeys,
        isPinned: true,
      }),
      filter.includeHistory
        ? this.repo.listAgentMessages({ agentKeys: targetKeys })
        : Promise.resolve([]),
    ]);

    const pinnedSorted = [...pinnedRows].sort((a, b) => b.created_at.localeCompare(a.created_at));
    const recentMessages = filter.includeHistory
      ? historyRows.slice(-limit).map(toAgentMessageDto)
      : undefined;

    return {
      agentKey: requestedKey,
      pendingInstructions: pendingRows.map(toAgentMessageDto),
      pinnedGuidelines: pinnedSorted.map(toAgentMessageDto),
      ...(recentMessages !== undefined ? { recentMessages } : {}),
      counts: {
        pending: pendingRows.filter((m) => m.status === "pending").length,
        acknowledged: pendingRows.filter((m) => m.status === "acknowledged").length,
        pinned: pinnedSorted.length,
      },
    };
  }

  async replyAgentInstructionFromMcp(input: {
    agentKey?: AgentChatKey | null;
    replyToId?: string | null;
    body?: string | null;
    senderName?: string | null;
    status?: "replied" | "acknowledged";
  }) {
    const replyBody = input.body?.trim() ?? "";
    if (!replyBody && !input.replyToId) {
      throw badRequest("Informe o texto da resposta ou a instrução que deseja atualizar.");
    }
    if (replyBody.length > 8000) {
      throw badRequest("A resposta ultrapassou o limite de 8.000 caracteres.");
    }

    let targetInstruction = null;
    if (input.replyToId) {
      const existing = await this.repo.getAgentMessage(input.replyToId);
      if (!existing) throw notFound("Instrução não encontrada.");
      const nextStatus = input.status ?? (replyBody ? "replied" : "acknowledged");
      targetInstruction = await this.repo.updateAgentMessage(existing.id, { status: nextStatus });
    }

    let replyMessage = null;
    if (replyBody) {
      const channelKey: AgentChatKey = targetInstruction?.agent_key ?? input.agentKey ?? "all";
      const displayName =
        input.senderName?.trim() ||
        defaultAgentSenderName(input.agentKey ?? channelKey);

      replyMessage = await this.repo.insertAgentMessage({
        agent_key: channelKey,
        sender_type: "agent",
        sender_user_id: null,
        sender_name: displayName,
        body: replyBody,
        status: "replied",
        is_pinned: false,
        reply_to_id: targetInstruction?.id ?? null,
      });
    }

    return {
      reply: replyMessage ? toAgentMessageDto(replyMessage) : null,
      instruction: targetInstruction ? toAgentMessageDto(targetInstruction) : null,
    };
  }

  // ---------------------------------------------------------------- analytics
  async analytics(filters: AnalyticsFilters) {
    const [accounts, deals, users] = await Promise.all([this.repo.listAccounts(), this.repo.listDeals(), this.repo.listUsers()]);
    const history = await this.repo.listStageHistory();
    return computeAnalytics({ accounts, deals, history, users }, filters, this.now());
  }
}

export { forbidden };
