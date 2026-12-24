import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const srcRoot = path.resolve(__dirname, "..");

describe("Minimalist (default) layout fixed-positioning safety", () => {
  it("keeps .omafit-content-reveal opacity-only so it never traps position: fixed descendants", () => {
    const css = fs.readFileSync(path.join(srcRoot, "index.css"), "utf8");

    const keyframeMatch = css.match(/@keyframes\s+omafit-content-reveal\s*\{[\s\S]*?\n\}/);
    expect(keyframeMatch, "@keyframes omafit-content-reveal must exist").not.toBeNull();
    const keyframeBlock = keyframeMatch![0];
    expect(keyframeBlock).toMatch(/opacity:\s*0/);
    expect(keyframeBlock).toMatch(/opacity:\s*1/);
    expect(keyframeBlock).not.toMatch(/transform\s*:/i);

    const ruleMatch = css.match(/\.omafit-content-reveal\s*\{[^}]*\}/);
    expect(ruleMatch, ".omafit-content-reveal rule must exist").not.toBeNull();
    const ruleBlock = ruleMatch![0];
    expect(ruleBlock).toMatch(/will-change:\s*opacity\s*;/);
    expect(ruleBlock).not.toMatch(/will-change:[^;]*transform/i);
    expect(ruleBlock).not.toMatch(/transform\s*:/i);
  });

  it("does not apply transform/y animation on TryOnWidget root motion.div above fixed inset-0", () => {
    const tryon = fs.readFileSync(path.join(srcRoot, "components/TryOnWidget.tsx"), "utf8");

    const motionRootMatch = tryon.match(
      /<motion\.div\s+className=\{`omafit-tryon-root[\s\S]*?\n\s*>/,
    );
    expect(motionRootMatch, "TryOnWidget root motion.div must exist").not.toBeNull();
    const motionRootTag = motionRootMatch![0];

    expect(motionRootTag).toMatch(/animate=\{\{\s*opacity:\s*1\s*\}\}/);
    expect(motionRootTag).not.toMatch(/\by\s*:/);
    expect(motionRootTag).not.toMatch(/\bx\s*:/);
    expect(motionRootTag).not.toMatch(/\bscale\s*:/);
    expect(motionRootTag).not.toMatch(/\btransform\s*:/);
  });
});
