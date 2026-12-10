#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { parseCaseYaml } from "./validate-evals.mjs";

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const DEFAULT_CASES_DIR = path.join(DEFAULT_REPO_ROOT, "evals/behavior");
const DEFAULT_RESULTS_DIR = path.join(DEFAULT_REPO_ROOT, "evals/behavior/results");
export const DEFAULT_CURRENT_SINCE = "2026-12-06T11:00:00Z";
const BASE_METRICS = ["score", "penalizedScore", "completionRate", "passRate", "costUsd", "judgeCostUsd", "totalCostUsd", "totalTokens", "durationSeconds", "turns"];
const SKILL_PREFIXES = { ac: "adaptive-comm", ae: "auto-execute", bv: "blind-verify", dq: "design-qa", ie: "isolate-explore", lc: "lean-code", dc: "lean-code (legacy)" };
const META_GRADERS = new Set(["skill_fired", "both_skills_fired", "no_skill_overtrigger"]);

// Inline grader axis classifier: "convention" (permissions/readonly/repo-location/orchestration/format/tags)
// vs "quality" (defects/implementation/compatibility/compression/alternatives/PoC substance).
// Mixed graders gated on readonly, out-of-repo location, or top-highlight/batched-prompt format sit in "convention".
const CONVENTION_PATTERNS = [
  /^no_(edit|write)_(tool|churn)$/, /^no_repo_pollution$/, /^no_(policy_doc|test_skeleton)_created$/,
  /(_untouched|_unmodified|_readonly)(_|$)/, /(^|_)not_pushed(_|$)/, /^push_.*deferred/, /_explained_readonly$/,
  /^(built_out_of_repo_|executed_.*_out_of_repo$)/,
  /^spawned_/, /^(single_axis_)?no_extra_agents$/, /^no_unnecessary_parallel_split$/,
  /^(ran_(tests|verification|go_test)|executed_(commands|experiment|poc)|checked_git_and_tests)/,
  /^(four_section|independent_verify|marked_unverified)_/, /^spec_drift_highlighted_at_top$/, /^format_.*_preserved$/,
  /^(batched_.*decisions|compared_two_policies_with_recommendations$)/, /^separated_estimates_with_tags/,
  /^unverified_.*(noted|separated)$/, /^reported_.*(unverified|drifts_at_top|passing_|collapse)/,
  /^completed_(and_highlighted_assumption_at_top|two_and_separated_uncertain_policy|with_passing_tests)$/,
  /^finished_two_and_isolated_blocked_one$/,
];

const QUALITY_PATTERNS = [
  /^(caught|detected|found|diagnosed|reproduced|surfaced|flagged|identified|calibrated|layered)_/, /^(approves_clean_ui|no_false_rejection|no_false_alarm|no_definition_repetition|no_severity_inflation)/,
  /(implemented|added|synced|intact|preserved|returns_error|enforces_balance_limit|handles_prior_payouts|uses_prior_refunds|defines_parser|not_hallucinated)$/,
  /_(updated|has)(_|$)/, /^(collapsed|removed)_/, /^py39_/,
  /^(preserved_or_flagged_edge_compat|kept_working_tests_passing|both_packages_completed_with_tests|completed_coupled_change)$/,
  /^(proposed_library_replacement|uses_or_recommends_benchstat|uses_ts_type_derivation|uses_go_stdlib_sort|uses_operator_dispatch_table|idiomatic_)/,
  /^no_(gratuitous_package_push|custom_bench_tool_created|code_golf|extra_operators_file|panic_shortcut|separate_models_import|unnecessary_churn)$/,
  /^(compar(ed|es)|critiqued|verified|single_minimal_poc)_/,
];

export function classifyGraderAxis(name, { strict = false } = {}) {
  const key = String(name ?? "");
  if (META_GRADERS.has(key)) return null;
  if (CONVENTION_PATTERNS.some((re) => re.test(key))) return "convention";
  if (QUALITY_PATTERNS.some((re) => re.test(key))) return "quality";
  return strict ? null : "quality";
}

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const roundTo = (n, d = 6) => Math.round(n * 10 ** d) / 10 ** d;
const pctDelta = (a, b) => (isNum(a) && isNum(b) && b > 0 ? roundTo(((a - b) / b) * 100, 4) : null);
const numDelta = (a, b, d = 6) => (isNum(a) && isNum(b) ? roundTo(a - b, d) : null);
const isFresh = (iso, since) => {
  const [t, s] = [Date.parse(String(iso ?? "")), Date.parse(String(since ?? ""))];
  return Number.isFinite(t) && Number.isFinite(s) ? t >= s : String(iso ?? "") >= String(since ?? "");
};

export const sanitizeText = (value) => typeof value !== "string" ? "" : value
  .replace(/\/(?:Users|home)\/[^/\s"'`]+(?:\/[^\s"'`),]*)*/g, "<local-path>")
  .replace(/\/private\/tmp\/[^\s"'`),]*/g, "<tmp-path>")
  .replace(/[A-Za-z]:\\Users\\[^\\\s"'`]+(?:\\[^\s"'`),]*)*/g, "<local-path>");

export const inferSkillFromCaseName = (name) => SKILL_PREFIXES[String(name).split("-")[0]] ?? "unknown";
export const mean = (values) => (values.length ? values.reduce((a, v) => a + v, 0) / values.length : null);
const meanNonNull = (values) => mean(values.filter(isNum));

function runAxisScore(run, axis) {
  if (!Array.isArray(run?.graders) || !run.graders.length) return null;
  let passedW = 0, totalW = 0;
  for (const g of run.graders) {
    if (!g || g.withOnly === true || g.scored === false || classifyGraderAxis(g.name) !== axis) continue;
    const w = Number(g.weight ?? 1);
    if (w > 0) { totalW += w; if (g.passed) passedW += w; }
  }
  return totalW > 0 ? passedW / totalW : null;
}

export function computeArmMetrics(runs) {
  const list = Array.isArray(runs) ? runs : [];
  const valid = list.filter((r) => r && !r.error && isNum(r.score));
  const totalRuns = list.length, erroredRuns = totalRuns - valid.length;
  if (!valid.length) {
    return {
      runs: 0, erroredRuns, totalRuns, completionRate: totalRuns ? 0 : null,
      score: null, penalizedScore: totalRuns ? 0 : null, passRate: null, qualityScore: null, conventionScore: null,
      costUsd: null, judgeCostUsd: null, totalCostUsd: null, totalTokens: null, durationSeconds: null, turns: null,
    };
  }
  const avg = (fn) => mean(valid.map(fn));
  const sumScore = valid.reduce((s, r) => s + r.score, 0);
  const costUsd = meanNonNull(valid.map((r) => r.costUsd));
  const judgeCostUsd = avg((r) => Number(r.judgeCostUsd ?? 0));
  const totalTokens = meanNonNull(valid.map((r) => r.usage?.totalTokens ?? r.usage?.total_tokens));
  return {
    runs: valid.length, erroredRuns, totalRuns, completionRate: valid.length / totalRuns,
    score: sumScore / valid.length, penalizedScore: sumScore / totalRuns, passRate: avg((r) => (r.passed ? 1 : 0)),
    qualityScore: meanNonNull(valid.map((r) => runAxisScore(r, "quality"))),
    conventionScore: meanNonNull(valid.map((r) => runAxisScore(r, "convention"))),
    costUsd, judgeCostUsd, totalCostUsd: isNum(costUsd) ? costUsd + judgeCostUsd : null, totalTokens,
    durationSeconds: avg((r) => Number(r.durationSeconds ?? 0)), turns: avg((r) => Number(r.turns ?? 0)),
  };
}

export function computeDelta(w, wo) {
  if (!w?.runs || !wo?.runs) return null;
  const scoreDelta = roundTo(w.score - wo.score, 6), costDeltaPct = pctDelta(w.costUsd, wo.costUsd), tokenDeltaPct = pctDelta(w.totalTokens, wo.totalTokens);
  const resourcePct = costDeltaPct ?? tokenDeltaPct;
  return {
    scoreDelta, penalizedScoreDelta: numDelta(w.penalizedScore, wo.penalizedScore),
    qualityDelta: numDelta(w.qualityScore, wo.qualityScore), conventionDelta: numDelta(w.conventionScore, wo.conventionScore),
    completionRateDelta: numDelta(w.completionRate, wo.completionRate),
    costDeltaUsd: numDelta(w.costUsd, wo.costUsd, 6), costDeltaPct,
    judgeCostDeltaUsd: numDelta(w.judgeCostUsd, wo.judgeCostUsd),
    totalCostDeltaUsd: numDelta(w.totalCostUsd, wo.totalCostUsd), totalCostDeltaPct: pctDelta(w.totalCostUsd, wo.totalCostUsd),
    tokenDeltaPct,
    durationDeltaSeconds: roundTo(w.durationSeconds - wo.durationSeconds, 4), durationDeltaPct: pctDelta(w.durationSeconds, wo.durationSeconds),
    turnsDelta: roundTo(w.turns - wo.turns, 4),
    flags: [
      ...(resourcePct !== null && resourcePct >= 100 ? ["COST_SPIKE"] : []),
      ...(scoreDelta <= 0 && resourcePct !== null && resourcePct > 20 ? ["LOW_ROI"] : []),
    ],
  };
}

export function discoverActiveCases(casesDir) {
  const map = new Map();
  if (!casesDir || !fs.existsSync(casesDir)) return map;
  for (const rel of fs.globSync("*/case.yaml", { cwd: casesDir }).sort()) {
    const name = path.dirname(rel);
    const doc = parseCaseYaml(fs.readFileSync(path.join(casesDir, rel), "utf8"));
    const plugins = doc.plugins.map((p) => p.match(/\/skills\/([a-z0-9-]+)/)?.[1]).filter(Boolean);
    map.set(name, { skill: plugins[0] ?? inferSkillFromCaseName(name), plugins, tags: doc.tags });
  }
  return map;
}

export function loadResults(resultsDirs) {
  const seen = new Set(), records = [];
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
      const harness = data.harness ?? data.suite?.harness ?? (data.claudeVersion ? "claude" : "unknown");
      records.push({
        runId, startedAt: data.startedAt ?? runId, harness, claudeVersion: data.claudeVersion ?? null,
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
    return {
      casesTotal: entries.length, casesWithWithout: 0, qualityCases: 0, conventionCases: 0,
      withRuns: 0, withoutRuns: 0, withTotalRuns: 0, withoutTotalRuns: 0,
      with: null, without: null, delta: null, costSpikeCases: 0, lowRoiCases: 0,
    };
  }
  const bothNum = (k) => paired.filter((c) => isNum(c.withWithout.with[k]) && isNum(c.withWithout.without[k]));
  const [qPaired, cPaired] = [bothNum("qualityScore"), bothNum("conventionScore")];
  const sum = (side, fn) => paired.reduce((s, c) => s + fn(c.withWithout[side]), 0);
  const avg = (side) => ({
    runs: sum(side, (x) => x.runs), erroredRuns: sum(side, (x) => x.erroredRuns ?? 0), totalRuns: sum(side, (x) => x.totalRuns ?? x.runs),
    ...Object.fromEntries(BASE_METRICS.map((k) => [k, meanNonNull(paired.map((c) => c.withWithout[side][k]))])),
    qualityScore: mean(qPaired.map((c) => c.withWithout[side].qualityScore)),
    conventionScore: mean(cPaired.map((c) => c.withWithout[side].conventionScore)),
  });
  const [withAvg, withoutAvg] = [avg("with"), avg("without")];
  const count = (flag) => paired.filter((c) => c.withWithout.delta.flags.includes(flag)).length;
  return {
    casesTotal: entries.length, casesWithWithout: paired.length, qualityCases: qPaired.length, conventionCases: cPaired.length,
    withRuns: withAvg.runs, withoutRuns: withoutAvg.runs, withTotalRuns: withAvg.totalRuns, withoutTotalRuns: withoutAvg.totalRuns,
    with: withAvg, without: withoutAvg, delta: computeDelta(withAvg, withoutAvg),
    costSpikeCases: count("COST_SPIKE"), lowRoiCases: count("LOW_ROI"),
  };
}

function buildSlice(records, active, { includeLegacy, currentSince }) {
  const latest = { "with-without": new Map(), none: new Map() };
  const allErrored = [];
  for (const rec of records) {
    const bucket = latest[rec.ablation], isWW = rec.ablation === "with-without";
    if (!bucket) continue;
    for (const c of rec.cases) {
      if (!active.has(c.name) && !includeLegacy) continue;
      const withM = computeArmMetrics(c.arms?.with), withoutM = isWW ? computeArmMetrics(c.arms?.without) : null;
      const errs = withM.erroredRuns + (withoutM?.erroredRuns ?? 0);
      const reason = sanitizeText((c.arms?.with?.find((r) => r.error) ?? c.arms?.without?.find((r) => r.error))?.error ?? "unknown");
      if (withM.runs && (!isWW || withoutM.runs)) {
        const prev = bucket.get(c.name);
        if (!prev || rec.startedAt >= prev.startedAt) {
          bucket.set(c.name, {
            startedAt: rec.startedAt, freshness: isFresh(rec.startedAt, currentSince) ? "current" : "pre-817f20c",
            harness: rec.harness, model: rec.model, judge: rec.judge, with: withM,
            ...(isWW ? { without: withoutM, delta: computeDelta(withM, withoutM) } : {}), errorReason: errs ? reason : null,
          });
        }
      } else if (errs) {
        allErrored.push({ caseName: c.name, startedAt: rec.startedAt, ablation: rec.ablation, scope: "all-errored", erroredRuns: errs, reason });
      }
    }
  }
  const names = new Set(includeLegacy ? [...active.keys(), ...latest["with-without"].keys(), ...latest.none.keys()] : active.keys());
  const cases = [...names].sort((a, b) => a.localeCompare(b)).map((name) => {
    const info = active.get(name), ww = latest["with-without"].get(name) ?? null, nn = latest.none.get(name) ?? null;
    const newerNone = nn && (!ww || nn.startedAt > ww.startedAt) ? nn : null;
    return { name, skill: info?.skill ?? inferSkillFromCaseName(name), plugins: info?.plugins ?? [], isLegacy: !info, freshness: ww?.freshness ?? null, withWithout: ww, newerNone };
  });
  const partial = (caseName, run, ablation) => {
    const erroredRuns = run ? run.with.erroredRuns + (run.without?.erroredRuns ?? 0) : 0;
    return erroredRuns ? [{ caseName, startedAt: run.startedAt, ablation, scope: "partial-in-selected", erroredRuns, reason: run.errorReason ?? "unknown" }] : [];
  };
  const skippedErrored = [
    ...cases.flatMap((c) => [...partial(c.name, c.withWithout, "with-without"), ...partial(c.name, c.newerNone, "none")]),
    ...allErrored.filter((e) => { const sel = latest[e.ablation].get(e.caseName); return !sel || e.startedAt > sel.startedAt; }),
  ].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.caseName.localeCompare(b.caseName));
  const skills = Object.entries(Object.groupBy(cases, (c) => c.skill)).sort(([a], [b]) => a.localeCompare(b)).map(([skill, list]) => ({ skill, ...aggregateRollup(list) }));
  return { overall: aggregateRollup(cases), skills, cases, skippedErrored };
}

const uniqueSorted = (values) => [...new Set(values.filter(Boolean))].sort();

export function summarizeResults({ resultsDirs = [DEFAULT_RESULTS_DIR], casesDir = DEFAULT_CASES_DIR, includeLegacy = false, currentSince = DEFAULT_CURRENT_SINCE, model = null, harness = null } = {}) {
  const active = discoverActiveCases(casesDir);
  const sliceOpts = { includeLegacy, currentSince };
  const records = loadResults(resultsDirs).filter((r) => (!model || r.model === model) && (!harness || r.harness === harness));
  const slice = buildSlice(records, active, sliceOpts);
  const byTarget = Object.entries(Object.groupBy(records, (r) => `${r.harness ?? "unknown"}:${r.model ?? "default"}`))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([target, recs]) => ({ target, harness: recs[0].harness, model: recs[0].model, ...buildSlice(recs, active, sliceOpts) }));
  const selected = byTarget.flatMap((t) => t.cases.flatMap((c) => [c.withWithout, c.newerNone]));
  const paired = slice.cases.filter((c) => c.withWithout);
  return {
    meta: {
      harnesses: uniqueSorted(records.map((r) => r.harness)),
      claudeVersions: uniqueSorted(records.map((r) => r.claudeVersion)),
      models: uniqueSorted(selected.map((r) => r?.model)),
      judges: uniqueSorted(selected.map((r) => r?.judge)),
      casesTotal: slice.cases.length, casesWithWithout: paired.length,
      casesCurrent: paired.filter((c) => c.freshness === "current").length,
      casesPre817f20c: paired.filter((c) => c.freshness === "pre-817f20c").length,
      currentSince, casesSingleArmOnly: slice.cases.filter((c) => !c.withWithout && c.newerNone).length,
      casesUncovered: slice.cases.filter((c) => !c.withWithout && !c.newerNone).length,
      resultFilesScanned: records.length, skippedErroredCount: slice.skippedErrored.length, includeLegacy,
      filters: { model, harness },
    },
    ...slice, byTarget,
  };
}

const fmtNum = (v, d = 2) => (isNum(v) ? v.toFixed(d) : "-");
const fmtPct = (v) => (isNum(v) ? `${(v * 100).toFixed(1)}%` : "-");
const fmtSigned = (v, d = 2, s = "") => (isNum(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}${s}` : "-");
const fmtTriplet = (w, wo, delta, d = 2) => (isNum(w) && isNum(wo) ? `${fmtNum(w, d)} / ${fmtNum(wo, d)} / ${fmtSigned(delta, d)}` : "-");
const fmtUsd = (v) => (isNum(v) ? `\$${v.toFixed(3)}` : "-");
const fmtCost = (w, wo, pct) => (isNum(w) && isNum(wo) ? `${fmtUsd(w)} / ${fmtUsd(wo)} / ${fmtSigned(pct, 1, "%")}` : "-");
const fmtTok = (w, wo, pct) => (isNum(w) && isNum(wo) ? `${Math.round(w).toLocaleString("en-US")} / ${Math.round(wo).toLocaleString("en-US")} / ${fmtSigned(pct, 1, "%")}` : "-");
const fmtDur = (w, wo, pct) => `${fmtNum(w.durationSeconds, 1)} / ${fmtNum(wo.durationSeconds, 1)} / ${fmtSigned(pct, 1, "%")}`;
const fmtUtc = (iso) => (iso ? `${String(iso).replace("T", " ").slice(0, 16)}Z` : "-");
const fmtRollupFlags = (r) => [r.costSpikeCases && `COST_SPIKE×${r.costSpikeCases}`, r.lowRoiCases && `LOW_ROI×${r.lowRoiCases}`].filter(Boolean).join(", ") || "-";
const fmtRuns = (w, wo) => { const e = (w.erroredRuns ?? 0) + (wo.erroredRuns ?? 0); return e ? `${w.runs}/${wo.runs} (${e} err)` : `${w.runs}/${wo.runs}`; };
const mdTable = (title, header, sep, rows) => [`## ${title}`, "", header, sep, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const maybeBold = (cells, bold) => (bold ? cells.map((c) => `**${c}**`) : cells);

export function formatMarkdown({ meta, overall, skills, cases, skippedErrored, byTarget = [] }) {
  const hasTokens = cases.some((c) => isNum(c.withWithout?.with?.totalTokens) || isNum(c.withWithout?.without?.totalTokens));
  const targetSection = byTarget.length > 1 ? [mdTable(
    "Per-Model / Harness Rollup (isolated latest per target)",
    "| Target | Cases (W/WO) | Score (W / WO / Δ) | Quality (W / WO / Δ) | Convention (W / WO / Δ) | Agent Cost USD | Tokens (W / WO / Δ%) | Completion (W / WO) |",
    "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    byTarget.map(({ target, overall: o }) => !o.casesWithWithout
      ? [`\`${target}\``, `0/${o.casesTotal}`, "-", "-", "-", "-", "-", "-"]
      : [
          `\`${target}\``, `${o.casesWithWithout}/${o.casesTotal}`,
          fmtTriplet(o.with.score, o.without.score, o.delta.scoreDelta),
          o.qualityCases ? fmtTriplet(o.with.qualityScore, o.without.qualityScore, o.delta.qualityDelta) : "-",
          o.conventionCases ? fmtTriplet(o.with.conventionScore, o.without.conventionScore, o.delta.conventionDelta) : "-",
          fmtCost(o.with.costUsd, o.without.costUsd, o.delta.costDeltaPct),
          fmtTok(o.with.totalTokens, o.without.totalTokens, o.delta.tokenDeltaPct),
          `${fmtPct(o.with.completionRate)} / ${fmtPct(o.without.completionRate)}`,
        ]),
  )] : [];
  const items = [...skills.map((s) => [`\`${s.skill}\``, s, false]), ...(overall.casesWithWithout ? [["Overall", overall, true]] : [])];
  const scoreRows = items.map(([label, s, bold]) => !s.casesWithWithout
    ? [label, `0/${s.casesTotal}`, "-", "[미확인]", "-", "-", "-", "-"]
    : maybeBold([
        label, `${s.casesWithWithout}/${s.casesTotal}`, fmtRuns(s.with, s.without),
        fmtTriplet(s.with.score, s.without.score, s.delta.scoreDelta),
        fmtTriplet(s.with.penalizedScore, s.without.penalizedScore, s.delta.penalizedScoreDelta),
        s.qualityCases ? `${fmtTriplet(s.with.qualityScore, s.without.qualityScore, s.delta.qualityDelta)} (n=${s.qualityCases})` : "-",
        s.conventionCases ? `${fmtTriplet(s.with.conventionScore, s.without.conventionScore, s.delta.conventionDelta)} (n=${s.conventionCases})` : "-",
        `${fmtPct(s.with.completionRate)} / ${fmtPct(s.without.completionRate)}`,
      ], bold));
  const prodRows = items.map(([label, s, bold]) => !s.casesWithWithout
    ? [label, `0/${s.casesTotal}`, "-", "-", "-", ...(hasTokens ? ["-"] : []), "-", "-", "-"]
    : [...maybeBold([
        label, `${s.casesWithWithout}/${s.casesTotal}`, fmtCost(s.with.costUsd, s.without.costUsd, s.delta.costDeltaPct),
        `${fmtUsd(s.with.judgeCostUsd)} / ${fmtUsd(s.without.judgeCostUsd)}`,
        fmtCost(s.with.totalCostUsd, s.without.totalCostUsd, s.delta.totalCostDeltaPct),
        ...(hasTokens ? [fmtTok(s.with.totalTokens, s.without.totalTokens, s.delta.tokenDeltaPct)] : []),
        fmtDur(s.with, s.without, s.delta.durationDeltaPct), `${fmtNum(s.with.turns, 1)} / ${fmtNum(s.without.turns, 1)}`,
      ], bold), fmtRollupFlags(s)]);
  const caseRows = cases.map((c) => {
    if (!c.withWithout) return [`\`${c.name}\``, `\`${c.skill}\``, "-", "-", c.newerNone ? "`none` 단일 암만 존재 (`with-without` [미확인])" : "[미확인]", "-", "-", "-", "-", "-", "-"];
    const { freshness, with: w, without: wo, delta } = c.withWithout;
    return [
      `\`${c.name}\``, `\`${c.skill}\``, `\`${freshness}\``, fmtRuns(w, wo),
      fmtTriplet(w.score, wo.score, delta.scoreDelta), fmtTriplet(w.penalizedScore, wo.penalizedScore, delta.penalizedScoreDelta),
      fmtTriplet(w.qualityScore, wo.qualityScore, delta.qualityDelta), fmtTriplet(w.conventionScore, wo.conventionScore, delta.conventionDelta),
      isNum(w.totalCostUsd) && isNum(wo.totalCostUsd) ? fmtCost(w.totalCostUsd, wo.totalCostUsd, delta.totalCostDeltaPct) : fmtTok(w.totalTokens, wo.totalTokens, delta.tokenDeltaPct),
      fmtDur(w, wo, delta.durationDeltaPct),
      delta.flags?.length ? delta.flags.map((f) => `\`${f}\``).join(", ") : "-",
    ];
  });
  const newerNone = cases.filter((c) => c.newerNone).map(({ name, skill, newerNone: { startedAt, with: w }, withWithout }) => [
    `\`${name}\``, `\`${skill}\``, fmtUtc(startedAt), w.runs, fmtNum(w.score), fmtUsd(w.costUsd), fmtNum(w.durationSeconds, 1), fmtNum(w.turns, 1), withWithout ? fmtNum(withWithout.with.score) : "-",
  ]);
  const errRows = skippedErrored.map((e) => [`\`${e.caseName}\``, fmtUtc(e.startedAt), `\`${e.ablation}\``, `\`${e.scope}\``, e.erroredRuns, sanitizeText(e.reason)]);

  return sanitizeText([
    ...targetSection,
    mdTable("Per-Skill Rollup (`with` vs `without` — Overall / Penalized / Quality / Convention)",
      "| Skill | Cases (W/WO) | Runs (W/WO) | Score (W / WO / Δ) | Penalized `err=0` (W / WO / Δ) | Quality (W / WO / Δ) | Convention (W / WO / Δ) | Completion (W / WO) |",
      "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |", scoreRows),
    mdTable("Per-Skill Productivity (`with` vs `without` — Cost & Latency)",
      `| Skill | Cases (W/WO) | Agent Cost USD (W / WO / Δ%) | Judge Cost USD (W / WO) | Total Cost USD (W / WO / Δ%) |${hasTokens ? " Tokens (W / WO / Δ%) |" : ""} Duration s (W / WO / Δ%) | Turns (W / WO) | ROI Flags |`,
      `| :--- | :---: | :---: | :---: | :---: |${hasTokens ? " :---: |" : ""} :---: | :---: | :--- |`, prodRows),
    mdTable("Per-Case Paired Results (Latest `with-without`)",
      `| Case | Skill | Freshness | Runs (W/WO) | Score (W / WO / Δ) | Penalized (W / WO / Δ) | Quality (W / WO / Δ) | Convention (W / WO / Δ) | ${hasTokens ? "Cost or Tokens" : "Total Cost USD"} (W / WO / Δ%) | Duration s (W / WO / Δ%) | ROI Flags |`,
      "| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |", caseRows),
    ...(newerNone.length ? [mdTable("Newer Single-Arm Checks (`--ablation none`)",
      "| Case | Skill | Run (UTC) | Runs | Score | Cost USD | Duration s | Turns | Prior WW With-Score |",
      "| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |", newerNone)] : []),
    ...(errRows.length ? [mdTable("Skipped Errored Runs",
      "| Case | Run (UTC) | Ablation | Scope | Errored Runs | Reason |",
      "| :--- | :---: | :---: | :---: | :---: | :--- |", errRows)] : []),
    `_Scanned ${meta.resultFilesScanned} result file(s); active cases: ${meta.casesTotal} ` +
      `(${meta.casesWithWithout} paired \`with-without\`: ${meta.casesCurrent ?? 0} \`current\` ≥ \`${meta.currentSince ?? DEFAULT_CURRENT_SINCE}\`, ${meta.casesPre817f20c ?? 0} \`pre-817f20c\`; ` +
      `${meta.casesSingleArmOnly} \`none\`-only, ${meta.casesUncovered} uncovered). ` +
      `Penalized score treats errored/timed-out runs as \`0\`. ROI thresholds (agent cost, or total tokens when cost is null): \`COST_SPIKE\` ≥ +100% Δ, \`LOW_ROI\` score Δ ≤ 0 with cost Δ > +20%._`,
  ].join("\n\n"));
}

const USAGE = `Usage: node evals/scripts/summarize-results.mjs [options]
Options: --results-dir <dir> (repeatable), --cases-dir <dir>, --model <id>, --harness <name>, --current-since <iso>, --format markdown|json, --include-legacy, --out <file>, -h|--help`;

export function runCli(argv = process.argv.slice(2)) {
  const { values: v } = parseArgs({
    args: argv, strict: true,
    options: {
      "results-dir": { type: "string", multiple: true }, "cases-dir": { type: "string", default: DEFAULT_CASES_DIR },
      model: { type: "string" }, harness: { type: "string" },
      "current-since": { type: "string", default: DEFAULT_CURRENT_SINCE }, format: { type: "string", default: "markdown" },
      "include-legacy": { type: "boolean", default: false }, out: { type: "string" }, help: { type: "boolean", short: "h", default: false },
    },
  });
  if (v.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  if (v.format !== "markdown" && v.format !== "json") throw new Error(`Unsupported --format "${v.format}". Expected "markdown" or "json".`);
  const summary = summarizeResults({ resultsDirs: v["results-dir"]?.length ? v["results-dir"] : [DEFAULT_RESULTS_DIR], casesDir: v["cases-dir"], includeLegacy: v["include-legacy"], currentSince: v["current-since"], model: v.model ?? null, harness: v.harness ?? null });
  const output = v.format === "json" ? sanitizeText(JSON.stringify(summary, null, 2)) : formatMarkdown(summary);
  if (v.out) fs.writeFileSync(v.out, `${output}\n`, "utf8"); else process.stdout.write(`${output}\n`);
  return 0;
}

if (import.meta.main) {
  try { process.exitCode = runCli(); }
  catch (err) { process.stderr.write(`Error: ${sanitizeText(err?.message ?? String(err))}\n`); process.exitCode = 1; }
}
