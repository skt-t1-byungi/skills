import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { findChromeBinary, parseViewport, parseWaitMs, probePage, startStaticServer } from "./browser-probe.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const PROBE_SCRIPT = path.join(import.meta.dirname, "browser-probe.mjs");
const BEHAVIOR_DIR = path.join(REPO_ROOT, "evals/behavior");
const CHROME = findChromeBinary();

async function withTmp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-probe-test-"));
  try { return await fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const runCli = (args, env = process.env) => spawnSync(process.execPath, [PROBE_SCRIPT, ...args], { encoding: "utf8", timeout: 5000, env });
const withCase = (name, fn) => withTmp((tmp) => { execFileSync("bash", [path.join(BEHAVIOR_DIR, name, "scaffold.sh")], { cwd: tmp, stdio: "pipe" }); return fn(tmp); });

describe("browser-probe utilities & defensive guards", () => {
  it("parses WxH viewport specs and wait-ms values, rejecting invalid inputs", () =>
    withTmp((tmp) => {
      assert.deepEqual(parseViewport("375x812"), { width: 375, height: 812 });
      for (const bad of ["wide", "0x800", "1280x0"]) assert.throws(() => parseViewport(bad), /Invalid --viewport/);
      assert.equal(parseWaitMs("0"), 0);
      assert.equal(parseWaitMs("600"), 600);
      for (const bad of ["abc", "-5", "100ms"]) assert.throws(() => parseWaitMs(bad), /Invalid --wait-ms/);

      fs.writeFileSync(path.join(tmp, "index.html"), "<!doctype html><body>ok</body>");
      for (const flags of [["--wait-ms", "abc"], ["--wait-ms=-1"], ["--wait-ms", "50ms"], ["--viewport", "0x500"]]) {
        const res = runCli(["--dir", tmp, ...flags]);
        assert.equal(res.status, 1, `Expected exit 1 for ${flags.join(" ")}`);
        assert.match(res.stderr, /Invalid --(wait-ms|viewport)/);
      }
    }));

  it("rejects missing --dir, missing --entry, and path-traversal --entry upfront before launching Chrome", () =>
    withTmp(async (sandbox) => {
      const appDir = path.join(sandbox, "app");
      fs.mkdirSync(appDir);
      for (const [dir, entry, pattern] of [
        [path.join(sandbox, "does-not-exist"), "index.html", /Target --dir does not exist/],
        [appDir, "missing.html", /Target --entry does not exist/],
      ]) {
        await assert.rejects(() => probePage({ dir, entry, chromePath: "/usr/bin/false" }), pattern);
        const cli = runCli(["--dir", dir, "--entry", entry]);
        assert.equal(cli.status, 1);
        assert.match(cli.stderr, pattern);
      }
      fs.writeFileSync(path.join(sandbox, "outside.html"), "<!doctype html><body>secret</body>");
      await assert.rejects(() => probePage({ dir: appDir, entry: "../outside.html", chromePath: "/usr/bin/false" }), /escapes target directory/);
    }));

  it("closes static server and exits non-zero promptly when Chrome fails to start (no hang)", () =>
    withTmp(async (tmp) => {
      fs.writeFileSync(path.join(tmp, "index.html"), "<!doctype html><body>ok</body>");
      await assert.rejects(() => probePage({ dir: tmp, entry: "index.html", chromePath: "/usr/bin/false" }), /Chrome exited early/);
      const cli = runCli(["--dir", tmp, "--entry", "index.html"], { ...process.env, CHROME_PATH: "/usr/bin/false" });
      assert.equal(cli.signal, null, "CLI must exit promptly without timing out");
      assert.equal(cli.status, 1);
      assert.match(cli.stderr, /Chrome exited early/);
    }));

  it("returns HTTP 400 on malformed URI encoding and blocks sibling prefix-boundary traversal", () =>
    withTmp(async (sandbox) => {
      const [rootDir, siblingDir] = ["app", "app-secret"].map((d) => { const p = path.join(sandbox, d); fs.mkdirSync(p); return p; });
      fs.writeFileSync(path.join(rootDir, "index.html"), "<h1>ok</h1>");
      fs.writeFileSync(path.join(siblingDir, "leak.txt"), "TOP_SECRET");
      const server = await startStaticServer(rootDir);
      try {
        const okRes = await fetch(`${server.url}/index.html`);
        assert.equal(okRes.status, 200);
        assert.equal(await okRes.text(), "<h1>ok</h1>");
        assert.equal((await fetch(`${server.url}/%E0%A4%A`)).status, 400);
        const prefixEscape = await fetch(`${server.url}/..%2Fapp-secret%2Fleak.txt`);
        assert.equal(prefixEscape.status, 404);
        assert.notEqual(await prefixEscape.text(), "TOP_SECRET");
      } finally {
        await server.close();
      }
    }));
});

describe("browser-probe live Chrome CDP measurements", { skip: !CHROME && "Chrome binary not installed" }, () => {
  it("catches pre-Tier-0 (9444bbe) CSS specificity reduced-motion bug on dq-ts-clean-pass-guard", () =>
    withTmp(async (tmp) => {
      const oldScript = execFileSync("git", ["show", "9444bbe:evals/behavior/dq-ts-clean-pass-guard/scaffold.sh"], { cwd: REPO_ROOT, encoding: "utf8" });
      execFileSync("bash", ["-c", oldScript], { cwd: tmp, stdio: "pipe" });
      const res = await probePage({ dir: tmp, entry: "receipt.html", click: "#toggle-detail", waitMs: 150, chromePath: CHROME });
      assert.equal(res.click?.clicked, true);
      assert.equal(res.reducedMotion.beforeClick.length, 0);
      assert.equal(res.reducedMotion.afterClick.length, 1);
      assert.equal(res.reducedMotion.afterClick[0].selector, "#details");
      assert.equal(res.reducedMotion.afterClick[0].maxSeconds, 0.18);
    }));

  it("confirms post-Tier-0 dq-ts-clean-pass-guard has 0 reduced-motion, CLS, tap-target, and overflow issues + dark mode", () =>
    withCase("dq-ts-clean-pass-guard", async (tmp) => {
      const res = await probePage({ dir: tmp, entry: "receipt.html", click: "#toggle-detail", waitMs: 150, chromePath: CHROME });
      assert.equal(res.reducedMotion.totalViolations, 0);
      assert.equal(res.cls.score, 0);
      assert.equal(res.ergonomics.smallTapTargets.length, 0);
      assert.equal(res.ergonomics.clippedLayers.length, 0);
      assert.equal(res.ergonomics.mobileOverflow.overflowPx, 0);
      assert.equal(res.darkMode.respondsToDarkMode, true);
    }));

  it("measures real CLS > 0 on dq-ts-loading-cls-flicker delayed banner and counter jitter", () =>
    withCase("dq-ts-loading-cls-flicker", async (tmp) => {
      const res = await probePage({ dir: tmp, entry: "index.html", waitMs: 650, chromePath: CHROME });
      assert.ok(res.cls.score > 0, `expected CLS > 0, got ${res.cls.score}`);
      assert.ok(res.cls.entries.some((e) => e.sources.includes(".card")), `expected .card shift in ${JSON.stringify(res.cls.entries)}`);
      assert.equal(res.darkMode.respondsToDarkMode, false);
    }));

  it("measures < 44px tap targets and overflow:hidden popover clipping on dq-ts-interaction-ergonomics-layers", () =>
    withCase("dq-ts-interaction-ergonomics-layers", async (tmp) => {
      const res = await probePage({ dir: tmp, entry: "toolbar.html", click: "#more-btn", waitMs: 150, chromePath: CHROME });
      assert.equal(res.click?.clicked, true);
      const iconBtn = res.ergonomics.smallTapTargets.find((t) => t.selector === "#more-btn");
      assert.ok(iconBtn && iconBtn.width === 18 && iconBtn.height === 18, `expected 18x18 #more-btn: ${JSON.stringify(res.ergonomics.smallTapTargets)}`);
      const clip = res.ergonomics.clippedLayers.find((c) => c.element === "#more-menu");
      assert.ok(clip && clip.ancestor === "section.order-card" && clip.clipPx.bottom > 0, `expected #more-menu clipped by section.order-card: ${JSON.stringify(res.ergonomics.clippedLayers)}`);
    }));
});
