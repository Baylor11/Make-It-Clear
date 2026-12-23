---
name: make-it-clear
description: Open PNG/JPEG images (up to 20 MiB) in Make It Clear for interactive point, rectangle, circle, and voice/text visual annotation, read back structured pixel & normalized coordinates via mic_open and mic_get, and apply edits to a new image file in the same turn without overwriting the original.
---

# Make It Clear (MIC) Visual Annotation Workflow

Use the Make It Clear MCP tools (`mic_open`, `mic_get`, `mic_clear_session`) whenever the user wants to visually point at locations on an image, draw scope boxes or circles, speak/type edit notes, and submit structured instructions back to this conversation.

## 1. Opening an Image (`mic_open`)

- **Supported Formats & Size Limit**: PNG and JPEG files up to **20 MiB** (images larger than 450 KB automatically generate a fast local JPEG preview while preserving exact original pixel coordinates).
- **Built-in test sample (`1200 × 800`, three blue bars)**: call `mic_open` with `{ "demo": true }`.
- **User-specified or newly generated image**: pass the exact readable file path via `{ "imagePath": "<absolute_path>" }`.
  - Never scan directories or guess "the latest image". Ask the user if no path or demo instruction was given.
- **Adaptive Display Modes (determined strictly by runtime protocol capabilities)**:
  - **Tier A (MCP Apps UI / Native `aux_pane`)**: Opens directly inside the client (Antigravity right side pane or inline MCP Apps canvas). Do NOT output external `127.0.0.1` links unless `mic_open` explicitly returned a `fallbackUrl`.
  - **Tier B (Local Loopback Browser Auto-Return)**: On tool-only MCP hosts running with `--wait-on-fallback`, `mic_open` opens the default OS browser on `127.0.0.1`, waits for submission, and returns the full structured annotations directly (`mode: "local_fallback_submitted"`), requiring neither `mic_get` nor manual copy-paste.

## 2. Reading Annotations (`mic_get`) & Same-Turn Non-Destructive Editing

1. **Read exact data**: When notified of a submission (`sessionId` + `revision`) in Tier A, call `mic_get` with that exact `sessionId` (and `revision`). Never guess coordinates or text from chat history.
2. **Restate understanding + edit in the SAME turn**:
   - Concisely restate original image dimensions, annotation count, each item's pixel & normalized coordinates (`top-left` origin), scope box & target mode (`对象整体` vs `仅限区域`), and exact `userText`.
   - Unless the user explicitly asked for read-only coordinate verification, **immediately invoke your image-editing tool in the same turn** (do not pause to ask "是否继续") if an image-editing tool is available in this environment.
   - **Never overwrite the user's original image**: Always save any edited image to a **new file path** and render it directly in chat (do NOT auto-reopen MIC unless the user asks for another annotation round).
   - If the current client does not have an image-generation/editing model attached, clearly confirm all received annotations and offer code-based edits or export instructions instead of claiming an image edit occurred.

## 3. Session Cleanup Safety (`mic_clear_session`)

- `mic_clear_session` **requires** an explicit valid `sessionId` (`mic_...`) and only deletes that single session. Never attempt to clear all user sessions without explicit user instruction.
