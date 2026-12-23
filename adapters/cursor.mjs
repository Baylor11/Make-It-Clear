/**
 * Cursor Client Adapter — Dynamic Tier A / Tier B via MCP Initialize Handshake.
 * Configures `~/.cursor/mcp.json`.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  CAPABILITY_TIERS,
  MIC_SERVER_KEY,
  applyJsonMcpInstall,
  applyJsonMcpUninstall,
  inspectJsonMcpConfigStatus,
  resolveVerificationStatus,
} from './shared.mjs';

const VERIFICATION_BY_PLATFORM = {
  darwin: 'pending_real_device',
  win32: 'pending_real_device',
  linux: 'pending_real_device',
};

function resolveCursorMcpJson(envPaths) {
  return path.join(envPaths.homeDir, '.cursor', 'mcp.json');
}

export const cursorAdapter = {
  id: 'cursor',
  aliases: [],
  displayName: 'Cursor',
  baselineTier: 'B',
  dynamicTierUpgrade: 'A',
  tierInfo: CAPABILITY_TIERS.B,
  verificationByPlatform: VERIFICATION_BY_PLATFORM,
  capabilityNotes:
    'Merges stdio server into ~/.cursor/mcp.json; negotiates Tier A embedded MCP Apps or Tier B default browser auto-return dynamically from MCP initialize capabilities.',

  detect(envPaths, _options = {}, manifest = null) {
    const cursorDir = path.join(envPaths.homeDir, '.cursor');
    const mcpJson = resolveCursorMcpJson(envPaths);
    const detected =
      fs.existsSync(cursorDir) ||
      (!envPaths.homeOverridden &&
        envPaths.platform === 'darwin' &&
        fs.existsSync('/Applications/Cursor.app'));

    const status = inspectJsonMcpConfigStatus(mcpJson, manifest, this.id, MIC_SERVER_KEY);

    return {
      clientId: this.id,
      displayName: this.displayName,
      detected,
      tier: this.baselineTier,
      dynamicTierUpgrade: this.dynamicTierUpgrade,
      tierLabel: `${CAPABILITY_TIERS.B.label}（握手声明 io.modelcontextprotocol/ui 时自动升 A级内嵌）`,
      verification: resolveVerificationStatus(VERIFICATION_BY_PLATFORM, envPaths.platform),
      configPath: mcpJson,
      micConfigured: status.micConfigured,
      micOwned: status.micOwned,
      ...(status.parseError ? { parseError: status.parseError } : {}),
    };
  },

  install({ envPaths, tx, existingManifest, allowUpgrade = false, nodePath = process.execPath }) {
    const mcpJson = resolveCursorMcpJson(envPaths);
    const jsonRes = applyJsonMcpInstall({
      clientId: this.id,
      mcpJsonPath: mcpJson,
      envPaths,
      tx,
      existingManifest,
      allowUpgrade,
      nodePath,
      serverKey: MIC_SERVER_KEY,
    });

    return {
      clientId: this.id,
      displayName: this.displayName,
      tier: this.baselineTier,
      dynamicTierUpgrade: this.dynamicTierUpgrade,
      installed: true,
      action: jsonRes.action,
      configPath: mcpJson,
      backupPath: jsonRes.backupPath,
      clientUpdate: {
        configEntries: [jsonRes.configEntryRecord],
        managedFiles: {},
        managedDirs: [],
      },
      nextSteps: [
        '重启 Cursor 或在 Cursor Settings -> MCP 中点击 Refresh 刷新服务。',
        '确认 make-it-clear 状态指示灯为绿色（Active）。',
      ],
    };
  },

  prepareUninstall({ envPaths, manifest, dryRun = false }) {
    const recorded = manifest?.clients?.[this.id]?.configEntries?.[0]?.filePath;
    const mcpJson = recorded ? path.resolve(recorded) : resolveCursorMcpJson(envPaths);
    return {
      configPath: mcpJson,
      removeClientConfigFn: () =>
        applyJsonMcpUninstall({
          clientId: this.id,
          mcpJsonPath: mcpJson,
          envPaths,
          manifest,
          dryRun,
          serverKey: MIC_SERVER_KEY,
        }),
      fallbackManagedFiles: null,
      fallbackManagedDirs: null,
    };
  },
};
