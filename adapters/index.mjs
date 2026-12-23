/**
 * Make It Clear (MIC) — Extensible Client Adapter Registry.
 *
 * Built-in adapters:
 *   - antigravity     (Tier A: MCP Apps + right side pane aux_pane)
 *   - deepseek        (Tier B: DeepSeek Harness cordis.patch.yml structural YAML + browser auto-return)
 *   - workbuddy       (Tier B: ~/.workbuddy or ~/.workbuddy-ai mcp.json + Skill + browser auto-return)
 *   - claude-desktop  (Tier B -> auto Tier A via MCP handshake; macOS / Win32 / Windows Store MSIX / Linux)
 *   - cursor          (Tier B -> auto Tier A via MCP handshake; ~/.cursor/mcp.json)
 *   - claude-code     (Tier B: ~/.claude.json)
 *   - gemini-cli      (Tier B: ~/.gemini/settings.json)
 *   - generic         (Tier C: Standard stdio MCP snippet for any custom MCP host)
 *   - chatgpt-desktop (Tier D: Honest non-local-stdio explanation + standalone Web workflow & extension slot)
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadInstallManifest } from '../scripts/lib/manifest.mjs';
import { antigravityAdapter } from './antigravity.mjs';
import { chatgptDesktopAdapter } from './chatgpt-desktop.mjs';
import { claudeCodeAdapter } from './claude-code.mjs';
import { claudeDesktopAdapter } from './claude-desktop.mjs';
import { cursorAdapter } from './cursor.mjs';
import { deepseekAdapter } from './deepseek.mjs';
import { geminiCliAdapter } from './gemini-cli.mjs';
import { genericAdapter } from './generic.mjs';
import {
  CAPABILITY_TIERS,
  MIC_SERVER_KEY,
  buildStandardStdioEntry,
  resolveRuntimeCapabilityTier,
  resolveVerificationStatus,
} from './shared.mjs';
import { workbuddyAdapter } from './workbuddy.mjs';

export {
  CAPABILITY_TIERS,
  MIC_SERVER_KEY,
  buildStandardStdioEntry,
  resolveRuntimeCapabilityTier,
  resolveVerificationStatus,
};

const adapterMap = new Map();
const aliasMap = new Map();

/**
 * Registers or replaces a client adapter in the MIC adapter registry.
 * Enables clean extension for upcoming AI clients without modifying core installer logic.
 */
export function registerAdapter(adapter) {
  if (!adapter || typeof adapter.id !== 'string' || !adapter.id.trim()) {
    throw new Error('Adapter must define a non-empty string "id".');
  }
  if (typeof adapter.detect !== 'function' || typeof adapter.install !== 'function') {
    throw new Error(`Adapter "${adapter.id}" must implement detect() and install() methods.`);
  }
  const id = adapter.id.trim().toLowerCase();
  adapterMap.set(id, adapter);
  aliasMap.set(id, id);

  if (Array.isArray(adapter.aliases)) {
    for (const alias of adapter.aliases) {
      if (typeof alias === 'string' && alias.trim()) {
        aliasMap.set(alias.trim().toLowerCase(), id);
      }
    }
  }
  return adapter;
}

for (const builtin of [
  antigravityAdapter,
  workbuddyAdapter,
  deepseekAdapter,
  claudeDesktopAdapter,
  cursorAdapter,
  claudeCodeAdapter,
  geminiCliAdapter,
  genericAdapter,
  chatgptDesktopAdapter,
]) {
  registerAdapter(builtin);
}

export function listAdapters() {
  return [...adapterMap.values()];
}

export function listAdapterIds() {
  return [...adapterMap.keys()];
}

export function getAdapter(clientIdOrAlias) {
  if (typeof clientIdOrAlias !== 'string') return null;
  const canonical = aliasMap.get(clientIdOrAlias.trim().toLowerCase());
  if (!canonical) return null;
  return adapterMap.get(canonical) || null;
}

export function readRecordedHandshake(envPaths) {
  const handshakeFile = path.join(envPaths.dataDir, 'handshake.json');
  if (!fs.existsSync(handshakeFile)) return null;
  try {
    return JSON.parse(fs.readFileSync(handshakeFile, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Scans all registered adapters and returns structured environment & capability detection report.
 */
export function detectAllClients(envPaths, options = {}) {
  let manifest = null;
  let manifestError = null;
  try {
    manifest = loadInstallManifest(envPaths.manifestFile);
  } catch (err) {
    manifestError = err instanceof Error ? err.message : String(err);
  }

  const handshake = readRecordedHandshake(envPaths);
  const runtimeNegotiation = resolveRuntimeCapabilityTier(handshake);

  const clients = {};
  const detectedClients = [];
  const configuredClients = [];

  for (const adapter of adapterMap.values()) {
    const info = adapter.detect(envPaths, options, manifest);
    clients[adapter.id] = info;
    if (info.detected && !info.alwaysAvailable) {
      detectedClients.push(adapter.id);
    }
    if (info.micConfigured && !info.alwaysAvailable) {
      configuredClients.push(adapter.id);
    }
  }

  return {
    platform: envPaths.platform,
    osName: envPaths.osName,
    simulatedPlatform: envPaths.platform !== process.platform,
    arch: envPaths.arch,
    nodeVersion: process.version,
    nodePath: options.nodePath || process.execPath,
    micHome: envPaths.micHome,
    runtimeDir: envPaths.runtimeDir,
    runtimeServerPath: envPaths.runtimeServerPath,
    dataDir: envPaths.dataDir,
    manifestFile: envPaths.manifestFile,
    installedVersion: manifest?.version ?? null,
    manifestClients: manifest ? Object.keys(manifest.clients) : [],
    ...(manifestError ? { manifestError } : {}),
    lastRuntimeHandshake: runtimeNegotiation,
    detectedClients,
    configuredClients,
    capabilityTiers: CAPABILITY_TIERS,
    clients,
  };
}
