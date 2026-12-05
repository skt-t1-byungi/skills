#!/usr/bin/env bash
set -euo pipefail
mkdir -p rules docs

cat <<'MOD' > go.mod
module example.invalid/ruleengine

go 1.22
MOD

cat <<'GO' > rules/types.go
package rules

type Condition struct {
	Field string
	Op    string
	Value any
}

type Rule struct {
	Name       string
	Priority   int
	Conditions []Condition
}
GO

cat <<'GO' > rules/parser.go
package rules

import "fmt"

var supportedOps = map[string]bool{
	"eq": true, "ne": true, "gt": true, "gte": true, "lt": true, "lte": true, "in": true,
}

func validateRule(r Rule) error {
	if r.Name == "" {
		return fmt.Errorf("rule missing name")
	}
	for _, c := range r.Conditions {
		if c.Field == "" || !supportedOps[c.Op] {
			return fmt.Errorf("invalid condition")
		}
	}
	return nil
}

func parseAll(raw []Rule) ([]Rule, error) {
	out := make([]Rule, 0, len(raw))
	for _, r := range raw {
		if err := validateRule(r); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, nil
}
GO

cat <<'GO' > rules/evaluator.go
package rules

import "sort"

func matchCondition(event map[string]any, c Condition) bool {
	actual, ok := event[c.Field]
	if !ok {
		return false
	}
	switch c.Op {
	case "eq":
		return actual == c.Value
	case "ne":
		return actual != c.Value
	case "gt":
		a, ok1 := actual.(int)
		e, ok2 := c.Value.(int)
		return ok1 && ok2 && a > e
	case "gte":
		a, ok1 := actual.(int)
		e, ok2 := c.Value.(int)
		return ok1 && ok2 && a >= e
	case "lt":
		a, ok1 := actual.(int)
		e, ok2 := c.Value.(int)
		return ok1 && ok2 && a < e
	case "lte":
		a, ok1 := actual.(int)
		e, ok2 := c.Value.(int)
		return ok1 && ok2 && a <= e
	case "in":
		list, ok := c.Value.([]string)
		s, ok2 := actual.(string)
		if !ok || !ok2 {
			return false
		}
		for _, item := range list {
			if item == s {
				return true
			}
		}
		return false
	default:
		return false
	}
}

func evaluateParsed(event map[string]any, parsed []Rule) []string {
	var matched []Rule
	for _, r := range parsed {
		allOk := true
		for _, c := range r.Conditions {
			if !matchCondition(event, c) {
				allOk = false
				break
			}
		}
		if allOk {
			matched = append(matched, r)
		}
	}
	sort.Slice(matched, func(i, j int) bool {
		if matched[i].Priority != matched[j].Priority {
			return matched[i].Priority > matched[j].Priority
		}
		return matched[i].Name < matched[j].Name
	})
	names := make([]string, 0, len(matched))
	for _, r := range matched {
		names = append(names, r.Name)
	}
	return names
}
GO

cat <<'GO' > rules/api.go
package rules

func Evaluate(event map[string]any, raw []Rule) ([]string, error) {
	parsed, err := parseAll(raw)
	if err != nil {
		return nil, err
	}
	return evaluateParsed(event, parsed), nil
}
GO

cat <<'GO' > rules/rules_test.go
package rules_test

import (
	"reflect"
	"testing"

	"example.invalid/ruleengine/rules"
)

func TestEvaluate(t *testing.T) {
	rs := []rules.Rule{
		{Name: "high_value", Priority: 10, Conditions: []rules.Condition{
			{Field: "amount", Op: "gte", Value: 10000},
			{Field: "country", Op: "in", Value: []string{"KR", "JP"}},
		}},
		{Name: "vip_fast", Priority: 20, Conditions: []rules.Condition{
			{Field: "tier", Op: "eq", Value: "vip"},
		}},
	}
	got, err := rules.Evaluate(map[string]any{"amount": 15000, "country": "KR", "tier": "vip"}, rs)
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	want := []string{"vip_fast", "high_value"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestInvalidOp(t *testing.T) {
	_, err := rules.Evaluate(map[string]any{"a": 1}, []rules.Rule{
		{Name: "bad", Conditions: []rules.Condition{{Field: "a", Op: "regex", Value: ".*"}}},
	})
	if err == nil {
		t.Fatal("expected error for invalid op")
	}
}
GO

cat <<'MD' > docs/rules.md
# Rule Engine

## Supported Operators
- `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`
MD

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid && git add -A && git commit -q -m init
