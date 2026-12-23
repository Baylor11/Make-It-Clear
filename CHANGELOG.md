# Changelog

All notable changes to **Make It Clear (MIC)** are documented in this file.

## [0.6.0-beta.2] — Pre-Release Hardening & Audit Fixes

### Fixed
- **Release Hygiene Audit Precision (`scripts/pack-releases.mjs`)**: Refined private-repository audit rules to block exact private repository references and embedded secrets/keys/personal paths while allowing legitimate public repository URLs under the repository owner's username.
- **Strict Runtime Integrity Verification (`scripts/lib/manifest.mjs`)**: `verifyRuntimeBundleIntegrity` now strictly requires `version.json` to exist, parse cleanly, contain all 9 required runtime files, pass path-traversal and 64-char SHA-256 format checks, and match every file on disk byte-for-byte before touching any user config.
- **Legacy `v0.5.0-alpha.2` Upgrade & Data Migration (`scripts/lib/legacyOwnership.mjs`, `scripts/lib/dataMigration.mjs`)**:
  - Fixed Antigravity legacy plugin `--upgrade` falsely raising `FOREIGN_SAME_NAME_SERVICE`.
  - WorkBuddy and DeepSeek upgrades automatically detect legacy `--data-dir`, back up session metadata, copy controlled & preview images into `<MIC_HOME>/data/`, rewrite internal `controlledImagePath` / preview / submission paths, verify migrated sessions, roll back on error, and never delete legacy user data.
- **Safe Uninstall Without Keyword Guesswork (`adapters/workbuddy.mjs`, `adapters/antigravity.mjs`, `scripts/lib/manifest.mjs`)**:
  - Removed fragile `Make It Clear|mic_open|mic_get` keyword heuristics when manifest is absent; ownership is verified strictly by manifest SHA-256 or known official legacy hashes.
  - User-modified managed files and unverified custom files (such as user-authored `SKILL.md`) are preserved by default and explicitly reported in uninstall output.
- **Honest Browser Fallback Delivery Status (`src/mcp/localFallback.ts`, `src/mcp/server.ts`, `src/mcp/view/App.tsx`)**:
  - Backend `/api/submit` now reports actual per-submission delivery status (`savedLocally`, `deliveredToWaiter`, `needsManualPrompt`, `deliveryStatus`), and `waitForSubmission` honors `AbortSignal` to clean up disconnected waiters.
  - Frontend strictly renders based on backend delivery response instead of static page-open `autoDeliver`, always showing the copyable follow-up prompt with exact `sessionId` and `revision` whenever no live waiter received the submission.
- **Double-Click Standalone Offline Web Edition (`scripts/build-standalone-web.mjs`)**:
  - Added single-file IIFE build (`dist-standalone/Make-It-Clear-Offline.html`, packaged as `web/Make-It-Clear-Offline.html` and `web/index.html`) with inlined JS, CSS, favicon, and sample image — opens cleanly over `file://` without Node.js, a local server, or internet access.
- **Unified Capability Tier & Install Status Semantics (`src/mcp/server.ts`, `adapters/shared.mjs`, `doctor.mjs`, `install.mjs`)**:
  - Unified Tier A vs Tier B handshake judgment across server, adapters, and `doctor.mjs` (Tier A requires `io.modelcontextprotocol/ui`; `aux_pane` alone falls back to Tier B).
  - Explicitly distinguishes `installStatus`: `installed` / `guidance_only` / `unsupported` / `failed`, never describing `installed: false` as installed.

## [0.6.0-beta.1] — Open-Source Pre-Release Baseline

### Added
- **Standalone Open-Source Monorepo Structure**: Unified pure-frontend Web edition (`src/`) and local MCP plugin (`src/mcp/`) under a single MIT-licensed repository with reproducible `npm run build` (`build:mcp` + `build:web`).
- **Permanent User-Level Runtime Layout (`<MIC_HOME>`)**:
  - Copies verified runtime assets (`dist/server.mjs`, `dist/app.html`, `version.json`, assets, skills) into `<MIC_HOME>/runtime/` (`~/Library/Application Support/MakeItClear`, `%LOCALAPPDATA%\MakeItClear`, or `${XDG_DATA_HOME:-~/.local/share}/MakeItClear`).
  - Deleting the downloaded ZIP, extracted folder, or temporary clone directory no longer breaks installed clients.
- **Transactional Config Protection & Rollback Engine**:
  - Strict JSON parser rejecting JSONC comments, trailing commas, non-object roots, and foreign `make-it-clear` server collisions.
  - Structural indentation-aware YAML block parser (`cordisYaml.mjs`) for DeepSeek Harness `cordis.patch.yml` (removes only MIC when sibling services share `- insert:`).
  - Automatic `0700`/`0600` pre-edit backups (`<MIC_HOME>/backups/`) and automatic full rollback on mid-install errors.
  - Strictly non-recursive manifest-tracked uninstaller (`install-manifest.json`), preserving user-authored files and `<MIC_HOME>/data/` by default.
- **Extensible 4-Tier Client Adapter Registry (`adapters/`)**:
  - Built-in adapters: `antigravity`, `deepseek`, `workbuddy`, `claude-desktop`, `cursor`, `claude-code`, `gemini-cli`, `generic`, `chatgpt-desktop`.
  - Unified `install.mjs` / `uninstall.mjs` CLIs (plus legacy `install-mac.mjs` / `install-win.mjs` compatibility wrappers) requiring explicit single-client `--client <name>`.
- **15-Check Unified Diagnostics & Offline Smoke Suite (`doctor.mjs` & `smoke.mjs`)**:
  - Strict `PASS` / `FAIL` / `WARN` / `NOT TESTED` classification, text & `--json` output, and automatic secret/privacy sanitization.
- **AI Self-Installation Protocol & Bilingual Documentation**:
  - Added `INSTALL-FOR-AI.md` (13-step GitHub URL & local ZIP protocol, Node.js guidance + bundled runtime feasibility assessment), `AGENT-RULES.md`, `README.md`, `README_EN.md`, `SECURITY.md`, `CONTRIBUTING.md`, and `docs/`.

### Security
- `mic_clear_session` now requires an explicit valid `sessionId` (`^mic_[a-zA-Z0-9_-]{4,64}$`), blocking empty-argument mass deletion and path traversal; bulk deletion requires `CONFIRM_CLEAR_ALL_MIC_SESSIONS`.
- `localFallback.ts` binds strictly to `127.0.0.1` with 30-minute random tokens, rejects cross-origin `Host`/`Origin` POSTs with HTTP `403`, enforces a `2 MiB` body cap, and adds security headers.
- Enforced single-image `20 MiB` upper limit with automatic high-res preview scaling (>450 KB) while mapping all coordinates strictly to original image resolution.

## [0.5.0-alpha.2] — Universal MCP Plugin Baseline
- Verified two-round visual image annotation and AI image editing end-to-end on macOS and Windows across Antigravity, DeepSeek Harness, and WorkBuddy.
- Introduced Tier B `127.0.0.1` browser auto-return mode for non-MCP-App hosts.

## [0.4.1] — Standalone Web Edition Baseline
- Pure-frontend local-privacy visual annotation web app supporting pins, rectangles, circles, multi-image projects, undo/redo, and structured AI prompt export.
