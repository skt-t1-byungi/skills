.PHONY: test bench benchcmp

OLD ?= HEAD~1
NEW ?= HEAD
BENCH ?= .
COUNT ?= 5
PKG ?= ./...

test:
	go test ./...

bench:
	go test -run '^$$' -bench '$(BENCH)' -benchmem -count $(COUNT) $(PKG)

benchcmp:
	go run ./tools/benchcmp -old '$(OLD)' -new '$(NEW)' -bench '$(BENCH)' -count $(COUNT) -pkg '$(PKG)'
