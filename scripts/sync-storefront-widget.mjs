/* eslint-env node */
/**
 * Reconstrói a cópia da vitrine a partir de storefront-widget/ neste repositório.
 * Não clona e não altera omafit-widget.
 *
 * Uso:
 *   VITE_OMAFIT_APP_URL=https://omafit-production.up.railway.app \
 *   VITE_OMAFIT_WIDGET_HMAC_SECRET='o mesmo valor já usado no bundle publicado' \
 *   npm run sync:storefront-widget
 *
 * Saída: extensions/omafit-theme/assets/omafit-storefront*.js|css
 *        scripts/storefront-widget.manifest.json
 *
 * O PR que tira o segredo HMAC do bundle também edita este script. No rebase,
 * mantenha a compilação desta pasta e o passo que remove o segredo.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripStorefrontWidgetSecret, bundleStillHasBakedSecret } from "./strip-storefront-widget-secret.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const storefrontRoot = path.join(repoRoot, "storefront-widget");
const assetDir = path.join(repoRoot, "extensions", "omafit-theme", "assets");
const outDir = path.join(os.tmpdir(), "omafit-storefront-dist");
const vendoredFromCommit = "6b8f690a8af0eb7376560d97b8819e1b8693535c";

function run(cmd, args, cwd) {
  execFileSync(cmd, args, { cwd, stdio: "inherit", env: process.env });
}

if (!fs.existsSync(path.join(storefrontRoot, "src", "components", "WidgetPage.tsx"))) {
  throw new Error("Fonte da vitrine ausente em storefront-widget/src.");
}

if (!process.env.VITE_OMAFIT_APP_URL) {
  console.warn(
    "[sync-storefront-widget] Defina VITE_OMAFIT_APP_URL com a URL pública do app. O segredo HMAC não entra mais no bundle: a vitrine usa a App Proxy.",
  );
}
if (process.env.VITE_OMAFIT_WIDGET_HMAC_SECRET) {
  console.warn(
    "[sync-storefront-widget] VITE_OMAFIT_WIDGET_HMAC_SECRET foi ignorado. O bundle publicado não pode carregar esse segredo.",
  );
  delete process.env.VITE_OMAFIT_WIDGET_HMAC_SECRET;
}

if (!fs.existsSync(path.join(storefrontRoot, "node_modules", "vite"))) {
  run("npm", ["ci", "--no-audit", "--no-fund", "--ignore-scripts"], storefrontRoot);
}

process.env.OMAFIT_STOREFRONT_OUT = outDir;
run(
  process.execPath,
  [
    path.join(storefrontRoot, "node_modules", "vite", "bin", "vite.js"),
    "build",
    "--config",
    path.join(here, "storefront-widget.vite.config.mjs"),
  ],
  storefrontRoot,
);

const names = fs.readdirSync(outDir).filter((name) => name.startsWith("omafit-storefront"));
if (!names.includes("omafit-storefront.js") || !names.some((name) => name.endsWith(".css"))) {
  throw new Error("Build da vitrine incompleto: falta o JS ou o CSS de entrada.");
}
const files = {};
for (const name of names) {
  const from = path.join(outDir, name);
  const dest = path.join(assetDir, name);
  const source = stripStorefrontWidgetSecret(fs.readFileSync(from, "utf8"));
  if (bundleStillHasBakedSecret(source)) {
    throw new Error(`O bundle ${name} ainda contém o segredo HMAC. O sync foi interrompido.`);
  }
  fs.writeFileSync(dest, source);
  files[name] = fs.statSync(dest).size;
}
for (const existing of fs.readdirSync(assetDir)) {
  if (existing.startsWith("omafit-storefront") && !names.includes(existing)) {
    fs.rmSync(path.join(assetDir, existing));
  }
}

const manifest = {
  source: "storefront-widget",
  vendoredFromRepo: "https://github.com/matheuscpatricio/omafit-widget",
  vendoredFromCommit,
  vendoredFromRef: "main",
  comparedToWidgetMain: "0ae9bd5b26c699ae9bc0d02158eda3dc7287ae24",
  builtAt: new Date().toISOString(),
  files,
};
fs.writeFileSync(path.join(here, "storefront-widget.manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("[sync-storefront-widget] copiado", files);
