# Polite Crawling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix pagination and add conservative, configurable pacing and access-restriction stop conditions before expanding collection coverage.

**Architecture:** Pure URL, delay, and restriction helpers live in `scripts/lib/crawler_common.cjs` and are covered by Node tests. Each crawler remains single-page and sequential, while `NodeCrawlerRunner` passes bounded pacing options from plugin configuration. Source probing runs scripts directly so failed experiments do not enter the database.

**Tech Stack:** Node.js test runner, Puppeteer Core, Java 21, Spring Boot 3.5, Maven, PostgreSQL 16.

---

### Task 1: Shared safety helpers

**Files:**
- Modify: `scripts/lib/crawler_common.cjs`
- Test: `scripts/lib/crawler_common.test.cjs`

- [ ] Write tests asserting `ziroomPageUrl(BASE, 2)` returns `https://sh.ziroom.com/z/p2/`.
- [ ] Write tests asserting delay options are clamped to their conservative minimum and maximum.
- [ ] Write tests asserting login, captcha, access-exception, and normal listing pages are classified correctly.
- [ ] Run `node --test scripts/lib/crawler_common.test.cjs` and confirm the new tests fail because the helpers do not exist.
- [ ] Implement the three pure helpers and export them.
- [ ] Re-run the Node tests and confirm they pass.

### Task 2: Apply low-frequency behavior

**Files:**
- Modify: `scripts/beike_ingest.cjs`
- Modify: `scripts/fang_ingest.cjs`
- Modify: `scripts/ziroom_ingest.cjs`
- Modify: `src/main/java/com/renti/agent/modules/ingestion/application/NodeCrawlerRunner.java`
- Modify: the four retained crawler plugin classes under `src/main/java/com/renti/agent/modules/ingestion/application/`

- [ ] Pass `requestDelayMs` and `detailDelayMs` from Java to each Node script.
- [ ] Add defaults of 8000 ms for list navigation and 3500 ms for detail navigation.
- [ ] Replace fast inter-page/detail waits with bounded delay plus jitter.
- [ ] Stop a run immediately when shared restriction detection matches the rendered page.
- [ ] Keep all crawlers single-browser, single-page, and sequential.
- [ ] Run Node syntax checks and Java tests.

### Task 3: Controlled verification

**Files:**
- Read: `scripts/*-last-stderr.log`
- Read: PostgreSQL `listing_ingestion_jobs`, `listing_candidates`, and `listings`

- [ ] Run self-contained scripts with low limits and `detailImages=0`; do not call the import API.
- [ ] Confirm requested page URLs, card counts, and restriction signals from stderr.
- [ ] Stop testing a source immediately if a restriction signal appears.
- [ ] Only for sources whose probe is clean, run one bounded ingestion with limited detail enrichment.
- [ ] Verify retained listings satisfy strict quality rules and report the before/after counts.

No Git commits are created because the user requested direct work in the existing dirty workspace.
