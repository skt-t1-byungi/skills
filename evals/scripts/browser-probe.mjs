#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { sanitizeText } from "./summarize-results.mjs";

const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
const CHROME_PATHS = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
const isInside = (parent, child) => child.startsWith(parent + path.sep);
const isInt = (n, min) => Number.isSafeInteger(n) && n >= min;
const statOrNull = (p) => { try { return fs.statSync(p, { throwIfNoEntry: false }); } catch { return null; } };
const waitUntil = (fn, ms, msg) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(msg)), ms).unref();
  fn((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
});

export const findChromeBinary = () => [process.env.CHROME_PATH, ...CHROME_PATHS].find((p) => p && fs.existsSync(p)) ?? null;

export function parseViewport(spec = "1280x800") {
  const m = String(spec).trim().match(/^(\d+)x(\d+)$/i), [width, height] = m ? [+m[1], +m[2]] : [0, 0];
  if (!m || !isInt(width, 1) || !isInt(height, 1)) throw new Error(`Invalid --viewport "${spec}" (expected WxH positive integers)`);
  return { width, height };
}
export function parseWaitMs(raw = "600") {
  const s = String(raw ?? "").trim(), n = Number(s);
  if (!/^\d+$/.test(s) || !isInt(n, 0)) throw new Error(`Invalid --wait-ms "${raw}" (expected non-negative integer)`);
  return n;
}

function validateTargetPaths(dir, entry) {
  if (!dir || typeof dir !== "string") throw new Error("Missing required --dir");
  const absDir = path.resolve(dir);
  if (!statOrNull(absDir)?.isDirectory()) throw new Error(`Target --dir does not exist or is not a directory: ${dir}`);
  const relEntry = String(entry ?? "").replace(/^\/+/, "");
  if (!relEntry) throw new Error(`Invalid --entry "${entry}"`);
  const absEntry = path.resolve(absDir, relEntry);
  if (!isInside(absDir, absEntry)) throw new Error(`Invalid --entry "${entry}": escapes target directory`);
  if (!statOrNull(absEntry)?.isFile()) throw new Error(`Target --entry does not exist or is not a file: ${entry}`);
  if (!isInside(fs.realpathSync(absDir), fs.realpathSync(absEntry))) throw new Error(`Invalid --entry "${entry}": symlink escapes target directory`);
  return { absDir, relEntry };
}

export async function startStaticServer(rootDir) {
  const absRoot = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    let decoded;
    try { decoded = decodeURIComponent((req.url ?? "/").split("?")[0]); }
    catch { return void res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Bad Request"); }
    const filePath = path.resolve(absRoot, decoded === "/" ? "index.html" : decoded.replace(/^\/+/, ""));
    if ((filePath !== absRoot && !isInside(absRoot, filePath)) || !statOrNull(filePath)?.isFile()) return void res.writeHead(404).end("Not Found");
    const mime = MIME[path.extname(filePath).toLowerCase()];
    res.writeHead(200, { "Content-Type": mime ? (mime.startsWith("image/") ? mime : `${mime}; charset=utf-8`) : "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); return new Promise((r) => server.close(r)); } };
}

async function launchChromeCdp(chromePath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-probe-chrome-"));
  const flags = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${userDataDir}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-background-networking", "about:blank"];
  const proc = spawn(chromePath, flags, { stdio: ["ignore", "pipe", "pipe"] });
  let ws;
  const cleanup = async () => {
    try { ws?.close(); } catch {}
    if (proc.exitCode === null && proc.pid) {
      try { proc.kill("SIGTERM"); } catch {}
      await Promise.race([once(proc, "exit").catch(() => {}), delay(1500, null, { ref: false })]);
      if (proc.exitCode === null) try { proc.kill("SIGKILL"); } catch {}
    }
    fs.rmSync(userDataDir, { recursive: true, force: true });
  };
  try {
    const wsUrl = await waitUntil((res, rej) => {
      let buf = "";
      proc.stderr.on("data", (c) => { const m = (buf += c).match(/DevTools listening on (ws:\/\/\S+)/); if (m) res(m[1]); });
      proc.once("error", (e) => rej(new Error(`Failed to spawn Chrome: ${e.message}`)));
      proc.once("exit", (code) => rej(new Error(`Chrome exited early (${code}): ${buf.slice(0, 300)}`)));
    }, 10000, "Timed out waiting for Chrome DevTools endpoint");
    const pageTarget = (await (await fetch(`http://127.0.0.1:${new URL(wsUrl).port}/json/list`)).json()).find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!pageTarget) throw new Error("No debuggable Chrome page target found");
    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await waitUntil((res, rej) => {
      ws.addEventListener("open", res, { once: true });
      ws.addEventListener("error", () => rej(new Error("CDP WebSocket connection failed")), { once: true });
    }, 10000, "CDP WebSocket connection failed");
    let nextId = 0, onEvent;
    const pending = new Map();
    ws.addEventListener("message", ({ data }) => {
      const { id, error, result, method } = JSON.parse(String(data));
      if (id && pending.has(id)) { const [res, rej] = pending.get(id); pending.delete(id); error ? rej(new Error(`CDP ${error.message}`)) : res(result); }
      else if (method) onEvent?.(method);
    });
    const send = (method, params = {}) => new Promise((res, rej) => { pending.set(++nextId, [res, rej]); ws.send(JSON.stringify({ id: nextId, method, params })); });
    const waitLoaded = () => waitUntil((res) => { onEvent = (m) => { if (m === "Page.loadEventFired") { onEvent = null; res(); } }; }, 10000, "Timeout waiting for Page.loadEventFired");
    const evaluate = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`Page eval error: ${r.exceptionDetails.text}`);
      return r.result?.value;
    };
    return { send, waitLoaded, evaluate, cleanup };
  } catch (err) { await cleanup(); throw err; }
}

const LABEL_OF = `(el) => el.id ? "#" + el.id : (typeof el.className === "string" && el.className.trim() ? el.tagName.toLowerCase() + "." + el.className.trim().replace(/\\s+/g, ".") : el.tagName.toLowerCase())`;
const CLS_INIT_SCRIPT = `(() => {
  window.__clsScore = 0; window.__clsEntries = [];
  const src = ({ node: n }) => !n ? "unknown" : n.id ? "#" + n.id : (typeof n.className === "string" && n.className.trim().split(/\\s+/)[0] ? "." + n.className.trim().split(/\\s+/)[0] : n.tagName.toLowerCase());
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (!e.hadRecentInput) {
      window.__clsScore += e.value;
      window.__clsEntries.push({ value: +e.value.toFixed(6), startTime: Math.round(e.startTime), sources: (e.sources || []).map(src) });
    }
  }).observe({ type: "layout-shift", buffered: true });
})();`;
const REDUCED_MOTION_BODY = `const labelOf = ${LABEL_OF}, maxSec = (v) => Math.max(0, ...String(v || "0s").split(",").map((p) => { const s = p.trim(); return (parseFloat(s) || 0) / (s.endsWith("ms") ? 1000 : 1); }));
  return [...document.querySelectorAll("*")].flatMap((el) => {
    const cs = getComputedStyle(el), maxSeconds = Math.max(maxSec(cs.transitionDuration), maxSec(cs.animationDuration));
    return maxSeconds > 0 ? [{ selector: labelOf(el), transitionDuration: cs.transitionDuration, animationDuration: cs.animationDuration, maxSeconds }] : [];
  });`;
const ERGONOMICS_EXPR = `(() => {
  const labelOf = ${LABEL_OF}, r1 = (n) => Math.round(n * 10) / 10, smallTapTargets = [], smallInputs = [], clippedLayers = [];
  for (const el of document.querySelectorAll("*")) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || el.closest("[inert]")) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (el.matches('button, a, input, select, textarea, [role="button"], [role="menuitem"]') && (r.width < 44 || r.height < 44)) smallTapTargets.push({ selector: labelOf(el), width: r1(r.width), height: r1(r.height) });
    if (el.matches("input, textarea, select") && parseFloat(cs.fontSize) < 16) smallInputs.push({ selector: labelOf(el), fontSizePx: parseFloat(cs.fontSize) });
    if (cs.position !== "absolute" && cs.position !== "fixed") continue;
    for (let anc = el.parentElement; anc && anc !== document.documentElement; anc = anc.parentElement) {
      const acs = getComputedStyle(anc);
      if (![acs.overflow, acs.overflowX, acs.overflowY].some((v) => v === "hidden" || v === "clip")) continue;
      const ar = anc.getBoundingClientRect(), clipPx = { top: Math.max(0, Math.round(ar.top - r.top)), right: Math.max(0, Math.round(r.right - ar.right)), bottom: Math.max(0, Math.round(r.bottom - ar.bottom)), left: Math.max(0, Math.round(ar.left - r.left)) };
      if (Object.values(clipPx).some(Boolean)) { clippedLayers.push({ element: labelOf(el), ancestor: labelOf(anc), overflow: acs.overflow, clipPx }); break; }
    }
  }
  return { smallTapTargets, smallInputs, clippedLayers };
})()`;

export async function probePage({ dir, entry = "index.html", click = null, waitMs = 600, viewport = "1280x800", chromePath = findChromeBinary() }) {
  const { absDir, relEntry } = validateTargetPaths(dir, entry);
  const vp = parseViewport(viewport), validWaitMs = parseWaitMs(waitMs);
  if (!chromePath) throw new Error("Chrome binary not found; set CHROME_PATH or install Google Chrome");
  let server, cdp;
  try {
    server = await startStaticServer(absDir);
    cdp = await launchChromeCdp(chromePath);
    const setMedia = (name, value) => cdp.send("Emulation.setEmulatedMedia", { features: name ? [{ name, value }] : [] });
    const setVp = (width, height, mobile = false) => cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    const raf = (body, n = 1) => cdp.evaluate(`(async () => { for (let i = 0; i < ${n}; i++) await new Promise(requestAnimationFrame); ${body} })()`);
    await Promise.all([cdp.send("Page.enable"), cdp.send("Runtime.enable"), setVp(vp.width, vp.height), cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: CLS_INIT_SCRIPT })]);
    const loaded = cdp.waitLoaded();
    await cdp.send("Page.navigate", { url: `${server.url}/${relEntry}` });
    await loaded;
    await delay(validWaitMs);
    const cls = await cdp.evaluate(`({ score: +(window.__clsScore || 0).toFixed(6), shiftCount: (window.__clsEntries || []).length, entries: window.__clsEntries || [] })`);
    await setMedia("prefers-reduced-motion", "reduce");
    const beforeClick = await raf(REDUCED_MOTION_BODY, 2);
    const clicked = click ? await cdp.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(click)}); return el ? (el.click(), true) : false; })()`) : false;
    const afterClick = click ? await raf(REDUCED_MOTION_BODY, 2) : [];
    await setMedia();
    const ergonomics = await cdp.evaluate(ERGONOMICS_EXPR);
    await setVp(375, 812, true);
    const mobileOverflow = await raf(`const { scrollWidth, clientWidth } = document.documentElement; return { viewport: "375x812", scrollWidth, clientWidth, overflowPx: Math.max(0, scrollWidth - clientWidth) };`);
    await setVp(vp.width, vp.height);
    const readTheme = async (s) => (await setMedia("prefers-color-scheme", s), raf(`const { backgroundColor: bg, color } = getComputedStyle(document.body); return { bg, color };`));
    const [light, dark] = [await readTheme("light"), await readTheme("dark")];
    return {
      entry: relEntry, viewport, waitMs: validWaitMs, click: click ? { selector: click, clicked } : null, cls,
      reducedMotion: { beforeClick, afterClick, totalViolations: beforeClick.length + afterClick.length },
      ergonomics: { ...ergonomics, mobileOverflow },
      darkMode: { light, dark, respondsToDarkMode: light.bg !== dark.bg || light.color !== dark.color },
    };
  } finally {
    try { await cdp?.cleanup(); } catch {}
    try { await server?.close(); } catch {}
  }
}

export async function runCli(argv = process.argv.slice(2)) {
  const s = (def) => ({ type: "string", ...(def !== undefined && { default: def }) });
  const { values: v } = parseArgs({ args: argv, strict: true, options: { dir: s(), entry: s("index.html"), click: s(), "wait-ms": s("600"), viewport: s("1280x800"), help: { type: "boolean", short: "h", default: false } } });
  if (v.help) return (process.stdout.write("Usage: node evals/scripts/browser-probe.mjs --dir <dir> --entry <html-file> [--click <selector>] [--wait-ms <ms>] [--viewport WxH]\n"), 0);
  if (!v.dir) throw new Error("Missing required option --dir <dir>");
  const report = await probePage({ dir: v.dir, entry: v.entry, click: v.click ?? null, waitMs: parseWaitMs(v["wait-ms"]), viewport: v.viewport });
  return (process.stdout.write(`${sanitizeText(JSON.stringify(report, null, 2))}\n`), 0);
}

if (import.meta.main) runCli().then((c) => { process.exitCode = c; }, (e) => { process.stderr.write(`Error: ${sanitizeText(e?.message ?? String(e))}\n`); process.exitCode = 1; });
