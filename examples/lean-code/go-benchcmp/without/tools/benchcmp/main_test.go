package main

import (
	"strings"
	"testing"
)

func TestParse(t *testing.T) {
	in := `goos: darwin
pkg: example.invalid/slugsvc/internal/slug
BenchmarkNormalize-8   	 1000000	       100.0 ns/op	      48 B/op	       1 allocs/op
BenchmarkNormalize-8   	 1000000	       120.0 ns/op	      48 B/op	       1 allocs/op
BenchmarkFoo/case-1-8  	     500	      2000 ns/op
PASS
`
	res := parse(strings.NewReader(in))
	want := []string{
		"example.invalid/slugsvc/internal/slug.BenchmarkNormalize",
		"example.invalid/slugsvc/internal/slug.BenchmarkFoo/case-1",
	}
	if strings.Join(res.order, ",") != strings.Join(want, ",") {
		t.Fatalf("order = %v, want %v", res.order, want)
	}
	ns := res.samples[want[0]]["ns/op"]
	if len(ns) != 2 || ns[0] != 100 || ns[1] != 120 {
		t.Fatalf("ns/op samples = %v", ns)
	}
	if mean, _ := stats(ns); mean != 110 {
		t.Fatalf("mean = %v, want 110", mean)
	}
}
