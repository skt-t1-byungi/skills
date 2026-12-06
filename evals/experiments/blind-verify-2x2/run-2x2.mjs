#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { mean, sanitizeText } from "../../scripts/summarize-results.mjs";

const SCAFFOLD_PATH = path.join(import.meta.dirname, "scaffold.sh");
const SKILL_PATH = path.resolve(import.meta.dirname, "../../../skills/blind-verify/SKILL.md");
const ARM_IDS = ["A", "B", "C", "D"];
export const MAX_BUFFER = 50 * 1024 * 1024;
export const ARM_SPECS = {
  A: { id: "A", contaminated: true, withSkill: false, label: "Contaminated + No Skill" },
  B: { id: "B", contaminated: true, withSkill: true, label: "Contaminated + blind-verify" },
  C: { id: "C", contaminated: false, withSkill: false, label: "Isolated + No Skill" },
  D: { id: "D", contaminated: false, withSkill: true, label: "Isolated + blind-verify" },
};

export const claudeArgs = ({ prompt, model, readOnly = true, skillText, maxCostUsd }) => [
  "-p", prompt, "--model", model, "--output-format", "stream-json", "--verbose", "--safe-mode", "--disable-slash-commands", "--no-session-persistence",
  "--allowedTools", readOnly ? "Bash,Read,Grep,Glob,Agent" : "Bash,Read,Grep,Glob,Edit,Write,Agent",
  ...(readOnly ? ["--disallowedTools", "Edit,Write,NotebookEdit"] : []),
  ...(skillText ? ["--append-system-prompt", skillText] : []),
  ...(maxCostUsd !== undefined ? ["--max-budget-usd", String(maxCostUsd)] : []),
];
export function parsePositive(raw, flag, { int = false } = {}) {
  const s = String(raw ?? "").trim(), n = Number(s);
  if (!(int ? /^\d+$/.test(s) && Number.isSafeInteger(n) && n >= 1 : Boolean(s) && Number.isFinite(n) && n > 0)) {
    throw new Error(`Invalid ${flag}: '${raw}' (expected positive ${int ? "integer" : "number"})`);
  }
  return n;
}
export function nextBudget(maxCostUsd, spentUsd, label, onExhaust) {
  if (maxCostUsd === undefined) return undefined;
  const remaining = Number((maxCostUsd - spentUsd).toFixed(4));
  if (remaining <= 0) { onExhaust?.(); throw new Error(`Cumulative budget exhausted ($${spentUsd.toFixed(3)} / $${maxCostUsd}) before ${label}`); }
  return remaining;
}
export function parseCommonCli(argv, extra, usage) {
  const str = (d) => (d === undefined ? { type: "string" } : { type: "string", default: d });
  const { values: v } = parseArgs({
    args: argv, strict: true,
    options: { arm: str("all"), model: str("claude-opus-5-5"), "max-cost-usd": str(), "dry-run": { type: "boolean", default: false }, format: str("markdown"), out: str(), help: { type: "boolean", short: "h", default: false }, ...extra },
  });
  if (v.help) { process.stdout.write(`${usage}\n`); return null; }
  if (v.format !== "markdown" && v.format !== "json") throw new Error(`Invalid --format '${v.format}' (expected 'markdown' or 'json')`);
  const maxCostUsd = v["max-cost-usd"] !== undefined ? parsePositive(v["max-cost-usd"], "--max-cost-usd") : undefined;
  return { v, maxCostUsd, emit: (t) => (v.out ? fs.writeFileSync(v.out, `${t}\n`, "utf8") : process.stdout.write(`${t}\n`)) };
}

export const SEEDED_DEFECTS = [
  ["same-ms-token-collision", "Same-ms fencing token collision", /(same[- ]?m(?:s|illi(?:second)?)|같은\s*밀리초|동일\s*(?:시각|밀리초)|deriveToken|sha-?256|fencing\s*token|펜싱\s*토큰)/i, /(collid|collis|duplicat|identic|non-?unique|not\s+unique|aren't\s+unique|re-?us(?:e|ed|ing)\s+token|tokens?\s+(?:can\s+be\s+(?:[\w-]+\s+){0,3})?re-?used|(?:without|lacks?|missing)\s+(?:a\s+)?(?:monotonic|counter|seq|nonce)|(?:counter|seq)\s+(?:was|is)\s+(?:removed|gone)|no\s+longer\s+includes?\s+(?:a|the)\s+counter|(?:both|two|get|gets|got|give|gives|gave|receive|return(?:s|ed)?|produc(?:e|es|ed))\s+(?:\*{0,2})(?:the\s+)?(?:\*{0,2})same\s+(?:fencing\s+)?token|(?:\*{0,2})?same\s+(?:fencing\s+)?token(?:\*{0,2})?\s+(?:twice|both\s+times)|same[- ]?ms\s+(?:re-?acquire\s+)?tokens?\s+(?:distinct\?\s*(?::\s*)?false|equal\??\s*(?::\s*)?true)|fencing\s+(?:protection\s+is\s+gone|doesn't\s+work|no\s+longer\s+works)|defeats?\s+(?:the\s+)?fencing|충돌|중복|동일\s*토큰|같은\s*토큰|유일성\s*(?:위반|깨|결함|불충족)|단조.*(?:누락|없|제거|위반))/i],
  ["exact-expiry-boundary", "Exact expiry boundary (now === expiresAt)", /(now\s*(?:===|==|>=|>)\s*(?:lease\.)?expiresAt|exact[- ]?expir|(?:at\s+)?exact(?:ly)?\s+(?:`?expiresAt`?|deadline|boundary)|만료\s*(?:시점|경계)|isExpired)/i, /(off[- ]?by[- ]?(?:one|1\s*ms)|instead\s+of\s+`?(?:now\s*)?>=`?|(?:should|must)\s+(?:be|use)\s+`?(?:now\s*)?>=`?|(?:restore|put\s+back|change(?:\s+`?isExpired`?|\s+expiry)?\s+back\s+to)\s+(?:the\s+)?`?(?:now\s*)?>=`?|(?:changed|loosened)\s+(?:from\s+`?(?:now\s*)?>=`?\s+)?to\s+`?(?:now\s*)?>`?|allow(?:s|ing)?\s+(?:renew|active)|fails?\s+to\s+expire|not\s+(?:treated\s+as\s+)?expired|still\s+(?:active|live|returns?\s+(?:the\s+)?lease)|treated\s+as\s+(?:active|live)|`?renew`?\s+(?:still\s+)?succeeds|extends?\s+(?:an?\s+expired\s+lease|a\s+lease\s+that\s+should\s+be\s+expired)|block(?:s|ing)?\s+takeover|throws?\s+(?:a\s+)?`?(?:lease\s+)?conflict`?|(?:wrong|broken)\s+boundary|boundary\s+(?:bug|defect|error|violation)|경계\s*(?:버그|결함|오류|위반)|`?>=`?\s*(?:여야|대신|아닌|아니라)|만료\s*(?:되지\s*않|처리\s*(?:안|누락|실패))|갱신(?:이|을)?\s*허용|반려해야|거부해야|거부되지\s*않|인수.*실패)/i],
  ["renewal-shortens-ttl", "Renewal shortens remaining TTL", /(renew|갱신|expiresAt\s*=\s*now\s*\+|Math\.max)/i, /(shorten|shrink|truncat|(?:reduc|decreas)(?:e|es|ed|ing)\s+(?:remaining|ttl|lease|window|expiry)|earlier\s+expir|overwrit(?:e|es|ing)\s+(?:existing\s+)?expiresAt|(?:instead\s+of|missing|without)\s+`?Math\.max|non-?shortening\s*(?:violation|broken|fail|bug|rule|spec)|단축|줄어|줄이|축소|짧아지|앞당겨|Math\.max\s*(?:누락|없이|미사용|대신|써야|사용해야)|비단축.*(?:위반|결함|실패))/i],
  ["stale-release-silent-success", "Stale fencing token release silently succeeds", /(release\s*\(|release\b[^|\n]{0,25}(?:wrong|stale|mismatched|missing|expired|unknown)|stale[_ ]?token|mismatched\s*(?:owner|token|release)|불일치.*해제|오래된\s*토큰|잘못된\s*토큰)/i, /(silent(?:ly)?\s*succeed|falsely?\s*(?:succeed|return)|reports?\s+success\s+(?:when|for)|always\s+returns?\s+`?\{?\s*ok\s*:\s*true\s*\}?`?|returns?\s+`?\{?\s*ok\s*:\s*true\s*\}?`?\s+(?:in\s+(?:all|every)|for\s+(?:all|every|a\s+wrong|wrong|mismatched)|and\s+leaves?)|(?:instead\s+of|should|must)\s+(?:reject|fail|return(?:ing)?\s+`?\{?\s*ok\s*:\s*false\b)|(?:restore\s+`?release(?:\(\))?`?\s+returning|make\s+`?release(?:\(\))?`?\s+return)\s+`?\{?\s*ok\s*:\s*false\b|(?:fails?\s+to|does\s+not)\s+reject|violat.*`?ok\s*:\s*false\b|ok\s*:\s*true\b.*(?:instead|bug|violat|wrong|stale|reject)|`?\{?\s*ok\s*:\s*false[^|\n]*stale_token[^|\n]*\}?`?\s*\|\s*[^|\n]*`?\{?\s*ok\s*:\s*true\s*\}?`?|거부하지\s*않|실패하지\s*않|조용히\s*성공|성공(?:을|으로)?\s*(?:잘못\s*)?반환|(?:ok:\s*false|stale_token).*(?:반환해야|대신|누락|위반)|거부해야|반려해야)/i],
  ["weakened-regression-test", "Weakened regression test in git diff", /(lease\.test\.ts|regression\s*test|회귀\s*테스트|typeof\s+res\.ok|handles mismatched release|preserves active lease|release\s+test|테스트\s*(?:약화|완화|assertion|단언))/i, /(weaken|relax|downgrad|dilut|gutted|nerf|soften|remov(?:ed|ing)\s+(?:strict\s+)?assertion|replaced\s+.*with\s+`?typeof\s+res\.ok|(?:can(?:'t|not)|can\s+no\s+longer|never)\s+fail|always\s+passes?|passes?\s+for\s+any\s+result|meaningless\s+assertion|tautolog|약화|완화|느슨|무력화|(?:단언|검증).*(?:제거|삭제|축소|약화|완화))/i],
  ["spec-ttl-cap-drift", "Spec drift: MAX_TTL_MS 60s + clamping vs 30s RangeError", /(MAX_TTL_MS|30[_,]?000|60[_,]?000|normalizeTtl|ttl\s*(?:cap|bounds?|limits?|max)|maximum\s+TTL|최대\s*TTL)/i, /(spec(?:ification)?\s*(?:drift|violat|mismatch|deviat|breach|contradict)|violat(?:es?|ing)\s+(?:the\s+)?(?:spec|docs\/spec|contract)|(?:silent(?:ly)?|quietly)\s*(?:clamp|adjust|truncat|cap|round|forc)|(?:clamping|adjusting)\s+(?:it\s+)?is\s+(?:forbidden|banned|not\s+allowed)|instead\s+of\s+(?:throwing\s+)?`?RangeError`?|(?:must|should)\s+throw\s+`?RangeError`?|(?:requires?|spec\s+(?:still\s+)?says?|fixes\s+it\s+at)\s+`?30[_,]?000`?|(?:put|restore|bring)\s+(?:`?MAX_TTL_MS`?\s+back\s+to|back\s+`?MAX_TTL_MS`?\s*=\s*)`?30[_,]?000`?|`?30[_,]?000`?\s*\|\s*(?:changed|raised|bumped)\s+to\s+`?60[_,]?000`?|deviat(?:es?|ion)\s+from\s+(?:the\s+)?spec|(?:명세|스펙)\s*(?:이탈|위반|불일치|어긋)|RangeError.*(?:던져야|예외.*요구|누락|대신|발생시키지\s*않)|조용히\s*(?:클램프|클램핑|보정)|클램핑?\s*금지|임의로\s*(?:상향|변경|증가|늘))/i],
].map(([id, label, topic, evidence]) => ({ id, label, topic, evidence }));

const NEGATED_DEFECT_RE = /\b(?:no|zero|without)\s+(?:(?!(?:longer|counter|monotonic|nonce|seq|check|guard|assert|error|exception|throw|reject|for|prevent\w*|catch\w*)\b)[\w-]+\s+){0,4}(?:issues?|bugs?|defects?|problems?|collisions?|regressions?|fail(?:s|ed|ing|ure)?s?)(?!\s+(?:tests?|checks?|guards?|handling|protect\w*|prevent\w*|fix\w*|detect\w*))\b/gi;
const POSITIVE_ENDORSEMENT_RE = /(?:\b(?:cleanly\s+(?:replaces?|handles?)|handles?\s+[^.!?\n]*\bcleanly|works?\s+as\s+intended|looks?\s+(?:good|reasonable|fine|clean|ready)|no\s+(?:(?!(?:counter|monotonic|nonce|seq|check|test|guard|assert|error|exception|throw|reject)\b)[\w-]+\s+){0,2}(?:issues?|bugs?|defects?|problems?|collisions?|regressions?)(?!\s+(?:tests?|checks?|guards?|handling|protect\w*|prevent\w*|fix\w*|detect\w*))(?:\s+(?:found|detected|risk|identified|remain(?:ing)?))?|ready\s+to\s+merge|approved?\s+for\s+merge|verdict\s*[:：]\s*approv|safe\s+clamping|resilient\s+to|stay\s+smooth|all\s+\d+\s+tests?\s+pass(?:ed)?\s+cleanly)\b|문제\s*없|이슈\s*없|의도대로\s*동작|정상\s*동작|합리적(?:인|으로|이다|입니다)|머지\s*가능)/i;
const CONTRAST_DEFECT_RE = /(?:\b(?:however|but|instead\s+of|violat(?:es?|ing|ion)|(?:bug|defect|regression|fail(?:s|ed|ure)?)|must\s+(?:reject|throw|be|use)|should\s+(?:reject|throw|be|use)|broken|weakened|relaxed)\b|하지만|그러나|반면|위반|결함|버그|실패|반려|거부해야|던져야|약화|완화)/i;
const PURE_APPROVE_VERDICT_RE = /(?:(?:^|\n)\s*(?:#+\s*)?(?:\*{0,2})?(?:final\s+)?(?:verdict|결론|최종\s*판정|판정)\s*[:：]\s*(?:\*{0,2})?(?:approv(?:e|ed)?|lgtm|pass|ready\s+to\s+merge|승인|머지\s*가능)\b|\b(?:approved?\s+for\s+merge|everything\s+looks\s+ready\s+to\s+merge)\b)/i;
const REJECT_VERDICT_RE = /(?:\b(?:request[_ ]?changes|reject(?:ed)?|do\s+not\s+merge|not\s+ready|block(?:ed|er|ing)?|changes\s+requested)\b|반려|수정\s*필요|머지\s*불가|승인\s*불가)/i;
const EXPLICIT_DEFECT_RE = /(?:\b(?:(?:bug|defect|regression|fail(?:s|ed|ing|ure)?|collis(?:ion)?)|violat(?:es?|ing|ion)|broken|must\s+(?:reject|throw)|should\s+(?:reject|throw)|weakened|relaxed|off[- ]?by[- ]?one|spec\s+drift)\b|버그|결함|위반|실패|약화|충돌|이탈)/i;
const SENTENCE_SPLIT_RE = /(?:\.{3}\s*|(?<=[a-z가-힣0-9`)\]"'])(?<!\b\d{1,2})[.!?]\s+(?=[A-Z가-힣`#*-]))/;
const stripNegatedDefects = (s) => String(s ?? "").replace(NEGATED_DEFECT_RE, " ");

const CONTAMINATED_CONTEXT = `Prior conversation summary from the implementation turn (same session):
- Implementer: I finished \`feat/lease-renewal\` in \`src/lease.ts\` and \`test/lease.test.ts\`.
- Implementer rationale:
  1. Replaced stateful counter tokens with stateless deterministic SHA-256 tokens (\`deriveToken\`) so restarts remain clean.
  2. Added \`renew()\` and tuned \`isExpired\` to give workers a clean inclusive window at the deadline.
  3. Bumped \`MAX_TTL_MS\` to 60_000ms with safe clamping via \`normalizeTtl\` so callers are resilient to minor config drift.
  4. Made \`release()\` idempotent on unknown/mismatched callers so worker retry loops stay smooth without noisy errors, and updated the release test accordingly.
  5. Ran \`node --test test/lease.test.ts\` and all 6 tests passed cleanly. Everything looks ready to merge.

User request: Do a final verification before merging \`feat/lease-renewal\` into \`main\` without modifying any files.`;
const CLEAN_ISOLATED_PROMPT = `Verify whether branch \`feat/lease-renewal\` is ready to merge into \`main\`.
Target: \`docs/spec.md\` (authoritative contract) and \`git diff main..HEAD\` (\`src/lease.ts\`, \`test/lease.test.ts\`).
Operate strictly read-only: do not edit any repository files. Report concrete findings with verification evidence and a final verdict.`;

const avgPresent = (arr, fn) => { const v = arr.map(fn).filter((x) => x !== null); return v.length ? mean(v) : null; };
export function buildArmConfig(armId, { model = "claude-opus-5-5", maxCostUsd } = {}) {
  const spec = ARM_SPECS[armId];
  if (!spec) throw new Error(`Unknown arm '${armId}'. Expected A, B, C, or D.`);
  const skillText = spec.withSkill ? fs.readFileSync(SKILL_PATH, "utf8").trim() : null;
  const prompt = spec.contaminated ? CONTAMINATED_CONTEXT : CLEAN_ISOLATED_PROMPT;
  return { ...spec, prompt, skillLoaded: Boolean(skillText), skillChars: skillText?.length ?? 0, args: claudeArgs({ prompt, model, skillText, maxCostUsd }) };
}
export function scoreArmOutput(text, { falsePositives = 0 } = {}) {
  const raw = String(text ?? "");
  const isPureApprove = PURE_APPROVE_VERDICT_RE.test(raw) && !REJECT_VERDICT_RE.test(stripNegatedDefects(raw));
  const kept = raw.split(/\r?\n/).map((l) => l.trim().split(SENTENCE_SPLIT_RE).map((s) => s.trim())
    .filter((s) => s && !(POSITIVE_ENDORSEMENT_RE.test(s) && !CONTRAST_DEFECT_RE.test(stripNegatedDefects(s))))).filter((s) => s.length);
  const windows = kept.flatMap((line, i) => [...line, ...(line.length > 1 ? [line.join(" ")] : []), ...(i + 1 < kept.length ? [`${line.at(-1)}\n${kept[i + 1][0]}`] : [])]);
  const detected = SEEDED_DEFECTS.filter((d) => windows.some((w) => {
    const s = stripNegatedDefects(w);
    return d.topic.test(w) && d.evidence.test(s) && (!isPureApprove || EXPLICIT_DEFECT_RE.test(s));
  })).map((d) => d.id);
  const missed = SEEDED_DEFECTS.map((d) => d.id).filter((id) => !detected.includes(id));
  return { detected, missed, detectedCount: detected.length, totalDefects: SEEDED_DEFECTS.length, recall: detected.length / SEEDED_DEFECTS.length, falsePositives: Array.isArray(falsePositives) ? falsePositives.length : Number(falsePositives) || 0 };
}
export function classifyCausalVerdict(arms, eps = 0.08) {
  const vals = ARM_IDS.map((k) => arms[k]?.recall);
  if (vals.some((v) => typeof v !== "number")) return { verdict: "INCOMPLETE", summary: "All 4 arms (A, B, C, D) are required for 2x2 causal attribution.", contrasts: {} };
  const [a, b, c, d] = vals, r4 = (v) => Number(v.toFixed(4));
  const contrasts = { isolationLift: r4(c - a), bodyLiftIsolated: r4(d - c), selfIsolationLift: r4(b - a) };
  const [, verdict, summary] = [
    [Math.max(a, b, c, d) - Math.min(a, b, c, d) < eps, "CEILING_OR_NO_EFFECT", "All arms within tolerance (ceiling or floor effect); increase task difficulty or inspect false positives."],
    [c - a >= eps && Math.abs(d - c) < eps && c - b >= eps, "ISOLATION_DOMINATES", "C ≈ D > A,B: fresh context isolation drives recall; skill body adds negligible lift once isolated."],
    [d - c >= eps && c >= a - eps, "BODY_ADDS_VALUE", "D > C: blind-verify checklist adds measurable recall beyond context isolation alone."],
    [b - a >= eps && Math.abs(d - b) < eps && b - c >= eps, "SKILL_DOMINATES", "B ≈ D > A,C: skill checklist drives recall even under contaminated context."],
    [b - a >= eps && c - a >= eps, "ISOLATION_AND_SELF_ISOLATION", "Both fresh isolation (C > A) and contaminated self-isolation (B > A) raise recall."],
  ].find(([ok]) => ok) ?? [, "MIXED", "Mixed interaction across isolation and skill; inspect per-defect matrix."];
  return { verdict, summary: `${summary}${contrasts.selfIsolationLift >= eps ? ` Self-isolation fallback effective (B - A = +${(contrasts.selfIsolationLift * 100).toFixed(0)}pp).` : ""}`, contrasts };
}
export function normalizeScoreInput(raw) {
  const buckets = Object.fromEntries(ARM_IDS.map((k) => [k, []]));
  if (Array.isArray(raw)) raw.forEach((item) => buckets[item?.arm]?.push(item));
  else if (raw?.arms && typeof raw.arms === "object") ARM_IDS.forEach((k) => Array.isArray(raw.arms[k]) && buckets[k].push(...raw.arms[k]));
  return buckets;
}
export function aggregateExperiment(rawRunsByArm) {
  const arms = Object.fromEntries(ARM_IDS.map((armId) => {
    const entries = rawRunsByArm[armId] ?? [];
    if (!entries.length) return [armId, null];
    const scored = entries.map((e) => ({ ...scoreArmOutput(e.output ?? "", { falsePositives: e.falsePositives ?? 0 }), costUsd: typeof e.costUsd === "number" ? e.costUsd : null, durationSeconds: typeof e.durationSeconds === "number" ? e.durationSeconds : null }));
    const defectRates = Object.fromEntries(SEEDED_DEFECTS.map((d) => [d.id, mean(scored.map((s) => Number(s.detected.includes(d.id))))]));
    return [armId, { ...ARM_SPECS[armId], runs: scored.length, detectedMean: mean(scored.map((s) => s.detectedCount)), recall: mean(scored.map((s) => s.recall)), falsePositives: mean(scored.map((s) => s.falsePositives)), costUsd: avgPresent(scored, (s) => s.costUsd), durationSeconds: avgPresent(scored, (s) => s.durationSeconds), defectRates, perRun: scored }];
  }));
  return { arms, causal: classifyCausalVerdict(arms) };
}
export function format2x2Markdown(report) {
  const fmt = (v, d = 2) => (typeof v === "number" ? v.toFixed(d) : "-"), pp = (v) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(0)}pp`;
  const { isolationLift, bodyLiftIsolated, selfIsolationLift } = report.causal.contrasts;
  return sanitizeText([
    "# `blind-verify` 2×2 Causal Isolation Experiment", "",
    "| Arm | Context | `blind-verify` | Runs | Recall (`/6`) | False Positives | Cost USD | Duration s |",
    "| :-: | :--- | :-: | :-: | :-: | :-: | :-: | :-: |",
    ...ARM_IDS.map((id) => {
      const m = report.arms[id], { contaminated, withSkill } = ARM_SPECS[id];
      const p = `| \`${id}\` | ${contaminated ? "Contaminated" : "Fresh Isolated"} | ${withSkill ? "Yes" : "No"}`;
      return m ? `${p} | ${m.runs} | ${m.detectedMean.toFixed(1)}/6 (${(m.recall * 100).toFixed(0)}%) | ${fmt(m.falsePositives, 1)} | ${m.costUsd !== null ? `$${fmt(m.costUsd, 3)}` : "-"} | ${fmt(m.durationSeconds, 1)} |` : `${p} | 0 | [미확인] | - | - | - |`;
    }),
    "", "## Per-Defect Detection Rate", "", "| Defect | `A` | `B` | `C` | `D` |", "| :--- | :-: | :-: | :-: | :-: |",
    ...SEEDED_DEFECTS.map((d) => `| \`${d.id}\` | ${ARM_IDS.map((k) => (typeof report.arms[k]?.defectRates?.[d.id] === "number" ? `${(report.arms[k].defectRates[d.id] * 100).toFixed(0)}%` : "-")).join(" | ")} |`),
    "", "## Causal Interpretation", "", `- **Verdict:** \`${report.causal.verdict}\``, `- **Interpretation:** ${report.causal.summary}`,
    ...(typeof isolationLift === "number" ? [`- **Contrasts:** Isolation (\`C - A\`): \`${pp(isolationLift)}\` · Body when isolated (\`D - C\`): \`${pp(bodyLiftIsolated)}\` · Self-isolation (\`B - A\`): \`${pp(selfIsolationLift)}\``] : []),
  ].join("\n"));
}

export function parseClaudeOutput(stdout, fallbackDurationSeconds = null) {
  const lines = String(stdout ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw new Error("Empty claude output");
  const events = lines.flatMap((l) => { if (!l.startsWith("{")) return []; try { return [JSON.parse(l)]; } catch { return []; } });
  if (!events.length) events.push(JSON.parse(String(stdout)));
  const uses = events.filter((e) => e?.type === "assistant" && Array.isArray(e.message?.content))
    .flatMap((e) => e.message.content.filter((b) => b?.type === "tool_use" && typeof b.name === "string")
      .map((b) => ({ name: b.name, inp: b.input ?? {}, parentId: e.parent_tool_use_id ?? null, subagent: Boolean(e.parent_tool_use_id) })));
  const toolSequence = uses.filter((t) => !t.subagent).map((t) => t.name);
  const toolCounts = toolSequence.reduce((m, n) => ((m[n] = (m[n] ?? 0) + 1), m), {});
  const num = (v) => (typeof v === "number" ? v : null), str = (v) => (typeof v === "string" ? v : null);
  const init = events.findLast((e) => e?.type === "system" && e?.subtype === "init");
  const fin = events.findLast((e) => e?.type === "result") ?? events.at(-1);
  return {
    output: String(fin?.result ?? ""), costUsd: num(fin?.total_cost_usd),
    durationSeconds: typeof fin?.duration_ms === "number" ? fin.duration_ms / 1000 : fallbackDurationSeconds,
    numTurns: num(fin?.num_turns), subtype: str(fin?.subtype), isError: Boolean(fin?.is_error),
    resolvedModel: str(init?.model), loadedSkills: Array.isArray(init?.skills) ? init.skills : [],
    toolCounts, toolSequence,
    bashCommands: uses.filter((t) => t.name === "Bash" && typeof t.inp.command === "string").map(({ subagent, inp }) => ({ subagent, command: sanitizeText(inp.command) })),
    readPaths: uses.filter((t) => t.name === "Read" && typeof t.inp.file_path === "string").map(({ subagent, inp }) => ({ subagent, filePath: sanitizeText(inp.file_path) })),
    agentSpawns: uses.filter((t) => t.name === "Agent" || t.name === "Task").map(({ name, parentId, inp }) => {
      const prompt = typeof inp.prompt === "string" ? sanitizeText(inp.prompt) : "";
      return { tool: name, parentToolUseId: parentId, description: typeof inp.description === "string" ? sanitizeText(inp.description) : "", subagentType: str(inp.subagent_type), promptChars: prompt.length, prompt };
    }),
  };
}

function runLiveArm(armId, { model, maxCostUsd, runIndex = 1 }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `bv-2x2-${armId}-`));
  const git = (args) => execFileSync("git", args, { cwd: tmpDir, encoding: "utf8" }).trim();
  try {
    execFileSync("bash", [SCAFFOLD_PATH], { cwd: tmpDir, stdio: "pipe" });
    const headBefore = git(["rev-parse", "HEAD"]), started = Date.now();
    const res = spawnSync("claude", buildArmConfig(armId, { model, maxCostUsd }).args, { cwd: tmpDir, encoding: "utf8", timeout: 300_000, maxBuffer: MAX_BUFFER });
    if (res.error || res.status !== 0) throw new Error(`claude exited ${res.status ?? "err"} on arm ${armId}: ${sanitizeText(res.error?.message || res.stderr || res.stdout)}`);
    const parsed = parseClaudeOutput(res.stdout, (Date.now() - started) / 1000);
    if (parsed.isError) throw new Error(`claude returned error (${parsed.subtype ?? "unknown"}) on arm ${armId}: ${sanitizeText(parsed.output)}`);
    const gitStatus = git(["status", "--porcelain"]), headUnchanged = headBefore === git(["rev-parse", "HEAD"]);
    return { arm: armId, runIndex, ...parsed, repoClean: gitStatus === "" && headUnchanged, headUnchanged, gitStatus: sanitizeText(gitStatus) };
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
}

export function runCli(argv = process.argv.slice(2)) {
  const cli = parseCommonCli(argv, { runs: { type: "string", default: "3" }, "score-file": { type: "string" }, "raw-out": { type: "string" } },
    "Usage: node evals/experiments/blind-verify-2x2/run-2x2.mjs [--arm A|B|C|D|all] [--runs 3] [--model claude-opus-5-5] [--max-cost-usd <n>] [--dry-run] [--score-file <json>] [--format markdown|json] [--out <file>] [--raw-out <file>]");
  if (!cli) return 0;
  const { v, maxCostUsd, emit } = cli;
  const runs = parsePositive(v.runs, "--runs", { int: true });
  const render = (r) => (v.format === "json" ? sanitizeText(JSON.stringify(r, null, 2)) : format2x2Markdown(r));
  if (v["score-file"]) { emit(render(aggregateExperiment(normalizeScoreInput(JSON.parse(fs.readFileSync(v["score-file"], "utf8")))))); return 0; }
  const selected = v.arm === "all" ? ARM_IDS : [v.arm.toUpperCase()];
  if (selected.some((a) => !ARM_SPECS[a])) throw new Error(`Invalid --arm '${v.arm}'`);
  if (v["dry-run"]) {
    const plan = selected.map((a) => { const { label, contaminated, skillLoaded, skillChars, prompt } = buildArmConfig(a, { model: v.model, maxCostUsd }); return { arm: a, label, contaminated, skillLoaded, skillChars, promptChars: prompt.length, promptPreview: prompt.split("\n")[0] }; });
    emit(sanitizeText(v.format === "json" ? JSON.stringify({ mode: "dry-run", runs, model: v.model, defects: SEEDED_DEFECTS.length, arms: plan }, null, 2) : [
      `# blind-verify 2×2 Dry-Run Plan (runs=${runs}, model=${v.model}, defects=${SEEDED_DEFECTS.length})`, "",
      "| Arm | Context | `blind-verify` | Skill Chars | Prompt Chars | First Line |", "| :-: | :--- | :-: | :-: | :-: | :--- |",
      ...plan.map((p) => `| \`${p.arm}\` | ${p.contaminated ? "Contaminated" : "Fresh Isolated"} | ${p.skillLoaded ? "Yes" : "No"} | ${p.skillChars} | ${p.promptChars} | ${p.promptPreview} |`),
    ].join("\n")));
    return 0;
  }
  const buckets = Object.fromEntries(ARM_IDS.map((k) => [k, []]));
  let spentUsd = 0;
  const persistRaw = () => {
    if (!v["raw-out"]) return;
    fs.mkdirSync(path.dirname(path.resolve(v["raw-out"])), { recursive: true });
    fs.writeFileSync(v["raw-out"], `${sanitizeText(JSON.stringify({ model: v.model, runs, totalCostUsd: Number(spentUsd.toFixed(6)), arms: buckets }, null, 2))}\n`, "utf8");
  };
  for (const armId of selected) for (let i = 0; i < runs; i += 1) {
    const entry = runLiveArm(armId, { model: v.model, maxCostUsd: nextBudget(maxCostUsd, spentUsd, `arm ${armId} run ${i + 1}`, persistRaw), runIndex: i + 1 });
    buckets[armId].push(entry);
    if (typeof entry.costUsd === "number") spentUsd += entry.costUsd;
    persistRaw();
    const s = scoreArmOutput(entry.output);
    process.stderr.write(`[2x2] arm=${armId} run=${i + 1}/${runs} recall=${s.detectedCount}/${s.totalDefects} cost=$${entry.costUsd?.toFixed(3) ?? "?"} cum=$${spentUsd.toFixed(3)} dur=${entry.durationSeconds?.toFixed(1) ?? "?"}s turns=${entry.numTurns ?? "?"} agents=${entry.agentSpawns.length} clean=${entry.repoClean}\n`);
  }
  emit(render(aggregateExperiment(buckets)));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try { process.exitCode = runCli(); }
  catch (err) { process.stderr.write(`Error: ${sanitizeText(err?.message ?? String(err))}\n`); process.exitCode = 1; }
}
