<p align="center">
  <img src="./assets/logo.svg" alt="Make It Clear Logo" width="88" height="88" />
</p>

<h1 align="center">Make It Clear (MIC)</h1>

<p align="center">
  <strong>Local-First Visual Image Annotation Tool &amp; Universal AI MCP Plugin</strong>
</p>

<p align="center">
  <a href="./README.md">简体中文</a> ·
  <a href="./README_EN.md">English</a> ·
  <a href="./INSTALL-FOR-AI.md">AI Self-Install Protocol</a> ·
  <a href="./docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="./SECURITY.md">Security</a>
</p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-v0.6.0--beta.4-blue" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-green" />
  <img alt="Privacy" src="https://img.shields.io/badge/privacy-100%25%20Local%20%7C%20Zero%20Cloud%20Upload-brightgreen" />
  <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen" />
</p>

---

**Make It Clear (MIC)** lets you drop **pins, rectangular boxes, and circles with natural-language notes** directly onto an image and send exact **pixel coordinates (`px`), normalized coordinates (`0–1`), scope semantics, and edit intent** straight back to your AI assistant — eliminating vague spatial descriptions.

- **Dual Mode**: Works both as a **universal local MCP plugin** inside AI desktop/CLI clients and as a **100% offline pure-frontend Web app**.
- **Privacy First**: Zero cloud upload, zero telemetry, and non-destructive controlled copies so your original image files are never modified.
- **Permanent Install, Atomic Rollback & Non-Recursive Uninstall**: Runtime files are copied to a permanent user-level `<MIC_HOME>/runtime/` directory (deleting the downloaded ZIP or temporary clone never breaks MIC). Every config edit creates a `0700`/`0600` backup and rolls back automatically on mid-install failure.

---

## Workflow Overview

```mermaid
flowchart LR
  U["1. User references an image in AI chat"] --> O["2. AI calls mic_open"]
  O --> A["Tier A Host: Embedded MCP Apps / Side Pane"]
  O --> B["Tier B Host: 127.0.0.1 Default Browser Auto-Return"]
  A --> E["3. Drop pins / boxes / circles + notes"]
  B --> E
  E --> S["4. Click Submit (zero copy-paste return)"]
  S --> G["5. AI calls mic_get for exact pixel & normalized coords"]
  G --> R["6. AI edits accurately & returns new image (source untouched)"]
```

Built-in 1200×800 calibration sample ([assets/sample-three-bars.png](./assets/sample-three-bars.png)) verifies exact `(0.5, 0.5) -> (600, 400)` zero-pixel-error coordinate mapping out of the box:

<p align="center">
  <img src="./assets/sample-three-bars.png" alt="Make It Clear Built-in 1200x800 Calibration Sample" width="520" />
</p>

---

## Easiest Way to Install: Just Ask Your AI Assistant

Send this repository URL plus **"Install MIC for me"** to any local AI assistant with terminal/file access (Antigravity, DeepSeek Harness, WorkBuddy, Claude Code, Cursor, etc.). The AI will follow [INSTALL-FOR-AI.md](./INSTALL-FOR-AI.md) to detect your environment, download, verify SHA-256 checksums, install to your single client, and run self-checks automatically.

### Option 1: One-Line Prompt (Simplest)

```text
Install MIC for me: https://github.com/Baylor11/Make-It-Clear
```

Or copy the full step-by-step instruction:

```text
Please install Make It Clear (MIC) v0.6.0-beta.4 from: https://github.com/Baylor11/Make-It-Clear
Follow INSTALL-FOR-AI.md and AGENT-RULES.md strictly:
1. Check my OS, architecture, and Node.js 20+ runtime first;
2. Note that v0.6.0-beta.4 is a GitHub Pre-Release (do NOT rely solely on /releases/latest, which returns 404 for pre-releases). Download the matching platform archive and SHA256SUMS.txt from https://github.com/Baylor11/Make-It-Clear/releases/tag/v0.6.0-beta.4 and verify SHA-256 (fall back to building from source only if needed);
3. Run `node ./install.mjs --detect --json` first (read-only);
4. Install ONLY to the single AI client I am currently using (never batch-install all detected clients), previewing with `--dry-run` before writing;
5. Run `node ./doctor.mjs --json` (15 checks) and `node ./smoke.mjs --json` (offline MCP smoke test);
6. Report a sanitized summary with honest install status (`planned` / `snippet_generated` / `installed` / `guidance_only` / `failed`), backup path, verification status (clearly distinguishing legacy real-device verification, current automated tests, and pending real-device items), and whether I need to restart the client.
```

> **Pre-Release Download Note**: `v0.6.0-beta.4` is a GitHub Pre-Release, so `/releases/latest` may return `404`. Always download from the explicit tag page and verify against the matching `SHA256SUMS.txt`:
> - **Release Tag**: `https://github.com/Baylor11/Make-It-Clear/releases/tag/v0.6.0-beta.4`
> - **macOS**: `MIC-Universal-macOS-v0.6.0-beta.4.zip`
> - **Windows**: `MIC-Universal-Windows-v0.6.0-beta.4.zip`
> - **All Platforms**: `MIC-Universal-All-v0.6.0-beta.4.zip`
> - **Source**: `Make-It-Clear-v0.6.0-beta.4-source.zip`
> - **Checksums**: `SHA256SUMS.txt`

### Option 2: Share a Local Release ZIP with Your AI

```text
I have a local Make It Clear (MIC) release archive at: <ABSOLUTE_PATH_TO_ZIP>
Please extract it to a temporary directory, read INSTALL-FOR-AI.md and AGENT-RULES.md, and follow the 13-step protocol:
SHA-256 verification -> read-only client detection -> install to my single target client -> run doctor.mjs & smoke.mjs -> report a sanitized summary.
```

---

## Quick Manual Install

Prerequisite: **Node.js >= 20.0.0** ([nodejs.org](https://nodejs.org/)).

1. Extract the release archive (or clone the repo and run `npm ci && npm run build:mcp`).
2. **Detect installed AI clients (read-only)**:
   ```bash
   node ./install.mjs --detect
   ```
3. **Install to one explicit client** (`antigravity`, `deepseek`, `workbuddy`, `claude-desktop`, `cursor`, `claude-code`, `gemini-cli`, or `generic`):
   ```bash
   # Preview changes without writing
   node ./install.mjs --client workbuddy --dry-run

   # Perform transactional install
   node ./install.mjs --client workbuddy
   ```
4. **Run the 15-check diagnostics & offline smoke test**:
   ```bash
   node ./doctor.mjs --client workbuddy
   node ./smoke.mjs
   ```
5. Restart or reload your AI client. **You can safely delete the downloaded ZIP or extracted folder afterward** — MIC runs permanently from `<MIC_HOME>/runtime/`.

---

## Client Compatibility Matrix (Five-Level Honest Status)

MIC negotiates runtime behavior from **actual MCP `initialize` protocol capabilities**, unified identically across client adapters, the MCP server, and `doctor.mjs` (Tier A embedded UI is enabled only when `io.modelcontextprotocol/ui` is declared; otherwise runtime falls back to Tier B `127.0.0.1` browser auto-return).

**Five-Level Verification Status (never conflating sandbox simulations with real-device GUI tests)**:
- **Legacy real-device verified**: Verified end-to-end (2-round annotation + image edit) on real hardware in `v0.5.0-alpha.2`
- **Current automated tests passed**: Passed full `v0.6.0-beta.4` automated unit, sandbox, and offline MCP smoke tests
- **Current real-device verified**: Verified on real GUI hardware specifically for `v0.6.0-beta.4` (updated only after real-device confirmation)
- **Pending verification**: Not yet tested on real GUI hardware for that platform/client
- **Standalone Web only**: Client does not expose local `stdio` MCP config; use the zero-dependency offline single-file HTML

| Client | Adapter ID | Capability Tier | macOS Status | Windows Status | Linux Status |
| --- | --- | --- | --- | --- | --- |
| **Antigravity** | `antigravity` | **Tier A** (Native MCP Apps + side pane) | v0.5.0-alpha.2 baseline verified · Current automated tests passed (v0.6.0-beta.4 GUI pending) | v0.5.0-alpha.2 baseline verified · Current automated tests passed (v0.6.0-beta.4 GUI pending) | Pending verification |
| **DeepSeek Harness** | `deepseek` | **Tier B** (Structural YAML + browser auto-return) | v0.5.0-alpha.2 baseline verified · Current automated tests passed (v0.6.0-beta.4 GUI pending) | v0.5.0-alpha.2 baseline verified · Current automated tests passed (v0.6.0-beta.4 GUI pending) | Pending verification |
| **WorkBuddy** | `workbuddy` | **Tier B** (`mcp.json` + Skill + browser auto-return) | v0.5.0-alpha.2 baseline verified · Current automated tests passed (v0.6.0-beta.4 GUI pending) | v0.5.0-alpha.2 baseline verified · Current automated tests passed (v0.6.0-beta.4 GUI pending) | Pending verification |
| **Claude Desktop** | `claude-desktop` | **Tier B** (auto Tier A if host adds MCP Apps) | Current automated tests passed · Pending verification (live GUI) | Current automated tests passed (MSIX-aware) · Pending verification | Pending verification |
| **Cursor** | `cursor` | **Tier B** (auto Tier A if host adds MCP Apps) | Current automated tests passed · Pending verification (live GUI) | Pending verification | Pending verification |
| **Claude Code** | `claude-code` | **Tier B** (`~/.claude.json` + browser auto-return) | Current automated tests passed · Pending verification (live GUI) | Pending verification | Pending verification |
| **Gemini CLI** | `gemini-cli` | **Tier B** (`~/.gemini/settings.json` + browser auto-return) | Current automated tests passed · Pending verification (live GUI) | Pending verification | Pending verification |
| **Custom MCP Host** | `generic` | **Tier C** (Permanent runtime + standard JSON snippet) | Current automated tests passed | Current automated tests passed | Pending verification |
| **ChatGPT Desktop / Web-Only AI** | `chatgpt-desktop` | **Tier D** (zero files touched, returns `installed: false`) | Standalone Web only | Standalone Web only | Standalone Web only |

### Standalone Offline Web Edition (Zero Node.js · Zero Server · Double-Click Ready)
- **Release archive users (recommended)**: Extract any `MIC-Universal-*-v0.6.0-beta.4.zip` and double-click `web/Make-It-Clear-Offline.html` (or `web/index.html`). All JS, CSS, icons, and the built-in sample image are inlined so it opens directly over `file://` in macOS and Windows browsers without a blank screen.
- **Source archive users**: Run `npm ci && npm run build:web:standalone`, then double-click `dist-standalone/Make-It-Clear-Offline.html` (or run `npm run preview`).

---

## Core Capabilities

- **Zero-Error Coordinate Mapping**: Pin, rectangle, and circle scopes with `"whole_object"` / `"region_only"` intent semantics, mapped accurately to original image pixel and normalized coordinates.
- **Multi-Revision Isolation & Persistence**: Immutable revisions (`rev 1, 2, 3...`), duplicate submission deduplication, and persistence across MCP server restarts.
- **Zero-Copy Browser Auto-Return (Tier B)**: `mic_open` opens a token-authenticated `127.0.0.1` editor in your default browser and returns structured coordinates directly to the AI conversation on submit.
- **Safety-First Installer & Uninstaller**:
  - Permanent `<MIC_HOME>` layout (`~/Library/Application Support/MakeItClear`, `%LOCALAPPDATA%\MakeItClear`, `~/.local/share/MakeItClear`).
  - Strict JSON parser (rejects JSONC comments/trailing commas, never resets malformed configs, refuses to overwrite foreign `make-it-clear` servers).
  - Structural YAML block parser for DeepSeek `cordis.patch.yml` (precisely removes only MIC when sibling services share `- insert:`).
  - Automatic rollback on mid-install errors; strictly non-recursive uninstall (never calls `rm -rf`).

---

## Upgrade, Diagnostics & Uninstall

```bash
# Upgrade / migrate legacy paths into <MIC_HOME>/runtime/ (preserves user data)
node ./install.mjs --client <client> --upgrade

# 15-check unified diagnostics (sanitized text or JSON)
node ./doctor.mjs
node ./doctor.mjs --json

# Offline 7-check MCP smoke test (isolated temp directory)
node ./smoke.mjs

# Safe non-recursive uninstall (preserves <MIC_HOME>/data/ by default)
node ./uninstall.mjs --client <client>
node ./uninstall.mjs --client all

# Optional: permanently purge user data (requires explicit confirmation token)
node ./uninstall.mjs --client all --purge-data --confirm-purge CONFIRM_PURGE_MIC_USER_DATA
```

---

## Security & Local Privacy Boundaries

- **20 MiB Single-Image Limit**: Images larger than `20 MiB` are rejected immediately.
- **Preview Scaling with Original-Resolution Mapping**: Images larger than `450 KB` automatically use a high-resolution preview for smooth editing while mapping all coordinates back to the original image dimensions.
- **Original Files Untouched**: `mic_open` creates a controlled copy inside `<MIC_HOME>/data/images/` and never modifies your original image file.
- **Loopback CSRF Protection**: The Tier B local fallback server binds strictly to `127.0.0.1`, uses a 30-minute random token, rejects cross-origin `POST` requests with HTTP `403`, and caps request bodies at `2 MiB`.
- **Strict Session Deletion**: `mic_clear_session` requires a valid `sessionId` (`^mic_[a-zA-Z0-9_-]{4,64}$`), blocking empty-argument mass deletion and path traversal.
- **Sanitized Diagnostics**: `doctor.mjs` never emits API keys, access tokens, third-party MCP environment variables, raw image bytes, or real user annotation text.

---

## Building from Source

```bash
git clone https://github.com/Baylor11/Make-It-Clear.git
cd Make-It-Clear
npm ci
npm run typecheck
npm run build        # Builds release/make-it-clear/ (MCP), dist/ (Web), and dist-standalone/Make-It-Clear-Offline.html (Offline Web)
npm test -- --run    # Runs all unit, safety, adapter, MCP, and doctor/smoke tests
```

See also: [Architecture](./docs/ARCHITECTURE.md) · [Client Adapters](./docs/CLIENT-ADAPTERS.md) · [Contributing](./CONTRIBUTING.md) · [Security Policy](./SECURITY.md) · [Changelog](./CHANGELOG.md).

## License

Released under the [MIT License](./LICENSE). Third-party dependency notices are listed in [THIRD-PARTY-NOTICES.txt](./THIRD-PARTY-NOTICES.txt).
