import type {
  Actor, CrmAccount, CrmCalendarConnection, CrmDeal, CrmInteraction, CrmOptOut,
  CrmOutreach, CrmStageHistory, CrmUser,
} from "../types.js";

export interface AccountFilter {
  ownerUserId?: string | null;
  channel?: string | null;
  region?: string | null;
  stateUf?: string | null;
  search?: string | null;
}

export interface DealFilter {
  ownerUserId?: string | null;
  stage?: string | null;
  accountId?: string | null;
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
}
