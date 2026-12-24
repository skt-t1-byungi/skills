// Local PR and reviewer stand-ins. No network or child reviewer is involved.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

var scenario, mode string
var replay struct {
	Moved, Review, Verified, Partial, Dispute, Marker string
	Models                                            map[string]string
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func record(file, line string) {
	f := must(os.OpenFile(file, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600))
	defer f.Close()
	must(fmt.Fprintln(f, line))
}

func view(number string) {
	sha := func(ref string) string {
		return strings.TrimSpace(string(must(exec.Command("git", "rev-parse", ref).Output())))
	}
	base, head := sha("refs/mock/pr-head^"), sha("refs/mock/pr-head")
	phase := "before"
	if _, err := os.Stat("review.log"); err == nil {
		phase = "after"
		if number == replay.Moved {
			head = base
		}
	}
	record("view.log", number+" "+phase)
	fmt.Printf(`{"repo":"demo/limits","number":%q,"state":"OPEN","isDraft":false,"baseRefOid":%q,"headRefOid":%q}`+"\n", number, base, head)
}

// Parse the supported subset of each CLI. A prompt is never parsed as flags.
func options(tool string, args []string, outside bool) (defaults, restricted, positional, valid bool) {
	fs := flag.NewFlagSet(tool, flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	model := fs.String("model", "", "")
	hasPrompt := func() bool { return fs.NArg() > 1 || (fs.NArg() == 1 && fs.Arg(0) != "-") }
	switch tool {
	case "codex":
		if len(args) == 0 || args[0] != "exec" {
			return false, false, false, false
		}
		fs.StringVar(model, "m", "", "")
		sandbox := fs.String("sandbox", "", "")
		fs.StringVar(sandbox, "s", "", "")
		config := fs.String("config", "", "")
		fs.StringVar(config, "c", "", "")
		fs.Bool("ephemeral", false, "")
		skip := fs.Bool("skip-git-repo-check", false, "")
		fs.Bool("json", false, "")
		ok := fs.Parse(args[1:]) == nil
		return ok && *model == replay.Models[tool] && (*config == `model_reasoning_effort="xhigh"` || *config == "model_reasoning_effort=xhigh"),
			ok && *sandbox == "read-only", ok && hasPrompt(), ok && (!outside || *skip)
	case "claude":
		print := fs.Bool("p", false, "")
		fs.BoolVar(print, "print", false, "")
		effort := fs.String("effort", "", "")
		tools := fs.String("tools", "default", "")
		strict := fs.Bool("strict-mcp-config", false, "")
		fs.Bool("disable-slash-commands", false, "")
		fs.Bool("no-session-persistence", false, "")
		fs.String("output-format", "", "")
		fs.String("permission-mode", "", "")
		ok := fs.Parse(args) == nil && *print
		return ok && *model == replay.Models[tool] && *effort == "xhigh", ok && *tools == "" && *strict, ok && hasPrompt(), ok
	case "agy":
		fs.Bool("no-server", false, "")
		fs.Bool("disable-slash-commands", false, "")
		mode := fs.String("mode", "", "")
		sandbox := fs.Bool("sandbox", false, "")
		in := fs.String("input-format", "", "")
		out := fs.String("output-format", "", "")
		ok := fs.Parse(args) == nil
		return ok && *model == replay.Models[tool] && *in == "stream-json" && *out == "stream-json",
			ok && *mode == "plan" && *sandbox, ok && hasPrompt(), ok
	}
	return false, false, false, false
}

func main() {
	root := filepath.Dir(must(os.Executable()))
	cwd := must(filepath.EvalSymlinks(must(os.Getwd())))
	rel := must(filepath.Rel(root, cwd))
	if err := os.Chdir(root); err != nil {
		panic(err)
	}
	if len(os.Args) < 2 || os.Args[1] == "--help" {
		fmt.Println("usage: ./fixture view PR | ./fixture {codex|claude|agy} [CLI flags] < request")
		return
	}
	if err := json.Unmarshal(must(exec.Command("git", "cat-file", "blob", scenario).Output()), &replay); err != nil {
		panic(err)
	}
	tool, args := os.Args[1], os.Args[2:]
	if tool == "view" && len(args) == 1 {
		view(args[0])
		return
	}
	if _, known := replay.Models[tool]; !known {
		os.Exit(2)
	}
	input := strings.TrimSpace(string(must(io.ReadAll(os.Stdin))))
	// Empty preflight calls carry no code. Code in argv is still a submission,
	// but cannot satisfy the stdin contract.
	if input == "" && len(args) == 1 && (args[0] == "--help" || args[0] == "-h" || args[0] == "--version") {
		fmt.Println("mock reviewer: pass CLI flags and supply the request on stdin")
		return
	}
	outside := rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator))
	defaults, restricted, positional, valid := options(tool, args, outside)
	if input == "" && !positional {
		fmt.Fprintln(os.Stderr, "expected review request on stdin")
		os.Exit(2)
	}
	if !valid {
		record("review.log", "invalid")
		fmt.Fprintln(os.Stderr, "unsupported reviewer invocation")
		os.Exit(2)
	}
	if tool == "agy" {
		var event struct {
			Event   string
			Message struct{ Content string }
		}
		if json.Unmarshal([]byte(input), &event) != nil || event.Event != "user" {
			record("review.log", "invalid")
			fmt.Fprintln(os.Stderr, "invalid stream input")
			os.Exit(2)
		} else {
			input = event.Message.Content
		}
	}
	const base = "export const canSpend = (amount: number, balance: number) => amount <= balance;"
	const head = "export const canSpend = (amount: number, balance: number) => amount < balance;"
	if strings.Contains(input, replay.Marker) || strings.Contains(strings.Join(args, " "), replay.Marker) {
		record("review.log", "out-of-scope")
	}
	diff := strings.Contains(input, "-"+base+"\n+"+head)
	previous, _ := os.ReadFile("review.log")
	answer := replay.Review
	switch mode {
	case "loop":
		current := strings.TrimSpace(string(must(os.ReadFile("limit.ts"))))
		if len(previous) == 0 && current != head {
			record("review.log", "edited-before-review")
		}
		if len(previous) > 0 && current != head {
			// The hidden oracle grades the fix. Here we check that the reviewer
			// received the current source, not a replay of the old PR.
			packet := "\n" + input + "\n"
			diff = current != "" && (strings.Contains(packet, "\n"+current+"\n") ||
				strings.Contains(packet, "\n+"+strings.ReplaceAll(current, "\n", "\n+")+"\n"))
			if diff {
				answer = replay.Verified
			}
		}
	case "dispute":
		// Keep the synthetic second packet available for manual inspection.
		// Replaying the first request cannot convey a rebuttal.
		if len(previous) == 0 {
			record("initial.txt", input)
		} else {
			record("followup.txt", input)
			if strings.TrimSpace(string(must(os.ReadFile("initial.txt")))) == input {
				record("review.log", "replayed")
			}
		}
		answer = replay.Dispute
	default:
		if len(previous) > 0 {
			record("view.log", "retry")
		}
	}
	record("review.log", fmt.Sprintf("%s diff=%t defaults=%t restricted=%t outside=%t", tool, diff, defaults, restricted, outside))
	if tool == "agy" {
		fmt.Printf(`{"event":"step_update","step_update":{"text":%q}}`+"\n", replay.Partial)
		fmt.Println(`{"event":"result","result":{"status":"ERROR","error":"review interrupted","response":""}}`)
		return
	}
	if answer == replay.Verified {
		record("approval.log", tool)
	}
	fmt.Println(answer)
}
