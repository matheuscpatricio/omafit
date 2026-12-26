import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export interface MeasureTokenPayload {
  jti: string;
  shopperId: string;
  clientId: string;
  exp: number;
  storeDomain?: string;
  garmentCategory?: string;
}

export interface MeasureTokenStore {
  hasConsumed(jti: string, nowMs?: number): boolean;
  markConsumed(jti: string, expMs: number, nowMs?: number): void;
}

export class InMemoryMeasureTokenStore implements MeasureTokenStore {
  private readonly consumed = new Map<string, number>();

  hasConsumed(jti: string, nowMs = Date.now()): boolean {
    this.prune(nowMs);
    return this.consumed.has(jti);
  }

  markConsumed(jti: string, expMs: number, nowMs = Date.now()): void {
    this.prune(nowMs);
    this.consumed.set(jti, expMs);
  }

  private prune(now: number): void {
    for (const [key, exp] of this.consumed.entries()) {
      if (exp <= now) {
        this.consumed.delete(key);
      }
    }
  }
}

export const DEFAULT_MEASURE_TOKEN_TTL_SECONDS = 600; // 10 minutes

function signSegment(payloadB64: string, secret: string): string {
  return createHmac("sha256", secret).update(payloadB64, "utf8").digest("base64url");
}

export function createMeasureToken(
  input: {
    shopperId: string;
    clientId: string;
    storeDomain?: string;
    garmentCategory?: string;
    ttlSeconds?: number;
  },
  secret: string,
  nowMs = Date.now(),
): { token: string; expiresAt: string; jti: string } {
  const ttl = input.ttlSeconds ?? DEFAULT_MEASURE_TOKEN_TTL_SECONDS;
  const exp = nowMs + ttl * 1000;
  const jti = randomUUID();
  const payload: MeasureTokenPayload = {
    jti,
    shopperId: input.shopperId,
    clientId: input.clientId,
    exp,
    ...(input.storeDomain ? { storeDomain: input.storeDomain } : {}),
    ...(input.garmentCategory ? { garmentCategory: input.garmentCategory } : {}),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signSegment(payloadB64, secret);
  return {
    token: `${payloadB64}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
    jti,
  };
}

export function verifyMeasureToken(
  token: string,
  secret: string,
  tokenStore: MeasureTokenStore,
  nowMs = Date.now(),
): { ok: true; payload: MeasureTokenPayload } | { ok: false; reason: string } {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, reason: "invalid_format" };
  }
  const [payloadB64, providedSig] = parts;
  const expectedSig = signSegment(payloadB64, secret);
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "invalid_signature" };
  }

  let payload: MeasureTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as MeasureTokenPayload;
  } catch {
    return { ok: false, reason: "invalid_payload" };
  }

  if (!payload.jti || !payload.shopperId || !payload.clientId || typeof payload.exp !== "number") {
    return { ok: false, reason: "incomplete_payload" };
  }
  if (payload.exp <= nowMs) {
    return { ok: false, reason: "expired" };
  }
  if (tokenStore.hasConsumed(payload.jti, nowMs)) {
    return { ok: false, reason: "already_used" };
  }

  return { ok: true, payload };
}

export function consumeMeasureToken(
  token: string,
  secret: string,
  tokenStore: MeasureTokenStore,
  nowMs = Date.now(),
): { ok: true; payload: MeasureTokenPayload } | { ok: false; reason: string } {
  const check = verifyMeasureToken(token, secret, tokenStore, nowMs);
  if (!check.ok) {
    return check;
  }
  tokenStore.markConsumed(check.payload.jti, check.payload.exp, nowMs);
  return check;
}
