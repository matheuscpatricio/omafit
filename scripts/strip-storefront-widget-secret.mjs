/* eslint-env node */
/**
 * Tira o segredo HMAC do bundle da vitrine e aponta a API para
 * window.__OMAFIT_WIDGET_API_BASE__ (a App Proxy /apps/omafit).
 * Não imprime o valor removido.
 */
import fs from "node:fs";
import path from "node:path";

const REPLACEMENT =
  'function Io(){const p=typeof window<"u"&&window.__OMAFIT_WIDGET_API_BASE__?String(window.__OMAFIT_WIDGET_API_BASE__).trim().replace(/\\/$/,""):"";const e=(p||"https://omafit-production.up.railway.app").trim().replace(/\\/$/,"");const t=p?"proxy":"";return{baseUrl:e,secret:t,isReady:!!(e&&p)}}';

const PATTERN =
  /function Io\(\)\{const e="https:\/\/omafit-production\.up\.railway\.app"\.trim\(\)\.replace\(\/\\\/\$\/,""\),t="[^"]*"\.trim\(\);return\{baseUrl:e,secret:t,isReady:!!\(e&&t\)\}\}/g;

export function stripStorefrontWidgetSecret(source) {
  PATTERN.lastIndex = 0;
  return String(source || "").replace(PATTERN, REPLACEMENT);
}

export function bundleStillHasBakedSecret(source) {
  PATTERN.lastIndex = 0;
  return PATTERN.test(String(source || ""));
}

function main() {
  const assetDir = path.resolve(process.argv[2] || path.join(path.dirname(new URL(import.meta.url).pathname), "../extensions/omafit-theme/assets"));
  let changed = 0;
  for (const name of fs.readdirSync(assetDir)) {
    if (!name.startsWith("omafit-storefront") || !name.endsWith(".js")) continue;
    const file = path.join(assetDir, name);
    const before = fs.readFileSync(file, "utf8");
    const after = stripStorefrontWidgetSecret(before);
    if (after !== before) {
      fs.writeFileSync(file, after);
      changed += 1;
      console.log("[strip-storefront-widget-secret] atualizado", name);
    }
    if (bundleStillHasBakedSecret(fs.readFileSync(file, "utf8"))) {
      console.error("[strip-storefront-widget-secret] o bundle ainda tem segredo embutido:", name);
      process.exit(1);
    }
  }
  if (!changed) console.log("[strip-storefront-widget-secret] nada a remover");
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirect) main();
