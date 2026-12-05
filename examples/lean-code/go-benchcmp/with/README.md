# slugsvc

## Test

```bash
make test
```

## Benchmark comparison

두 커밋의 벤치마크를 각각 실행해 [benchstat](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat)으로 변동률을 비교합니다.
각 커밋은 `.bench/` 아래 임시 git worktree에서 실행되므로 작업 트리는 건드리지 않습니다.

```bash
make bench-compare                          # HEAD~1 vs HEAD
make bench-compare OLD=v1.2.0 NEW=main      # 태그·브랜치·해시 모두 가능
make bench-compare BENCH=Normalize COUNT=20 # 대상 벤치마크·반복 횟수 지정
```

| 변수 | 기본값 | 설명 |
|------|--------|------|
| `OLD` / `NEW` | `HEAD~1` / `HEAD` | 비교할 두 리비전 |
| `BENCH` | `.` | `go test -bench` 패턴 |
| `COUNT` | `10` | 반복 횟수 (benchstat 유의성 판단에는 10 이상 권장) |
| `BENCHSTAT` | `go run golang.org/x/perf/cmd/benchstat@latest` | `go install`로 설치했다면 `BENCHSTAT=benchstat` |

원본 결과는 `.bench/old.txt`, `.bench/new.txt`에 남습니다. 출력의 `vs base` 열이 변동률이며,
`~`는 통계적으로 유의한 차이가 없다는 뜻입니다.
