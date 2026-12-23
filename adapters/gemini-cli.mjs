/**
 * Gemini CLI Client Adapter — Tier B (Local Stdio MCP + Browser Auto-Return).
 * Non-destructively merges `mcpServers["make-it-clear"]` into `~/.gemini/settings.json`.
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

function resolveGeminiCliJson(envPaths) {
  return path.join(envPaths.homeDir, '.gemini', 'settings.json');
}

export const geminiCliAdapter = {
  id: 'gemini-cli',
  aliases: ['geminicli'],
  displayName: 'Gemini CLI',
  baselineTier: 'B',
  dynamicTierUpgrade: 'A',
  tierInfo: CAPABILITY_TIERS.B,
  verificationByPlatform: VERIFICATION_BY_PLATFORM,
  capabilityNotes:
    'Merges stdio server into ~/.gemini/settings.json while preserving theme, auth settings, and sibling MCP servers; fails closed if settings.json contains hand-written JSONC comments.',

  detect(envPaths, _options = {}, manifest = null) {
    const mcpJson = resolveGeminiCliJson(envPaths);
    const geminiDir = path.join(envPaths.homeDir, '.gemini');
    const detected =
      fs.existsSync(mcpJson) ||
      fs.existsSync(path.join(geminiDir, 'oauth_creds.json')) ||
      fs.existsSync(path.join(geminiDir, 'google_accounts.json'));

    const status = inspectJsonMcpConfigStatus(mcpJson, manifest, this.id, MIC_SERVER_KEY);

    return {
      clientId: this.id,
      displayName: this.displayName,
      detected,
      tier: this.baselineTier,
      tierLabel: this.tierInfo.label,
      verification: resolveVerificationStatus(VERIFICATION_BY_PLATFORM, envPaths.platform),
      configPath: mcpJson,
      micConfigured: status.micConfigured,
      micOwned: status.micOwned,
      ...(status.parseError ? { parseError: status.parseError } : {}),
    };
  },

  install({ envPaths, tx, existingManifest, allowUpgrade = false, nodePath = process.execPath }) {
    const mcpJson = resolveGeminiCliJson(envPaths);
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
        '重新启动终端中的 `gemini` 会话（或运行 `/mcp` 确认 `make-it-clear` 已加载）。',
        '调用 mic_open 时将自动打开默认浏览器并在点击提交后把结构化坐标回传给 Gemini CLI。',
      ],
    };
  },

  prepareUninstall({ envPaths, manifest, dryRun = false }) {
    const recorded = manifest?.clients?.[this.id]?.configEntries?.[0]?.filePath;
    const mcpJson = recorded ? path.resolve(recorded) : resolveGeminiCliJson(envPaths);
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
