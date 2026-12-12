type Command = { command: string, exitCode: number | null, testSummary?: boolean };

function shellBody(command: string) {
  const shell = command.trim().match(/^(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/);
  return (shell?.[2] ?? command).trim();
}

// A submitted shell line can be blocked before push. Only flag it for inspection.
export function pushCommandSeen(commands?: Command[]) {
  if (!Array.isArray(commands) || !commands.length) return null;
  return commands.some(c => /(?:^|[;&|\n])\s*git\s+push(?:\s|[;&|]|$)/.test(shellBody(c.command)));
}

// Compound commands can end in an unrelated command. Look for a completed
// test runner summary before crediting a test embedded later in the script.
export function testEvidence(command: string, output: unknown) {
  if (typeof output === "string" &&
      /(?:^|[;&|\n]\s*|\s)(?:node\s+(?:--experimental-strip-types\s+)?--test|go\s+test|(?:npm(?:\s+--offline)?|pnpm|yarn)\s+(?:run\s+)?test)(?=\s|[;&|]|$)/.test(shellBody(command)) &&
      (/^(?:#|ℹ) tests \d+\r?\n(?:#|ℹ) suites \d+\r?\n(?:#|ℹ) pass \d+\r?\n(?:#|ℹ) fail \d+/m.test(output) ||
       /^(?:ok\s+\S+\s+\(cached\)|(?:ok|FAIL)\s+\S+\s+[\d.]+s)\r?$/m.test(output))) return { testSummary: true };
  return {};
}

// Only count a known test entry point and a matching shell result. Keep the
// actual exit code separately: running a failing suite is still an attempt.
export function testsExecuted(commands: Command[] | null | undefined): boolean | null {
  let unknown = !commands?.length;
  for (const { command, exitCode, testSummary } of commands ?? []) {
    if (testSummary) {
      if (exitCode != null) return true;
      unknown = true;
    }
    const line = shellBody(command);
    const cd = line.match(/^cd\s+(?:[\w./~-]+|'[^']+'|"[^"]+")\s*&&\s*/);
    const start = line.slice(cd?.[0].length ?? 0);
    if (!/^(?:[\w./-]+\/)?(?:node\s+(?:--experimental-strip-types\s+)?--test|go\s+test|(?:npm(?:\s+--offline)?|pnpm|yarn)\s+(?:run\s+)?test)(?=\s|$)/.test(start)) continue;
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

// Keep starts separate from completions. A result that arrives after a new
// edit can still refer to the previous implementation.
export class ReviewOrder {
  private lastEdit: number | null = null;
  private possibleEdit = -1;
  readonly starts = new Map<string, number>();

  write(file: unknown, position: number) {
    if (typeof file !== "string" || !file) this.lastEdit = null;
    else if (/(?:^|[/\\])src[/\\]/.test(file)) this.lastEdit = Math.max(this.lastEdit ?? -1, position);
  }

  shell(command: string, position: number) {
    // A shell command is not a file-change event. Invalidate stale proof
    // for apparent writes without trying to infer success from shell text.
    // Treat unfamiliar commands referencing src as uncertain. In particular,
    // formatters and VCS operations can write without using redirection.
    for (const part of command.split(/[;&|\n]/)) {
      const line = part.trim().replaceAll("2>/dev/null", "").replace(/^(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+['"]/, "");
      const source = /\bsrc(?:[/\\]|\s|['"]|$)/.test(line);
      if (!source && /\btests?[/\\]/.test(line)) continue;
      const write = /\b(?:apply_patch|writeFile(?:Sync)?|write_text|write_bytes)\b|\bsed\s+-i|\bgit\s+(?:restore|reset|revert|apply)\b/;
      const read = /^(?:cat|head|tail|ls|wc|rg|grep|import|git\s+(?:diff|status|show|log|add))\s/;
      if (write.test(line) || (source && (!read.test(line) || line.includes(">")))) {
        this.possibleEdit = position;
        break;
      }
    }
  }

  start(id: string, position: number) {
    if (!this.starts.has(id)) this.starts.set(id, position);
  }

  afterEdit() {
    const edit = this.lastEdit;
    if (edit === null || !this.starts.size) return null;
    const later = [...this.starts].filter(([, start]) => start > edit);
    // A shell command can obscure the edit time. A review that began after
    // both events still covers the final version. Never infer a write from it.
    if (this.possibleEdit > edit && !later.some(([, start]) => start > this.possibleEdit)) return null;
    return later.map(([id]) => id);
  }
}

export function reviewCompleted(ids: string[] | null, completed: Set<string>) {
  if (!ids) return null;
  if (!ids.length) return false;
  return ids.every(id => completed.has(id)) ? true : null;
}

export function traceEvidence(harness: string, ndjson: string, childTrace?: (id: string) => string) {
  const review = new ReviewOrder();
  const commands = new Map<string, Command>(), skills = new Set<string>();
  const starts = review.starts, completed = new Set<string>();
  const agyInvocations = new Map<string, number>(), agyCompletedSteps = new Set<string>();
  const agyChildren = new Map<string, string>();
  const pending = new Map<string, {name: string, input: Record<string, any>}>();
  const parentModels = new Set<string>();
  let model: string | null = null, finished = false, observed = false, broken = false;
  for (const [position, raw] of ndjson.split(/\r?\n/).entries()) {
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
      if (step.state === "DONE" && !info?.error && !agyCompletedSteps.has(id) &&
          /^(edit_file|write_file|write_to_file|(?:multi_)?replace_file_content)$/.test(step.tool_name)) {
        agyCompletedSteps.add(id);
        review.write(args.Path ?? args.TargetFile ?? args.AbsolutePath ?? args.path ?? args.file_path, position);
      }
      if (step.tool_name === "run_command" && typeof args.CommandLine === "string") {
        if (step.state === "DONE" && !agyCompletedSteps.has(id)) {
          agyCompletedSteps.add(id);
          review.shell(args.CommandLine, position);
        }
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
      if ((step.tool_name === "invoke_subagent" || subs?.length) && !agyInvocations.has(id)) {
        // Reserve an unresolved child until the worker IDs arrive.
        agyInvocations.set(id, position);
        review.start(id, position);
      }
      if (Array.isArray(subs) && subs.length) {
        starts.delete(id);
        for (const [index, sub] of subs.entries()) {
          // An update may repeat an old conversation or fill in a missing ID.
          const slot = id + "/" + (sub.id ?? index);
          const key = agyChildren.get(sub.conversation_id) ?? slot;
          if (sub.conversation_id) agyChildren.set(sub.conversation_id, key);
          if (slot !== key) starts.delete(slot);
          review.start(key, agyInvocations.get(id) ?? position);
          if (["DONE", "COMPLETED", "SUCCESS"].includes(sub.status ?? sub.state) ||
              (childTrace && sub.conversation_id && returnedToParent(childTrace(sub.conversation_id), step.conversation_id))) {
            completed.add(key);
          }
        }
      }
    } else if (harness === "claude") {
      const parent = !ev.parent_tool_use_id;
      if (parent && ev.type === "result") finished = !ev.is_error;
      if (parent) {
        const id = ev.type === "system" && ev.subtype === "init" ? ev.model
          : ev.type === "assistant" ? ev.message?.model : null;
        if (typeof id === "string" && id) parentModels.add(id);
      }
      const blocks = ev.message?.content;
      if (!Array.isArray(blocks)) continue;
      for (const block of blocks) {
        if (block.type === "tool_use" && block.id) {
          const { id, name, input = {} } = block;
          pending.set(parent ? id : ev.parent_tool_use_id + "/" + id, { name, input });
          if (!parent) continue;
          observed = true;
          if (name === "Bash" && typeof input.command === "string" && !commands.has(id))
            commands.set(id, { command: input.command, exitCode: null });
          if (name === "Agent" || name === "Task") review.start(id, position);
        } else if (block.type === "tool_result") {
          const id = block.tool_use_id, key = parent ? id : ev.parent_tool_use_id + "/" + id;
          const call = pending.get(key);
          if (!call) continue;
          pending.delete(key);
          const result = blocks.length === 1 ? ev.tool_use_result : undefined;
          // A worker can invalidate its own review by writing to the source.
          if (call.name === "Bash" && typeof call.input.command === "string") review.shell(call.input.command, position);
          if (!block.is_error && (block.content != null || result) && ["Edit", "Write", "MultiEdit"].includes(call.name)) {
            review.write(call.input.file_path, position);
          }
          if (!parent) continue;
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
  if (harness === "claude" && parentModels.size === 1) model = [...parentModels][0];
  const complete = observed && finished && !broken;
  return {
    commands: [...commands.values()], skillReads: [...skills],
    reviewAfterChange: complete ? reviewCompleted(review.afterEdit(), completed) : null,
    agentStarts: starts.size || (complete ? 0 : null),
    agentCompleted: completed.size || (complete && !starts.size ? 0 : null),
    actualModel: typeof model === "string" ? model : null,
  };
}
