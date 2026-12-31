/* eslint-env node */
/* global globalThis */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Loads the real footwear handler with a simulated store and configurable settings.
export function loadFootwearHandler(env = {}, entryRoot = root) {
  let handler;
  const cache = new Map();
  const mockEnv = {
    OPENAI_API_KEY: "local-test-key",
    SUPABASE_URL: "https://footwear-test.invalid",
    SUPABASE_SERVICE_ROLE_KEY: "local-test-service-key",
    ...env,
  };
  const deno = {
    env: { get: (name) => mockEnv[name] },
    serve: (fn) => { handler = fn; },
  };
  const supabase = {
    createClient: () => {
      const query = {
        select: () => query,
        eq: () => query,
        or: () => query,
        limit: () => query,
        maybeSingle: async () => ({
          data: { status: "active", shop_domain: "arrascaneta-2.myshopify.com", domain: "arrascaneta-2.myshopify.com" },
          error: null,
        }),
      };
      return { from: () => query };
    },
  };

  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const compiled = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
      fileName: file,
    }).outputText;
    const require = (spec) => {
      if (spec === "jsr:@supabase/functions-js/edge-runtime.d.ts") return {};
      if (spec.startsWith("jsr:@supabase/supabase-js")) return supabase;
      if (spec.startsWith(".")) return load(path.resolve(path.dirname(file), spec));
      throw new Error("Unexpected module in footwear harness: " + spec);
    };
    new Function("require", "module", "exports", "Deno", compiled)(require, module, module.exports, deno);
    return module.exports;
  }

  const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, "Deno");
  // The synchronous module load reads the API key at startup.
  Object.defineProperty(globalThis, "Deno", { value: deno, configurable: true, writable: true });
  try {
    load(path.join(entryRoot, "supabase/functions/validate-footwear-chat/index.ts"));
  } finally {
    if (previousDescriptor) Object.defineProperty(globalThis, "Deno", previousDescriptor);
    else delete globalThis.Deno;
  }
  if (!handler) throw new Error("Footwear handler was not registered");

  return {
    env: mockEnv,
    async invoke(body) {
      // Activate this handler's environment for the duration of each request.
      const previous = Object.getOwnPropertyDescriptor(globalThis, "Deno");
      Object.defineProperty(globalThis, "Deno", { value: deno, configurable: true, writable: true });
      try {
        const response = await handler(new Request("http://localhost/validate-footwear-chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }));
        return { status: response.status, body: await response.json() };
      } finally {
        if (previous) Object.defineProperty(globalThis, "Deno", previous);
        else delete globalThis.Deno;
      }
    },
  };
}
