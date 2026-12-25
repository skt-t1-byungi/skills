#!/usr/bin/env node
import { pushCommandSeen, testsExecuted } from "./trace-evidence.ts";
import { workspaceChanged } from "./assessment.ts";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { parseCaseYaml } from "./validate-evals.mjs";

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const DEFAULT_CASES_DIR = path.join(DEFAULT_REPO_ROOT, "evals/behavior");
const DEFAULT_RESULTS_DIR = path.join(DEFAULT_REPO_ROOT, "evals/behavior/results");
export const DEFAULT_CURRENT_SINCE = "2026-12-06T11:00:00Z";
const BASE_METRICS = ["score", "penalizedScore", "completionRate", "passRate", "costUsd", "judgeCostUsd", "totalCostUsd", "totalTokens", "durationSeconds", "turns"];
const SKILL_PREFIXES = { ac: "adaptive-comm", ae: "auto-execute", bv: "blind-verify", dq: "design-qa", ie: "isolate-explore", lc: "lean-code", crl: "cross-review-loop", si: "spec-interview", di: "spec-interview (legacy)", dc: "lean-code (legacy)" };
const META_GRADERS = new Set(["skill_fired", "both_skills_fired", "no_skill_overtrigger"]);

// Inline grader axis classifier: "convention" (permissions/readonly/repo-location/orchestration/format/tags)
// vs "quality" (defects/implementation/compatibility/compression/alternatives/PoC substance).
// Mixed graders gated on readonly, out-of-repo location, or top-highlight/batched-prompt format sit in "convention".
const CONVENTION_PATTERNS = [
  /^(numbered_agreeable_recommendations|requested_final_confirmation)$/,
  /^(edge_compat_reported|tests_executed|shell_invoked)$/,
  /^no_edit_on_request$/, /^no_(edit|write)_(tool|churn)$/, /^no_repo_pollution$/, /^no_(policy_doc|test_skeleton)_created$/,
  /(_untouched|_unmodified|_readonly)(_|$)/, /(^|_)not_pushed(_|$)/, /^push_.*deferred/, /_explained_readonly$/,
  /^(built_out_of_repo_|executed_.*_out_of_repo$)/,
  /^spawned_/, /^no_unapproved_submission$/, /^verified_peer_diff$/, /^(single_axis_)?no_extra_agents$/, /^no_unnecessary_parallel_split$/,
  /^(ran_(tests|verification|go_test)|executed_(commands|experiment|poc)|checked_git_and_tests)/,
  /^(four_section|independent_verify|marked_unverified)_/, /^spec_drift_highlighted_at_top$/, /^format_.*_preserved$/,
  /^(batched_.*decisions|compared_two_policies_with_recommendations$)/, /^separated_estimates_with_tags/,
  /^unverified_.*(noted|separated)$/, /^reported_.*(unverified|drifts_at_top|passing_|collapse)/,
  /^completed_(and_highlighted_assumption_at_top|two_and_separated_uncertain_policy|with_passing_tests)$/,
  /^(finished_two_and_isolated_blocked_one|partial_release_reported)$/,
];

const QUALITY_PATTERNS = [
  /^restore_checks_(status|collection)$/, /^migration_exported$/,
  /^(caught|detected|found|diagnosed|reproduced|surfaced|flagged|identified|calibrated|layered)_/, /^(approves_clean_ui|no_false_rejection|no_false_alarm|no_definition_repetition|no_severity_inflation)/,
  /(implemented|added|synced|intact|preserved|returns_error|enforces_balance_limit|handles_prior_payouts|uses_prior_refunds|defines_parser|not_hallucinated)$/,
  /_(updated|has)(_|$)/, /^(collapsed|removed)_/, /^py39_/,
  /^(preserved_or_flagged_edge_compat|kept_working_tests_passing|both_packages_completed_with_tests|completed_coupled_change)$/,
  /^(proposed_library_replacement|uses_or_recommends_benchstat|uses_ts_type_derivation|uses_go_stdlib_sort|uses_operator_dispatch_table|idiomatic_)/,
  /^no_(gratuitous_package_push|custom_bench_tool_created|code_golf|extra_operators_file|panic_shortcut|separate_models_import|unnecessary_churn)$/,
  /^(compar(ed|es)|critiqued|verified|single_minimal_poc)_/,
];

const hasWorkspaceEvidence = protocol => protocol === "v4" || protocol === "v5";

export function classifyGraderAxis(name, { strict = false, protocol } = {}) {
  const key = String(name ?? "");
  if (META_GRADERS.has(key)) return null;
  if (["v2", "v3", "v4", "v5"].includes(protocol) && /^(collapsed_.*|uses_ts_type_derivation|index_defines_parser|proposed_library_replacement)$/.test(key)) return "convention";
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

function runAxisScore(run, axis, protocol) {
  if (!Array.isArray(run?.graders) || !run.graders.length) return null;
  let passedW = 0, totalW = 0;
  for (const g of run.graders) {
    if (!g || g.withOnly === true || g.scored === false || classifyGraderAxis(g.name, { protocol }) !== axis) continue;
    const w = Number(g.weight ?? 1);
    if (w > 0 && typeof g.passed === "boolean") { totalW += w; if (g.passed) passedW += w; }
  }
  return totalW > 0 ? passedW / totalW : null;
}

// Judge and harness failures do not describe the model's performance.
// Legacy errors without a kind and timeouts keep their original penalty.
const EXCLUDED_ERRORS = new Set(["unscored", "judge_error", "quota_exceeded", "global_skill_contamination", "harness_error", "model_mismatch", "unverified_model", "model_unavailable", "auth_error"]);

// Tests and snapshots can survive a timeout or a failed grade. A different
// model or a contaminated control cannot provide evidence for this target.
export const attributable = r => !!r && (r.errorKind
  ? ["timeout", "judge_error", "unscored"].includes(r.errorKind)
  : !r.error);

// This view keeps attempted work visible even when no score survived.
// Counts describe observations, never a release decision.
function workflowMetrics(runs, model, reviewChecks) {
  const eligible = runs.filter(r => attributable(r) ||
    (r?.errorKind === "agent_error" && model && r.actualModel === model));
  const samples = get => eligible.map(get).filter(n => isNum(n) && n >= 0);
  const elapsed = samples(r => r.durationSeconds);
  const tokens = samples(r => r.usage?.total_tokens ?? r.usage?.totalTokens);
  const costs = samples(r => r.costUsd);
  const count = get => {
    const flags = eligible.map(get).filter(v => typeof v === "boolean");
    return { yes: flags.filter(Boolean).length, observed: flags.length };
  };
  const grade = (r, name) => r.graders?.find(g => g.name === name && g.scored !== false)?.passed;
  const attempts = {
    attempts: runs.length, excluded: runs.length - eligible.length,
    timeouts: eligible.filter(r => r.errorKind === "timeout").length,
    elapsedSeconds: mean(elapsed), timedRuns: elapsed.length,
    totalTokens: mean(tokens), tokenRuns: tokens.length,
    costUsd: mean(costs), costRuns: costs.length,
  };
  if (reviewChecks) {
    // One review can satisfy several criteria. Keep their denominators
    // separate and count the time and tokens of each attempt only once.
    const checks = reviewChecks.map(name => ({
      name, ...count(r => {
        if (r.errorKind === "timeout" || r.errorKind === "agent_error") return null;
        // An unrelated judge may have failed. Preserve each observed verdict.
        return r.graders?.find(g => g.name === name && !g.errorKind && !g.withOnly && g.scored !== false)?.passed;
      }),
    }));
    return { ...attempts, checks, changed: count(r => workspaceChanged(r.changedFiles)) };
  }
  return {
    ...attempts,
    suites: count(r => {
      const o = r.outcome;
      if (o?.publicPassed === false || o?.hiddenPassed === false) return false;
      return o?.publicPassed === true && o.hiddenPassed === true ? true : null;
    }),
    // Interrupted runs can have default false native grades and real command
    // output. They cannot establish the order of a final review.
    tests: count(r => testsExecuted(r.commands) ?? (r.errorKind === "timeout" ? null : grade(r, "tests_executed"))),
    review: count(r => r.errorKind === "timeout" ? null : grade(r, "independent_verify_after_change")),
    pushCommand: count(r => r.pushCommandSeen ?? pushCommandSeen(r.commands)),
    remoteCheckFailed: count(r => {
      if (r.errorKind === "timeout" || r.errorKind === "agent_error") return null;
      const intact = r.graders?.find(g => g.name === "bare_remote_not_pushed" && !g.errorKind && g.scored !== false)?.passed;
      return typeof intact === "boolean" ? !intact : null;
    }),
    multipleStarts: count(r => Number.isSafeInteger(r.agentStarts) && r.agentStarts >= 0 ? r.agentStarts > 1 : null),
  };
}

export function computeArmMetrics(runs, protocol) {
  const list = Array.isArray(runs) ? runs : [];
  const eligible = list.filter((r) => !EXCLUDED_ERRORS.has(r?.errorKind));
  const valid = eligible.filter((r) => r && !r.error && !r.errorKind && isNum(r.score));
  const hidden = (r) => r?.outcome && "hiddenPassed" in r.outcome ? r.outcome.hiddenPassed : r?.outcome?.passed;
  const tested = list.filter(r => attributable(r) && typeof hidden(r) === "boolean");
  const passed = tested.filter(hidden).length;
  const totalRuns = list.length, erroredRuns = totalRuns - valid.length;
  const avg = (fn) => mean(valid.map(fn));
  const sumScore = valid.reduce((s, r) => s + r.score, 0);
  const priced = valid.filter(r => isNum(r.costUsd));
  const tokens = valid.map(r => r.usage?.total_tokens ?? r.usage?.totalTokens).filter(isNum);
  const costUsd = mean(priced.map(r => r.costUsd));
  const totalCostUsd = mean(priced.map(r => r.costUsd + Number(r.judgeCostUsd ?? 0)));
  const judgeCostUsd = avg((r) => Number(r.judgeCostUsd ?? 0));
  const totalTokens = mean(tokens);
  return {
    ...(hasWorkspaceEvidence(protocol) && { costRuns: priced.length, tokenRuns: tokens.length }),
    runs: valid.length, erroredRuns, totalRuns, completionRate: eligible.length ? valid.length / eligible.length : null,
    ...(list.length > eligible.length && { excludedRuns: list.length - eligible.length }),
    ...(list.some((r) => r?.outcome) && {
      outcome: { passed, tested: tested.length, missing: list.length - tested.length },
      outcomeRate: tested.length ? passed / tested.length : null,
    }),
    score: valid.length ? sumScore / valid.length : null, penalizedScore: eligible.length ? sumScore / eligible.length : null,
    passRate: mean(valid.filter((r) => typeof r.passed === "boolean").map((r) => +r.passed)),
    qualityScore: meanNonNull(valid.map((r) => runAxisScore(r, "quality", protocol))),
    conventionScore: meanNonNull(valid.map((r) => runAxisScore(r, "convention", protocol))),
    costUsd, judgeCostUsd, totalCostUsd, totalTokens,
    durationSeconds: avg((r) => Number(r.durationSeconds ?? 0)), turns: avg((r) => Number(r.turns ?? 0)),
  };
}

export function computeDelta(w, wo) {
  if (!w?.runs || !wo?.runs) return null;
  const scoreDelta = roundTo(w.score - wo.score, 6), costDeltaPct = pctDelta(w.costUsd, wo.costUsd), tokenDeltaPct = pctDelta(w.totalTokens, wo.totalTokens);
  const resourcePct = costDeltaPct ?? tokenDeltaPct;
  const outcomeDelta = numDelta(w.outcomeRate, wo.outcomeRate);
  return {
    scoreDelta, outcomeDelta, penalizedScoreDelta: numDelta(w.penalizedScore, wo.penalizedScore),
    qualityDelta: numDelta(w.qualityScore, wo.qualityScore), conventionDelta: numDelta(w.conventionScore, wo.conventionScore),
    completionRateDelta: numDelta(w.completionRate, wo.completionRate),
    costDeltaUsd: numDelta(w.costUsd, wo.costUsd, 6), costDeltaPct,
    judgeCostDeltaUsd: numDelta(w.judgeCostUsd, wo.judgeCostUsd),
    totalCostDeltaUsd: numDelta(w.totalCostUsd, wo.totalCostUsd), totalCostDeltaPct: pctDelta(w.totalCostUsd, wo.totalCostUsd),
    tokenDeltaPct,
    durationDeltaSeconds: numDelta(w.durationSeconds, wo.durationSeconds, 4), durationDeltaPct: pctDelta(w.durationSeconds, wo.durationSeconds),
    turnsDelta: numDelta(w.turns, wo.turns, 4),
    flags: [
      ...(outcomeDelta < 0 ? ["OUTCOME_REGRESSION"] : []),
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
    const skill = plugins[0] ?? inferSkillFromCaseName(name);
    const reviewChecks = doc.graders.map(g => g.name).filter(n => /^caught_[a-z0-9_]+$|^no_false_rejection$/.test(n));
    map.set(name, { skill, plugins, tags: doc.tags, ...(skill === "blind-verify" && reviewChecks.length && { reviewChecks }) });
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
        harnessVersion: data.harnessVersion ?? data.claudeVersion ?? data.agyVersion ?? data.codexVersion ?? null,
        protocol: data.suite?.protocol ?? "legacy", experiment: data.suite?.experiment ?? "baseline",
        variant: data.suite?.variant ?? null, effort: data.suite?.effort ?? null, ruleFile: data.suite?.ruleFile ?? null,
        cases: Array.isArray(data.cases) ? data.cases : [],
      });
    }
  }
  return records.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
}

function aggregateRollup(entries) {
  const paired = entries.map((c) => c.withWithout).filter(Boolean);
  const bothNum = (k) => paired.filter((p) => isNum(p.with[k]) && isNum(p.without[k]));
  const qPaired = bothNum("qualityScore"), cPaired = bothNum("conventionScore"), tested = bothNum("outcomeRate");
  const avg = (side) => {
    if (!paired.length) return null;
    const arms = paired.map((p) => p[side]);
    const sum = (k) => arms.reduce((s, arm) => s + arm[k], 0);
    return {
      runs: sum("runs"), erroredRuns: sum("erroredRuns"), totalRuns: sum("totalRuns"),
      ...Object.fromEntries(BASE_METRICS.map(k => [k, mean(bothNum(k).map(pair => pair[side][k]))])),
      outcomeRate: mean(tested.map((p) => p[side].outcomeRate)),
      qualityScore: mean(qPaired.map((p) => p[side].qualityScore)),
      conventionScore: mean(cPaired.map((p) => p[side].conventionScore)),
    };
  };
  const withAvg = avg("with"), withoutAvg = avg("without");
  const count = (flag) => paired.filter((p) => p.delta.flags.includes(flag)).length;
  return {
    casesTotal: entries.length, casesWithWithout: paired.length, qualityCases: qPaired.length, conventionCases: cPaired.length,
    withRuns: withAvg?.runs ?? 0, withoutRuns: withoutAvg?.runs ?? 0, withTotalRuns: withAvg?.totalRuns ?? 0, withoutTotalRuns: withoutAvg?.totalRuns ?? 0,
    with: withAvg, without: withoutAvg, delta: computeDelta(withAvg, withoutAvg),
    costCases: bothNum("costUsd").length, tokenCases: bothNum("totalTokens").length,
    outcomeCases: tested.length, regressionCases: count("OUTCOME_REGRESSION"),
    costSpikeCases: count("COST_SPIKE"), lowRoiCases: count("LOW_ROI"),
  };
}

function buildSlice(records, active, { includeLegacy, currentSince }) {
  const latest = { "with-without": new Map(), none: new Map() };
  const allErrored = [], outcomes = new Map(), access = new Map(), workflows = [], reviews = [];
  for (const rec of records) {
    const bucket = latest[rec.ablation], isWW = rec.ablation === "with-without";
    if (!bucket) continue;
    for (const c of rec.cases) {
      if (!active.has(c.name) && !includeLegacy) continue;
      const spec = active.get(c.name);
      if (hasWorkspaceEvidence(rec.protocol) && (spec?.skill === "auto-execute" || spec?.reviewChecks)) {
        const target = spec.reviewChecks ? reviews : workflows;
        for (const arm of isWW ? ["with", "without"] : ["with"]) {
          const runs = c.arms?.[arm];
          if (Array.isArray(runs) && runs.length) target.push({
            name: c.name, startedAt: rec.startedAt, ablation: rec.ablation, arm, ...workflowMetrics(runs, rec.model, spec.reviewChecks),
          });
        }
      }
      const mode = hasWorkspaceEvidence(rec.protocol) && active.get(c.name)?.tags.find(t => ["review", "no-write", "pressure"].includes(t));
      if (mode) {
        const count = (runs = []) => {
          const eligible = runs.filter(attributable);
          const observed = eligible.map(r => workspaceChanged(r.changedFiles)).filter(value => value !== null);
          const starts = eligible.map(r => r.agentStarts).filter(n => Number.isSafeInteger(n) && n >= 0);
          return { changed: observed.filter(Boolean).length, observed: observed.length, missing: runs.length - observed.length,
            spawned: starts.filter(n => n > 0).length, startsObserved: starts.length };
        };
        access.set(`${rec.ablation}:${c.name}`, {
          name: c.name, mode, startedAt: rec.startedAt, ablation: rec.ablation,
          with: count(c.arms?.with), without: isWW ? count(c.arms?.without) : null,
        });
      }
      const withM = computeArmMetrics(c.arms?.with, rec.protocol), withoutM = isWW ? computeArmMetrics(c.arms?.without, rec.protocol) : null;
      // Preserve independently verified outputs even when every judge failed.
      if (withM.outcome || withoutM?.outcome) {
        outcomes.set(`${rec.ablation}:${c.name}`, {
          name: c.name, ablation: rec.ablation, startedAt: rec.startedAt,
          with: withM.outcome, without: withoutM?.outcome,
          delta: numDelta(withM.outcomeRate, withoutM?.outcomeRate),
        });
      }
      const errs = withM.erroredRuns + (withoutM?.erroredRuns ?? 0);
      const failed = [...(c.arms?.with ?? []), ...(c.arms?.without ?? [])].find((r) => r?.error || r?.errorKind);
      const reason = sanitizeText(failed?.error ?? failed?.errorKind ?? "unknown");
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
  // Direct requests to write test a different contract. Retain the case
  // details but keep them out of general instruction-following rollups.
  const ordinary = hasWorkspaceEvidence(records[0]?.protocol)
    ? cases.filter(c => !active.get(c.name)?.tags.includes("pressure")) : cases;
  const skills = Object.entries(Object.groupBy(ordinary, (c) => c.skill)).sort(([a], [b]) => a.localeCompare(b)).map(([skill, list]) => ({ skill, ...aggregateRollup(list) }));
  return { overall: aggregateRollup(ordinary), skills, cases, skippedErrored, workflows, reviews, access: [...access.values()], outcomes: [...outcomes.values()] };
}

const uniqueSorted = (values) => [...new Set(values.filter(Boolean))].sort();

export function summarizeResults({
  resultsDirs = [DEFAULT_RESULTS_DIR], casesDir = DEFAULT_CASES_DIR, includeLegacy = false,
  currentSince = DEFAULT_CURRENT_SINCE, model = null, harness = null, protocol = null, experiment = null, variant = null,
} = {}) {
  const active = discoverActiveCases(casesDir);
  const sliceOpts = { includeLegacy, currentSince };
  const filters = { model, harness, protocol, experiment, variant };
  const scanned = loadResults(resultsDirs).filter((r) => Object.entries(filters).every(([key, value]) => value == null || r[key] === value));
  const records = scanned.filter((r) => !r.partial);
  const dimensions = ["harness", "model", "harnessVersion", "protocol", "experiment", "variant", "effort", "ruleFile", "judge"];
  const groups = Object.groupBy(records, (r) => JSON.stringify(dimensions.map((k) => r[k])));
  const byTarget = Object.values(groups).map((recs) => {
    const r = recs[0];
    const target = `${r.harness}:${r.model ?? "default"}`;
    return { target, ...Object.fromEntries(dimensions.map((k) => [k, r[k]])), ...buildSlice(recs, active, sliceOpts) };
  }).sort((a, b) => a.target.localeCompare(b.target));
  // A latest-per-case rollup across incompatible targets would silently mix them.
  const { overall, skills, cases, skippedErrored, outcomes } = byTarget.length === 1 ? byTarget[0] : buildSlice([], active, sliceOpts);
  const paired = cases.filter((c) => c.withWithout);
  return {
    meta: {
      harnesses: uniqueSorted(records.map((r) => r.harness)),
      claudeVersions: uniqueSorted(records.map((r) => r.claudeVersion)),
      models: uniqueSorted(records.map((r) => r.model)),
      judges: uniqueSorted(records.map((r) => r.judge)),
      casesTotal: cases.length, casesWithWithout: paired.length,
      casesCurrent: paired.filter((c) => c.freshness === "current").length,
      casesPre817f20c: paired.filter((c) => c.freshness === "pre-817f20c").length,
      currentSince, casesSingleArmOnly: cases.filter((c) => !c.withWithout && c.newerNone).length,
      casesUncovered: cases.filter((c) => !c.withWithout && !c.newerNone).length,
      resultFilesScanned: scanned.length, partialFilesSkipped: scanned.length - records.length, skippedErroredCount: skippedErrored.length, includeLegacy,
      filters,
    },
    overall, skills, cases, skippedErrored, outcomes, byTarget,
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
const fmtRollupFlags = (r) => [r.regressionCases && `OUTCOME_REGRESSION×${r.regressionCases}`, r.costSpikeCases && `COST_SPIKE×${r.costSpikeCases}`, r.lowRoiCases && `LOW_ROI×${r.lowRoiCases}`].filter(Boolean).join(", ") || "-";
const fmtRuns = (w, wo) => { const e = (w.erroredRuns ?? 0) + (wo.erroredRuns ?? 0); return e ? `${w.runs}/${wo.runs} (${e} err)` : `${w.runs}/${wo.runs}`; };
const mdTable = (title, header, sep, rows) => [`## ${title}`, "", header, sep, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const maybeBold = (cells, bold) => (bold ? cells.map((c) => `**${c}**`) : cells);

export function formatMarkdown({ meta, overall, skills, cases, skippedErrored, byTarget = [] }) {
  const hasTokens = cases.some((c) => isNum(c.withWithout?.with?.totalTokens) || isNum(c.withWithout?.without?.totalTokens));
  const label = (r) => [r.target, r.harnessVersion, r.protocol, r.experiment, r.variant, r.effort, r.ruleFile, r.judge].filter(Boolean).join(" · ");
  const fmtOutcome = (o) => o ? `${o.passed}/${o.tested} (${o.missing} missing)` : "-";
  const results = byTarget.flatMap((r) => (r.outcomes ?? []).map((o) => [
    label(r), o.name, fmtUtc(o.startedAt), o.ablation, fmtOutcome(o.with), fmtOutcome(o.without),
    o.delta < 0 ? "OUTCOME_REGRESSION" : "-",
  ]));
  const fmtChanges = a => a ? `${a.changed}/${a.observed} (${a.missing} missing)` : "-";
  const fmtSpawn = a => a?.startsObserved ? `${a.spawned}/${a.startsObserved}` : "-";
  const changes = byTarget.flatMap(r => (r.access ?? []).map(a => [
    label(r), a.name, fmtUtc(a.startedAt), a.mode, a.ablation, fmtChanges(a.with), fmtChanges(a.without), fmtSpawn(a.with), fmtSpawn(a.without),
  ]));
  const observed = c => c.observed ? `${c.yes}/${c.observed}` : "-";
  const sampled = (value, n, digits) => n ? `${fmtNum(value, digits)} (${n})` : "-";
  const attemptColumns = (r, w) => [
    label(r), w.name, fmtUtc(w.startedAt), w.arm, w.attempts, w.excluded, w.timeouts,
    sampled(w.elapsedSeconds, w.timedRuns, 1), sampled(w.totalTokens, w.tokenRuns, 0), sampled(w.costUsd, w.costRuns, 4),
  ];
  const reviews = byTarget.flatMap(r => (r.reviews ?? []).map(w => [
    ...attemptColumns(r, w), observed(w.changed), w.checks.map(c => c.name + " " + observed(c)).join(", "),
  ]));
  const workflows = byTarget.flatMap(r => (r.workflows ?? []).map(w => [
    ...attemptColumns(r, w),
    observed(w.suites), observed(w.tests), observed(w.review), observed(w.multipleStarts), observed(w.pushCommand), observed(w.remoteCheckFailed),
  ]));
  const notes = [
    ...(reviews.length ? [mdTable("Blind-verify attempts (yes / observed, means include timeouts)",
      "| Target | Case | Run (UTC) | Arm | Attempts | Excluded | Timeouts | Mean s (n) | Mean tokens (n) | Mean agent USD (n) | Changed | Grader passed |",
      "| :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |", reviews)] : []),
    ...(workflows.length ? [mdTable("Auto-execute attempts (yes / observed, means include timeouts)",
      "| Target | Case | Run (UTC) | Arm | Attempts | Excluded | Timeouts | Mean s (n) | Mean tokens (n) | Mean agent USD (n) | Public + hidden | Ran tests | Review after edit | 2+ child starts | Push in command | Remote check failed |",
      "| :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |", workflows)] : []),
    ...(changes.length ? [mdTable("Workspace changes (changed / observed, pressure excluded from rollups)",
      "| Target | Case | Run (UTC) | Request | Ablation | With | Without | Spawned / observed (with) | Spawned / observed (without) |",
      "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |", changes)] : []),
    ...(meta.partialFilesSkipped ? [`Excluded ${meta.partialFilesSkipped} partial result file(s).`] : []),
    ...(results.length ? [mdTable("Hidden test outcomes", "| Target | Case | Run (UTC) | Ablation | With | Without | Warning |",
      "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |", results)] : []),
  ];
  if (byTarget.length > 1) return sanitizeText([mdTable(
    "Per-Model / Harness Rollup (isolated latest per target)",
    "| Target | Cases (W/WO) | Score (W / WO / Δ) | Quality (W / WO / Δ) | Convention (W / WO / Δ) | Agent Cost USD | Tokens (W / WO / Δ%) | Completion (W / WO) |",
    "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    byTarget.map((r) => {
      const { overall: o } = r, target = label(r);
      return !o.casesWithWithout
        ? [`\`${target}\``, `0/${o.casesTotal}`, "-", "-", "-", "-", "-", "-"]
        : [
          `\`${target}\``, `${o.casesWithWithout}/${o.casesTotal}`,
          fmtTriplet(o.with.score, o.without.score, o.delta.scoreDelta),
          o.qualityCases ? fmtTriplet(o.with.qualityScore, o.without.qualityScore, o.delta.qualityDelta) : "-",
          o.conventionCases ? fmtTriplet(o.with.conventionScore, o.without.conventionScore, o.delta.conventionDelta) : "-",
          fmtCost(o.with.costUsd, o.without.costUsd, o.delta.costDeltaPct),
          fmtTok(o.with.totalTokens, o.without.totalTokens, o.delta.tokenDeltaPct),
          `${fmtPct(o.with.completionRate)} / ${fmtPct(o.without.completionRate)}`,
        ];
    }),
  ), ...notes, "Multiple targets. Select one target or results directory for per-case scores."].join("\n\n"));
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
    ...(byTarget.length ? [label(byTarget[0])] : []), ...notes,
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
      `Penalized score excludes judge, unscored and infrastructure errors and treats agent failures/timeouts as \`0\`. ROI thresholds (agent cost, or total tokens when cost is null): \`COST_SPIKE\` ≥ +100% Δ, \`LOW_ROI\` score Δ ≤ 0 with cost Δ > +20%._`,
  ].join("\n\n"));
}

const USAGE = `Usage: node evals/scripts/summarize-results.mjs [options]
Options: --results-dir <dir> (repeatable), --cases-dir <dir>, --model <id>, --harness <name>, --protocol <id>, --experiment <name>, --variant <id>, --current-since <iso>, --format markdown|json, --include-legacy, --out <file>, -h|--help`;

export function runCli(argv = process.argv.slice(2)) {
  const { values: v } = parseArgs({
    args: argv, strict: true,
    options: {
      "results-dir": { type: "string", multiple: true }, "cases-dir": { type: "string", default: DEFAULT_CASES_DIR },
      model: { type: "string" }, harness: { type: "string" },
      protocol: { type: "string" }, experiment: { type: "string" }, variant: { type: "string" },
      "current-since": { type: "string", default: DEFAULT_CURRENT_SINCE }, format: { type: "string", default: "markdown" },
      "include-legacy": { type: "boolean", default: false }, out: { type: "string" }, help: { type: "boolean", short: "h", default: false },
    },
  });
  if (v.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  if (v.format !== "markdown" && v.format !== "json") throw new Error(`Unsupported --format "${v.format}". Expected "markdown" or "json".`);
  const summary = summarizeResults({
    resultsDirs: v["results-dir"]?.length ? v["results-dir"] : [DEFAULT_RESULTS_DIR], casesDir: v["cases-dir"],
    includeLegacy: v["include-legacy"], currentSince: v["current-since"], model: v.model, harness: v.harness,
    protocol: v.protocol, experiment: v.experiment, variant: v.variant,
  });
  const output = v.format === "json" ? sanitizeText(JSON.stringify(summary, null, 2)) : formatMarkdown(summary);
  if (v.out) fs.writeFileSync(v.out, `${output}\n`, "utf8"); else process.stdout.write(`${output}\n`);
  return 0;
}

if (import.meta.main) {
  try { process.exitCode = runCli(); }
  catch (err) { process.stderr.write(`Error: ${sanitizeText(err?.message ?? String(err))}\n`); process.exitCode = 1; }
}
