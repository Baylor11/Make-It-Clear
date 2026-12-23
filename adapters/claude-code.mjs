/**
 * Claude Code CLI Client Adapter — Tier B (Local Stdio MCP + Browser Auto-Return).
 * Non-destructively merges `mcpServers["make-it-clear"]` into `~/.claude.json`.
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

function resolveClaudeCodeJson(envPaths) {
  return path.join(envPaths.homeDir, '.claude.json');
}

export const claudeCodeAdapter = {
  id: 'claude-code',
  aliases: ['claudecode'],
  displayName: 'Claude Code',
  baselineTier: 'B',
  dynamicTierUpgrade: 'A',
  tierInfo: CAPABILITY_TIERS.B,
  verificationByPlatform: VERIFICATION_BY_PLATFORM,
  capabilityNotes:
    'Merges stdio server into ~/.claude.json while preserving existing project settings, auth metadata, and sibling MCP servers.',

  detect(envPaths, _options = {}, manifest = null) {
    const mcpJson = resolveClaudeCodeJson(envPaths);
    const claudeDir = path.join(envPaths.homeDir, '.claude');
    const detected = fs.existsSync(mcpJson) || fs.existsSync(claudeDir);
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
    const mcpJson = resolveClaudeCodeJson(envPaths);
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
        '重新启动终端中的 `claude` 会话（或运行 `/mcp` 查看 `make-it-clear` 连接状态）。',
        '调用 mic_open 时将自动打开默认浏览器并在点击提交后把坐标回传给 Claude Code。',
      ],
    };
  },

  prepareUninstall({ envPaths, manifest, dryRun = false }) {
    const recorded = manifest?.clients?.[this.id]?.configEntries?.[0]?.filePath;
    const mcpJson = recorded ? path.resolve(recorded) : resolveClaudeCodeJson(envPaths);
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
