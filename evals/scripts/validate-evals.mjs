#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const WORKFLOW_SKILLS = new Set(["auto-execute", "blind-verify", "isolate-explore"]);
const WORKFLOW_REF_RE = new RegExp(`(?<![A-Za-z0-9_-])(${[...WORKFLOW_SKILLS].join("|")})(?![A-Za-z0-9_-])`, "g");
const GUARD_NAME_RE = /(?:untouched|unmodified|intact|not_pushed|readonly|unchanged|preserved|no_edit)/i;
const QUOTE_FRAGILE_IMPORT_RE = /\bfrom(?:\\s[+*?]?|\s)+(?:"|')/;
const KV_RE = /^([a-zA-Z0-9_-]+):\s*(.*)$/;
const BLOCK_SCALAR_RE = /^[>|][+-]?$/;
const SAFE_EMAIL_RE = /^(?:example\.(?:com|org|net)|localhost)$|\.(?:invalid|test|example|local)$/;
const readText = (filePath) => fs.readFileSync(filePath, "utf8");
const LEAK_RULES = [
  ["local-unix-path", /\/(?:Users|home)\/[A-Za-z0-9._-]+/g],
  ["local-win-path", /[A-Za-z]:\\Users\\[A-Za-z0-9._-]+/g],
  ["private-workspace-url", /https?:\/\/[a-z0-9-]+\.(?:atlassian\.net|slack\.com)\/[^\s)"']*/gi],
  ["hardcoded-token", /\b(?:ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9]{20,})\b/g],
];

export function findAnonymizationLeaks(content) {
  if (typeof content !== "string" || !content) return [];
  const leaks = LEAK_RULES.flatMap(([rule, re]) => [...content.matchAll(re)].map((m) => ({ rule, match: m[0] })));
  for (const m of content.matchAll(/\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g)) {
    if (!SAFE_EMAIL_RE.test(m[1].toLowerCase())) leaks.push({ rule: "email-address", match: m[0] });
  }
  return leaks;
}

function unquoteYaml(raw) {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try { return JSON.parse(s); } catch { return s.slice(1, -1); }
  }
  return s.length >= 2 && s.startsWith("'") && s.endsWith("'") ? s.slice(1, -1).replaceAll("''", "'") : s;
}

export function parseSkillMarkdown(content) {
  const m = String(content).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return null;
  const [, rawFrontmatter, rawBody] = m;
  const fields = {};
  let blockKey = null;
  for (const line of rawFrontmatter.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (blockKey && (/^\s+/.test(line) || !trimmed)) {
      if (trimmed) fields[blockKey] = fields[blockKey] ? `${fields[blockKey]} ${trimmed}` : trimmed;
      continue;
    }
    blockKey = null;
    const kv = line.match(KV_RE);
    if (!kv) continue;
    if (BLOCK_SCALAR_RE.test(kv[2].trim())) fields[blockKey = kv[1]] = "";
    else fields[kv[1]] = unquoteYaml(kv[2]);
  }
  const body = rawBody.trim();
  const heading = body.match(/^#\s+(.+)$/m)?.[1].trim();
  return { rawFrontmatter, name: fields.name ?? "", description: fields.description ?? "", heading: heading ? `# ${heading}` : "", body, bodyChars: body.length };
}

export function parseCaseYaml(content) {
  const result = { name: "", tags: [], plugins: [], scaffoldScript: null, graders: [] };
  let section = null, grader = null, inTarget = false, blockIndent = null;
  for (const line of String(content).split(/\r?\n/)) {
    const trimmed = line.trim();
    const indent = line.length - line.trimStart().length;
    if (blockIndent !== null && (!trimmed || indent > blockIndent)) continue;
    blockIndent = null;
    if (!trimmed || trimmed.startsWith("#")) continue;

    const top = indent === 0 && line.match(KV_RE);
    if (top) {
      [, section] = top; grader = null; inTarget = false;
      const rest = top[2].trim();
      if (section === "name") result.name = unquoteYaml(rest);
      else if (section === "tags" && rest.startsWith("[")) result.tags = rest.replace(/^\[|\]$/g, "").split(",").map(unquoteYaml).filter(Boolean);
      if (BLOCK_SCALAR_RE.test(rest)) blockIndent = 0;
      continue;
    }
    if (section === "plugins") { const m = trimmed.match(/^-\s+(.+)$/); if (m) result.plugins.push(unquoteYaml(m[1])); continue; }
    if (section === "context") { const m = trimmed.match(/^scaffold_script:\s*(.+)$/); if (m) result.scaffoldScript = unquoteYaml(m[1]); continue; }
    if (section !== "graders") continue;
    const start = line.match(/^\s{2}-\s+([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (start) { result.graders.push(grader = { [start[1]]: unquoteYaml(start[2]) }); inTarget = false; continue; }
    if (!grader) continue;
    if (indent <= 4) inTarget = false;
    const kv = trimmed.match(KV_RE);
    if (!kv) continue;
    if (kv[1] === "target" && !kv[2]) { grader.target = {}; inTarget = true; }
    else if (BLOCK_SCALAR_RE.test(kv[2])) blockIndent = indent;
    else (inTarget && grader.target ? grader.target : grader)[kv[1]] = unquoteYaml(kv[2]);
  }
  return result;
}

export const isGuardRegexGrader = (name) => GUARD_NAME_RE.test(String(name ?? ""));
export const isQuoteFragileImportRegex = (pattern) => QUOTE_FRAGILE_IMPORT_RE.test(String(pattern ?? ""));

export function validateRepo({ rootDir = DEFAULT_REPO_ROOT, skipScaffolds = false } = {}) {
  const errors = [];
  const warnings = [];
  const stats = {
    skills: [],
    trigger: { total: 0, real: 0, synthetic: 0, other: 0, bySkill: {} },
    behavior: { cases: 0, scaffoldsRun: 0, regexGraders: 0 },
  };
  const fail = (scope, message) => errors.push({ scope, message });
  const checkLeaks = (scope, text) => findAnonymizationLeaks(text).forEach((l) => fail(scope, `Anonymization leak (${l.rule}): ${l.match}`));

  // 1. Skills + Craft -> Workflow hierarchy gate
  const skillsDir = path.join(rootDir, "skills");
  const validSkills = new Set();
  if (!fs.existsSync(skillsDir)) fail("skills", "Missing skills/ directory");
  else for (const dirName of fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
    validSkills.add(dirName);
    const skillPath = path.join(skillsDir, dirName, "SKILL.md");
    if (!fs.existsSync(skillPath)) { fail(`skills/${dirName}`, "Missing SKILL.md"); continue; }
    const scope = `skills/${dirName}/SKILL.md`;
    const raw = readText(skillPath);
    const parsed = parseSkillMarkdown(raw);
    if (!parsed) { fail(scope, "Invalid or missing YAML frontmatter"); continue; }
    if (!parsed.name) fail(scope, "Frontmatter missing 'name'");
    else if (parsed.name !== dirName) fail(scope, `Frontmatter name '${parsed.name}' does not match directory '${dirName}'`);
    if (!parsed.description) fail(scope, "Frontmatter missing 'description'");
    const layer = WORKFLOW_SKILLS.has(dirName) ? "Workflow" : "Craft";
    if (layer === "Craft") {
      for (const wf of new Set([...raw.matchAll(WORKFLOW_REF_RE)].map((m) => m[1]))) {
        fail(scope, `Hierarchy violation: Craft skill references Workflow skill '${wf}'`);
      }
    }
    checkLeaks(scope, raw);
    stats.skills.push({ name: dirName, layer, bodyChars: parsed.bodyChars });
  }

  // 2. Trigger queries
  const qScope = "evals/trigger/queries.json";
  const qPath = path.join(rootDir, qScope);
  if (!fs.existsSync(qPath)) fail(qScope, "Missing queries.json");
  else {
    let queries = null;
    try { queries = JSON.parse(readText(qPath)); } catch (err) { fail(qScope, `Invalid JSON: ${err.message}`); }
    if (queries !== null && !Array.isArray(queries)) fail(qScope, "Root value must be a JSON array");
    else if (queries) {
      const seenIds = new Set();
      queries.forEach((q, i) => {
        const base = `${qScope}[${i}]`;
        if (!q || typeof q !== "object") return fail(base, "Entry must be an object");
        const labeled = `${base}(${q.id ?? "?"})`;
        if (typeof q.id !== "string" || !q.id.trim()) fail(base, "Missing non-empty 'id'");
        else if (seenIds.has(q.id)) fail(base, `Duplicate id '${q.id}'`);
        else seenIds.add(q.id);
        if (typeof q.query !== "string" || !q.query.trim()) fail(labeled, "Missing non-empty 'query'");
        const exp = q.expected_skill;
        if (exp !== null && (typeof exp !== "string" || !validSkills.has(exp))) {
          fail(labeled, `Invalid expected_skill '${String(exp)}' (must be null or a skill in skills/)`);
        } else stats.trigger.bySkill[exp ?? "null"] = (stats.trigger.bySkill[exp ?? "null"] ?? 0) + 1;
        const src = String(q.source ?? "");
        stats.trigger[src.startsWith("실제") ? "real" : src.startsWith("합성") ? "synthetic" : "other"]++;
        checkLeaks(labeled, `${q.query ?? ""}\n${src}`);
      });
      stats.trigger.total = queries.length;
    }
  }

  // 3. Behavior cases
  const behaviorDir = path.join(rootDir, "evals/behavior");
  if (fs.existsSync(behaviorDir)) {
    const bench = path.join(behaviorDir, "BENCHMARK.md");
    if (fs.existsSync(bench)) checkLeaks("evals/behavior/BENCHMARK.md", readText(bench));
    const caseFiles = fs.globSync("*/case.yaml", { cwd: behaviorDir }).sort();
    stats.behavior.cases = caseFiles.length;
    for (const relYaml of caseFiles) {
      const caseName = path.dirname(relYaml);
      const caseDir = path.join(behaviorDir, caseName);
      const scope = `evals/behavior/${caseName}`;
      const rawYaml = readText(path.join(behaviorDir, relYaml));
      const parsed = parseCaseYaml(rawYaml);
      if (!parsed.plugins.length) fail(scope, "case.yaml has no plugins entries");
      for (const rel of parsed.plugins) if (!fs.existsSync(path.resolve(caseDir, rel))) fail(scope, `Plugin path does not exist: ${rel}`);
      checkLeaks(`${scope}/case.yaml`, rawYaml);
      const scaffoldPath = parsed.scaffoldScript ? path.resolve(caseDir, parsed.scaffoldScript) : null;
      const scaffoldOk = Boolean(scaffoldPath && fs.existsSync(scaffoldPath));
      if (parsed.scaffoldScript && !scaffoldOk) fail(scope, `scaffold_script not found: ${parsed.scaffoldScript}`);
      else if (scaffoldOk) checkLeaks(`${scope}/${path.basename(scaffoldPath)}`, readText(scaffoldPath));

      const compiled = [];
      for (const g of parsed.graders.filter((x) => x.type === "regex")) {
        stats.behavior.regexGraders++;
        if (typeof g.pattern !== "string" || !g.pattern.length) { fail(`${scope}:${g.name}`, "Regex grader missing pattern"); continue; }
        try { compiled.push({ g, re: new RegExp(g.pattern, g.flags ?? "") }); }
        catch (err) { fail(`${scope}:${g.name}`, `Invalid regex /${g.pattern}/: ${err.message}`); continue; }
        if (isQuoteFragileImportRegex(g.pattern)) fail(`${scope}:${g.name}`, `Quote-fragile import regex /${g.pattern}/ (use ['"] instead of a single quote kind)`);
      }
      if (skipScaffolds || !scaffoldOk) continue;
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-lint-"));
      try {
        execFileSync("bash", [scaffoldPath], { cwd: tmpDir, stdio: "pipe" });
        stats.behavior.scaffoldsRun++;
        for (const { g, re } of compiled) {
          if (g.target?.source !== "file" || !g.target?.path) continue;
          const file = path.join(tmpDir, g.target.path);
          const matched = re.test(fs.existsSync(file) ? readText(file) : "");
          const mode = g.match ?? "contains";
          if ((mode === "not_contains" ? !matched : matched) && !isGuardRegexGrader(g.name)) {
            fail(`${scope}:${g.name}`, `Vacuous non-guard regex passes on unmodified scaffold (${g.target.path}, match=${mode}, /${g.pattern}/)`);
          }
        }
      } catch (err) { fail(scope, `scaffold.sh failed: ${err.message}`); }
      finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
    }
  }
  return { ok: errors.length === 0, errors, warnings, stats };
}

export function formatReport({ stats, errors, warnings }) {
  const bySkill = Object.entries(stats.trigger.bySkill).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}:${v}`).join(", ");
  return [
    "== Skills ==",
    ...stats.skills.map((s) => `  - ${s.name} [${s.layer}]: ${s.bodyChars} body chars`),
    "== Trigger Queries ==",
    `  total=${stats.trigger.total} (real=${stats.trigger.real}, synthetic=${stats.trigger.synthetic}${stats.trigger.other ? `, other=${stats.trigger.other}` : ""})`,
    ...(bySkill ? [`  by_expected_skill: ${bySkill}`] : []),
    "== Behavior Cases ==",
    `  cases=${stats.behavior.cases}, scaffolds_run=${stats.behavior.scaffoldsRun}, regex_graders=${stats.behavior.regexGraders}`,
    ...(warnings.length ? [`== Warnings (${warnings.length}) ==`, ...warnings.map((w) => `  [WARN] ${w.scope}: ${w.message}`)] : []),
    ...(errors.length ? [`== Errors (${errors.length}) ==`, ...errors.map((e) => `  [FAIL] ${e.scope}: ${e.message}`)] : ["OK: 0 errors."]),
  ].join("\n");
}

const USAGE = "Usage: node evals/scripts/validate-evals.mjs [--root <dir>] [--skip-scaffolds] [--format text|json] [-h|--help]";

export function runCli(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv, strict: true,
    options: {
      root: { type: "string", default: DEFAULT_REPO_ROOT }, "skip-scaffolds": { type: "boolean", default: false },
      format: { type: "string", default: "text" }, help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  if (values.format !== "text" && values.format !== "json") throw new Error(`Invalid --format '${values.format}' (expected 'text' or 'json')`);
  const report = validateRepo({ rootDir: values.root, skipScaffolds: values["skip-scaffolds"] });
  process.stdout.write(`${values.format === "json" ? JSON.stringify(report, null, 2) : formatReport(report)}\n`);
  return report.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try { process.exitCode = runCli(); }
  catch (err) { process.stderr.write(`Error: ${err?.message ?? String(err)}\n`); process.exitCode = 1; }
}
