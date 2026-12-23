# Make It Clear (MIC) — Architecture Overview

## 1. Dual-Form Design

Make It Clear shares one core annotation canvas and coordinate model across two deliverables:
- **Standalone Pure-Frontend Web Edition (`dist/`)**: Built via Vite + React + TypeScript (`npm run build:web`). Runs 100% locally in any modern browser.
- **Universal Local MCP Plugin (`release/make-it-clear/`)**: Built via esbuild (`npm run build:mcp`) into a self-contained Node.js 20+ ESM server (`dist/server.mjs`) plus single-file embedded editor (`dist/app.html`) and SHA-256 manifest (`version.json`).

## 2. Permanent User-Level Directory Layout (`<MIC_HOME>`)

Resolved by `scripts/lib/paths.mjs`:
- **macOS**: `~/Library/Application Support/MakeItClear/`
- **Windows**: `%LOCALAPPDATA%\MakeItClear\`
- **Linux**: `${XDG_DATA_HOME:-~/.local/share}/MakeItClear/`

```text
<MIC_HOME>/
├── runtime/                 # Self-contained dist/server.mjs, dist/app.html, version.json, assets, skills
├── data/                    # Controlled image copies, session revisions, handshake.json (preserved by default)
├── config/                  # Generated snippets (e.g. generic-mcp-snippet.json, cordis.patch.snippet.yml)
├── backups/                 # Mode 0700/0600 timestamped pre-edit client config backups
├── logs/                    # Mode 0600 sanitized operation logs
└── manifest/
    └── install-manifest.json # SHA-256 inventory of managed files, directories, and client config records
```

All client configurations point to `<MIC_HOME>/runtime/dist/server.mjs`, so deleting the downloaded ZIP, extracted folder, or temporary git clone never disrupts MIC.

## 3. Runtime Four-Tier Capability Negotiation

During MCP `initialize`, `src/mcp/server.ts` inspects the host's actual declared `capabilities` and records `<MIC_HOME>/data/handshake.json`:
- **Tier A (`io.modelcontextprotocol/ui` / `com.google.antigravity/ui` `aux_pane`)**: Renders `ui://make-it-clear/editor.html` directly inside the client's embedded UI or right side pane.
- **Tier B (Stdio MCP without UI extension)**: Starts `LocalFallbackServer` on `127.0.0.1:<ephemeral>` with a 30-minute random token, opens the user's default browser, and blocks/returns structured coordinates automatically on submit.
- **Tier C (Generic MCP host)**: Installs permanent runtime and emits a standard `stdio` config snippet; automatically negotiates Tier A or Tier B on first connection.
- **Tier D (No local stdio MCP)**: Touches zero client files and directs the user to the standalone Web edition.

## 4. Transactional Safety & Non-Recursive Uninstall

1. **Before Writing**: `InstallTransaction` snapshots existing files and creates mode `0600` backups under `<MIC_HOME>/backups/`.
2. **Strict Parsing**:
   - `configFormats.mjs` enforces strict JSON (rejects JSONC comments/trailing commas, non-object roots, and foreign `make-it-clear` collisions).
   - `cordisYaml.mjs` structurally parses DeepSeek `cordis.patch.yml` `- insert:` blocks by indentation, rejecting unsupported YAML constructs and performing precision sibling-preserving edits/removals.
3. **Mid-Install Rollback**: Any exception during multi-file or config writes triggers `tx.rollback()`, restoring exact pre-install bytes and removing newly created empty directories.
4. **Non-Recursive Uninstall**: `manifest.mjs` unlinks only tracked files listed in `install-manifest.json` (backing up user-modified tracked files) and calls `fs.rmdirSync` only on empty directories — never `rmSync(..., { recursive: true })`.
