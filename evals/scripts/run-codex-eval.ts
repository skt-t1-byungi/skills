#!/usr/bin/env node
import { runCli } from "./run-agy-eval.mjs";
import { runCodexAgent } from "./codex-agent.ts";
import { sanitizeText } from "./summarize-results.mjs";

export const codex = {
  harness: "codex", model: "gpt-6.3-astra", experiment: "pilot",
  binary: process.env.CODEX_BIN || "codex", effort: process.env.CODEX_EFFORT || "medium", runAgent: runCodexAgent,
};

if (import.meta.main) {
  try { process.exitCode = await runCli(process.argv.slice(2), codex); }
  catch (err) { console.error(sanitizeText(String(err))); process.exitCode = 1; }
}
