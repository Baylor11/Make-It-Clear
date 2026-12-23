# Security Policy

## Local-First Security Model

Make It Clear (MIC) is designed as a **100% local, zero-cloud-upload** tool. Its security boundaries are enforced in code and covered by automated tests:

1. **Loopback-Only Browser Fallback (`src/mcp/localFallback.ts`)**:
   - Binds exclusively to `127.0.0.1` on an ephemeral port (never `0.0.0.0`).
   - Requires a cryptographically random 30-minute session token on every request.
   - Enforces `Host` and `Origin` same-origin validation, rejecting cross-site `POST` (CSRF) attempts with HTTP `403`.
   - Caps incoming request bodies at `2 MiB` and sets defensive headers (`X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`).
2. **Image & Session Boundaries (`src/mcp/imageUtils.ts`, `src/mcp/sessionStore.ts`)**:
   - Rejects single images larger than `20 MiB`.
   - Always copies user images into `<MIC_HOME>/data/images/` as controlled copies; original user files are never overwritten.
   - `mic_clear_session` strictly validates `sessionId` against `^mic_[a-zA-Z0-9_-]{4,64}$`, blocking empty-argument mass deletion and path traversal (`../`). Bulk deletion is isolated behind `CONFIRM_CLEAR_ALL_MIC_SESSIONS`.
3. **Configuration & Uninstall Safety (`scripts/lib/`)**:
   - Pre-edit configuration backups and manifest/log files use restricted permissions (`0700` dirs / `0600` files on POSIX, best-effort `icacls` on Windows).
   - Strict JSON and structural YAML parsers refuse to overwrite foreign same-named services or reset corrupted configs.
   - Uninstall is strictly non-recursive and preserves `<MIC_HOME>/data/` by default.
4. **Diagnostic Sanitization (`doctor.mjs`)**:
   - Automatically redacts tokens, Bearer strings, common API key prefixes, and base64 image payloads; never reads or emits third-party MCP `env` fields or real user annotation files.

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.6.x` | Yes |
| `< 0.6.0` | Upgrade to `0.6.0-beta.1` recommended |

## Reporting a Vulnerability

If you discover a security vulnerability (such as loopback CSRF bypass, path traversal, config corruption, or unintended data disclosure):

1. **Do not** open a public issue with exploit details or sensitive user data.
2. Report it privately through GitHub Security Advisories on the official repository (or contact the maintainer privately).
3. Include reproduction steps, affected version, OS/Node version, and impact scope. We aim to acknowledge reports within 72 hours.
