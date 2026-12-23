# Client Adapters Guide

Make It Clear manages client-specific detection, installation, upgrade, and safe uninstallation through modular adapters under `adapters/`.

## Built-In Adapters

| Adapter ID | Aliases | Baseline Tier | Config Target | Format |
| --- | --- | --- | --- | --- |
| `antigravity` | `agy` | A | `~/.gemini/config/plugins/make-it-clear/` (or `--project-dir`) | Native plugin bundle |
| `deepseek` | `dsh`, `deepseek-harness` | B | `$DSH_HOME/profiles/web/cordis.patch.yml` | Structural Cordis YAML |
| `workbuddy` | `wb` | B | `~/.workbuddy/mcp.json` (or `~/.workbuddy-ai/mcp.json`) + `skills/make-it-clear/SKILL.md` | Strict JSON + Skill |
| `claude-desktop` | `claude` | B (auto A) | macOS `~/Library/Application Support/Claude/claude_desktop_config.json`, Win `%APPDATA%\Claude\...` (+ MSIX), Linux `~/.config/Claude/...` | Strict JSON |
| `cursor` | — | B (auto A) | `~/.cursor/mcp.json` | Strict JSON |
| `claude-code` | `claudecode` | B | `~/.claude.json` | Strict JSON |
| `gemini-cli` | `gemini` | B | `~/.gemini/settings.json` | Strict JSON |
| `generic` | `standard`, `custom` | C | `<MIC_HOME>/config/generic-mcp-snippet.json` | Standard stdio snippet |
| `chatgpt-desktop` | `chatgpt` | D | None (read-only guidance, reserved extension slot) | N/A |

## Adding a New Adapter

1. Create `adapters/<your-client>.mjs` exporting an adapter object implementing:
   - `id`, `aliases`, `displayName`, `baselineTier`, `tierInfo`, `verificationByPlatform`
   - `detect(envPaths, options, manifest)`
   - `install({ sourceBundleDir, envPaths, tx, existingManifest, allowUpgrade, nodePath, options })`
   - `uninstall({ envPaths, manifest, dryRun, options })`
2. Reuse `inspectJsonMcpConfigStatus`, `applyJsonMcpInstall`, and `applyJsonMcpUninstall` from `adapters/shared.mjs` for standard `mcpServers` JSON clients.
3. Register the adapter in `adapters/index.mjs` via `registerAdapter(...)`.
4. Add sandboxed tests (using a temporary `--home-dir`, never the real home directory) to `tests/adapters-cli.test.ts`.
5. Keep `verificationByPlatform` set to `'pending_real_device'` until verified on a real machine with that client's live GUI.
