/**
 * Strict Structured JSON Configuration Parser & Safe Merger for MCP Clients.
 *
 * Fixes audit findings:
 * - Never resets non-object JSON roots or non-object `mcpServers` fields.
 * - Detects JSONC comments / trailing commas / malformed JSON and stops immediately without writing.
 * - Recognizes whether an existing `make-it-clear` entry is MIC-managed; refuses to silently
 *   overwrite foreign or unverified same-name entries.
 * - Enforces idempotency on repeated install of the same config and requires `--upgrade`
 *   when updating an older MIC config path/flags.
 */
import crypto from 'node:crypto';

export class ConfigSafetyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ConfigSafetyError';
    this.code = code;
  }
}

export function fingerprintMcpEntry(entry) {
  const canonical = JSON.stringify({
    command: entry?.command ?? null,
    args: Array.isArray(entry?.args) ? entry.args : [],
    env: entry?.env ?? undefined,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 24);
}

/**
 * Checks if raw text contains JSONC comments (`//` or `/*`) outside string literals
 * to give a precise diagnostic when `JSON.parse` fails.
 */
export function detectJsoncFeatures(raw) {
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '/' && (next === '/' || next === '*')) {
      return 'JSONC comments (// or /* */)';
    }
  }
  if (/,\s*[}\]]/.test(raw)) {
    return 'trailing commas';
  }
  return null;
}

export function isPlainObject(val) {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Parses an MCP JSON configuration file strictly.
 * Empty or whitespace-only content is treated as `{}` ONLY when creating a fresh config;
 * non-empty invalid JSON or non-object JSON throws `ConfigSafetyError`.
 */
export function parseStrictMcpJson(rawContent, filePath = '<mcp.json>') {
  const cleaned = String(rawContent ?? '').replace(/^\uFEFF/, '');
  const trimmed = cleaned.trim();
  if (!trimmed) {
    return {};
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    const jsoncHint = detectJsoncFeatures(cleaned);
    const detail = jsoncHint
      ? `detected ${jsoncHint}, which strict JSON does not allow`
      : err instanceof Error
        ? err.message
        : String(err);
    throw new ConfigSafetyError(
      'INVALID_JSON',
      `Refusing to modify ${filePath}: cannot parse as strict JSON (${detail}). Original file left untouched. Use "--client generic" to generate a snippet for manual merge.`
    );
  }

  if (!isPlainObject(parsed)) {
    throw new ConfigSafetyError(
      'UNEXPECTED_JSON_ROOT',
      `Refusing to modify ${filePath}: expected top-level JSON object, but found ${Array.isArray(parsed) ? 'Array' : typeof parsed}. MIC never resets unexpected JSON structures.`
    );
  }

  if (parsed.mcpServers !== undefined && !isPlainObject(parsed.mcpServers)) {
    throw new ConfigSafetyError(
      'UNEXPECTED_MCPSERVERS_TYPE',
      `Refusing to modify ${filePath}: expected "mcpServers" to be a JSON object, but found ${Array.isArray(parsed.mcpServers) ? 'Array' : typeof parsed.mcpServers}. MIC never resets existing fields.`
    );
  }

  return parsed;
}

/**
 * Determines whether an existing `mcpServers[serverKey]` entry was created by MIC.
 * Ownership is confirmed ONLY IF:
 *   1) Its fingerprint matches MIC's local installation manifest record for this file+key, OR
 *   2) It matches MIC's deterministic runtime signature (`args` invoking MIC's `dist/server.mjs`
 *      inside `MakeItClear/runtime` or legacy `make-it-clear/dist/server.mjs`, with no unknown keys).
 */
export function isMicOwnedJsonEntry(existingEntry, manifestConfigRecord = null) {
  if (!isPlainObject(existingEntry)) return false;

  const currentFp = fingerprintMcpEntry(existingEntry);
  if (manifestConfigRecord && manifestConfigRecord.fingerprint === currentFp) {
    return true;
  }

  const allowedKeys = new Set(['command', 'args', 'type', 'timeout']);
  for (const key of Object.keys(existingEntry)) {
    if (!allowedKeys.has(key)) {
      return false;
    }
  }

  if (typeof existingEntry.command !== 'string' || !Array.isArray(existingEntry.args)) {
    return false;
  }

  const hasMicServerScript = existingEntry.args.some(
    (arg) =>
      typeof arg === 'string' &&
      (/[\\/]MakeItClear[\\/]runtime[\\/]dist[\\/]server\.mjs$/i.test(arg) ||
        /[\\/]make-it-clear[\\/]dist[\\/]server\.mjs$/i.test(arg) ||
        arg === '${PLUGIN_ROOT}/dist/server.mjs')
  );

  return hasMicServerScript;
}

export function entriesEqual(a, b) {
  return fingerprintMcpEntry(a) === fingerprintMcpEntry(b);
}

/**
 * Computes a non-destructive JSON config update for `mcpServers[serverKey]`.
 * Returns `{ action: 'created' | 'updated' | 'unchanged', serialized, fingerprint }`.
 */
export function planMcpJsonUpsert({
  rawExisting,
  fileExists,
  filePath,
  serverKey = 'make-it-clear',
  desiredEntry,
  manifestConfigRecord = null,
  allowUpgrade = false,
}) {
  const doc = fileExists ? parseStrictMcpJson(rawExisting, filePath) : {};
  const nextDoc = { ...doc };
  const existingServers = isPlainObject(doc.mcpServers) ? { ...doc.mcpServers } : {};
  const desiredFp = fingerprintMcpEntry(desiredEntry);

  if (Object.prototype.hasOwnProperty.call(existingServers, serverKey)) {
    const currentEntry = existingServers[serverKey];
    const owned = isMicOwnedJsonEntry(currentEntry, manifestConfigRecord);
    if (!owned) {
      throw new ConfigSafetyError(
        'FOREIGN_SAME_NAME_SERVICE',
        `Refusing to overwrite "${serverKey}" in ${filePath}: an existing service with the same name is present and was NOT recognized as managed by Make It Clear.`
      );
    }

    if (entriesEqual(currentEntry, desiredEntry)) {
      return {
        action: 'unchanged',
        serialized: fileExists ? String(rawExisting) : `${JSON.stringify({ ...nextDoc, mcpServers: existingServers }, null, 2)}\n`,
        fingerprint: desiredFp,
      };
    }

    if (!allowUpgrade) {
      throw new ConfigSafetyError(
        'UPGRADE_REQUIRED',
        `An older or differently configured Make It Clear entry already exists in ${filePath}. Re-run with "--upgrade" to update it safely.`
      );
    }

    existingServers[serverKey] = desiredEntry;
    nextDoc.mcpServers = existingServers;
    return {
      action: 'updated',
      serialized: `${JSON.stringify(nextDoc, null, 2)}\n`,
      fingerprint: desiredFp,
    };
  }

  existingServers[serverKey] = desiredEntry;
  nextDoc.mcpServers = existingServers;
  return {
    action: 'created',
    serialized: `${JSON.stringify(nextDoc, null, 2)}\n`,
    fingerprint: desiredFp,
  };
}

/**
 * Computes a non-destructive removal of ONLY MIC-managed `mcpServers[serverKey]`.
 */
export function planMcpJsonRemove({
  rawExisting,
  filePath,
  serverKey = 'make-it-clear',
  manifestConfigRecord = null,
}) {
  const doc = parseStrictMcpJson(rawExisting, filePath);
  if (!isPlainObject(doc.mcpServers) || !Object.prototype.hasOwnProperty.call(doc.mcpServers, serverKey)) {
    return { action: 'not_found', serialized: rawExisting };
  }

  const currentEntry = doc.mcpServers[serverKey];
  if (!isMicOwnedJsonEntry(currentEntry, manifestConfigRecord)) {
    throw new ConfigSafetyError(
      'FOREIGN_SAME_NAME_SERVICE',
      `Refusing to remove "${serverKey}" from ${filePath}: entry was not created by Make It Clear.`
    );
  }

  const nextServers = { ...doc.mcpServers };
  delete nextServers[serverKey];
  const nextDoc = { ...doc, mcpServers: nextServers };
  return {
    action: 'removed',
    serialized: `${JSON.stringify(nextDoc, null, 2)}\n`,
  };
}
