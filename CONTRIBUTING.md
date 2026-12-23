# Contributing to Make It Clear (MIC)

Thank you for your interest in contributing to **Make It Clear (MIC)**!

## Development Setup

Prerequisite: **Node.js >= 20.0.0** and **npm**.

```bash
npm ci
npm run typecheck
npm run build
npm test -- --run
```

## Key Architectural & Safety Rules

All contributions to installer, uninstaller, adapter, or MCP server code must uphold these invariants:

1. **Zero External Dependencies in Installer / Doctor / Smoke CLIs**:
   - `install.mjs`, `uninstall.mjs`, `doctor.mjs`, `smoke.mjs`, `adapters/*.mjs`, and `scripts/lib/*.mjs` must use only Node.js 20+ built-in modules so prebuilt release archives work without `node_modules`.
2. **Fail-Closed Config Editing**:
   - Never reset or overwrite malformed JSON/YAML configs.
   - Never overwrite a same-named `make-it-clear` / `mcp-make-it-clear` entry that is not verified as MIC-owned.
   - Always create a `0700`/`0600` backup before modifying any existing user configuration file and wrap multi-step writes in `InstallTransaction`.
3. **Strictly Non-Recursive Uninstall**:
   - Never call `fs.rmSync(..., { recursive: true })` on shared client directories (such as `~/.workbuddy/skills/` or `~/.gemini/config/plugins/`). Track every managed file in `install-manifest.json` and remove empty directories only via `fs.rmdirSync`.
4. **Honest Verification Labels**:
   - Do not mark a client adapter as `verified` on any OS unless it has been tested on a real machine with that client's live GUI. Sandbox tests should remain `pending_real_device`.
5. **Privacy & Non-Destructive Image Handling**:
   - Never modify user original image files.
   - Never log or output API keys, tokens, third-party MCP `env` blocks, raw image payloads, or real user annotation text in logs or diagnostics.

## Adding a New Client Adapter

See [docs/CLIENT-ADAPTERS.md](./docs/CLIENT-ADAPTERS.md) for the adapter interface (`id`, `displayName`, `baselineTier`, `detect`, `install`, `uninstall`), registration in `adapters/index.mjs`, and required unit tests in `tests/adapters-cli.test.ts`.

## Pull Request Checklist

- [ ] `npm run typecheck` passes with 0 errors
- [ ] `npm run build` succeeds cleanly
- [ ] `npm test -- --run` passes all test suites
- [ ] New behavior includes isolated sandbox unit tests (never touching the developer's real home directory)
- [ ] No personal paths, credentials, test images, or `node_modules` are committed
