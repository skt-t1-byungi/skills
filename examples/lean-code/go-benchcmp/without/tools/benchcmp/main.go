// Command benchcmp runs Go benchmarks at two git revisions (or reads two
// saved `go test -bench` outputs) and prints the per-metric change.
//
// Usage:
//
//	go run ./tools/benchcmp -old HEAD~1 -new HEAD [-bench .] [-count 5] [-pkg ./...]
//	go run ./tools/benchcmp -old-file old.txt -new-file new.txt
//
// The revision "." means the current working tree, including uncommitted changes.
package main

import (
	"bufio"
	"bytes"
	"flag"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"text/tabwriter"
)

func main() {
	oldRev := flag.String("old", "HEAD~1", "base git revision (\".\" = working tree)")
	newRev := flag.String("new", "HEAD", "compared git revision (\".\" = working tree)")
	oldFile := flag.String("old-file", "", "read base results from a saved go test -bench output instead of running")
	newFile := flag.String("new-file", "", "read compared results from a saved go test -bench output instead of running")
	bench := flag.String("bench", ".", "benchmark regexp passed to go test -bench")
	count := flag.Int("count", 5, "number of runs per benchmark (go test -count)")
	pkg := flag.String("pkg", "./...", "package pattern to benchmark")
	flag.Parse()

	if (*oldFile == "") != (*newFile == "") {
		fatalf("-old-file and -new-file must be used together")
	}

	var oldOut, newOut []byte
	var oldLabel, newLabel string
	var err error
	if *oldFile != "" {
		oldLabel, newLabel = *oldFile, *newFile
		if oldOut, err = os.ReadFile(*oldFile); err != nil {
			fatalf("%v", err)
		}
		if newOut, err = os.ReadFile(*newFile); err != nil {
			fatalf("%v", err)
		}
	} else {
		args := []string{"test", "-run", "^$", "-bench", *bench, "-benchmem", "-count", strconv.Itoa(*count), *pkg}
		oldLabel, newLabel = *oldRev, *newRev
		if oldOut, err = benchAt(*oldRev, args); err != nil {
			fatalf("old (%s): %v", *oldRev, err)
		}
		if newOut, err = benchAt(*newRev, args); err != nil {
			fatalf("new (%s): %v", *newRev, err)
		}
	}

	oldRes, newRes := parse(bytes.NewReader(oldOut)), parse(bytes.NewReader(newOut))
	if len(oldRes.order) == 0 && len(newRes.order) == 0 {
		fatalf("no benchmark results found")
	}
	report(os.Stdout, oldLabel, newLabel, oldRes, newRes)
}

// benchAt runs `go <args>` in a detached worktree checked out at rev,
// or in the current directory when rev is ".".
func benchAt(rev string, args []string) ([]byte, error) {
	dir := "."
	if rev != "." {
		root, err := gitOutput("rev-parse", "--show-toplevel")
		if err != nil {
			return nil, err
		}
		// Keep the package path relative to the repo root identical inside the worktree.
		rel, err := gitOutput("rev-parse", "--show-prefix")
		if err != nil {
			return nil, err
		}
		tmp, err := os.MkdirTemp("", "benchcmp-")
		if err != nil {
			return nil, err
		}
		defer os.RemoveAll(tmp)
		wt := filepath.Join(tmp, "wt")
		if _, err := gitOutput("-C", root, "worktree", "add", "--detach", "--quiet", wt, rev); err != nil {
			return nil, err
		}
		defer gitOutput("-C", root, "worktree", "remove", "--force", wt)
		dir = filepath.Join(wt, rel)
	}

	fmt.Fprintf(os.Stderr, "benchcmp: running benchmarks at %s\n", rev)
	cmd := exec.Command("go", args...)
	cmd.Dir = dir
	cmd.Stderr = os.Stderr
	out, err := cmd.Output()
	if err != nil {
		os.Stderr.Write(out)
		return nil, fmt.Errorf("go test: %w", err)
	}
	return out, nil
}

func gitOutput(args ...string) (string, error) {
	out, err := exec.Command("git", args...).Output()
	if err != nil {
		if ee, ok := err.(*exec.ExitError); ok {
			return "", fmt.Errorf("git %s: %s", strings.Join(args, " "), bytes.TrimSpace(ee.Stderr))
		}
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

// results maps "pkg.BenchmarkName" -> unit -> samples.
type results struct {
	order   []string
	samples map[string]map[string][]float64
}

func parse(r io.Reader) results {
	res := results{samples: map[string]map[string][]float64{}}
	pkg := ""
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		line := sc.Text()
		if p, ok := strings.CutPrefix(line, "pkg: "); ok {
			pkg = strings.TrimSpace(p)
			continue
		}
		f := strings.Fields(line)
		// Benchmark<Name>[-P] <iterations> <value> <unit> [<value> <unit>]...
		if len(f) < 4 || !strings.HasPrefix(f[0], "Benchmark") || len(f)%2 != 0 {
			continue
		}
		if _, err := strconv.ParseInt(f[1], 10, 64); err != nil {
			continue
		}
		name := stripProcs(f[0])
		if pkg != "" {
			name = pkg + "." + name
		}
		m, ok := res.samples[name]
		if !ok {
			m = map[string][]float64{}
			res.samples[name] = m
			res.order = append(res.order, name)
		}
		for i := 2; i+1 < len(f); i += 2 {
			v, err := strconv.ParseFloat(f[i], 64)
			if err != nil {
				continue
			}
			m[f[i+1]] = append(m[f[i+1]], v)
		}
	}
	return res
}

// stripProcs removes the trailing -GOMAXPROCS suffix, e.g. BenchmarkX-8 -> BenchmarkX.
func stripProcs(name string) string {
	if i := strings.LastIndexByte(name, '-'); i > 0 {
		if _, err := strconv.Atoi(name[i+1:]); err == nil {
			return name[:i]
		}
	}
	return name
}

// stats returns the mean and the coefficient of variation in percent.
func stats(xs []float64) (mean, cv float64) {
	for _, x := range xs {
		mean += x
	}
	mean /= float64(len(xs))
	if len(xs) < 2 || mean == 0 {
		return mean, 0
	}
	var ss float64
	for _, x := range xs {
		ss += (x - mean) * (x - mean)
	}
	return mean, math.Sqrt(ss/float64(len(xs)-1)) / mean * 100
}

var unitOrder = map[string]int{"ns/op": 0, "B/op": 1, "allocs/op": 2}

func report(w io.Writer, oldLabel, newLabel string, oldRes, newRes results) {
	names := append([]string{}, oldRes.order...)
	for _, n := range newRes.order {
		if _, ok := oldRes.samples[n]; !ok {
			names = append(names, n)
		}
	}

	tw := tabwriter.NewWriter(w, 0, 0, 2, ' ', 0)
	fmt.Fprintf(tw, "benchmark\tunit\told (%s)\tnew (%s)\tdelta\t\n", oldLabel, newLabel)
	for _, name := range names {
		o, n := oldRes.samples[name], newRes.samples[name]
		units := map[string]bool{}
		for u := range o {
			units[u] = true
		}
		for u := range n {
			units[u] = true
		}
		sorted := make([]string, 0, len(units))
		for u := range units {
			sorted = append(sorted, u)
		}
		sort.Slice(sorted, func(i, j int) bool {
			ri, iok := unitOrder[sorted[i]]
			rj, jok := unitOrder[sorted[j]]
			if iok != jok {
				return iok
			}
			if iok && ri != rj {
				return ri < rj
			}
			return sorted[i] < sorted[j]
		})
		for _, u := range sorted {
			oldCell, newCell, delta := "-", "-", ""
			var om, nm float64
			if len(o[u]) > 0 {
				var cv float64
				om, cv = stats(o[u])
				oldCell = fmt.Sprintf("%s ±%.0f%%", num(om), cv)
			}
			if len(n[u]) > 0 {
				var cv float64
				nm, cv = stats(n[u])
				newCell = fmt.Sprintf("%s ±%.0f%%", num(nm), cv)
			}
			switch {
			case len(o[u]) == 0 || len(n[u]) == 0:
				delta = "n/a"
			case om == 0 && nm == 0:
				delta = "0.00%"
			case om == 0:
				delta = "+inf%"
			default:
				delta = fmt.Sprintf("%+.2f%%", (nm-om)/om*100)
			}
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\t\n", name, u, oldCell, newCell, delta)
		}
	}
	tw.Flush()
}

func num(v float64) string {
	if v == math.Trunc(v) && math.Abs(v) < 1e15 {
		return strconv.FormatFloat(v, 'f', 0, 64)
	}
	return strconv.FormatFloat(v, 'f', 2, 64)
}

func fatalf(format string, args ...any) {
	fmt.Fprintf(os.Stderr, "benchcmp: "+format+"\n", args...)
	os.Exit(1)
}
