import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { forbidden, unauthorized } from "./errors.js";
import type { CrmRepository } from "./repo/types.js";
import type { CrmUser } from "./types.js";

export interface AuthIdentity {
  authUserId: string;
  email: string | null;
}

export type TokenVerifier = (token: string) => Promise<AuthIdentity | null>;

export function supabaseTokenVerifier(url: string, key: string): TokenVerifier {
  const client: SupabaseClient = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return async (token: string) => {
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) return null;
    return { authUserId: data.user.id, email: data.user.email ?? null };
  };
}

export function extractBearer(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m?.[1]?.trim() || null;
}

/**
 * Verifies the Supabase JWT and resolves the active crm_users row.
 * Invited users (crm_users row created by an admin with the same e-mail, no auth_user_id yet)
 * are linked on first login.
 */
export async function authenticateCrmUser(
  authorization: string | undefined,
  verify: TokenVerifier,
  repo: CrmRepository,
): Promise<CrmUser> {
  const token = extractBearer(authorization);
  if (!token) throw unauthorized("Missing bearer token");
  const identity = await verify(token);
  if (!identity) throw unauthorized("Invalid or expired token");
  let user = await repo.findUserByAuthId(identity.authUserId);
  if (!user && identity.email) {
    const invited = await repo.findUserByEmail(identity.email);
    if (invited && !invited.auth_user_id) {
      user = await repo.updateUser(invited.id, { auth_user_id: identity.authUserId });
    }
  }
  if (!user) throw forbidden("User is not a CRM member");
  if (!user.active) throw forbidden("CRM user is inactive");
  return user;
}

export function isAdmin(user: CrmUser): boolean {
  return user.role === "admin";
}

export function requireAdmin(user: CrmUser): void {
  if (!isAdmin(user)) throw forbidden("Admin role required");
}
