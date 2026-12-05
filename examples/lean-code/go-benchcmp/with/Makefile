.PHONY: test bench-compare

test:
	go test ./...

# bench-compare: OLD/NEW 두 커밋의 벤치마크를 각각 실행해 benchstat으로 비교한다.
OLD ?= HEAD~1
NEW ?= HEAD
BENCH ?= .
COUNT ?= 10
BENCH_DIR ?= .bench
BENCHSTAT ?= go run golang.org/x/perf/cmd/benchstat@latest

bench-compare:
	@set -e; \
	rm -rf $(BENCH_DIR); mkdir -p $(BENCH_DIR); \
	trap 'git worktree remove --force $(BENCH_DIR)/old >/dev/null 2>&1 || true; \
	      git worktree remove --force $(BENCH_DIR)/new >/dev/null 2>&1 || true' EXIT; \
	for side in old new; do \
		if [ $$side = old ]; then rev='$(OLD)'; else rev='$(NEW)'; fi; \
		echo ">> $$side: $$rev ($$(git rev-parse --short $$rev))"; \
		git worktree add --quiet --detach $(BENCH_DIR)/$$side $$rev; \
		(cd $(BENCH_DIR)/$$side && go test -run '^$$' -bench '$(BENCH)' -benchmem -count $(COUNT) ./...) > $(BENCH_DIR)/$$side.txt; \
	done; \
	$(BENCHSTAT) $(BENCH_DIR)/old.txt $(BENCH_DIR)/new.txt
