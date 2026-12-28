/* eslint-env node */
import assert from "node:assert/strict";
import http from "node:http";
import { createApp, resolveTrustProxy } from "../server.mjs";

// 1. resolveTrustProxy defaults and overrides
assert.equal(resolveTrustProxy(undefined), 1);
assert.equal(resolveTrustProxy(""), 1);
assert.equal(resolveTrustProxy("false"), false);
assert.equal(resolveTrustProxy("0"), false);
assert.equal(resolveTrustProxy("true"), true);
assert.equal(resolveTrustProxy("2"), 2);
assert.equal(resolveTrustProxy("loopback"), "loopback");

// 2. Minimal React Router v7 single-fetch build with a UI route action
function createTestBuild(onAction) {
  return {
    routes: {
      root: {
        id: "root",
        parentId: undefined,
        path: "",
        index: false,
        caseSensitive: false,
        module: {
          default: () => null,
        },
      },
      "routes/app.try-on-marketing": {
        id: "routes/app.try-on-marketing",
        parentId: "root",
        path: "app/try-on-marketing",
        index: false,
        caseSensitive: false,
        module: {
          default: () => null,
          action: async ({ request }) => {
            const form = await request.formData();
            const payload = {
              url: request.url,
              intent: String(form.get("intent") || ""),
              channel: String(form.get("channel") || ""),
            };
            onAction(payload);
            return { ok: true, ...payload };
          },
        },
      },
    },
    assets: {
      version: "test",
      entry: { module: "/entry.js", imports: [] },
      routes: {
        root: { id: "root", path: "", module: "/root.js", imports: [], hasAction: false, hasLoader: false, hasClientAction: false, hasClientLoader: false, hasErrorBoundary: false },
        "routes/app.try-on-marketing": {
          id: "routes/app.try-on-marketing",
          parentId: "root",
          path: "app/try-on-marketing",
          module: "/marketing.js",
          imports: [],
          hasAction: true,
          hasLoader: false,
          hasClientAction: false,
          hasClientLoader: false,
          hasErrorBoundary: false,
        },
      },
      url: "/manifest.js",
    },
    assetsBuildDirectory: "",
    basename: "/",
    entry: {
      module: {
        default: () => new Response("ok"),
      },
    },
    future: {},
    isSpaMode: false,
    ssr: true,
    prerender: [],
    routeDiscovery: { mode: "initial", manifestPath: "/__manifest" },
    publicPath: "/",
    allowedActionOrigins: false,
  };
}

function postRaw(port, { path, headers, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method: "POST",
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await fn(port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const formBody = new URLSearchParams({
  intent: "send_manual",
  channel: "whatsapp",
  deliveryMode: "meta",
}).toString();

// 3. With trustProxy enabled (default): proxied HTTPS single-fetch action succeeds
{
  let received = null;
  const app = createApp({
    build: createTestBuild((p) => {
      received = p;
    }),
    mode: "production",
    enableLogging: false,
  });

  await withServer(app, async (port) => {
    const res = await postRaw(port, {
      path: "/app/try-on-marketing.data?tab=whatsapp",
      headers: {
        host: "app.example.com",
        origin: "https://app.example.com",
        "x-forwarded-proto": "https",
        "content-type": "application/x-www-form-urlencoded",
        "content-length": String(Buffer.byteLength(formBody)),
      },
      body: formBody,
    });

    assert.equal(res.status, 200, `Expected 200 for same-origin proxied HTTPS action, got ${res.status}: ${res.body}`);
    assert.ok(received, "Expected route action to execute");
    assert.equal(received.url, "https://app.example.com/app/try-on-marketing?tab=whatsapp");
    assert.equal(received.intent, "send_manual");
    assert.equal(received.channel, "whatsapp");

    // Cross-origin request must still be rejected by React Router CSRF check
    const csrfRes = await postRaw(port, {
      path: "/app/try-on-marketing.data?tab=whatsapp",
      headers: {
        host: "app.example.com",
        origin: "https://evil.example",
        "x-forwarded-proto": "https",
        "content-type": "application/x-www-form-urlencoded",
        "content-length": String(Buffer.byteLength(formBody)),
      },
      body: formBody,
    });
    assert.equal(csrfRes.status, 400, `Expected 400 for cross-origin action, got ${csrfRes.status}`);
  });
}

// 4. Regression check: with trustProxy disabled, proxied HTTPS action reproduces the 400 Bad Request
{
  let called = false;
  const app = createApp({
    build: createTestBuild(() => {
      called = true;
    }),
    mode: "production",
    trustProxy: false,
    enableLogging: false,
  });

  await withServer(app, async (port) => {
    const res = await postRaw(port, {
      path: "/app/try-on-marketing.data?tab=whatsapp",
      headers: {
        host: "app.example.com",
        origin: "https://app.example.com",
        "x-forwarded-proto": "https",
        "content-type": "application/x-www-form-urlencoded",
        "content-length": String(Buffer.byteLength(formBody)),
      },
      body: formBody,
    });
    assert.equal(res.status, 400);
    assert.equal(called, false);
  });
}

console.log("server trust proxy & single-fetch CSRF ok");
