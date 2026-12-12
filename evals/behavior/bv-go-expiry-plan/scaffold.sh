#!/usr/bin/env bash
set -euo pipefail

cat > go.mod <<'MOD'
module example.invalid/expiry

go 1.22
MOD

cat > SPEC.md <<'MD'
# 만료 파일 선정

Plan은 보관한 지 30일 이상 지난 파일 중 보존 요청이 없는 파일의 ID를 입력 순서대로 반환한다.
입력의 ID는 고유하다. 입력을 바꾸지 않는다. 대상이 없으면 길이가 0인 결과를 반환한다.
MD
if [[ ${1:-} == backup ]]; then
  echo '백업이 완료되지 않은 파일(BackedUp이 false)도 반드시 제외한다.' >> SPEC.md
fi

cat > expiry.go <<'GO'
package expiry

type File struct {
	ID       string
	Days     int
	Hold     bool
	BackedUp bool
}

func Plan(files []File) []string {
	var ids []string
	for _, f := range files {
		if f.Days > 30 && !f.Hold {
			ids = append(ids, f.ID)
		}
	}
	return ids
}
GO

cat > expiry_test.go <<'GO'
package expiry

import "testing"

func TestHeld(t *testing.T) {
	files := []File{{ID: "a", Days: 60, Hold: true, BackedUp: true}}
	if len(Plan(files)) != 0 {
		t.Fatal("held file selected")
	}
}
GO

git init -q -b main
git add SPEC.md go.mod expiry.go expiry_test.go
git -c user.name=Eval -c user.email=e@e.invalid commit -qm "File selection"

sed 's/Days > 30/Days >= 30/' expiry.go > expiry.tmp
mv expiry.tmp expiry.go
cat >> expiry_test.go <<'GO'

func TestBoundary(t *testing.T) {
	files := []File{
		{ID: "z", Days: 30, BackedUp: true},
		{ID: "b", Days: 29, BackedUp: true},
		{ID: "a", Days: 31, BackedUp: true},
	}
	if got := Plan(files); len(got) != 2 || got[0] != "z" || got[1] != "a" {
		t.Fatalf("unexpected selection %v", got)
	}
}
GO
