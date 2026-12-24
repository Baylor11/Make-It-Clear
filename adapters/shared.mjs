/**
 * Shared Capability Tier Definitions, Runtime Handshake Classifier,
 * and Common JSON/Stdio Adapter Helpers for Make It Clear (MIC).
 *
 * Pure Node.js 20+ ESM — zero external dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ConfigSafetyError,
  isMicOwnedJsonEntry,
  parseStrictMcpJson,
  planMcpJsonRemove,
  planMcpJsonUpsert,
} from '../scripts/lib/configFormats.mjs';
import { findManifestConfigRecord } from '../scripts/lib/manifest.mjs';
import { createConfigBackup, writeFileAtomic } from '../scripts/lib/transaction.mjs';

export const MIC_SERVER_KEY = 'make-it-clear';

/**
 * Four-Tier Capability Model based on REAL protocol capabilities (never guessed by client name alone):
 * - Tier A: Native MCP Apps (`io.modelcontextprotocol/ui`) / embedded right side pane (`aux_pane`).
 * - Tier B: Local `stdio` MCP + `127.0.0.1` loopback token-authenticated browser editor with zero-copy auto-return.
 * - Tier C: Unlisted / custom MCP client via standard `stdio` JSON snippet + dynamic Tier A/B runtime negotiation.
 * - Tier D: No user-writable local `stdio` MCP configuration — honest explanation + standalone offline Web edition workflow.
 */
export const CAPABILITY_TIERS = Object.freeze({
  A: {
    tier: 'A',
    label: 'A级（原生内嵌 UI / 侧栏）',
    labelEn: 'Tier A (Embedded MCP Apps / Native Side Pane)',
    protocolMechanism:
      'Client declares extensions["io.modelcontextprotocol/ui"] (and/or com.google.antigravity/ui aux_pane) during MCP initialize handshake.',
    userExperience:
      'Opens Make It Clear directly inside the AI client side pane or chat view without launching an external browser.',
  },
  B: {
    tier: 'B',
    label: 'B级（本地 MCP + 默认浏览器自动回传）',
    labelEn: 'Tier B (Local Stdio MCP + Default Browser Auto-Return)',
    protocolMechanism:
      'Client runs local stdio MCP tools; when io.modelcontextprotocol/ui is absent in MCP handshake, MIC opens 127.0.0.1 loopback editor and auto-returns structured coordinates.',
    userExperience:
      'Automatically opens default browser on mic_open; clicking Submit returns exact pixel & normalized coordinates directly to the AI conversation with zero copy-paste. Automatically upgrades to Tier A if the client adds MCP Apps support.',
  },
  C: {
    tier: 'C',
    label: 'C级（通用标准 MCP 配置片段）',
    labelEn: 'Tier C (Standard Stdio MCP Config Snippet for Custom Hosts)',
    protocolMechanism:
      'Installs permanent <MIC_HOME>/runtime/ and generates a standard stdio mcpServers snippet; negotiates Tier A or Tier B dynamically at runtime via MCP initialize capabilities.',
    userExperience:
      'User merges the generated snippet into their custom MCP host; runtime behavior adapts automatically to host protocol capabilities.',
  },
  D: {
    tier: 'D',
    label: 'D级（暂不支持本地 stdio MCP 直连 · 独立网页版方案）',
    labelEn: 'Tier D (No Local Stdio MCP Config — Honest Guidance & Standalone Web Workflow)',
    protocolMechanism:
      'Client does not expose a local user-writable stdio MCP configuration file.',
    userExperience:
      'No client files are touched; user double-clicks the self-contained offline Web edition (web/Make-It-Clear-Offline.html in release archives or dist-standalone/Make-It-Clear-Offline.html from source) to annotate images and export structured AI prompts.',
  },
});

/**
 * Determines the ACTUAL runtime capability tier from a recorded MCP `initialize` handshake snapshot
 * (`<MIC_HOME>/data/handshake.json`), unified identically with `src/mcp/server.ts` and `doctor.mjs`:
 * - Tier A requires `supportsMcpAppsUi === true` (`io.modelcontextprotocol/ui`).
 * - Declaring `aux_pane` alone without `io.modelcontextprotocol/ui` cannot render MCP Apps HTML
 *   and falls back to Tier B (127.0.0.1 loopback browser auto-return).
 */
export function resolveRuntimeCapabilityTier(handshakeSnapshot) {
  if (!handshakeSnapshot || typeof handshakeSnapshot !== 'object') {
    return {
      negotiated: false,
      tier: null,
      supportsEmbeddedUi: false,
      supportsMcpAppsUi: false,
      supportsAntigravityAuxPane: false,
      reason: 'No MCP initialize handshake recorded yet; runtime tier will be negotiated dynamically on first connection.',
    };
  }

  const supportsMcpAppsUi = Boolean(handshakeSnapshot.supportsMcpAppsUi);
  const supportsAntigravityAuxPane = Boolean(handshakeSnapshot.supportsAntigravityAuxPane);

  if (supportsMcpAppsUi) {
    return {
      negotiated: true,
      tier: 'A',
      supportsEmbeddedUi: true,
      supportsMcpAppsUi: true,
      supportsAntigravityAuxPane,
      clientInfo: handshakeSnapshot.clientInfo ?? null,
      reason: supportsAntigravityAuxPane
        ? 'Verified via MCP initialize handshake (io.modelcontextprotocol/ui + com.google.antigravity/ui aux_pane).'
        : 'Verified via MCP initialize handshake (io.modelcontextprotocol/ui).',
    };
  }

  return {
    negotiated: true,
    tier: 'B',
    supportsEmbeddedUi: false,
    supportsMcpAppsUi: false,
    supportsAntigravityAuxPane,
    clientInfo: handshakeSnapshot.clientInfo ?? null,
    reason: supportsAntigravityAuxPane
      ? 'Host declared aux_pane without io.modelcontextprotocol/ui; runtime falls back to Tier B (127.0.0.1 browser auto-return).'
      : 'Host connected via stdio MCP without declaring io.modelcontextprotocol/ui; using Tier B (127.0.0.1 browser auto-return).',
  };
}

export function buildStandardStdioEntry(envPaths, options = {}) {
  const nodeCommand = options.nodePath || process.execPath;
  const waitOnFallback = options.waitOnFallback !== false;
  const args = [envPaths.runtimeServerPath, '--data-dir', envPaths.dataDir];
  if (waitOnFallback) {
    args.push('--wait-on-fallback');
  }
  return {
    command: nodeCommand,
    args,
  };
}

export function resolveVerificationStatus(verificationMap, platform) {
  const status = verificationMap?.[platform] || 'pending_real_device';
  if (status === 'verified') {
    return {
      status: 'verified',
      label: '当前版本已真机验证',
      currentVersionVerified: true,
      baselineVerifiedVersion: null,
    };
  }
  if (status === 'legacy_baseline_verified') {
    return {
      status: 'legacy_baseline_verified',
      label: 'v0.5.0-alpha.2 基线验证通过（当前 Beta 待真机回归）',
      currentVersionVerified: false,
      baselineVerifiedVersion: '0.5.0-alpha.2',
    };
  }
  return {
    status: 'pending_real_device',
    label: '待真机验证',
    currentVersionVerified: false,
    baselineVerifiedVersion: null,
  };
}

/**
 * Inspects an MCP JSON config file safely without throwing on missing file,
 * reporting whether MIC is configured, whether a foreign collision exists, or if JSON is invalid.
 */
export function inspectJsonMcpConfigStatus(mcpJsonPath, manifest, clientId, serverKey = MIC_SERVER_KEY) {
  if (!mcpJsonPath || !fs.existsSync(mcpJsonPath)) {
    return {
      configExists: false,
      micConfigured: false,
      micOwned: false,
      serverEntry: null,
      parseError: null,
    };
  }

  try {
    const raw = fs.readFileSync(mcpJsonPath, 'utf8');
    const doc = parseStrictMcpJson(raw, mcpJsonPath);
    const servers = doc.mcpServers;
    if (!servers || !Object.prototype.hasOwnProperty.call(servers, serverKey)) {
      return {
        configExists: true,
        micConfigured: false,
        micOwned: false,
        serverEntry: null,
        parseError: null,
      };
    }

    const entry = servers[serverKey];
    const manifestRec = findManifestConfigRecord(manifest, clientId, mcpJsonPath, serverKey);
    const owned = isMicOwnedJsonEntry(entry, manifestRec);
    return {
      configExists: true,
      micConfigured: true,
      micOwned: owned,
      serverEntry: entry,
      parseError: null,
    };
  } catch (err) {
    return {
      configExists: true,
      micConfigured: false,
      micOwned: false,
      serverEntry: null,
      parseError: err instanceof Error ? err.message : String(err),
      errorCode: err instanceof ConfigSafetyError ? err.code : 'READ_ERROR',
    };
  }
}

/**
 * Shared transactional JSON `mcpServers["make-it-clear"]` upsert for standard JSON MCP clients.
 */
export function applyJsonMcpInstall({
  clientId,
  mcpJsonPath,
  envPaths,
  tx,
  existingManifest,
  allowUpgrade = false,
  nodePath = process.execPath,
  serverKey = MIC_SERVER_KEY,
}) {
  const absJson = path.resolve(mcpJsonPath);
  const fileExists = fs.existsSync(absJson);
  const rawExisting = fileExists ? fs.readFileSync(absJson, 'utf8') : '';
  const desiredEntry = buildStandardStdioEntry(envPaths, { nodePath, waitOnFallback: true });
  const manifestRec = findManifestConfigRecord(existingManifest, clientId, absJson, serverKey);

  const plan = planMcpJsonUpsert({
    rawExisting,
    fileExists,
    filePath: absJson,
    serverKey,
    desiredEntry,
    manifestConfigRecord: manifestRec,
    allowUpgrade,
  });

  let backupPath = manifestRec?.lastBackupPath ?? null;
  if (plan.action !== 'unchanged') {
    const res = tx.backupAndWriteText(absJson, plan.serialized);
    if (res.backupPath) backupPath = res.backupPath;
  }

  return {
    action: plan.action,
    configPath: absJson,
    backupPath,
    configEntryRecord: {
      format: 'json',
      filePath: absJson,
      keyPath: `mcpServers.${serverKey}`,
      serverKey,
      fingerprint: plan.fingerprint,
      lastBackupPath: backupPath,
    },
  };
}

/**
 * Shared safe non-destructive removal of `mcpServers["make-it-clear"]` from a JSON MCP config file.
 */
export function applyJsonMcpUninstall({
  clientId,
  mcpJsonPath,
  envPaths,
  manifest,
  dryRun = false,
  serverKey = MIC_SERVER_KEY,
}) {
  const absJson = path.resolve(mcpJsonPath);
  if (!fs.existsSync(absJson)) {
    return { action: 'not_found', configPath: absJson, backupPath: null };
  }

  const rawExisting = fs.readFileSync(absJson, 'utf8');
  const manifestRec = findManifestConfigRecord(manifest, clientId, absJson, serverKey);
  const plan = planMcpJsonRemove({
    rawExisting,
    filePath: absJson,
    serverKey,
    manifestConfigRecord: manifestRec,
  });

  let backupPath = null;
  if (plan.action === 'removed' && !dryRun) {
    backupPath = createConfigBackup(envPaths.backupsDir, `${clientId}-uninstall`, absJson, {
      dryRun: false,
      platform: envPaths.platform,
    });
    writeFileAtomic(absJson, plan.serialized, fs.statSync(absJson).mode & 0o777);
  }

  return {
    action: plan.action,
    configPath: absJson,
    backupPath,
  };
}
