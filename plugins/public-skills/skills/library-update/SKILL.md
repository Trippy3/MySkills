---
name: library-update
description: Safely update third-party dependencies in any repository (Python uv/pip/poetry, Node npm/pnpm/yarn/bun, Go, Rust, Ruby, PHP, Java, etc.). Use this skill whenever the user asks to "update libraries", "check for updates", "bump dependencies", "ライブラリをアップデート", "依存関係を更新", or wants to evaluate the impact of upgrading packages before applying. The skill walks through: detect the package manager → list available updates → classify direct vs transitive and severity → assess impact via release notes and source-code usage → apply safe updates → verify via tests/lint → smoke test entrypoints. Also use when the user asks "X を上げて大丈夫？" style impact questions, or for CVE-driven upgrades where the safe target version is non-obvious.
---

# Library Update Workflow

Updating dependencies looks trivial (`uv lock --upgrade`, `npm update`, …) but a single-command bump can drag in mid-version regressions, breaking changes hidden inside minor bumps, or transitive shifts that silently break runtime behavior. This skill captures a careful, repeatable workflow that scales from one patch bump to a full repo-wide upgrade pass.

The core loop is the same across ecosystems — only the commands change.

## Workflow Overview

1. **Detect the ecosystem** (which manifest/lockfile is present)
2. **List available updates** with a dry-run preview
3. **Classify** each update: direct vs transitive, patch vs minor vs major
4. **Assess impact** for minor+ updates (release notes + grep source usage)
5. **Apply** patches and safe minor+ updates
6. **Verify** with the project's existing tests, linter, and a real smoke test of the entrypoint(s)
7. **Report** the upgraded set, anything held back, and follow-up tasks

Always confirm with the user before applying major bumps, before widening a manifest constraint, or before applying anything you couldn't fully assess.

---

## Step 1: Detect the Ecosystem

Look for manifest/lockfiles in the repo root (and recurse into subdirectories for monorepos). Pick the workflow that matches what's already there — never introduce a new package manager just to do an upgrade.

| Ecosystem | Manifest | Lockfile | Tool |
|---|---|---|---|
| Python (uv) | `pyproject.toml` | `uv.lock` | `uv` |
| Python (Poetry) | `pyproject.toml` (`[tool.poetry]`) | `poetry.lock` | `poetry` |
| Python (pip-tools) | `requirements.in` | `requirements.txt` | `pip-compile` |
| Python (pip plain) | `requirements.txt` | — | `pip` |
| Node (npm) | `package.json` | `package-lock.json` | `npm` |
| Node (pnpm) | `package.json` | `pnpm-lock.yaml` | `pnpm` |
| Node (yarn) | `package.json` | `yarn.lock` | `yarn` |
| Node (bun) | `package.json` | `bun.lock` / `bun.lockb` | `bun` |
| Go | `go.mod` | `go.sum` | `go` |
| Rust | `Cargo.toml` | `Cargo.lock` | `cargo` (+ `cargo-edit`, `cargo-outdated`) |
| Ruby | `Gemfile` | `Gemfile.lock` | `bundle` |
| PHP | `composer.json` | `composer.lock` | `composer` |
| Java (Maven) | `pom.xml` | — | `mvn` + `versions-maven-plugin` |
| Java (Gradle) | `build.gradle(.kts)` | — | `./gradlew dependencyUpdates` |

In monorepos, run the workflow per package. Workspace-aware tools (pnpm, cargo workspaces, go workspaces) can often do this in a single sweep — prefer that when the user asks for one pass over everything.

---

## Step 2: List Available Updates (Dry Run)

Never start with a destructive upgrade. Always preview first.

| Ecosystem | Dry-run / outdated command |
|---|---|
| uv | `uv lock --dry-run --upgrade` |
| Poetry | `poetry update --dry-run` |
| pip-tools | `pip-compile --upgrade --dry-run` |
| npm | `npm outdated` |
| pnpm | `pnpm outdated` |
| yarn | `yarn outdated` |
| bun | `bun outdated` |
| Go | `go list -u -m all` |
| Cargo | `cargo update --dry-run` (or `cargo outdated`) |
| Bundler | `bundle outdated` |
| Composer | `composer outdated` |
| Maven | `mvn versions:display-dependency-updates` |
| Gradle | `./gradlew dependencyUpdates` |

For each candidate update, capture: package name, current version, target version, and whether it's direct or transitive. Most tools annotate this; otherwise cross-reference against the manifest.

---

## Step 3: Classify

Build a small mental (or written) table along two axes.

### Axis A — Direct vs Transitive

- **Direct**: listed in the manifest. The user owns these constraints.
- **Transitive**: pulled in by a direct dependency. Usually move when the parent moves.

### Axis B — Severity

- **Patch** (`x.y.Z`): bugfixes / security. Almost always safe.
- **Minor** (`x.Y.z`): new features, deprecations. Usually safe, but read the notes.
- **Major** (`X.y.z`): breaking changes. Always read the migration guide and confirm with the user.

**0.x packages**: many follow their own convention where `0.X.y → 0.Y.z` is breaking. Read the notes — never assume.

**Calendar-versioned packages** (`tzdata 2026.1 → 2026.2`, `certifi 2026.x`): data refreshes. Safe.

---

## Step 4: Assess Impact (for Minor+ Updates)

Skip this for pure patch bumps unless something looks suspicious (a patch in a security-sensitive package; a patch published the same day a regression was reported on the issue tracker).

For each minor or major bump, run **two checks in parallel**:

### Check A — Release Notes

Pull the changelog for every version between current and target. Mid-version regressions happen — if `1.2.0 → 1.3.0` looks fine but `1.2.1` introduced a bug fixed only in `1.3.0`, you want to jump straight to `1.3.0`, not stop at `1.2.1`.

| Source | How to fetch |
|---|---|
| GitHub | `gh release view <tag> --repo <org>/<repo>` (and `gh release list --repo <org>/<repo> --limit N` to walk the gap) |
| GitLab | `glab release view <tag>` |
| PyPI | `https://pypi.org/project/<pkg>/<version>/` — project page links the changelog |
| npm | `npm view <pkg> repository.url` to find source, then GitHub |
| Crates.io | `https://crates.io/crates/<pkg>/<version>` |
| pkg.go.dev | `https://pkg.go.dev/<module>?tab=versions` |
| RubyGems | `https://rubygems.org/gems/<gem>/versions` |

Read for: breaking changes, deprecations, dropped runtime/language support, security fixes (CVE references), and any mention of bugs introduced in interim versions.

### Check B — Source Usage in This Repo

A library upgrade only matters where the repo actually touches that library. For each minor+ update, grep the project for direct imports/uses:

```bash
# Python
grep -rn "import <pkg>\|from <pkg>" src/ tests/ --include="*.py"

# Node / TS
grep -rn "from ['\"]<pkg>['\"]\|require(['\"]<pkg>['\"]" src/ --include="*.ts" --include="*.tsx" --include="*.js"

# Go
grep -rn "\"<module>\"" --include="*.go"

# Rust
grep -rn "use <crate>\|extern crate <crate>" src/ --include="*.rs"

# Ruby
grep -rn "require ['\"]<gem>['\"]" --include="*.rb"
```

Interpretation:
- **No direct hits** → the package is transitive-only in your code. Impact is low; trust the direct parent's resolver.
- **Direct hits** → narrow the assessment to the specific APIs you actually call, then match those against the changelog. A "Fix type regression in `Ticker.dividends`" matters only if your code uses `.dividends`; otherwise it's noise.

### Decision Matrix

| Direct usage? | Severity | Notes touch your API? | Action |
|---|---|---|---|
| No (transitive) | Patch | — | Apply |
| No (transitive) | Minor | — | Apply (note in report) |
| No (transitive) | Major | — | Apply, then verify the direct parent still resolves cleanly |
| Yes | Patch | — | Apply |
| Yes | Minor | No | Apply |
| Yes | Minor | Yes | **Hold**, confirm with user, plan code change |
| Yes | Major | — | **Hold**, confirm with user, plan migration |

Whenever you hold a package, say so explicitly in the final report so the user knows what was left untouched.

---

## Step 5: Apply Updates

Prefer one batched upgrade when everything is classified as safe — fewer rebuilds, one clean diff. Split into smaller upgrades when you need to:

- Skip a known-bad intermediate version (use single-package upgrade pinned to the target)
- Defer a held package while applying the rest

| Ecosystem | All safe at once | Single package |
|---|---|---|
| uv | `uv lock --upgrade && uv sync` | `uv lock --upgrade-package <pkg> && uv sync` |
| Poetry | `poetry update` | `poetry update <pkg>` |
| pip-tools | `pip-compile --upgrade && pip-sync` | `pip-compile --upgrade-package <pkg>` |
| npm | `npm update` (in-range) / `npm install <pkg>@<ver>` (explicit) | `npm install <pkg>@<ver>` |
| pnpm | `pnpm update --latest` (out-of-range) / `pnpm update` (in-range) | `pnpm update <pkg>@<ver>` |
| yarn | `yarn upgrade` / `yarn upgrade-interactive` | `yarn upgrade <pkg>@<ver>` |
| bun | `bun update` | `bun update <pkg>` |
| Go | `go get -u ./... && go mod tidy` | `go get <module>@<ver> && go mod tidy` |
| Cargo | `cargo update` (lock only) / `cargo upgrade` (manifest, needs `cargo-edit`) | `cargo update -p <pkg>` |
| Bundler | `bundle update` | `bundle update <gem>` |
| Composer | `composer update` | `composer update <pkg>` |

**Manifest vs lockfile**: if an upgrade requires loosening a manifest constraint (`>=1.2,<2 → >=1.2,<3`), that's a manifest change, not just a lockfile change. Pause and get user approval before editing the manifest.

---

## Step 6: Verify

Run the project's *existing* checks. Don't invent new commands — read the manifest (`pyproject.toml [tool.*]`, `package.json` `"scripts"`, `Makefile`, `tox.ini`, `noxfile.py`, `.github/workflows/`) to find what the project already uses.

Run these layers in order — each catches a different class of problem:

1. **Install / resolve cleanly** — the Step 5 command exits non-zero on resolver failures.
2. **Type / lint** — fail fast on contract changes. `mypy`, `pyright`, `ruff check`, `tsc --noEmit`, `eslint`, `go vet`, `cargo check`, `cargo clippy`.
3. **Unit + integration tests** — `pytest`, `npm test`, `go test ./...`, `cargo test`, `rspec`, …
4. **Smoke test the entrypoint(s)** — actually invoke the CLI, start the dev server, or hit one real endpoint with one real input. Mocked tests don't catch API drift in transitive HTTP libraries or behavioral changes in a database driver.

When a check fails after upgrade, **first confirm it isn't pre-existing**. Quick path: re-run the same check against the old lockfile (`git stash` the lock, or run the previous tool version with `npx <tool>@<old-ver>` / `uvx <tool>@<old-ver>`). Pre-existing failures should be reported but shouldn't block the upgrade decision.

If something does fail because of the upgrade:
- **Single bad package**: hold it, document why, move on with the rest.
- **Cluster of failures**: revert the lockfile (`git checkout <lockfile>`) and bisect by upgrading one package at a time.

---

## Step 7: Report

End with a short structured summary so the user can see exactly what changed and what was deferred. Match the project's typical reporting style; a markdown table or a bullet list both work.

Include:

- **Applied** — `pkg current → new`, grouped by direct vs transitive
- **Held** — anything skipped, with the reason (major bump, breaking change touching used API, user approval needed)
- **Verification** — what was run, pass/fail with counts (`pytest: 153 passed`, `ruff: clean`)
- **Follow-ups** — pre-existing issues uncovered, manifest constraints worth widening later, deprecation warnings worth tracking, security advisories

---

## Pitfalls to Watch For

- **Mid-version regressions** — a patch bump can ship a regression fixed only in the next minor. Reading every release note between current and target catches this; jumping straight to the fixed version with a single-package upgrade avoids it. (Example seen in the wild: yfinance 1.2.1/1.2.2 broke `Ticker.dividends`; 1.3.0 fixed it.)
- **CVE-driven transitive bumps** — a direct dep may pin a transitive higher specifically to address a CVE. Honor the constraint even if your code doesn't touch the transitive directly.
- **Dropped runtime support** — minor bumps frequently drop EOL language versions (Python 3.9, Node 18, etc.). Cross-check against the project's `requires-python`, `engines.node`, `go.mod`'s `go` directive, or `rust-toolchain.toml`.
- **Manifest range vs lockfile** — a "non-breaking" upgrade may still need a manifest range widened. The user owns the manifest; flag it and confirm.
- **New transitives appear** — a single upgrade can pull in brand-new transitive deps (e.g., a newer HTTP client adds `markdown-it-py`, `rich`, etc.). Normal, but note them in the report.
- **Linter rule churn** — a newer linter version may surface previously hidden issues. Confirm by running the *old* version once against the same files before fixing or blaming the upgrade.
- **Cold-cache test slowdown** — first run after upgrade can look slower due to bytecode/module cache misses. Re-run once before reporting a perf regression.
- **Test flakes masquerading as upgrade breakage** — if a single test fails post-upgrade and that test touches network/time/random, re-run before assuming the upgrade caused it.

---

## Example Session Shape (uv project)

A condensed run-through to illustrate the flow. The same shape applies to other ecosystems — only the commands in Steps 2, 5, and 6 swap out.

1. **Detect**: `pyproject.toml` + `uv.lock` → uv.
2. **Dry-run**: `uv lock --dry-run --upgrade` → 4 direct + 12 transitive updates + 3 new transitives.
3. **Classify** into a table (direct/transitive × patch/minor/major).
4. **Assess** each minor+ direct dep: `gh release view <tag>` for every intermediate version, plus `grep -rn "import <pkg>" src/`.
5. Notice a mid-version regression in one package → plan to skip the bad version with `uv lock --upgrade-package <pkg>`.
6. **Apply**: `uv lock --upgrade && uv sync`.
7. **Verify**: `uv run pytest` (153 passed), `uv run ruff check` (4 errors — confirm they pre-existed by running the prior ruff version with `uvx ruff@<old>`), invoke each CLI on one real input.
8. **Report**: applied / held / verification / follow-ups.

The discipline of running the same checks against the old state when something fails is what separates a confident upgrade from a hopeful one.
