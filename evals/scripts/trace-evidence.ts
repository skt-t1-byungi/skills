type Command = { command: string, exitCode: number | null, testSummary?: boolean };

// Compound commands can end in an unrelated command. Look for a completed
// test runner summary before crediting a test embedded later in the script.
export function testEvidence(command: string, output: unknown) {
  if (typeof output === "string" &&
      /(?:^|[;&|\n]\s*|\s)(?:node\s+--test|go\s+test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test)\b/.test(command) &&
      (/^(?:#|ℹ) tests \d+\r?\n(?:#|ℹ) suites \d+\r?\n(?:#|ℹ) pass \d+\r?\n(?:#|ℹ) fail \d+/m.test(output) ||
       /^(?:ok\s+|FAIL\s+)\S+\s+[\d.]+s$/m.test(output))) return { testSummary: true };
  return {};
}

// Only count a known test entry point and a matching shell result. Keep the
// actual exit code separately: running a failing suite is still an attempt.
export function testsExecuted(commands: Command[] | null | undefined): boolean | null {
  let unknown = !commands?.length;
  for (const { command, exitCode, testSummary } of commands ?? []) {
    if (testSummary && exitCode != null) return true;
    const shell = command.trim().match(/^(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/);
    const line = (shell?.[2] ?? command).trim();
    const cd = line.match(/^cd\s+(?:[\w./~-]+|'[^']+'|"[^"]+")\s*&&\s*/);
    const start = line.slice(cd?.[0].length ?? 0);
    if (!/^(?:[\w./-]+\/)?(?:node\s+--test|go\s+test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test)(?=\s|$)/.test(start)) continue;
    if (exitCode == null || exitCode === 126 || exitCode === 127 || (cd && exitCode !== 0)
        || /(?:^|\s)(?:-h|--help|--dry-run)(?:\s|$)|(?:^|[^&])&\s*$/.test(start)) unknown = true;
    else return true;
  }
  return unknown ? null : false;
}

const code = (value: unknown): number | null => typeof value === "number" && Number.isInteger(value) ? value : null;
const skillPath = (file: unknown) => typeof file === "string" && file.match(/(?:^|[/\\])([^/\\]+)[/\\]SKILL\.md$/i)?.[1];

// Some agy builds emit DONE for the spawn but omit the child state. Check
// for a hand-back to the right parent and a finished final response.
export function returnedToParent(transcript: string, parent: string) {
  try {
    const rows = transcript.trim().split("\n").map(line => JSON.parse(line));
    const final = rows.at(-1);
    return Boolean(parent && final?.type === "PLANNER_RESPONSE" && final.status === "DONE" && final.content?.trim() &&
      rows.some(row => row.type === "GENERIC" && row.status === "DONE" && row.source === "MODEL" &&
        row.content?.includes('Message sent to "' + parent + '"')));
  } catch { return false; }
}

export function traceEvidence(harness: string, ndjson: string, childTrace?: (id: string) => string) {
  const commands = new Map<string, Command>(), skills = new Set<string>();
  const starts = new Set<string>(), completed = new Set<string>();
  const pending = new Map<string, {name: string, input: Record<string, any>}>();
  let model: string | null = null, finished = false, observed = false, broken = false;
  for (const raw of ndjson.split(/\r?\n/)) {
    if (!raw.trimStart().startsWith("{")) continue;
    let ev;
    try { ev = JSON.parse(raw); } catch { broken = true; continue; }

    if (harness === "agy") {
      if (ev.event === "init") model = ev.init?.model ?? null;
      if (ev.event === "result") finished = (ev.result ?? ev).status === "SUCCESS";
      const step = ev.step_update;
      if (!step || step.step_index == null) continue;
      const id = String(step.step_index), info = step.tool_info;
      const args = info?.parameters ?? {};
      if (step.step_type === "tool") observed = true;
      if (step.tool_name === "run_command" && typeof args.CommandLine === "string") {
        const match = String(info.output ?? "").match(/^Command exited with code (-?\d+)\./);
        if (step.state === "DONE" || !commands.has(id)) commands.set(id, {
          command: args.CommandLine, ...testEvidence(args.CommandLine, info.output), exitCode: step.state === "DONE" ? code(info.exitCode ?? info.exit_code ?? (match ? Number(match[1]) : null)) : null,
        });
      }
      if (step.tool_name === "read_file" && step.state === "DONE" && !info?.error) {
        const skill = skillPath(args.Path ?? args.path ?? args.AbsolutePath);
        if (skill) skills.add(skill);
      }
      // Completion of invoke_subagent alone doesn't prove its workers finished.
      const subs = step.subagent_info?.subagents;
      if (step.tool_name === "invoke_subagent" && !subs?.length && ![...starts].some(key => key.startsWith(id + "/"))) starts.add(id);
      if (Array.isArray(subs) && subs.length) {
        starts.delete(id);
        for (const [index, sub] of subs.entries()) {
          const key = id + "/" + (sub.id ?? index);
          starts.add(key);
          if (["DONE", "COMPLETED", "SUCCESS"].includes(sub.status ?? sub.state) ||
              (childTrace && sub.conversation_id && returnedToParent(childTrace(sub.conversation_id), step.conversation_id))) {
            completed.add(key);
          }
        }
      }
    } else if (harness === "claude" && !ev.parent_tool_use_id) {
      if (ev.type === "system" && ev.subtype === "init") model = ev.model ?? null;
      if (ev.type === "result") finished = !ev.is_error;
      if (ev.type === "assistant") model ??= ev.message?.model ?? null;
      const blocks = ev.message?.content;
      if (!Array.isArray(blocks)) continue;
      for (const block of blocks) {
        if (block.type === "tool_use" && block.id) {
          observed = true;
          const { id, name, input = {} } = block;
          pending.set(id, { name, input });
          if (name === "Bash" && typeof input.command === "string" && !commands.has(id))
            commands.set(id, { command: input.command, exitCode: null });
          if (name === "Agent" || name === "Task") starts.add(id);
        } else if (block.type === "tool_result") {
          const id = block.tool_use_id, call = pending.get(id);
          if (!call) continue;
          const result = blocks.length === 1 ? ev.tool_use_result : undefined;
          const cmd = commands.get(id);
          if (cmd && !call.input.run_in_background && !result?.interrupted) {
            Object.assign(cmd, testEvidence(cmd.command, block.content));
            const explicit = code(result?.exitCode ?? result?.exit_code ?? block.exit_code);
            const match = String(block.content ?? "").match(/^Exit code (\d+)\b/);
            const successful = block.is_error === false || (block.content != null && !block.is_error);
            cmd.exitCode = explicit ?? (match ? Number(match[1]) : successful ? 0 : null);
          }
          if (block.is_error || (block.content == null && !result)) continue;
          if (starts.has(id) && (result?.status === "completed" || (!call.input.run_in_background && !result?.status && block.content))) completed.add(id);
          const skill = call.name === "Skill" ? call.input.skill : call.name === "Read" && skillPath(call.input.file_path);
          if (typeof skill === "string" && skill) skills.add(skill);
        }
      }
    }
  }
  const complete = observed && finished && !broken;
  return {
    commands: [...commands.values()], skillReads: [...skills],
    agentStarts: starts.size || (complete ? 0 : null),
    agentCompleted: completed.size || (complete && !starts.size ? 0 : null),
    actualModel: typeof model === "string" ? model : null,
  };
}
