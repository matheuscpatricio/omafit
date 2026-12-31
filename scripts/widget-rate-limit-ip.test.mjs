/* eslint-env node */
import assert from "node:assert/strict";
import { clientIp } from "../app/widget-rate-limit.server.js";

const spoofed = new Request("https://example.test", {
  headers: { "x-forwarded-for": "198.51.100.10, 203.0.113.9" },
});
assert.equal(clientIp(spoofed), "203.0.113.9");

const realOnly = new Request("https://example.test", {
  headers: { "x-real-ip": "203.0.113.20" },
});
assert.equal(clientIp(realOnly), "203.0.113.20");

console.log("widget-rate-limit-ip.test.mjs: OK");
