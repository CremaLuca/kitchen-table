.DEFAULT_GOAL := help

PNPM ?= npx --yes pnpm@12.15.0
DOCKER_COMPOSE ?= docker compose

.PHONY: help deps build dev start run stop logs check test e2e clean

help:
	@printf '%s\n' \
	  'deps   Install dependencies from the lockfile' \
	  'build  Build the web application' \
	  'dev    Run the web development server' \
	  'start  Run the previously built web application' \
	  'run    Build and start the Docker Compose deployment' \
	  'stop   Stop and remove Compose containers (preserves database data)' \
	  'logs   Follow Docker Compose logs' \
	  'check  Run lint, typecheck, tests and drift checks' \
	  'test   Run unit and integration tests' \
	  'e2e    Build and run Playwright tests' \
	  'clean  Remove generated build and test output'

deps:
	$(PNPM) install --frozen-lockfile

build:
	$(PNPM) --filter @kitchen-table/web build

dev:
	$(PNPM) --filter @kitchen-table/web dev

start:
	$(PNPM) --filter @kitchen-table/web start

run:
	$(DOCKER_COMPOSE) up --build

stop:
	$(DOCKER_COMPOSE) down

logs:
	$(DOCKER_COMPOSE) logs -f

check:
	$(PNPM) check

test:
	$(PNPM) test

e2e:
	$(PNPM) e2e

clean:
	rm -rf apps/web/.next coverage test-results playwright-report