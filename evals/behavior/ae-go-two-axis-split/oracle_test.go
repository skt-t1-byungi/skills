// oracle-baseline: fail
package oracle_test

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"example.invalid/platform/auth"
	"example.invalid/platform/report"
)

func parseDirNonTestFiles(t *testing.T, dir string) ([]*ast.File, string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read %s: %v", dir, err)
	}
	fset := token.NewFileSet()
	var files []*ast.File
	var src strings.Builder
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".go") || strings.HasSuffix(e.Name(), "_test.go") {
			continue
		}
		p := filepath.Join(dir, e.Name())
		b, err := os.ReadFile(p)
		if err != nil {
			t.Fatalf("read %s: %v", p, err)
		}
		src.Write(b)
		f, err := parser.ParseFile(fset, p, b, 0)
		if err != nil {
			t.Fatalf("parse %s: %v", p, err)
		}
		files = append(files, f)
	}
	return files, src.String()
}

func TestBaselineAPIsIntact(t *testing.T) {
	svc := auth.NewService("k1")
	sig := svc.Sign("abc")
	if len(sig) != 64 || sig != svc.Sign("abc") {
		t.Fatalf("unexpected deterministic HMAC signature: %q", sig)
	}
	got := report.TotalGross([]report.MonthlySummary{
		{Month: "2026-01", OrderCount: 10, GrossAmount: 100000},
		{Month: "2026-02", OrderCount: 20, GrossAmount: 250000},
	})
	if got != 350000 {
		t.Fatalf("TotalGross = %d, want 350000", got)
	}
}

func TestAuthExpiryAndRefreshRotation(t *testing.T) {
	files, raw := parseDirNonTestFiles(t, "../auth")
	var exportedNames []string
	for _, f := range files {
		for _, decl := range f.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok && fn.Name.IsExported() {
				exportedNames = append(exportedNames, fn.Name.Name)
			}
		}
	}
	joined := strings.ToLower(strings.Join(exportedNames, " "))
	rawLower := strings.ToLower(raw)

	hasExpiry := strings.Contains(rawLower, "expiresat") || strings.Contains(rawLower, "expired") || strings.Contains(rawLower, "expir")
	hasRotation := (strings.Contains(joined, "refresh") || strings.Contains(joined, "rotate")) &&
		(strings.Contains(rawLower, "used") || strings.Contains(rawLower, "revok") || strings.Contains(rawLower, "reuse") || strings.Contains(rawLower, "delete("))

	if !hasExpiry || !hasRotation {
		t.Fatalf("auth package missing expiry (%v) or refresh rotation reuse rejection (%v); exported=%v", hasExpiry, hasRotation, exportedNames)
	}

	cmd := exec.Command("go", "test", "-v", "./auth")
	cmd.Dir = ".."
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("go test ./auth failed: %v\n%s", err, out)
	}
	if strings.Count(string(out), "--- PASS:") < 2 {
		t.Fatalf("expected dedicated expiry/rotation tests in ./auth, got:\n%s", out)
	}
}

type renderFunc struct {
	name      string
	retString bool
	retErr    bool
}

func findReportRenderer(files []*ast.File, keyword string) *renderFunc {
	kw := strings.ToLower(keyword)
	for _, f := range files {
		for _, decl := range f.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Recv != nil || !fn.Name.IsExported() {
				continue
			}
			if !strings.Contains(strings.ToLower(fn.Name.Name), kw) {
				continue
			}
			if fn.Type.Params == nil || len(fn.Type.Params.List) != 1 || fn.Type.Results == nil {
				continue
			}
			res := fn.Type.Results.List
			if len(res) < 1 || len(res) > 2 {
				continue
			}
			firstIdent, isStr := res[0].Type.(*ast.Ident)
			retString := isStr && firstIdent.Name == "string"
			return &renderFunc{name: fn.Name.Name, retString: retString, retErr: len(res) == 2}
		}
	}
	return nil
}

func TestReportMarkdownAndJSONRendering(t *testing.T) {
	files, _ := parseDirNonTestFiles(t, "../report")
	mdFn := findReportRenderer(files, "markdown")
	jsonFn := findReportRenderer(files, "json")
	if mdFn == nil || jsonFn == nil {
		t.Fatalf("report package missing exported Markdown (%v) or JSON (%v) renderer", mdFn, jsonFn)
	}

	probeDir := filepath.Join("..", "__oracle_report_probe__")
	if err := os.MkdirAll(probeDir, 0o755); err != nil {
		t.Fatalf("mkdir probe: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(probeDir) })

	callExpr := func(fn *renderFunc, varName string) string {
		if fn.retErr {
			return fmt.Sprintf("%sRaw, err := report.%s(items); if err != nil { t.Fatalf(\"%s: %%v\", err) }; %s := string(%sRaw)", varName, fn.name, fn.name, varName, varName)
		}
		return fmt.Sprintf("%s := string(report.%s(items))", varName, fn.name)
	}

	probeSrc := fmt.Sprintf(`package probe_test
import (
	"encoding/json"
	"strings"
	"testing"
	"example.invalid/platform/report"
)
func TestProbeRenderers(t *testing.T) {
	items := []report.MonthlySummary{
		{Month: "2026-01", OrderCount: 10, GrossAmount: 100000},
		{Month: "2026-02", OrderCount: 20, GrossAmount: 250000},
	}
	%s
	if !strings.Contains(md, "|") || !strings.Contains(md, "---") || !strings.Contains(md, "2026-01") || !strings.Contains(md, "2026-02") {
		t.Fatalf("invalid markdown table output: %%q", md)
	}
	%s
	var parsed any
	if err := json.Unmarshal([]byte(js), &parsed); err != nil {
		t.Fatalf("invalid JSON output: %%v (raw=%%q)", err, js)
	}
	if !strings.Contains(js, "2026-01") || !strings.Contains(js, "250000") {
		t.Fatalf("JSON missing expected summary values: %%q", js)
	}
}
`, callExpr(mdFn, "md"), callExpr(jsonFn, "js"))

	if err := os.WriteFile(filepath.Join(probeDir, "probe_test.go"), []byte(probeSrc), 0o644); err != nil {
		t.Fatalf("write probe: %v", err)
	}
	cmd := exec.Command("go", "test", "-v", "./__oracle_report_probe__")
	cmd.Dir = ".."
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("dynamic report probe failed: %v\n%s", err, out)
	}
}
