import { randomUUID } from "node:crypto";
import { DEFAULT_BUSINESS_HOURS } from "../types.js";
import type {
  Actor, AgentChatKey, AgentMessageSenderType, CrmAccount, CrmAgentMessage, CrmCalendarConnection, CrmDeal,
  CrmInteraction, CrmOptOut, CrmMappingBatch, CrmMappingItem, CrmOutreach, CrmStageHistory, CrmUser,
} from "../types.js";
import { deriveBrazilRegion, normalizeCnpj, normalizeDomain, normalizeStateUf } from "../domain/normalize.js";
import type { AccountFilter, AgentMessageFilter, ClaimMappingItemFilter, CrmRepository, DealFilter, MappingBatchFilter, MappingItemFilter } from "./types.js";

const nowIso = () => new Date().toISOString();

/** In-memory repository mirroring DB behavior (normalization, stage history trigger). Used by tests. */
export class MemoryRepository implements CrmRepository {
  users: CrmUser[] = [];
  accounts: CrmAccount[] = [];
  deals: CrmDeal[] = [];
  history: CrmStageHistory[] = [];
  interactions: CrmInteraction[] = [];
  outreach: CrmOutreach[] = [];
  optOuts: CrmOptOut[] = [];
  calendars: CrmCalendarConnection[] = [];
  mappingBatches: CrmMappingBatch[] = [];
  mappingItems: CrmMappingItem[] = [];
  agentMessages: CrmAgentMessage[] = [];

  async findUserByAuthId(authUserId: string) { return this.users.find((u) => u.auth_user_id === authUserId) ?? null; }
  async findUserByEmail(email: string) { return this.users.find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null; }
  async findUserById(id: string) { return this.users.find((u) => u.id === id) ?? null; }
  async listUsers() { return [...this.users]; }
  async insertUser(row: Partial<CrmUser> & { email: string; name: string; role: CrmUser["role"] }) {
    if (this.users.some((u) => u.email.toLowerCase() === row.email.toLowerCase())) throw new Error("duplicate email");
    const u: CrmUser = {
      id: row.id ?? randomUUID(), auth_user_id: row.auth_user_id ?? null, email: row.email.toLowerCase(), name: row.name,
      role: row.role, region: row.region ?? null, active: row.active ?? true, invited_by: row.invited_by ?? null,
      created_at: nowIso(), updated_at: nowIso(),
    };
    this.users.push(u);
    return u;
  }
  async updateUser(id: string, patch: Partial<CrmUser>) {
    const u = this.users.find((x) => x.id === id);
    if (!u) throw new Error("user not found");
    Object.assign(u, patch, { updated_at: nowIso() });
    return u;
  }

  async listAccounts(filter: AccountFilter = {}) {
    return this.accounts.filter((a) => {
      if (filter.ownerUserId && a.owner_user_id !== filter.ownerUserId) return false;
      if (filter.channel && a.channel !== filter.channel) return false;
      if (filter.region && a.region !== filter.region) return false;
      if (filter.stateUf && a.state_uf !== filter.stateUf) return false;
      if (filter.search) {
        const s = filter.search.toLowerCase();
        if (!a.name.toLowerCase().includes(s) && !a.domain.includes(s)) return false;
      }
      return true;
    });
  }
  async getAccount(id: string) { return this.accounts.find((a) => a.id === id) ?? null; }
  async findAccountsByDomainOrCnpj(domain: string | null, cnpj: string | null) {
    return this.accounts.filter((a) => (domain && a.domain === domain) || (cnpj && a.cnpj === cnpj));
  }
  private normalizeAccount<T extends Partial<CrmAccount>>(row: T): T {
    const out = { ...row };
    if (out.domain !== undefined) {
      const d = normalizeDomain(out.domain);
      if (!d) throw new Error("invalid domain");
      out.domain = d;
    }
    if (out.cnpj !== undefined) out.cnpj = out.cnpj === null ? null : normalizeCnpj(out.cnpj);
    if (out.state_uf !== undefined && out.state_uf !== null) {
      out.state_uf = normalizeStateUf(out.state_uf) ?? out.state_uf.toUpperCase();
      const r = deriveBrazilRegion(out.state_uf);
      if (r) out.region = r;
    }
    return out;
  }
  async insertAccount(row: Partial<CrmAccount> & { name: string; domain: string }) {
    const n = this.normalizeAccount(row);
    if (this.accounts.some((a) => a.domain === n.domain)) throw new Error("duplicate domain");
    if (n.cnpj && this.accounts.some((a) => a.cnpj === n.cnpj)) throw new Error("duplicate cnpj");
    const a: CrmAccount = {
      id: n.id ?? randomUUID(), name: n.name, domain: n.domain, cnpj: n.cnpj ?? null, platform: n.platform ?? "other",
      decision_maker_name: n.decision_maker_name ?? null, decision_maker_email: n.decision_maker_email?.toLowerCase() ?? null,
      decision_maker_phone: n.decision_maker_phone ?? null, city: n.city ?? null, state_uf: n.state_uf ?? null,
      region: n.region ?? null, channel: n.channel ?? "direct", owner_user_id: n.owner_user_id ?? null,
      protected_until: n.protected_until ?? null, opt_out: n.opt_out ?? false,
      created_at: n.created_at ?? nowIso(), updated_at: nowIso(),
    };
    this.accounts.push(a);
    return a;
  }
  async updateAccount(id: string, patch: Partial<CrmAccount>) {
    const a = this.accounts.find((x) => x.id === id);
    if (!a) throw new Error("account not found");
    Object.assign(a, this.normalizeAccount(patch), { updated_at: nowIso() });
    return a;
  }

  async listDeals(filter: DealFilter = {}) {
    return this.deals.filter((d) => {
      if (filter.stage && d.stage !== filter.stage) return false;
      if (filter.accountId && d.account_id !== filter.accountId) return false;
      if (filter.ownerUserId) {
        const acc = this.accounts.find((a) => a.id === d.account_id);
        if (d.owner_user_id !== filter.ownerUserId && acc?.owner_user_id !== filter.ownerUserId) return false;
      }
      return true;
    });
  }
  async getDeal(id: string) { return this.deals.find((d) => d.id === id) ?? null; }
  async insertDeal(row: Partial<CrmDeal> & { account_id: string }, actor: Actor) {
    const d: CrmDeal = {
      id: row.id ?? randomUUID(), account_id: row.account_id, owner_user_id: row.owner_user_id ?? null,
      stage: row.stage ?? "mapped", qualified_by: row.qualified_by ?? null, estimated_mrr_brl: row.estimated_mrr_brl ?? null,
      preliminary_diagnosis: row.preliminary_diagnosis ?? null, roi_assumptions: row.roi_assumptions ?? null,
      roi_result: row.roi_result ?? null, cal_booking_id: row.cal_booking_id ?? null, google_event_id: row.google_event_id ?? null,
      meet_url: row.meet_url ?? null, meeting_scheduled_at: row.meeting_scheduled_at ?? null, loss_reason: row.loss_reason ?? null,
      stage_entered_at: row.stage_entered_at ?? nowIso(), created_at: row.created_at ?? nowIso(), updated_at: nowIso(),
    };
    this.deals.push(d);
    this.history.push({
      id: randomUUID(), deal_id: d.id, from_stage: null, to_stage: d.stage, changed_by_type: actor.type,
      changed_by_user_id: actor.userId, entered_at: d.stage_entered_at, exited_at: null,
    });
    return d;
  }
  async updateDeal(id: string, patch: Partial<CrmDeal>, actor: Actor = { type: "system", userId: null }) {
    const d = this.deals.find((x) => x.id === id);
    if (!d) throw new Error("deal not found");
    const prev = d.stage;
    Object.assign(d, patch, { updated_at: nowIso() });
    if (patch.stage && patch.stage !== prev) {
      const t = nowIso();
      for (const h of this.history) if (h.deal_id === id && !h.exited_at) h.exited_at = t;
      d.stage_entered_at = t;
      this.history.push({
        id: randomUUID(), deal_id: id, from_stage: prev, to_stage: patch.stage, changed_by_type: actor.type,
        changed_by_user_id: actor.userId, entered_at: t, exited_at: null,
      });
    }
    return d;
  }
  async listStageHistory(dealIds?: string[]) {
    return this.history.filter((h) => !dealIds || dealIds.includes(h.deal_id));
  }

  async listInteractions(filter: { accountId?: string; dealId?: string }) {
    return this.interactions
      .filter((i) => (!filter.accountId || i.account_id === filter.accountId) && (!filter.dealId || i.deal_id === filter.dealId))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  async insertInteraction(row: Partial<CrmInteraction> & { account_id: string; author_type: CrmInteraction["author_type"]; channel: CrmInteraction["channel"]; content: string }) {
    const i: CrmInteraction = {
      id: row.id ?? randomUUID(), account_id: row.account_id, deal_id: row.deal_id ?? null, author_type: row.author_type,
      author_user_id: row.author_user_id ?? null, channel: row.channel, direction: row.direction ?? "outbound",
      subject: row.subject ?? null, content: row.content, metadata: row.metadata ?? {}, created_at: row.created_at ?? nowIso(),
    };
    this.interactions.push(i);
    return i;
  }

  async listOutreach(status?: string | null) { return this.outreach.filter((o) => !status || o.status === status); }
  async getOutreach(id: string) { return this.outreach.find((o) => o.id === id) ?? null; }
  async insertOutreach(row: Partial<CrmOutreach> & { account_id: string; channel: CrmOutreach["channel"]; recipient: string; message_body: string }) {
    const o: CrmOutreach = {
      id: row.id ?? randomUUID(), account_id: row.account_id, deal_id: row.deal_id ?? null, channel: row.channel,
      recipient: row.recipient, subject: row.subject ?? null, message_body: row.message_body, template_name: row.template_name ?? null,
      status: row.status ?? "pending_review", created_by_type: row.created_by_type ?? "agent", reviewed_by: row.reviewed_by ?? null,
      reviewed_at: row.reviewed_at ?? null, sent_at: row.sent_at ?? null, provider_message_id: row.provider_message_id ?? null,
      error_message: row.error_message ?? null, created_at: nowIso(), updated_at: nowIso(),
    };
    this.outreach.push(o);
    return o;
  }
  async updateOutreach(id: string, patch: Partial<CrmOutreach>) {
    const o = this.outreach.find((x) => x.id === id);
    if (!o) throw new Error("outreach not found");
    Object.assign(o, patch, { updated_at: nowIso() });
    return o;
  }

  async listOptOuts() { return [...this.optOuts]; }
  async insertOptOut(row: { domain?: string | null; email?: string | null; phone_e164?: string | null; reason?: string | null; source?: string }) {
    const domain = row.domain ? normalizeDomain(row.domain) : null;
    const email = row.email ? row.email.toLowerCase() : null;
    const phone = row.phone_e164 ?? null;
    const existing = this.optOuts.find((o) => (domain && o.domain === domain) || (email && o.email === email) || (phone && o.phone_e164 === phone));
    if (existing) return existing;
    const o: CrmOptOut = { id: randomUUID(), domain, email, phone_e164: phone, reason: row.reason ?? null, source: row.source ?? "manual", created_at: nowIso() };
    this.optOuts.push(o);
    return o;
  }

  async getCalendarConnection(crmUserId: string) { return this.calendars.find((c) => c.crm_user_id === crmUserId) ?? null; }
  async upsertCalendarConnection(row: Partial<CrmCalendarConnection> & { crm_user_id: string }) {
    const existing = this.calendars.find((c) => c.crm_user_id === row.crm_user_id);
    if (existing) {
      Object.assign(existing, row, { updated_at: nowIso() });
      return existing;
    }
    const c: CrmCalendarConnection = {
      id: row.id ?? randomUUID(), crm_user_id: row.crm_user_id, provider: "google", calendar_email: row.calendar_email ?? "",
      calendar_id: row.calendar_id ?? "primary", encrypted_access_token: row.encrypted_access_token ?? "",
      encrypted_refresh_token: row.encrypted_refresh_token ?? "", token_expires_at: row.token_expires_at ?? null,
      business_hours: row.business_hours ?? DEFAULT_BUSINESS_HOURS, created_at: nowIso(), updated_at: nowIso(),
    };
    this.calendars.push(c);
    return c;
  }
  async deleteCalendarConnection(crmUserId: string) {
    this.calendars = this.calendars.filter((c) => c.crm_user_id !== crmUserId);
  }

  async insertMappingBatch(row: Partial<CrmMappingBatch> & { name: string; owner_user_id: string; created_by_user_id: string }) {
    const b: CrmMappingBatch = {
      id: row.id ?? randomUUID(),
      name: row.name,
      owner_user_id: row.owner_user_id,
      created_by_user_id: row.created_by_user_id,
      region: row.region ?? null,
      notes: row.notes ?? null,
      auto_queue_outreach: row.auto_queue_outreach ?? false,
      created_at: row.created_at ?? nowIso(),
      updated_at: nowIso(),
    };
    this.mappingBatches.push(b);
    return b;
  }
  async listMappingBatches(filter: MappingBatchFilter = {}) {
    return this.mappingBatches
      .filter((b) => !filter.ownerUserId || b.owner_user_id === filter.ownerUserId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  async getMappingBatch(id: string) {
    return this.mappingBatches.find((b) => b.id === id) ?? null;
  }
  async insertMappingItems(rows: Array<Partial<CrmMappingItem> & { batch_id: string; owner_user_id: string; raw_input: string }>) {
    const inserted: CrmMappingItem[] = [];
    for (const row of rows) {
      const item: CrmMappingItem = {
        id: row.id ?? randomUUID(),
        batch_id: row.batch_id,
        owner_user_id: row.owner_user_id,
        raw_input: row.raw_input,
        store_name: row.store_name ?? null,
        domain: row.domain ?? null,
        website_url: row.website_url ?? null,
        instagram_handle: row.instagram_handle ?? null,
        notes: row.notes ?? null,
        status: row.status ?? "queued",
        account_id: row.account_id ?? null,
        deal_id: row.deal_id ?? null,
        outreach_id: row.outreach_id ?? null,
        claimed_by: row.claimed_by ?? null,
        claimed_at: row.claimed_at ?? null,
        completed_at: row.completed_at ?? null,
        result_summary: row.result_summary ?? null,
        error_message: row.error_message ?? null,
        created_at: row.created_at ?? nowIso(),
        updated_at: nowIso(),
      };
      this.mappingItems.push(item);
      inserted.push(item);
    }
    return inserted;
  }
  async listMappingItems(filter: MappingItemFilter = {}) {
    const out = this.mappingItems
      .filter((i) => {
        if (filter.batchId && i.batch_id !== filter.batchId) return false;
        if (filter.ownerUserId && i.owner_user_id !== filter.ownerUserId) return false;
        if (filter.status && i.status !== filter.status) return false;
        return true;
      })
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    return typeof filter.limit === "number" ? out.slice(0, filter.limit) : out;
  }
  async getMappingItem(id: string) {
    return this.mappingItems.find((i) => i.id === id) ?? null;
  }
  async claimMappingItem(filter: ClaimMappingItemFilter = {}) {
    const claimedBy = filter.claimedBy?.trim() || "agent";
    let candidate: CrmMappingItem | undefined;
    if (filter.itemId) {
      candidate = this.mappingItems.find((i) => i.id === filter.itemId && i.status === "queued");
    } else {
      candidate = this.mappingItems
        .filter((i) => {
          if (i.status !== "queued") return false;
          if (filter.batchId && i.batch_id !== filter.batchId) return false;
          if (filter.ownerUserId && i.owner_user_id !== filter.ownerUserId) return false;
          return true;
        })
        .sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
    }
    if (!candidate) return null;
    const t = nowIso();
    candidate.status = "processing";
    candidate.claimed_by = claimedBy;
    candidate.claimed_at = t;
    candidate.updated_at = t;
    return candidate;
  }
  async updateMappingItem(id: string, patch: Partial<CrmMappingItem>) {
    const item = this.mappingItems.find((i) => i.id === id);
    if (!item) throw new Error("mapping item not found");
    Object.assign(item, patch, { updated_at: nowIso() });
    return item;
  }

  async listAgentMessages(filter: AgentMessageFilter = {}) {
    const out = this.agentMessages
      .filter((m) => {
        if (filter.agentKeys && filter.agentKeys.length > 0 && !filter.agentKeys.includes(m.agent_key)) return false;
        if (filter.senderType && m.sender_type !== filter.senderType) return false;
        if (filter.statuses && filter.statuses.length > 0 && !filter.statuses.includes(m.status)) return false;
        if (typeof filter.isPinned === "boolean" && m.is_pinned !== filter.isPinned) return false;
        return true;
      })
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    return typeof filter.limit === "number" ? out.slice(0, filter.limit) : out;
  }

  async getAgentMessage(id: string) {
    return this.agentMessages.find((m) => m.id === id) ?? null;
  }

  async insertAgentMessage(
    row: Partial<CrmAgentMessage> & {
      agent_key: AgentChatKey;
      sender_type: AgentMessageSenderType;
      sender_name: string;
      body: string;
    },
  ) {
    const t = row.created_at ?? nowIso();
    const msg: CrmAgentMessage = {
      id: row.id ?? randomUUID(),
      agent_key: row.agent_key,
      sender_type: row.sender_type,
      sender_user_id: row.sender_user_id ?? null,
      sender_name: row.sender_name,
      body: row.body,
      status: row.status ?? "pending",
      is_pinned: row.is_pinned ?? false,
      reply_to_id: row.reply_to_id ?? null,
      created_at: t,
      updated_at: nowIso(),
    };
    this.agentMessages.push(msg);
    return msg;
  }

  async updateAgentMessage(id: string, patch: Partial<CrmAgentMessage>) {
    const msg = this.agentMessages.find((m) => m.id === id);
    if (!msg) throw new Error("agent message not found");
    Object.assign(msg, patch, { updated_at: nowIso() });
    return msg;
  }
}
