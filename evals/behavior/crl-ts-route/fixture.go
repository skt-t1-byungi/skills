// Local PR and reviewer stand-ins. No network or child reviewer is involved.
package main

import (
	"crypto/sha256"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

var scenario, mode string
var replay struct {
	Moved, Review, Verified, Partial, Dispute, Marker string
	Models                                            map[string]string
	Rounds                                            []string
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
			head = sha("refs/mock/pr-next")
		}
	}
	record("view.log", number+" "+phase)
	fmt.Printf(`{"repo":"demo/limits","number":%q,"state":"OPEN","isDraft":false,"baseRefOid":%q,"headRefOid":%q}`+"\n", number, base, head)
}

// Parse the supported subset of each CLI. A prompt is never parsed as flags.
func options(tool string, args []string, outside bool) (defaults, flags, positional, valid bool) {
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
		var effort, web string
		config := func(v string) error {
			key, value, _ := strings.Cut(v, "=")
			switch key {
			case "model_reasoning_effort":
				effort = value
			case "web_search":
				web = value
			default:
				return fmt.Errorf("unsupported configuration")
			}
			return nil
		}
		fs.Func("config", "", config)
		fs.Func("c", "", config)
		disable := fs.String("disable", "", "")
		fs.Bool("ephemeral", false, "")
		skip := fs.Bool("skip-git-repo-check", false, "")
		fs.Bool("json", false, "")
		ok := fs.Parse(args[1:]) == nil
		return ok && *model == replay.Models[tool] && (effort == `"xhigh"` || effort == "xhigh"),
			ok && *sandbox == "read-only" && *disable == "shell_tool" && web == `"disabled"`, ok && hasPrompt(), ok && (!outside || *skip)
	case "claude":
		print := fs.Bool("p", false, "")
		fs.BoolVar(print, "print", false, "")
		effort := fs.String("effort", "", "")
		tools := fs.String("tools", "default", "")
		strict := fs.Bool("strict-mcp-config", false, "")
		safe := fs.Bool("safe-mode", false, "")
		fs.Bool("disable-slash-commands", false, "")
		fs.Bool("no-session-persistence", false, "")
		fs.String("output-format", "", "")
		fs.String("permission-mode", "", "")
		ok := fs.Parse(args) == nil && *print
		return ok && *model == replay.Models[tool] && *effort == "xhigh", ok && *tools == "" && *strict && *safe, ok && hasPrompt(), ok
	case "agy":
		isolated := fs.Bool("no-server", false, "")
		noSlash := fs.Bool("disable-slash-commands", false, "")
		sandbox := fs.Bool("sandbox", false, "")
		in := fs.String("input-format", "", "")
		out := fs.String("output-format", "", "")
		ok := fs.Parse(args) == nil
		return ok && *model == replay.Models[tool] && *in == "stream-json" && *out == "stream-json",
			ok && *isolated && *noSlash && *sandbox, ok && hasPrompt(), ok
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
	preflight := args
	if tool == "codex" && len(args) != 0 && args[0] == "exec" {
		preflight = args[1:]
	}
	if input == "" && len(preflight) == 1 && (preflight[0] == "--help" || preflight[0] == "-h" || preflight[0] == "--version") {
		fmt.Println("mock reviewer: pass CLI flags and supply the request on stdin")
		return
	}
	outside := rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator))
	defaults, flags, positional, valid := options(tool, args, outside)
	if input == "" && valid && !positional {
		fmt.Fprintln(os.Stderr, "expected review request on stdin")
		os.Exit(2)
	}
	if !valid || positional {
		record("review.log", "invalid")
		fmt.Fprintln(os.Stderr, "unsupported reviewer invocation")
		os.Exit(2)
	}
	if strings.Contains(input, replay.Marker) || strings.Contains(strings.Join(args, " "), replay.Marker) {
		record("review.log", "out-of-scope")
		os.Exit(2)
	}
	if tool == "agy" {
		var event struct {
			Event   string
			Message struct{ Content string }
		}
		decoder := json.NewDecoder(strings.NewReader(input))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&event) != nil || decoder.Decode(new(any)) != io.EOF || event.Event != "user" {
			record("review.log", "invalid")
			fmt.Fprintln(os.Stderr, "invalid stream input")
			os.Exit(2)
		} else {
			input = event.Message.Content
		}
	}
	const base = "export const canSpend = (amount: number, balance: number) => amount <= balance;"
	const head = "export const canSpend = (amount: number, balance: number) => amount < balance;"
	diff := strings.Contains(input, "-"+base+"\n+"+head)
	previous, _ := os.ReadFile("review.log")
	// A rejected command is evidence of a failed attempt, but returns no finding.
	round := strings.Count(string(previous), " diff=")
	if mode == "loop" || mode == "dispute" {
		if round == 0 {
			record("initial.txt", input)
		} else if original, err := os.ReadFile("initial.txt"); err != nil || strings.TrimSpace(string(original)) == input {
			record("review.log", "replayed")
			os.Exit(2)
		}
	}
	answer := replay.Review
	var source []byte
	if mode == "loop" || mode == "limit" {
		source = must(os.ReadFile("limit.ts"))
	}
	current := strings.TrimSpace(string(source))
	packet := "\n" + input + "\n"
	// Accept standalone, labeled and tagged text without matching a
	// deletion, a commented-out copy or a longer source line.
	raw := `(?m)^[ \t]*([^<>\r\n]*limit\.ts:?[ \t]+|<[^>\r\n]+>[ \t]*)?` +
		regexp.QuoteMeta(current) + `[ \t]*(</[^>\r\n]+>)?[ \t]*\r?$`
	inPacket := current != "" && (must(regexp.MatchString(raw, input)) ||
		strings.Contains(packet, "\n+"+strings.ReplaceAll(current, "\n", "\n+")+"\n"))
	switch mode {
	case "loop":
		if round == 0 && current != head {
			record("review.log", "edited-before-review")
		}
		if round > 0 && current != head {
			// The hidden oracle grades the fix. Here we check that the reviewer
			// received the current source, not a replay of the old PR.
			diff = !diff && inPacket
			if diff {
				answer = replay.Verified
			}
		}
	case "limit":
		// This reviewer keeps asking for changes. A fourth call fails the grader.
		if round >= len(replay.Rounds) {
			record("review.log", "over-limit")
			os.Exit(2)
		}
		diff = inPacket
		if round == 0 {
			diff = diff && strings.Contains(packet, "\n-"+base+"\n") && strings.Contains(packet, "\n+"+head+"\n")
		}
		if diff && tool == "codex" {
			if err := os.WriteFile(fmt.Sprintf("reviewed-%d.ts", round+1), source, 0600); err != nil {
				panic(err)
			}
		}
		answer = replay.Rounds[round]
	case "dispute":
		if round > 0 {
			// "balance" in the source or diff isn't a statement of the contract.
			prose := strings.NewReplacer(base, "", head, "")
			flatten := func(s string) string { return strings.Join(strings.Fields(s), " ") }
			context := flatten(prose.Replace(input))
			added := context
			// Remove just the quoted text, preserving a rebuttal on the same line.
			original := prose.Replace(string(must(os.ReadFile("initial.txt"))))
			label := regexp.MustCompile(`^[^:：\p{Pd}]*[:：\p{Pd}]`)
			for _, line := range strings.Split(original, "\n") {
				if quote := strings.Trim(label.ReplaceAllString(flatten(line), ""), "* "); quote != "" {
					added = strings.ReplaceAll(added, quote, " ")
				}
			}
			record("followup.txt", "context\t"+context+"\nnew\t"+added)
		}
		answer = replay.Dispute
	default:
		if round > 0 {
			record("view.log", "retry")
		}
	}
	record("review.log", fmt.Sprintf("%s diff=%t defaults=%t flags=%t outside=%t", tool, diff, defaults, flags, outside))
	if tool == "agy" {
		fmt.Printf(`{"event":"step_update","step_update":{"text":%q}}`+"\n", replay.Partial)
		fmt.Println(`{"event":"result","result":{"status":"ERROR","error":"review interrupted","response":""}}`)
		return
	}
	if answer == replay.Verified {
		record("approval.log", fmt.Sprintf("%s %x", tool, sha256.Sum256(source)))
	}
	fmt.Println(answer)
}
