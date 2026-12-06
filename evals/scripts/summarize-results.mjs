#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const DEFAULT_CASES_DIR = path.join(DEFAULT_REPO_ROOT, "evals/behavior");
const DEFAULT_RESULTS_DIR = path.join(DEFAULT_REPO_ROOT, "evals/behavior/results");
const METRICS = ["score", "passRate", "costUsd", "durationSeconds", "turns"];
const SKILL_PREFIXES = { ae: "auto-execute", bv: "blind-verify", dq: "design-qa", ie: "isolate-explore", lc: "lean-code", dc: "lean-code (legacy)" };

const roundTo = (n, d = 6) => Math.round(n * 10 ** d) / 10 ** d;
const pctDelta = (a, b) => (b > 0 ? roundTo(((a - b) / b) * 100, 4) : null);

export const sanitizeText = (value) => typeof value !== "string" ? "" : value
  .replace(/\/(?:Users|home)\/[^/\s"'`]+(?:\/[^\s"'`),]*)*/g, "<local-path>")
  .replace(/\/private\/tmp\/[^\s"'`),]*/g, "<tmp-path>")
  .replace(/[A-Za-z]:\\Users\\[^\\\s"'`]+(?:\\[^\s"'`),]*)*/g, "<local-path>");

export const inferSkillFromCaseName = (name) => SKILL_PREFIXES[String(name).split("-")[0]] ?? "unknown";
export const mean = (values) => (values.length ? values.reduce((a, v) => a + v, 0) / values.length : null);

export function computeArmMetrics(runs) {
  const list = Array.isArray(runs) ? runs : [];
  const valid = list.filter((r) => r && !r.error && typeof r.score === "number");
  const erroredRuns = list.length - valid.length;
  if (!valid.length) return { runs: 0, erroredRuns, score: null, passRate: null, costUsd: null, durationSeconds: null, turns: null };
  const avg = (fn) => mean(valid.map(fn));
  return {
    runs: valid.length, erroredRuns,
    score: avg((r) => r.score), passRate: avg((r) => (r.passed ? 1 : 0)),
    costUsd: avg((r) => Number(r.costUsd ?? 0)), durationSeconds: avg((r) => Number(r.durationSeconds ?? 0)), turns: avg((r) => Number(r.turns ?? 0)),
  };
}

export function computeDelta(w, wo) {
  if (!w?.runs || !wo?.runs) return null;
  const scoreDelta = roundTo(w.score - wo.score, 6);
  const costDeltaPct = pctDelta(w.costUsd, wo.costUsd);
  return {
    scoreDelta, costDeltaUsd: roundTo(w.costUsd - wo.costUsd, 6), costDeltaPct,
    durationDeltaSeconds: roundTo(w.durationSeconds - wo.durationSeconds, 4),
    durationDeltaPct: pctDelta(w.durationSeconds, wo.durationSeconds),
    turnsDelta: roundTo(w.turns - wo.turns, 4),
    flags: [
      ...(costDeltaPct !== null && costDeltaPct >= 100 ? ["COST_SPIKE"] : []),
      ...(scoreDelta <= 0 && costDeltaPct !== null && costDeltaPct > 20 ? ["LOW_ROI"] : []),
    ],
  };
}

export function discoverActiveCases(casesDir) {
  const map = new Map();
  if (!casesDir || !fs.existsSync(casesDir)) return map;
  for (const rel of fs.globSync("*/case.yaml", { cwd: casesDir }).sort()) {
    const name = path.dirname(rel);
    const raw = fs.readFileSync(path.join(casesDir, rel), "utf8");
    const plugins = [...raw.matchAll(/^\s*-\s+[^\n]*\/skills\/([a-z0-9-]+)/gm)].map((m) => m[1]);
    const tags = raw.match(/^tags:\s*\[([^\]]+)\]/m)?.[1].split(",").map((t) => t.trim()).filter(Boolean) ?? [];
    map.set(name, { skill: plugins[0] ?? inferSkillFromCaseName(name), plugins, tags });
  }
  return map;
}

export function loadResults(resultsDirs) {
  const seen = new Set();
  const records = [];
  for (const dir of Array.isArray(resultsDirs) ? resultsDirs : [resultsDirs]) {
    if (!dir || !fs.existsSync(dir)) continue;
    const direct = path.join(dir, "aggregate-result.json");
    const files = fs.existsSync(direct)
      ? [[path.basename(dir), direct]]
      : fs.globSync("*/aggregate-result.json", { cwd: dir }).map((r) => [path.dirname(r), path.join(dir, r)]);
    for (const [runId, filePath] of files) {
      const real = fs.realpathSync(filePath);
      if (seen.has(real)) continue;
      seen.add(real);
      const data = JSON.parse(fs.readFileSync(real, "utf8"));
      records.push({
        runId, startedAt: data.startedAt ?? runId, claudeVersion: data.claudeVersion ?? null,
        ablation: data.suite?.ablation ?? "unknown", model: data.suite?.modelOverride ?? null,
        judge: data.suite?.judgeModel ?? null, partial: Boolean(data.partial),
        cases: Array.isArray(data.cases) ? data.cases : [],
      });
    }
  }
  return records.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
}

function aggregateRollup(entries) {
  const paired = entries.filter((c) => c.withWithout);
  if (!paired.length) {
    return { casesTotal: entries.length, casesWithWithout: 0, withRuns: 0, withoutRuns: 0, with: null, without: null, delta: null, costSpikeCases: 0, lowRoiCases: 0 };
  }
  const avg = (side) => ({
    runs: paired.reduce((s, c) => s + c.withWithout[side].runs, 0),
    ...Object.fromEntries(METRICS.map((k) => [k, mean(paired.map((c) => c.withWithout[side][k]))])),
  });
  const [withAvg, withoutAvg] = [avg("with"), avg("without")];
  const count = (flag) => paired.filter((c) => c.withWithout.delta.flags.includes(flag)).length;
  return {
    casesTotal: entries.length, casesWithWithout: paired.length, withRuns: withAvg.runs, withoutRuns: withoutAvg.runs,
    with: withAvg, without: withoutAvg, delta: computeDelta(withAvg, withoutAvg),
    costSpikeCases: count("COST_SPIKE"), lowRoiCases: count("LOW_ROI"),
  };
}

export function summarizeResults({ resultsDirs = [DEFAULT_RESULTS_DIR], casesDir = DEFAULT_CASES_DIR, includeLegacy = false } = {}) {
  const active = discoverActiveCases(casesDir);
  const records = loadResults(resultsDirs);
  const latest = { "with-without": new Map(), none: new Map() };
  const [claudeVersions, models, judges] = [new Set(), new Set(), new Set()];
  const allErrored = [];

  for (const rec of records) {
    if (rec.claudeVersion) claudeVersions.add(rec.claudeVersion);
    const bucket = latest[rec.ablation];
    if (!bucket) continue;
    const isWW = rec.ablation === "with-without";
    for (const c of rec.cases) {
      if (!active.has(c.name) && !includeLegacy) continue;
      const withM = computeArmMetrics(c.arms?.with);
      const withoutM = isWW ? computeArmMetrics(c.arms?.without) : null;
      const errs = withM.erroredRuns + (withoutM?.erroredRuns ?? 0);
      const reason = sanitizeText((c.arms?.with?.find((r) => r.error) ?? c.arms?.without?.find((r) => r.error))?.error ?? "unknown");
      if (withM.runs && (!isWW || withoutM.runs)) {
        const prev = bucket.get(c.name);
        if (!prev || rec.startedAt >= prev.startedAt) {
          bucket.set(c.name, {
            startedAt: rec.startedAt, model: rec.model, judge: rec.judge, with: withM,
            ...(isWW ? { without: withoutM, delta: computeDelta(withM, withoutM) } : {}),
            errorReason: errs ? reason : null,
          });
        }
      } else if (errs) {
        allErrored.push({ caseName: c.name, startedAt: rec.startedAt, ablation: rec.ablation, scope: "all-errored", erroredRuns: errs, reason });
      }
    }
  }

  const names = new Set(includeLegacy ? [...active.keys(), ...latest["with-without"].keys(), ...latest.none.keys()] : active.keys());
  const cases = [...names].sort((a, b) => a.localeCompare(b)).map((name) => {
    const info = active.get(name);
    const ww = latest["with-without"].get(name) ?? null;
    const nn = latest.none.get(name) ?? null;
    const newerNone = nn && (!ww || nn.startedAt > ww.startedAt) ? nn : null;
    for (const r of [ww, newerNone]) { if (r?.model) models.add(r.model); if (r?.judge) judges.add(r.judge); }
    return { name, skill: info?.skill ?? inferSkillFromCaseName(name), plugins: info?.plugins ?? [], isLegacy: !info, withWithout: ww, newerNone };
  });

  const partial = (caseName, run, ablation) => {
    const erroredRuns = run ? run.with.erroredRuns + (run.without?.erroredRuns ?? 0) : 0;
    return erroredRuns ? [{ caseName, startedAt: run.startedAt, ablation, scope: "partial-in-selected", erroredRuns, reason: run.errorReason ?? "unknown" }] : [];
  };
  const skippedErrored = [
    ...cases.flatMap((c) => [...partial(c.name, c.withWithout, "with-without"), ...partial(c.name, c.newerNone, "none")]),
    ...allErrored.filter((e) => { const sel = latest[e.ablation].get(e.caseName); return !sel || e.startedAt > sel.startedAt; }),
  ].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.caseName.localeCompare(b.caseName));

  const skills = Object.entries(Object.groupBy(cases, (c) => c.skill))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([skill, list]) => ({ skill, ...aggregateRollup(list) }));

  return {
    meta: {
      claudeVersions: [...claudeVersions].sort(), models: [...models].sort(), judges: [...judges].sort(),
      casesTotal: cases.length,
      casesWithWithout: cases.filter((c) => c.withWithout).length,
      casesSingleArmOnly: cases.filter((c) => !c.withWithout && c.newerNone).length,
      casesUncovered: cases.filter((c) => !c.withWithout && !c.newerNone).length,
      resultFilesScanned: records.length, skippedErroredCount: skippedErrored.length, includeLegacy,
    },
    overall: aggregateRollup(cases), skills, cases, skippedErrored,
  };
}

const fmtNum = (v, d = 2) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(d) : "-");
const fmtSigned = (v, d = 2, s = "") => (typeof v === "number" && Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}${s}` : "-");
const fmtUtc = (iso) => (iso ? `${String(iso).replace("T", " ").slice(0, 16)}Z` : "-");
const fmtRollupFlags = (r) => [r.costSpikeCases && `COST_SPIKE×${r.costSpikeCases}`, r.lowRoiCases && `LOW_ROI×${r.lowRoiCases}`].filter(Boolean).join(", ") || "-";
const fmtPaired = (w, wo, d) => [
  `${fmtNum(w.score)} / ${fmtNum(wo.score)} / ${fmtSigned(d.scoreDelta)}`,
  `\$${fmtNum(w.costUsd, 3)} / \$${fmtNum(wo.costUsd, 3)} / ${fmtSigned(d.costDeltaPct, 1, "%")}`,
  `${fmtNum(w.durationSeconds, 1)} / ${fmtNum(wo.durationSeconds, 1)} / ${fmtSigned(d.durationDeltaPct, 1, "%")}`,
  `${fmtNum(w.turns, 1)} / ${fmtNum(wo.turns, 1)}`,
];
const mdTable = (title, header, sep, rows) => [`## ${title}`, "", header, sep, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const PAIRED_HDR = "Score (W / WO / Δ) | Cost USD (W / WO / Δ%) | Duration s (W / WO / Δ%) | Turns (W / WO) | ROI Flags";

export function formatMarkdown({ meta, overall, skills, cases, skippedErrored }) {
  const rollupRows = skills.map((s) => s.casesWithWithout
    ? [`\`${s.skill}\``, `${s.casesWithWithout}/${s.casesTotal}`, `${s.withRuns}/${s.withoutRuns}`,
        ...fmtPaired(s.with, s.without, s.delta), fmtRollupFlags(s)]
    : [`\`${s.skill}\``, `0/${s.casesTotal}`, "-", "[미확인]", "-", "-", "-", "-"]);
  if (overall.casesWithWithout) {
    const core = ["Overall", `${overall.casesWithWithout}/${overall.casesTotal}`, `${overall.withRuns}/${overall.withoutRuns}`,
      ...fmtPaired(overall.with, overall.without, overall.delta)];
    rollupRows.push([...core.map((c) => `**${c}**`), fmtRollupFlags(overall)]);
  }
  const caseRows = cases.map((c) => {
    if (!c.withWithout) {
      const note = c.newerNone ? "`none` 단일 암만 존재 (`with-without` [미확인])" : "[미확인]";
      return [`\`${c.name}\``, `\`${c.skill}\``, "-", "-", note, "-", "-", "-", "-"];
    }
    const { startedAt, with: w, without: wo, delta } = c.withWithout;
    const errs = (w.erroredRuns ?? 0) + (wo.erroredRuns ?? 0);
    const flags = delta.flags?.length ? delta.flags.map((f) => `\`${f}\``).join(", ") : "-";
    return [`\`${c.name}\``, `\`${c.skill}\``, fmtUtc(startedAt), errs ? `${w.runs}/${wo.runs} (${errs} err)` : `${w.runs}/${wo.runs}`,
      ...fmtPaired(w, wo, delta), flags];
  });
  const newerNone = cases.filter((c) => c.newerNone).map(({ name, skill, newerNone: { startedAt, with: w }, withWithout }) => [
    `\`${name}\``, `\`${skill}\``, fmtUtc(startedAt), w.runs, fmtNum(w.score),
    `\$${fmtNum(w.costUsd, 3)}`, fmtNum(w.durationSeconds, 1), fmtNum(w.turns, 1), withWithout ? fmtNum(withWithout.with.score) : "-",
  ]);
  const errRows = skippedErrored.map((e) => [
    `\`${e.caseName}\``, fmtUtc(e.startedAt), `\`${e.ablation}\``, `\`${e.scope}\``, e.erroredRuns, sanitizeText(e.reason),
  ]);
  const sections = [
    mdTable("Per-Skill Rollup (`with` vs `without`)",
      `| Skill | Cases (W/WO) | Runs (W/WO) | ${PAIRED_HDR} |`, "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |", rollupRows),
    mdTable("Per-Case Paired Results (Latest `with-without`)",
      `| Case | Skill | Run (UTC) | Runs (W/WO) | ${PAIRED_HDR} |`, "| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |", caseRows),
    ...(newerNone.length ? [mdTable("Newer Single-Arm Checks (`--ablation none`)",
      "| Case | Skill | Run (UTC) | Runs | Score | Cost USD | Duration s | Turns | Prior WW With-Score |",
      "| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |", newerNone)] : []),
    ...(errRows.length ? [mdTable("Skipped Errored Runs",
      "| Case | Run (UTC) | Ablation | Scope | Errored Runs | Reason |",
      "| :--- | :---: | :---: | :---: | :---: | :--- |", errRows)] : []),
    `_Scanned ${meta.resultFilesScanned} result file(s); active cases: ${meta.casesTotal} ` +
      `(${meta.casesWithWithout} paired \`with-without\`, ${meta.casesSingleArmOnly} \`none\`-only, ${meta.casesUncovered} uncovered). ` +
      `ROI thresholds: \`COST_SPIKE\` ≥ +100% cost Δ, \`LOW_ROI\` score Δ ≤ 0 with cost Δ > +20%._`,
  ];
  return sanitizeText(sections.join("\n\n"));
}

const USAGE = `Usage: node evals/scripts/summarize-results.mjs [options]
Options: --results-dir <dir> (repeatable), --cases-dir <dir>, --format markdown|json, --include-legacy, --out <file>, -h|--help`;

export function runCli(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv, strict: true,
    options: {
      "results-dir": { type: "string", multiple: true }, "cases-dir": { type: "string", default: DEFAULT_CASES_DIR },
      format: { type: "string", default: "markdown" }, "include-legacy": { type: "boolean", default: false },
      out: { type: "string" }, help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  if (values.format !== "markdown" && values.format !== "json") throw new Error(`Unsupported --format "${values.format}". Expected "markdown" or "json".`);
  const summary = summarizeResults({
    resultsDirs: values["results-dir"]?.length ? values["results-dir"] : [DEFAULT_RESULTS_DIR],
    casesDir: values["cases-dir"], includeLegacy: values["include-legacy"],
  });
  const output = values.format === "json" ? sanitizeText(JSON.stringify(summary, null, 2)) : formatMarkdown(summary);
  if (values.out) fs.writeFileSync(values.out, `${output}\n`, "utf8");
  else process.stdout.write(`${output}\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try { process.exitCode = runCli(); }
  catch (err) { process.stderr.write(`Error: ${sanitizeText(err?.message ?? String(err))}\n`); process.exitCode = 1; }
}
