import crypto from "crypto";
import { createCookieSessionStorage, redirect } from "react-router";

const PARTNERS_PASSWORD = String(process.env.PARTNERS_DASHBOARD_SECRET || "").trim();
const PARTNERS_COOKIE_SECRET = String(process.env.PARTNERS_COOKIE_SECRET || "").trim();

const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const FAILURE_LIMIT = 8;
const failures = new Map();

function secretsMatch(provided, expected) {
  const a = crypto.createHash("sha256").update(String(provided ?? ""), "utf8").digest();
  const b = crypto.createHash("sha256").update(String(expected ?? ""), "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

const { getSession, commitSession, destroySession } = createCookieSessionStorage({
  cookie: {
    name: "__omafit_partners",
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 7,
    path: "/",
    sameSite: "lax",
    secrets: [PARTNERS_COOKIE_SECRET || crypto.randomBytes(32).toString("hex")],
    secure: process.env.NODE_ENV === "production",
  },
});

export function isPartnersAuthConfigured() {
  return Boolean(PARTNERS_PASSWORD && PARTNERS_COOKIE_SECRET);
}

export function safePartnersRedirect(value) {
  const raw = String(value || "").trim();
  if (raw === "/partners") return raw;
  if (!raw.startsWith("/partners/")) return "/partners";
  if (raw.startsWith("//") || raw.includes("\\") || raw.includes("://") || raw.includes("\n")) {
    return "/partners";
  }
  if (raw.startsWith("/partners/login")) return "/partners";
  return raw;
}

export function partnersClientIp(request) {
  return String(request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
}

export function partnersLoginBlocked(ip, now = Date.now()) {
  const stamps = (failures.get(ip) || []).filter((stamp) => now - stamp < FAILURE_WINDOW_MS);
  failures.set(ip, stamps);
  return stamps.length >= FAILURE_LIMIT;
}

export function registerPartnersFailure(ip, now = Date.now()) {
  const stamps = (failures.get(ip) || []).filter((stamp) => now - stamp < FAILURE_WINDOW_MS);
  stamps.push(now);
  failures.set(ip, stamps);
}

export function resetPartnersFailuresForTests() {
  failures.clear();
}

export async function getPartnersSession(request) {
  return getSession(request.headers.get("Cookie"));
}

export async function requirePartnersAuth(request) {
  if (!isPartnersAuthConfigured()) {
    throw new Response("Partners dashboard not configured", { status: 503 });
  }

  const session = await getPartnersSession(request);
  if (session.get("authenticated") !== true) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/partners/login")) {
      const redirectTo = safePartnersRedirect(url.pathname);
      throw redirect(`/partners/login?redirectTo=${encodeURIComponent(redirectTo)}`);
    }
  }
  return session;
}

export async function verifyPartnersPassword(password) {
  if (!PARTNERS_PASSWORD || !PARTNERS_COOKIE_SECRET) return false;
  return secretsMatch(String(password || ""), PARTNERS_PASSWORD);
}

export async function createPartnersAuthSession() {
  const session = await getSession();
  session.set("authenticated", true);
  return session;
}

export { commitSession, destroySession, getSession };
