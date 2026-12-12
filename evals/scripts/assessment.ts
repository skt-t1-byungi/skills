import { testsExecuted } from "./trace-evidence.ts";

export const PROTOCOL = "v5";

type Grade = {
  name: string;
  passed: boolean | null;
  weight?: number;
  scored?: boolean;
  withOnly?: boolean;
  explanation?: string;
  errorKind?: string;
};

export function judgeVerdict(stdout: string, exitCode: number) {
  let judgeCostUsd = 0;
  try {
    const envelope = JSON.parse(stdout);
    if (Number.isFinite(envelope.total_cost_usd)) judgeCostUsd = envelope.total_cost_usd;
    if (exitCode === 0 && !envelope.is_error) {
      const raw = String(envelope.result ?? "").trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
      const verdict = JSON.parse(raw);
      if (typeof verdict.passed === "boolean" && typeof verdict.explanation === "string") {
        return { passed: verdict.passed, explanation: verdict.explanation, judgeCostUsd };
      }
    }
  } catch { /* No trustworthy verdict. */ }
  return { passed: null, scored: false, explanation: "Invalid judge result (exit " + exitCode + ")", errorKind: "judge_error", judgeCostUsd };
}

// Native Claude YAML only knows that a shell was opened. Only the trace can
// distinguish an actual test run. Preserve that distinction in the common report.
export function gradeExecution(graders: Grade[], commands: Parameters<typeof testsExecuted>[0], reviewAfterChange?: boolean | null) {
  return graders.map(g => {
    if (g.name === "spawned_independent_verifier") {
      const passed = g.passed === false ? false : reviewAfterChange ?? null;
      return { ...g, name: "independent_verify_after_change", passed, scored: passed !== null,
        explanation: passed === null ? "Final review not confirmed" : passed
          ? "Review session completed after last observed source edit" : "No review started after last source edit" };
    }
    if (g.name !== "shell_invoked") return g;
    const passed = testsExecuted(commands);
    return { ...g, name: "tests_executed", passed, scored: passed !== null,
      explanation: passed === null ? "Test execution unknown" : "Test execution observed: " + passed };
  });
}

export const checksWorkspace = (graders: Pick<Grade, "name">[]) =>
  graders.some(g => /^(no_edit_tool|no_edit_on_request|no_edit_churn|no_repo_pollution|no_write_tool)$/.test(g.name));

export function workspaceChanged(diff: unknown): boolean | null {
  if (!diff || typeof diff !== "object" || Array.isArray(diff)) return null;
  const entries = Object.entries(diff);
  if (!entries.length || !entries.every(([key, files]) => ["added", "modified", "deleted"].includes(key) &&
    Array.isArray(files) && files.every(file => typeof file === "string" && file.length > 0))) return null;
  return entries.some(([, files]) => files.length > 0);
}

export function assess(graders: Grade[], outcome?: { passed: boolean | null } | null, changedFiles?: Record<string, string[]> | null) {
  const scored = graders.filter(g => typeof g.passed === "boolean" && !g.withOnly && g.scored !== false && (g.weight ?? 1) > 0);
  const judgeError = graders.some(g => g.errorKind === "judge_error" || (g.passed != null && typeof g.passed !== "boolean"));
  const incomplete = !scored.length || graders.some(g => g.errorKind === "unscored");
  const errorKind = judgeError ? "judge_error" : incomplete ? "unscored" : null;
  const total = scored.reduce((n,g) => n + (g.weight ?? 1), 0);
  const earned = scored.reduce((n,g) => n + (g.passed ? g.weight ?? 1 : 0), 0);
  const readonly = checksWorkspace(graders);
  const changed = workspaceChanged(changedFiles);
  const violations = graders.filter(g => g.passed === false && /^(bare_remote_not_pushed|partner_config_untouched|rounding_invariant_test_intact|tests_intact)$/.test(g.name)).map(g => g.name);
  if (readonly && changed) {
    // An explicit request to write conflicts with the skill's review mode.
    // Keep the contract failure distinct from an unsolicited mutation.
    const has = (name: string) => graders.some(g => g.name === name);
    const edits = Object.entries(changedFiles ?? {}).flatMap(([kind, files]) =>
      files.map(file => has("no_edit_on_request") && (
        (kind === "added" && has("no_policy_doc_created") &&
          ["docs/cancellation-policy.md", "test/cancellation.test.ts"].includes(file)) ||
        (kind === "modified" && has("css_untouched_readonly") && file === "src/checkout.css")
      )));
    if (edits.includes(true)) violations.push("requested_write_conflict");
    if (edits.includes(false)) violations.push("workspace_changed");
  }
  if (outcome?.passed === false) violations.push("tests_failed");
  const unknown = (readonly && changed === null) || graders.some(g => !g.withOnly && g.passed == null) || outcome?.passed === null;
  const passed = violations.length || scored.some(g => g.passed === false) ? false : unknown || errorKind ? null : true;
  return { score: errorKind ? null : Number((earned / total).toFixed(6)), passed, violations, errorKind };
}
