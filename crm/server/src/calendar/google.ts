import { decryptToken, encryptToken } from "../crypto.js";
import { CrmError } from "../errors.js";
import type { CrmRepository } from "../repo/types.js";
import type { CrmCalendarConnection } from "../types.js";
import type { Interval } from "./slots.js";

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.freebusy",
  "https://www.googleapis.com/auth/calendar.events",
];

export interface GoogleOAuthConfig {
  clientId: string | null;
  clientSecret: string | null;
  redirectUri: string;
}

export interface CreatedEvent { eventId: string; meetUrl: string | null; htmlLink: string | null }

export interface CalendarProvider {
  freeBusy(accessToken: string, calendarId: string, timeMin: Date, timeMax: Date): Promise<Interval[]>;
  createEvent(accessToken: string, calendarId: string, event: {
    summary: string; description?: string; start: string; end: string; attendees: string[]; timeZone: string;
  }): Promise<CreatedEvent>;
  exchangeCode(code: string, cfg: GoogleOAuthConfig): Promise<{ accessToken: string; refreshToken: string | null; expiresIn: number; email: string | null }>;
  refresh(refreshToken: string, cfg: GoogleOAuthConfig): Promise<{ accessToken: string; expiresIn: number }>;
  revoke(token: string): Promise<void>;
}

export function buildGoogleAuthUrl(cfg: GoogleOAuthConfig, state: string): string {
  if (!cfg.clientId) throw new CrmError(503, "CALENDAR_NOT_CONFIGURED", "Google OAuth client is not configured");
  const p = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

function decodeJwtEmail(idToken: string | undefined): string | null {
  if (!idToken) return null;
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: string };
    return json.email ?? null;
  } catch {
    return null;
  }
}

export class GoogleCalendarProvider implements CalendarProvider {
  async exchangeCode(code: string, cfg: GoogleOAuthConfig) {
    if (!cfg.clientId || !cfg.clientSecret) throw new CrmError(503, "CALENDAR_NOT_CONFIGURED", "Google OAuth client is not configured");
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri, grant_type: "authorization_code",
      }),
    });
    const json = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string; error?: string };
    if (!res.ok || !json.access_token) throw new CrmError(400, "OAUTH_EXCHANGE_FAILED", "Google authorization code exchange failed");
    return { accessToken: json.access_token, refreshToken: json.refresh_token ?? null, expiresIn: json.expires_in ?? 3600, email: decodeJwtEmail(json.id_token) };
  }

  async refresh(refreshToken: string, cfg: GoogleOAuthConfig) {
    if (!cfg.clientId || !cfg.clientSecret) throw new CrmError(503, "CALENDAR_NOT_CONFIGURED", "Google OAuth client is not configured");
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ refresh_token: refreshToken, client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "refresh_token" }),
    });
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!res.ok || !json.access_token) throw new CrmError(401, "CALENDAR_REAUTH_REQUIRED", "Google Calendar connection expired; reconnect it");
    return { accessToken: json.access_token, expiresIn: json.expires_in ?? 3600 };
  }

  async freeBusy(accessToken: string, calendarId: string, timeMin: Date, timeMax: Date): Promise<Interval[]> {
    const res = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), items: [{ id: calendarId }] }),
    });
    if (!res.ok) throw new CrmError(502, "CALENDAR_PROVIDER_ERROR", "Google freeBusy request failed");
    const json = (await res.json()) as { calendars?: Record<string, { busy?: Interval[] }> };
    return json.calendars?.[calendarId]?.busy ?? [];
  }

  async createEvent(accessToken: string, calendarId: string, event: {
    summary: string; description?: string; start: string; end: string; attendees: string[]; timeZone: string;
  }): Promise<CreatedEvent> {
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?conferenceDataVersion=1&sendUpdates=all`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
        body: JSON.stringify({
          summary: event.summary,
          description: event.description,
          start: { dateTime: event.start, timeZone: event.timeZone },
          end: { dateTime: event.end, timeZone: event.timeZone },
          attendees: event.attendees.map((email) => ({ email })),
          conferenceData: { createRequest: { requestId: `omafit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, conferenceSolutionKey: { type: "hangoutsMeet" } } },
        }),
      },
    );
    if (!res.ok) throw new CrmError(502, "CALENDAR_PROVIDER_ERROR", "Google event creation failed");
    const json = (await res.json()) as { id: string; hangoutLink?: string; htmlLink?: string; conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] } };
    const meet = json.hangoutLink ?? json.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri ?? null;
    return { eventId: json.id, meetUrl: meet, htmlLink: json.htmlLink ?? null };
  }

  async revoke(token: string): Promise<void> {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => undefined);
  }
}

/** Returns a valid access token for a connection, refreshing and re-encrypting when expired. */
export async function getValidAccessToken(
  conn: CrmCalendarConnection,
  repo: CrmRepository,
  provider: CalendarProvider,
  cfg: GoogleOAuthConfig,
  encryptionKey: string,
  now: Date = new Date(),
): Promise<string> {
  const expires = conn.token_expires_at ? new Date(conn.token_expires_at).getTime() : 0;
  if (expires - 60_000 > now.getTime()) return decryptToken(conn.encrypted_access_token, encryptionKey);
  const refreshToken = decryptToken(conn.encrypted_refresh_token, encryptionKey);
  const refreshed = await provider.refresh(refreshToken, cfg);
  await repo.upsertCalendarConnection({
    crm_user_id: conn.crm_user_id,
    encrypted_access_token: encryptToken(refreshed.accessToken, encryptionKey),
    token_expires_at: new Date(now.getTime() + refreshed.expiresIn * 1000).toISOString(),
  });
  return refreshed.accessToken;
}
