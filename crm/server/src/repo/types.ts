import type {
  Actor, AgentChatKey, AgentMessageSenderType, AgentMessageStatus, CrmAccount, CrmAgentMessage,
  CrmCalendarConnection, CrmDeal, CrmInteraction, CrmOptOut,
  CrmMappingBatch, CrmMappingItem, CrmOutreach, CrmStageHistory, CrmUser, MappingItemStatus,
} from "../types.js";

export interface AccountFilter {
  ownerUserId?: string | null;
  channel?: string | null;
  region?: string | null;
  stateUf?: string | null;
  search?: string | null;
}

export interface MappingBatchFilter {
  ownerUserId?: string | null;
}

export interface MappingItemFilter {
  batchId?: string | null;
  ownerUserId?: string | null;
  status?: MappingItemStatus | null;
  limit?: number;
}

export interface ClaimMappingItemFilter {
  itemId?: string | null;
  batchId?: string | null;
  ownerUserId?: string | null;
  claimedBy?: string | null;
}

export interface DealFilter {
  ownerUserId?: string | null;
  stage?: string | null;
  accountId?: string | null;
}

export interface AgentMessageFilter {
  agentKeys?: AgentChatKey[] | null;
  senderType?: AgentMessageSenderType | null;
  statuses?: AgentMessageStatus[] | null;
  isPinned?: boolean | null;
  limit?: number;
}

export interface CrmRepository {
  // users
  findUserByAuthId(authUserId: string): Promise<CrmUser | null>;
  findUserByEmail(email: string): Promise<CrmUser | null>;
  findUserById(id: string): Promise<CrmUser | null>;
  listUsers(): Promise<CrmUser[]>;
  insertUser(row: Partial<CrmUser> & { email: string; name: string; role: CrmUser["role"] }): Promise<CrmUser>;
  updateUser(id: string, patch: Partial<CrmUser>): Promise<CrmUser>;

  // accounts
  listAccounts(filter?: AccountFilter): Promise<CrmAccount[]>;
  getAccount(id: string): Promise<CrmAccount | null>;
  findAccountsByDomainOrCnpj(domain: string | null, cnpj: string | null): Promise<CrmAccount[]>;
  insertAccount(row: Partial<CrmAccount> & { name: string; domain: string }): Promise<CrmAccount>;
  updateAccount(id: string, patch: Partial<CrmAccount>): Promise<CrmAccount>;

  // deals
  listDeals(filter?: DealFilter): Promise<CrmDeal[]>;
  getDeal(id: string): Promise<CrmDeal | null>;
  insertDeal(row: Partial<CrmDeal> & { account_id: string }, actor: Actor): Promise<CrmDeal>;
  updateDeal(id: string, patch: Partial<CrmDeal>, actor?: Actor): Promise<CrmDeal>;
  listStageHistory(dealIds?: string[]): Promise<CrmStageHistory[]>;

  // interactions
  listInteractions(filter: { accountId?: string; dealId?: string }): Promise<CrmInteraction[]>;
  insertInteraction(row: Partial<CrmInteraction> & { account_id: string; author_type: CrmInteraction["author_type"]; channel: CrmInteraction["channel"]; content: string }): Promise<CrmInteraction>;

  // outreach
  listOutreach(status?: string | null): Promise<CrmOutreach[]>;
  getOutreach(id: string): Promise<CrmOutreach | null>;
  insertOutreach(row: Partial<CrmOutreach> & { account_id: string; channel: CrmOutreach["channel"]; recipient: string; message_body: string }): Promise<CrmOutreach>;
  updateOutreach(id: string, patch: Partial<CrmOutreach>): Promise<CrmOutreach>;

  // opt-outs
  listOptOuts(): Promise<CrmOptOut[]>;
  insertOptOut(row: { domain?: string | null; email?: string | null; phone_e164?: string | null; reason?: string | null; source?: string }): Promise<CrmOptOut>;

  // calendar
  getCalendarConnection(crmUserId: string): Promise<CrmCalendarConnection | null>;
  upsertCalendarConnection(row: Partial<CrmCalendarConnection> & { crm_user_id: string }): Promise<CrmCalendarConnection>;
  deleteCalendarConnection(crmUserId: string): Promise<void>;

  // mapping queue
  insertMappingBatch(row: Partial<CrmMappingBatch> & { name: string; owner_user_id: string; created_by_user_id: string }): Promise<CrmMappingBatch>;
  listMappingBatches(filter?: MappingBatchFilter): Promise<CrmMappingBatch[]>;
  getMappingBatch(id: string): Promise<CrmMappingBatch | null>;
  insertMappingItems(rows: Array<Partial<CrmMappingItem> & { batch_id: string; owner_user_id: string; raw_input: string }>): Promise<CrmMappingItem[]>;
  listMappingItems(filter?: MappingItemFilter): Promise<CrmMappingItem[]>;
  getMappingItem(id: string): Promise<CrmMappingItem | null>;
  claimMappingItem(filter?: ClaimMappingItemFilter): Promise<CrmMappingItem | null>;
  updateMappingItem(id: string, patch: Partial<CrmMappingItem>): Promise<CrmMappingItem>;

  // partner-to-agent chat
  listAgentMessages(filter?: AgentMessageFilter): Promise<CrmAgentMessage[]>;
  getAgentMessage(id: string): Promise<CrmAgentMessage | null>;
  insertAgentMessage(
    row: Partial<CrmAgentMessage> & {
      agent_key: AgentChatKey;
      sender_type: AgentMessageSenderType;
      sender_name: string;
      body: string;
    },
  ): Promise<CrmAgentMessage>;
  updateAgentMessage(id: string, patch: Partial<CrmAgentMessage>): Promise<CrmAgentMessage>;
}
