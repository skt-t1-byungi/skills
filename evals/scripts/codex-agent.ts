import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { ReviewOrder, reviewCompleted, testEvidence } from "./trace-evidence.ts";
import { sanitizeText } from "./summarize-results.mjs";

const SKILLS = fs.readdirSync(path.resolve(import.meta.dirname, "../../skills")).filter(n => !n.startsWith("."));
const effort = () => process.env.CODEX_EFFORT || "medium";

// A spawn acknowledgment is not evidence of completed work. Retain the child IDs until a wait reports a terminal state.
export function parseCodexStream(ndjson: string, {
  exitCode = 0, stderr = "", durationSeconds = 0, timedOut = false, lastMessage = "", actualModel = null, model = "",
}: { exitCode?: number; stderr?: string; durationSeconds?: number; timedOut?: boolean; lastMessage?: string; actualModel?: string | null; model?: string } = {}) {
  const review = new ReviewOrder(), spawnPositions = new Map<string, number>();
  const seen = new Set<string>(), started = new Set<string>(), finished = new Set<string>(), skills = new Set<string>();
  const commands: { command: string; exitCode: number | null }[] = [];
  const rawTools: Record<string, number> = {}, toolCounts: Record<string, number | null> = {
    Agent: null, Bash: null, Edit: null, Write: null, Skill: null,
  };
  const unsupportedModel = /model is not supported when using Codex with a ChatGPT account/i;
  let rejected = exitCode !== 0 && unsupportedModel.test(stderr);
  let response = "", failed = "", invalid = false, threadId = "", complete = false, usage = null;
  for (const [position, line] of ndjson.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { invalid = true; continue; }
    if (typeof e?.type !== "string") { invalid = true; continue; }
    if (e.type === "thread.started" && typeof e.thread_id === "string") threadId = e.thread_id;
    if (typeof e.model === "string" && (e.type === "thread.started" || e.type.startsWith("turn."))) actualModel = e.model;
    if (e.type === "turn.failed" || e.type === "error") {
      failed = e.type === "turn.failed" ? e.error?.message || "Codex turn failed" : e.message || "Codex error";
      rejected ||= unsupportedModel.test(failed);
    }
    if (e.type === "turn.completed") {
      complete = true;
      const u = e.usage;
      if ([u?.input_tokens, u?.output_tokens].every(n => Number.isSafeInteger(n) && n >= 0)) {
        usage = { ...u, total_tokens: u.input_tokens + u.output_tokens };
      }
    }
    if (e.type === "item.started" && e.item?.tool === "spawn_agent") spawnPositions.set(e.item.id, position);
    if (e.type !== "item.completed") continue;
    const item = e.item;
    if (!item?.type || !item.id) { invalid = true; continue; }
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    rawTools[item.type] = (rawTools[item.type] ?? 0) + 1;
    if (item.type === "agent_message" && item.phase !== "commentary" && typeof item.text === "string") response = item.text;
    if (item.type === "command_execution") {
      const command = item.command;
      if (typeof command !== "string") { invalid = true; continue; }
      review.shell(command, position);
      commands.push({ command, ...testEvidence(command, item.aggregated_output), exitCode: Number.isInteger(item.exit_code) ? item.exit_code : null });
      const reads = command.split(/[;&|\n]/).filter(part =>
        part.includes("SKILL.md") && /\b(cat|head|more|sed|tail|bat|less|awk)\s/.test(part));
      if (reads.length) {
        // A later command can fail after cat has already returned the skill.
        const headers = String(item.aggregated_output).matchAll(/^---\r?\nname: ([\w-]+)\r?$/gm);
        for (const [, name] of headers) if (SKILLS.includes(name)) skills.add(name);
        // A compound command can also hide a failed read behind a successful exit.
        if (item.exit_code === 0 && !/[;&|\n]/.test(command)) {
          for (const name of SKILLS) if (command.includes("/" + name + "/SKILL.md")) skills.add(name);
        }
      }
    }
    if (item.type === "collab_tool_call") {
      if (item.tool === "spawn_agent" && item.status === "completed" && Array.isArray(item.receiver_thread_ids)) {
        for (const id of item.receiver_thread_ids) {
          started.add(id);
          review.start(id, spawnPositions.get(item.id) ?? position);
        }
      }
      for (const id of Object.keys(item.agents_states ?? {})) {
        if (item.agents_states[id]?.status === "completed") finished.add(id);
      }
    }
    if (item.type === "file_change" && item.status === "completed" && Array.isArray(item.changes)) {
      for (const file of item.changes) {
        review.write(file.path, position);
        const tool = file.kind === "add" ? "Write" : "Edit";
        toolCounts[tool] = (toolCounts[tool] ?? 0) + 1;
      }
    }
  }
  toolCounts.Bash = commands.length || null;
  toolCounts.Skill = skills.size || null;
  toolCounts.Agent = started.size || null;
  response = lastMessage.trim() || response.trim();
  const mismatch = model && actualModel && actualModel !== model;
  // A rejected model can still appear in the session as the requested model.
  const unavailable = rejected && !complete;
  const detail = mismatch ? "Unexpected Codex model" : unavailable ? "Codex model unsupported for this account"
    : timedOut ? "Codex timed out" : failed ||
    (exitCode !== 0 ? stderr.trim().slice(-500) || "Codex exited " + exitCode :
      invalid || !threadId || !complete || !response || !usage ? "Missing or invalid Codex events, response or usage" : "");
  const isQuotaError = Boolean(detail && /quota|usage limit|rate limit|insufficient credits|429/i.test(detail));
  return {
    ok: !detail, isQuotaError, costUsd: null, usage, response, turns: complete ? 1 : 0, durationSeconds, threadId,
    toolCounts, rawTools, commands, skillReads: [...skills], globalSkillReads: [],
    childIds: [...started], completedIds: [...finished],
    reviewIds: detail ? null : review.afterEdit(),
    agentStarts: toolCounts.Agent, agentCompleted: [...started].filter(id => finished.has(id)).length || null,
    actualModel, error: detail ? sanitizeText(detail) : null,
    errorKind: !detail ? null : mismatch ? "model_mismatch" : unavailable ? "model_unavailable"
      : timedOut ? "timeout" : isQuotaError ? "quota_exceeded" : failed ? "agent_error" : "harness_error",
  };
}

function checkExposure(cwd: string, input: string) {
  const messages: { content?: { text?: string }[] }[] = JSON.parse(input);
  const parts = messages.flatMap(m => m.content ?? []).map(p => p.text ?? "");
  const listing = parts.filter(s => s.includes("<skills_instructions>")).join("\n");
  const rules = parts.filter(s => s.startsWith("# AGENTS.md instructions for "));
  const rule = path.join(cwd, "AGENTS.md");
  const expectedRule = fs.existsSync(rule) ? fs.readFileSync(rule, "utf8").trim() : "";
  const visibleSkills = SKILLS.filter(n => listing.includes("- " + n + ":"));
  const expectedSkills = SKILLS.filter(n => fs.existsSync(path.join(cwd, ".agents/skills", n, "SKILL.md")));
  const clean = listing.includes("### Available skills") && visibleSkills.join() === expectedSkills.join() &&
    visibleSkills.every(n => listing.split("- " + n + ":").length === 2) &&
    (expectedRule ? rules.length === 1 && rules[0].split("<INSTRUCTIONS>")[1]?.split("</INSTRUCTIONS>")[0].trim() === expectedRule : rules.length === 0);
  return { clean, visibleSkills, expectedSkills, rule: rules.length === 1, effort: effort() };
}

// A wait can have an empty agents_states map. Accept task_complete only
// from a session belonging to a spawned child of this particular parent.
export function completedChildren(home: string, parent: string, ids: string[]) {
  const completed: string[] = [];
  for (const id of ids) {
    if (!/^[\w-]+$/.test(id)) continue;
    for (const file of fs.globSync("sessions/**/*-" + id + ".jsonl", { cwd: home })) {
      let matches = false, done = false;
      for (const line of fs.readFileSync(path.join(home, file), "utf8").split("\n")) {
        if (!line.includes('"session_meta"') && !line.includes('"event_msg"')) continue;
        try {
          const { type, payload } = JSON.parse(line);
          if (type === "session_meta") matches = payload.id === id && payload.parent_thread_id === parent;
          if (type !== "event_msg") continue;
          if (["turn_aborted", "task_started"].includes(payload.type)) done = false;
          if (payload.type === "task_complete") done = true;
        } catch { done = false; }
      }
      if (matches && done) completed.push(id);
    }
  }
  return completed;
}

// Some CLI versions omit model metadata in exec --json. Read just the parent turn's model before disposing of the isolated home.
function sessionModel(home: string, id: string) {
  if (!/^[\w-]+$/.test(id)) return null;
  for (const file of fs.globSync("sessions/**/*-" + id + ".jsonl", { cwd: home })) {
    for (const line of fs.readFileSync(path.join(home, file), "utf8").split("\n")) {
      if (!line.includes('"turn_context"')) continue;
      try {
        const e = JSON.parse(line);
        if (e.type === "turn_context") return e.payload?.model ?? null;
      } catch { /* incomplete log */ }
    }
  }
  return null;
}

function launch(args: string[], cwd: string, env: NodeJS.ProcessEnv, seconds: number) {
  return new Promise<{ stdout: string; stderr: string; exitCode: number; timedOut: boolean }>(resolve => {
    const group = process.platform !== "win32";
    const child = spawn(process.env.CODEX_BIN || "codex", args, { cwd, env, detached: group, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", timedOut = false;
    child.stdout.setEncoding("utf8").on("data", data => { stdout += data; });
    child.stderr.setEncoding("utf8").on("data", data => { stderr += data; });
    child.on("error", e => { stderr = e.message; });
    const timer = setTimeout(() => {
      timedOut = true;
      try { if (group && child.pid) process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL"); } catch { /* already closed */ }
    }, seconds * 1000);
    child.on("close", code => {
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: code ?? 1, timedOut });
    });
  });
}

export async function runCodexAgent({ prompt, model = "gpt-6.3-astra", cwd, timeoutSec = 150, sandbox = true, readOnly = false, tracePath = null }: {
  prompt: string; model?: string; cwd: string; timeoutSec?: number; sandbox?: boolean; readOnly?: boolean; tracePath?: string | null;
}) {
  if (!sandbox) throw new Error("Codex eval requires a sandbox");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "runner-"));
  const codexHome = path.join(home, ".codex");
  const env = { HOME: home, CODEX_HOME: codexHome, PATH: process.env.PATH, LANG: "en_US.UTF-8", TMPDIR: path.join(home, "tmp") };
  const config = ["-c", "model=" + JSON.stringify(model), "-c", "model_reasoning_effort=" + JSON.stringify(effort())];
  try {
    fs.mkdirSync(codexHome, { mode: 0o700 });
    fs.mkdirSync(env.TMPDIR, { mode: 0o700 });
    const auth = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "auth.json");
    fs.writeFileSync(path.join(codexHome, "auth.json"), fs.readFileSync(auth), { mode: 0o600 });
    const pre = await launch(["debug", "prompt-input", ...config], cwd, env, 30);
    if (pre.exitCode) throw new Error("Codex prompt preflight failed: " + sanitizeText(pre.stderr.slice(-200)));
    const preflight = checkExposure(cwd, pre.stdout);
    if (!preflight.clean) throw new Error("Unexpected skill or rule exposure: " + JSON.stringify(preflight));
    const output = path.join(home, "final.txt"), start = Date.now();
    const result = await launch(["exec", "--json", "--sandbox", readOnly ? "read-only" : "workspace-write", "-m", model, ...config.slice(2), "-o", output, "--", prompt], cwd, env, timeoutSec);
    if (tracePath) {
      fs.mkdirSync(path.dirname(tracePath), { recursive: true });
      fs.writeFileSync(tracePath, result.stdout, { mode: 0o600 });
    }
    const parsed = parseCodexStream(result.stdout, { ...result, durationSeconds: (Date.now() - start) / 1000, model,
      lastMessage: fs.existsSync(output) ? fs.readFileSync(output, "utf8") : "" });
    const sessionDone = completedChildren(codexHome, parsed.threadId, parsed.childIds);
    const done = new Set([...sessionDone, ...parsed.completedIds]);
    if (sessionDone.length) {
      parsed.agentCompleted = parsed.childIds.filter(id => done.has(id)).length;
      if (tracePath) fs.writeFileSync(path.join(path.dirname(tracePath), "completed-children.json"),
        JSON.stringify(sessionDone), { mode: 0o600 });
    }
    parsed.actualModel ??= sessionModel(codexHome, parsed.threadId);
    if ((parsed.ok || parsed.errorKind === "timeout") && !parsed.actualModel) {
      Object.assign(parsed, { ok: false, error: "Missing Codex model", errorKind: "unverified_model" });
    } else if (parsed.actualModel && parsed.actualModel !== model) {
      Object.assign(parsed, { ok: false, error: "Unexpected Codex model", errorKind: "model_mismatch" });
    }
    return { ...parsed, preflight, reviewAfterChange: reviewCompleted(parsed.reviewIds, done) };
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}
