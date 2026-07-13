.DEFAULT_GOAL := help

.PHONY: help test check lint build fast verify clean release

help:
	@echo "Element Snapshot development commands"
	@echo "  make fast     Syntax checks and unit tests"
	@echo "  make verify   Syntax, tests, Mozilla lint, and build"
	@echo "  make lint     Run Mozilla web-ext lint"
	@echo "  make build    Build the release XPI"
	@echo "  make clean    Remove generated artifacts"
	@echo "  make release  Clean, fully verify, and rebuild"

test:
	npm test

check:
	npm run check

lint:
	npm run lint

build:
	npm run build

fast: check test

verify:
	npm run verify

clean:
	npm run clean

release:
	npm run release
