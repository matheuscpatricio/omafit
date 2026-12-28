/* eslint-env node */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import compression from "compression";
import express from "express";
import morgan from "morgan";
import { createRequestHandler } from "@react-router/express";

export function resolveTrustProxy(raw = process.env.TRUST_PROXY) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return 1;
  }
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === "false" || normalized === "0") return false;
  if (normalized === "true") return true;
  const asNum = Number(normalized);
  if (Number.isInteger(asNum) && asNum > 0) return asNum;
  return String(raw).trim();
}

export function createApp({
  build,
  assetsBuildDirectory,
  publicPath = "/",
  mode = process.env.NODE_ENV ?? "production",
  trustProxy = resolveTrustProxy(),
  enableLogging = mode !== "test",
} = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxy);
  app.use(compression());

  if (assetsBuildDirectory) {
    app.use(
      path.posix.join(publicPath, "assets"),
      express.static(path.join(assetsBuildDirectory, "assets"), {
        immutable: true,
        maxAge: "1y",
      }),
    );
    app.use(publicPath, express.static(assetsBuildDirectory));
  }

  app.use(express.static("public", { maxAge: "1h" }));
  if (enableLogging) {
    app.use(morgan("tiny"));
  }

  app.all(
    "*",
    createRequestHandler({
      build,
      mode,
    }),
  );

  return app;
}

async function startServer() {
  process.env.NODE_ENV = process.env.NODE_ENV ?? "production";

  const buildPathArg = process.argv[2] || "./build/server/index.js";
  const resolvedBuildPath = path.resolve(buildPathArg);
  if (!fs.existsSync(resolvedBuildPath)) {
    console.error(`Server build not found at ${resolvedBuildPath}`);
    process.exit(1);
  }

  const build = await import(pathToFileURL(resolvedBuildPath).href);
  const publicPath = build.publicPath || "/";
  const assetsBuildDirectory =
    build.assetsBuildDirectory ||
    path.resolve(path.dirname(resolvedBuildPath), "..", "client");

  const app = createApp({
    build,
    assetsBuildDirectory,
    publicPath,
    mode: process.env.NODE_ENV,
  });

  const parsedPort = Number(process.env.PORT);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const host = process.env.HOST;

  const onListen = () => {
    const address =
      host ||
      Object.values(os.networkInterfaces())
        .flat()
        .find((ip) => String(ip?.family).includes("4") && !ip?.internal)?.address;
    if (!address) {
      console.log(`[server] http://localhost:${port}`);
    } else {
      console.log(`[server] http://localhost:${port} (http://${address}:${port})`);
    }
  };

  const server = host ? app.listen(port, host, onListen) : app.listen(port, onListen);
  ["SIGTERM", "SIGINT"].forEach((signal) => {
    process.once(signal, () => server.close(() => process.exit(0)));
  });
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isMain) {
  startServer().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
