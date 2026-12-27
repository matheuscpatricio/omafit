import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import type { TokenVerifier } from "../src/auth.js";
import type { CalendarProvider, CreatedEvent } from "../src/calendar/google.js";
import type { Interval } from "../src/calendar/slots.js";
import { loadConfig, type CrmConfig } from "../src/config.js";
import type { DispatchResult, OutreachDispatcher } from "../src/outreach/dispatcher.js";
import { MemoryRepository } from "../src/repo/memory.js";
import { CrmService } from "../src/service.js";
import type { CrmOutreach, CrmUser } from "../src/types.js";

export class FakeCalendar implements CalendarProvider {
  busy: Interval[] = [];
  events: unknown[] = [];
  async freeBusy() { return this.busy; }
  async createEvent(_t: string, _c: string, event: unknown): Promise<CreatedEvent> {
    this.events.push(event);
    return { eventId: "evt_" + this.events.length, meetUrl: "https://meet.google.com/abc-defg-hij", htmlLink: null };
  }
  async exchangeCode() { return { accessToken: "access", refreshToken: "refresh", expiresIn: 3600, email: "rep@omafit.co" }; }
  async refresh() { return { accessToken: "access2", expiresIn: 3600 }; }
  async revoke() {}
}

export class FakeDispatcher implements OutreachDispatcher {
  configured = true;
  sent: CrmOutreach[] = [];
  async send(item: CrmOutreach): Promise<DispatchResult> {
    if (!this.configured) {
      const { CrmError } = await import("../src/errors.js");
      throw new CrmError(503, "PROVIDER_NOT_CONFIGURED", "not configured");
    }
    this.sent.push(item);
    return { providerMessageId: "msg_" + this.sent.length, provider: "fake" };
  }
}

export const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
export const MCP_KEY = "mcp-test-key-123";

export async function setup() {
  const repo = new MemoryRepository();
  const config: CrmConfig = {
    ...loadConfig(),
    tokenEncryptionKey: TEST_KEY,
    mcpApiKey: MCP_KEY,
    googleClientId: "client-id",
    googleClientSecret: "client-secret",
    portfolioProtectionDays: 90,
  };
  const calendar = new FakeCalendar();
  const dispatcher = new FakeDispatcher();
  const service = new CrmService({ repo, config, calendar, dispatcher });

  const admin = await repo.insertUser({ email: "admin@omafit.co", name: "Sócio", role: "admin", auth_user_id: "auth-admin" });
  const repA = await repo.insertUser({ email: "repa@omafit.co", name: "Rep A", role: "representative", auth_user_id: "auth-repa", region: "Sudeste" });
  const repB = await repo.insertUser({ email: "repb@omafit.co", name: "Rep B", role: "representative", auth_user_id: "auth-repb", region: "Sul" });
  const inactive = await repo.insertUser({ email: "off@omafit.co", name: "Off", role: "representative", auth_user_id: "auth-off", active: false });

  const tokens: Record<string, { authUserId: string; email: string }> = {
    "tok-admin": { authUserId: "auth-admin", email: admin.email },
    "tok-repa": { authUserId: "auth-repa", email: repA.email },
    "tok-repb": { authUserId: "auth-repb", email: repB.email },
    "tok-off": { authUserId: "auth-off", email: inactive.email },
    "tok-shopper": { authUserId: "auth-shopper", email: "shopper@example.com" },
  };
  const verifyToken: TokenVerifier = async (t) => tokens[t] ?? null;

  const server: Server = createServer(createApp({ service, config, verifyToken }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function call(method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
    const res = await fetch(baseUrl + path, {
      method,
      headers: {
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.headers ?? {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      redirect: "manual",
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  }

  return { repo, service, config, calendar, dispatcher, admin, repA, repB, call, close: () => new Promise<void>((r) => server.close(() => r())) };
}

export type Ctx = Awaited<ReturnType<typeof setup>>;
export type { CrmUser };
