import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  Actor, AgentChatKey, AgentMessageSenderType, CrmAccount, CrmAgentMessage, CrmCalendarConnection, CrmDeal,
  CrmInteraction, CrmOptOut, CrmMappingBatch, CrmMappingItem, CrmOutreach, CrmStageHistory, CrmUser,
} from "../types.js";
import type { AccountFilter, AgentMessageFilter, ClaimMappingItemFilter, CrmRepository, DealFilter, MappingBatchFilter, MappingItemFilter } from "./types.js";

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export class SupabaseRepository implements CrmRepository {
  constructor(private readonly db: SupabaseClient) {}

  static fromEnv(url: string, serviceRoleKey: string): SupabaseRepository {
    return new SupabaseRepository(createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }));
  }

  async findUserByAuthId(authUserId: string) {
    return check(await this.db.from("crm_users").select("*").eq("auth_user_id", authUserId).maybeSingle()) as CrmUser | null;
  }
  async findUserByEmail(email: string) {
    return check(await this.db.from("crm_users").select("*").ilike("email", email).maybeSingle()) as CrmUser | null;
  }
  async findUserById(id: string) {
    return check(await this.db.from("crm_users").select("*").eq("id", id).maybeSingle()) as CrmUser | null;
  }
  async listUsers() {
    return (check(await this.db.from("crm_users").select("*").order("created_at")) ?? []) as CrmUser[];
  }
  async insertUser(row: Partial<CrmUser> & { email: string; name: string; role: CrmUser["role"] }) {
    return check(await this.db.from("crm_users").insert({ ...row, email: row.email.toLowerCase() }).select("*").single()) as CrmUser;
  }
  async updateUser(id: string, patch: Partial<CrmUser>) {
    return check(await this.db.from("crm_users").update(patch).eq("id", id).select("*").single()) as CrmUser;
  }

  async listAccounts(filter: AccountFilter = {}) {
    let q = this.db.from("crm_accounts").select("*").order("created_at", { ascending: false });
    if (filter.ownerUserId) q = q.eq("owner_user_id", filter.ownerUserId);
    if (filter.channel) q = q.eq("channel", filter.channel);
    if (filter.region) q = q.eq("region", filter.region);
    if (filter.stateUf) q = q.eq("state_uf", filter.stateUf);
    if (filter.search) {
      const s = filter.search.replace(/[%,()]/g, " ");
      q = q.or(`name.ilike.%${s}%,domain.ilike.%${s}%`);
    }
    return (check(await q) ?? []) as CrmAccount[];
  }
  async getAccount(id: string) {
    return check(await this.db.from("crm_accounts").select("*").eq("id", id).maybeSingle()) as CrmAccount | null;
  }
  async findAccountsByDomainOrCnpj(domain: string | null, cnpj: string | null) {
    const ors: string[] = [];
    if (domain) ors.push(`domain.eq.${domain}`);
    if (cnpj) ors.push(`cnpj.eq.${cnpj}`);
    if (ors.length === 0) return [];
    return (check(await this.db.from("crm_accounts").select("*").or(ors.join(","))) ?? []) as CrmAccount[];
  }
  async insertAccount(row: Partial<CrmAccount> & { name: string; domain: string }) {
    return check(await this.db.from("crm_accounts").insert(row).select("*").single()) as CrmAccount;
  }
  async updateAccount(id: string, patch: Partial<CrmAccount>) {
    return check(await this.db.from("crm_accounts").update(patch).eq("id", id).select("*").single()) as CrmAccount;
  }

  async listDeals(filter: DealFilter = {}) {
    let q = this.db.from("crm_deals").select("*").order("created_at", { ascending: false });
    if (filter.stage) q = q.eq("stage", filter.stage);
    if (filter.accountId) q = q.eq("account_id", filter.accountId);
    const deals = (check(await q) ?? []) as CrmDeal[];
    if (!filter.ownerUserId) return deals;
    const owned = new Set(
      ((check(await this.db.from("crm_accounts").select("id").eq("owner_user_id", filter.ownerUserId)) ?? []) as { id: string }[]).map((a) => a.id),
    );
    return deals.filter((d) => d.owner_user_id === filter.ownerUserId || owned.has(d.account_id));
  }
  async getDeal(id: string) {
    return check(await this.db.from("crm_deals").select("*").eq("id", id).maybeSingle()) as CrmDeal | null;
  }
  async insertDeal(row: Partial<CrmDeal> & { account_id: string }, actor: Actor) {
    return check(await this.db.rpc("crm_insert_deal", { p_row: row, p_actor_type: actor.type, p_actor_user_id: actor.userId })) as CrmDeal;
  }
  async updateDeal(id: string, patch: Partial<CrmDeal>, actor: Actor = { type: "system", userId: null }) {
    return check(await this.db.rpc("crm_update_deal", { p_id: id, p_patch: patch, p_actor_type: actor.type, p_actor_user_id: actor.userId })) as CrmDeal;
  }
  async listStageHistory(dealIds?: string[]) {
    let q = this.db.from("crm_deal_stage_history").select("*").order("entered_at");
    if (dealIds) {
      if (dealIds.length === 0) return [];
      q = q.in("deal_id", dealIds);
    }
    return (check(await q) ?? []) as CrmStageHistory[];
  }

  async listInteractions(filter: { accountId?: string; dealId?: string }) {
    let q = this.db.from("crm_interactions").select("*").order("created_at");
    if (filter.accountId) q = q.eq("account_id", filter.accountId);
    if (filter.dealId) q = q.eq("deal_id", filter.dealId);
    return (check(await q) ?? []) as CrmInteraction[];
  }
  async insertInteraction(row: Partial<CrmInteraction> & { account_id: string; author_type: CrmInteraction["author_type"]; channel: CrmInteraction["channel"]; content: string }) {
    return check(await this.db.from("crm_interactions").insert(row).select("*").single()) as CrmInteraction;
  }

  async listOutreach(status?: string | null) {
    let q = this.db.from("crm_outreach_queue").select("*").order("created_at", { ascending: false });
    if (status) q = q.eq("status", status);
    return (check(await q) ?? []) as CrmOutreach[];
  }
  async getOutreach(id: string) {
    return check(await this.db.from("crm_outreach_queue").select("*").eq("id", id).maybeSingle()) as CrmOutreach | null;
  }
  async insertOutreach(row: Partial<CrmOutreach> & { account_id: string; channel: CrmOutreach["channel"]; recipient: string; message_body: string }) {
    return check(await this.db.from("crm_outreach_queue").insert(row).select("*").single()) as CrmOutreach;
  }
  async updateOutreach(id: string, patch: Partial<CrmOutreach>) {
    return check(await this.db.from("crm_outreach_queue").update(patch).eq("id", id).select("*").single()) as CrmOutreach;
  }

  async listOptOuts() {
    return (check(await this.db.from("crm_opt_outs").select("*")) ?? []) as CrmOptOut[];
  }
  async insertOptOut(row: { domain?: string | null; email?: string | null; phone_e164?: string | null; reason?: string | null; source?: string }) {
    const res = await this.db.from("crm_opt_outs").insert(row).select("*").single();
    if (res.error && /duplicate|unique/i.test(res.error.message)) {
      const all = await this.listOptOuts();
      const found = all.find((o) =>
        (row.domain && o.domain?.toLowerCase() === row.domain.toLowerCase()) ||
        (row.email && o.email?.toLowerCase() === row.email.toLowerCase()) ||
        (row.phone_e164 && o.phone_e164 === row.phone_e164));
      if (found) return found;
    }
    return check(res) as CrmOptOut;
  }

  async getCalendarConnection(crmUserId: string) {
    return check(await this.db.from("crm_calendar_connections").select("*").eq("crm_user_id", crmUserId).maybeSingle()) as CrmCalendarConnection | null;
  }
  async upsertCalendarConnection(row: Partial<CrmCalendarConnection> & { crm_user_id: string }) {
    return check(await this.db.from("crm_calendar_connections").upsert(row, { onConflict: "crm_user_id" }).select("*").single()) as CrmCalendarConnection;
  }
  async deleteCalendarConnection(crmUserId: string) {
    check(await this.db.from("crm_calendar_connections").delete().eq("crm_user_id", crmUserId));
  }

  async insertMappingBatch(row: Partial<CrmMappingBatch> & { name: string; owner_user_id: string; created_by_user_id: string }) {
    return check(await this.db.from("crm_mapping_batches").insert(row).select("*").single()) as CrmMappingBatch;
  }
  async listMappingBatches(filter: MappingBatchFilter = {}) {
    let q = this.db.from("crm_mapping_batches").select("*").order("created_at", { ascending: false });
    if (filter.ownerUserId) q = q.eq("owner_user_id", filter.ownerUserId);
    return (check(await q) ?? []) as CrmMappingBatch[];
  }
  async getMappingBatch(id: string) {
    return check(await this.db.from("crm_mapping_batches").select("*").eq("id", id).maybeSingle()) as CrmMappingBatch | null;
  }
  async insertMappingItems(rows: Array<Partial<CrmMappingItem> & { batch_id: string; owner_user_id: string; raw_input: string }>) {
    if (rows.length === 0) return [];
    return (check(await this.db.from("crm_mapping_items").insert(rows).select("*")) ?? []) as CrmMappingItem[];
  }
  async listMappingItems(filter: MappingItemFilter = {}) {
    let q = this.db.from("crm_mapping_items").select("*").order("created_at", { ascending: true });
    if (filter.batchId) q = q.eq("batch_id", filter.batchId);
    if (filter.ownerUserId) q = q.eq("owner_user_id", filter.ownerUserId);
    if (filter.status) q = q.eq("status", filter.status);
    if (typeof filter.limit === "number") q = q.limit(filter.limit);
    return (check(await q) ?? []) as CrmMappingItem[];
  }
  async getMappingItem(id: string) {
    return check(await this.db.from("crm_mapping_items").select("*").eq("id", id).maybeSingle()) as CrmMappingItem | null;
  }
  async claimMappingItem(filter: ClaimMappingItemFilter = {}) {
    const row = check(await this.db.rpc("crm_claim_mapping_item", {
      p_item_id: filter.itemId ?? null,
      p_batch_id: filter.batchId ?? null,
      p_owner_user_id: filter.ownerUserId ?? null,
      p_claimed_by: filter.claimedBy ?? "agent",
    }));
    return (row ?? null) as CrmMappingItem | null;
  }
  async updateMappingItem(id: string, patch: Partial<CrmMappingItem>) {
    return check(await this.db.from("crm_mapping_items").update(patch).eq("id", id).select("*").single()) as CrmMappingItem;
  }

  async listAgentMessages(filter: AgentMessageFilter = {}) {
    let q = this.db.from("crm_agent_messages").select("*").order("created_at", { ascending: true });
    if (filter.agentKeys && filter.agentKeys.length > 0) q = q.in("agent_key", filter.agentKeys);
    if (filter.senderType) q = q.eq("sender_type", filter.senderType);
    if (filter.statuses && filter.statuses.length > 0) q = q.in("status", filter.statuses);
    if (typeof filter.isPinned === "boolean") q = q.eq("is_pinned", filter.isPinned);
    if (typeof filter.limit === "number") q = q.limit(filter.limit);
    return (check(await q) ?? []) as CrmAgentMessage[];
  }

  async getAgentMessage(id: string) {
    return check(await this.db.from("crm_agent_messages").select("*").eq("id", id).maybeSingle()) as CrmAgentMessage | null;
  }

  async insertAgentMessage(
    row: Partial<CrmAgentMessage> & {
      agent_key: AgentChatKey;
      sender_type: AgentMessageSenderType;
      sender_name: string;
      body: string;
    },
  ) {
    return check(await this.db.from("crm_agent_messages").insert(row).select("*").single()) as CrmAgentMessage;
  }

  async updateAgentMessage(id: string, patch: Partial<CrmAgentMessage>) {
    return check(await this.db.from("crm_agent_messages").update(patch).eq("id", id).select("*").single()) as CrmAgentMessage;
  }
}
