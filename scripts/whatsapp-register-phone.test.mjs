/* eslint-env node */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const envStore = new Map();
global.Deno = {
  env: {
    get: (k) => envStore.get(k),
  },
};

const meta = await import("../supabase/functions/_shared/meta-whatsapp.ts");
const { registerPhoneNumber, getPhoneNumberRegistrationStatus, resolveRegisterPin, MetaWhatsappError } = meta;

const realFetch = global.fetch;
function mockFetch(handler) {
  const calls = [];
  global.fetch = async (url, init = {}) => {
    const call = { url: String(url), method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.Authorization };
    calls.push(call);
    const out = handler(call, calls.length);
    return new Response(JSON.stringify(out.json ?? {}), { status: out.status ?? 200, headers: { "Content-Type": "application/json" } });
  };
  return calls;
}

const PENDING = { status: "PENDING", platform_type: "NOT_APPLICABLE", code_verification_status: "VERIFIED" };
const CONNECTED = { status: "CONNECTED", platform_type: "CLOUD_API", code_verification_status: "VERIFIED" };

try {
  // 1. Success: not registered yet -> POST /register with default PIN
  envStore.clear();
  {
    let registered = false;
    const calls = mockFetch((c) => {
      if (c.method === "GET") return { json: registered ? CONNECTED : PENDING };
      registered = true;
      return { json: { success: true } };
    });
    const res = await registerPhoneNumber("123 45", "tok");
    assert.deepEqual(res, { registered: true, alreadyRegistered: false });
    const post = calls.find((c) => c.method === "POST");
    assert.equal(post.url, "https://graph.facebook.com/v22.0/123%2045/register");
    assert.deepEqual(post.body, { messaging_product: "whatsapp", pin: "123456" });
    assert.equal(post.auth, "Bearer tok");
    assert.ok(calls[0].url.includes("fields=status%2Cplatform_type%2Ccode_verification_status"));
  }

  // 2. Custom PIN argument and env PIN
  {
    const calls = mockFetch((c) => (c.method === "GET" ? { json: PENDING } : { json: { success: true } }));
    await registerPhoneNumber("1", "tok", "654321");
    assert.equal(calls.find((c) => c.method === "POST").body.pin, "654321");

    envStore.set("META_WHATSAPP_REGISTER_PIN", "246810");
    const calls2 = mockFetch((c) => (c.method === "GET" ? { json: PENDING } : { json: { success: true } }));
    await registerPhoneNumber("1", "tok");
    assert.equal(calls2.find((c) => c.method === "POST").body.pin, "246810");
    envStore.clear();
  }

  // 3. Invalid PIN rejected before calling /register
  {
    assert.throws(() => resolveRegisterPin("12ab56"), (e) => e instanceof MetaWhatsappError && e.code === "invalid_register_pin");
    assert.throws(() => resolveRegisterPin("12345"), MetaWhatsappError);
    const calls = mockFetch((c) => (c.method === "GET" ? { json: PENDING } : { json: { success: true } }));
    await assert.rejects(() => registerPhoneNumber("1", "tok", "abcdef"), /6 digits/);
    assert.equal(calls.filter((c) => c.method === "POST").length, 0);
  }

  // 4. Idempotent: already CONNECTED on CLOUD_API -> no /register call
  {
    const calls = mockFetch(() => ({ json: CONNECTED }));
    const res = await registerPhoneNumber("1", "tok");
    assert.deepEqual(res, { registered: true, alreadyRegistered: true });
    assert.equal(calls.filter((c) => c.method === "POST").length, 0);
  }

  // 5. Idempotent: Meta error says already registered
  {
    const calls = mockFetch((c) => {
      if (c.method === "GET") return { status: 500, json: { error: { message: "unavailable" } } };
      return { status: 400, json: { error: { message: "(#100) Phone number is already registered", code: 100 } } };
    });
    const res = await registerPhoneNumber("1", "tok");
    assert.deepEqual(res, { registered: true, alreadyRegistered: true });
    assert.equal(calls.filter((c) => c.method === "POST").length, 1);
  }

  // 6. Idempotent: register fails (e.g. PIN mismatch) but status shows CONNECTED
  {
    let gets = 0;
    mockFetch((c) => {
      if (c.method === "GET") {
        gets += 1;
        return gets === 1 ? { json: PENDING } : { json: CONNECTED };
      }
      return { status: 400, json: { error: { message: "(#133005) Two step verification PIN Mismatch", code: 133005 } } };
    });
    const res = await registerPhoneNumber("1", "tok");
    assert.deepEqual(res, { registered: true, alreadyRegistered: true });
  }

  // 7. Real failure propagates Meta error code
  {
    mockFetch((c) => {
      if (c.method === "GET") return { json: PENDING };
      return { status: 400, json: { error: { message: "(#133016) Registration or Deregistration failed", code: 133016 } } };
    });
    await assert.rejects(
      () => registerPhoneNumber("1", "tok"),
      (e) => e instanceof MetaWhatsappError && e.code === "133016",
    );
  }

  // 8. Status helper returns only safe fields
  {
    mockFetch(() => ({ json: { ...CONNECTED, id: "1", display_phone_number: "x" } }));
    const st = await getPhoneNumberRegistrationStatus("1", "tok");
    assert.deepEqual(st, CONNECTED);
  }

  // 9. Wiring in whatsapp-admin
  {
    const src = readFileSync(new URL("../supabase/functions/whatsapp-admin/index.ts", import.meta.url), "utf8");
    assert.match(src, /segments\[0\] === "register-phone"/);
    assert.match(src, /tryRegisterPhoneNumber\(\s*resolved\.phoneNumberId/);
    assert.match(src, /tryRegisterPhoneNumber\(phoneNumberId, accessTokenPlain, "connect"\)/);
    // Auth is enforced globally before routing (same check as /templates/sync)
    const authIdx = src.indexOf("const auth = await verifyProxyRequest(req)");
    const routeIdx = src.indexOf('segments[0] === "register-phone"');
    assert.ok(authIdx > 0 && authIdx < routeIdx);
    // Response never includes the token
    const block = src.slice(routeIdx, src.indexOf('segments[0] === "templates"', routeIdx));
    assert.doesNotMatch(block, /access_token:/);
    assert.match(block, /code_verification_status: meta\.code_verification_status/);
  }

  // 10. Repo keeps the production template body hotfix
  {
    const src = readFileSync(new URL("../supabase/functions/_shared/meta-whatsapp.ts", import.meta.url), "utf8");
    assert.ok(src.includes("Toque no botão abaixo para ver sua peça."));
  }
} finally {
  global.fetch = realFetch;
}

console.log("whatsapp register phone ok");
