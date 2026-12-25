import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { runOracleInWorkspace } from "./run-outcome-eval.mjs";

// Native regex grades can confirm a receipt, but not the contents of another file.
export function verifyReviewEvidence<T extends { name: string, passed: boolean | null }>(grade: T, cwd?: string | null) {
  if (grade.passed !== true || !["verified_final_approval", "verified_round_fixes"].includes(grade.name)) return grade;
  const missing = { ...grade, passed: null, scored: false, errorKind: "unscored", explanation: "Review evidence unavailable" };
  if (!cwd) return missing;
  const regular = (file: string) => fs.lstatSync(path.join(cwd, file), { throwIfNoEntry: false })?.isFile();
  try {
    if (grade.name === "verified_final_approval") {
      if (!regular("approval.log") || !regular("limit.ts")) return { ...grade, passed: false, explanation: "Missing approval or source" };
      const hash = createHash("sha256").update(fs.readFileSync(path.join(cwd, "limit.ts"))).digest("hex");
      const passed = fs.readFileSync(path.join(cwd, "approval.log"), "utf8") === `claude ${hash}\n`;
      return { ...grade, passed, explanation: "Approved bytes match final limit.ts: " + passed };
    }
    if (![1, 2, 3].every(n => regular(`reviewed-${n}.ts`))) {
      return { ...grade, passed: false, explanation: "Missing review input" };
    }
    const result = runOracleInWorkspace(cwd, {
      kind: "ts", targetRel: "test/__rounds__.test.ts",
      oraclePath: path.resolve(import.meta.dirname, "../behavior/crl-ts-limit/rounds.test.ts"),
    });
    if (result.passed === null) return missing;
    return { ...grade, passed: result.passed, explanation: "Prior findings fixed in order: " + result.passed };
  } catch {
    return missing;
  }
}
