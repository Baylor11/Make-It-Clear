/**
 * Claude Desktop Client Adapter — Dynamic Tier A / Tier B via MCP Initialize Handshake.
 * Resolves macOS Application Support, Windows Win32 (`%APPDATA%\Claude`), Windows Store MSIX
 * (`%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude`), and Linux (`~/.config/Claude`).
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

function findWindowsMsixClaudeDir(localAppDataDir) {
  const packagesDir = path.join(localAppDataDir, 'Packages');
  if (!fs.existsSync(packagesDir)) return null;
  try {
    for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('Claude_')) {
        const candidate = path.join(packagesDir, entry.name, 'LocalCache', 'Roaming', 'Claude');
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    }
  } catch {
    // Ignore permission errors on Windows Packages directory
  }
  return null;
}

function resolveClaudeDesktopPaths(envPaths) {
  if (envPaths.platform === 'darwin') {
    const dir = path.join(envPaths.homeDir, 'Library', 'Application Support', 'Claude');
    return {
      configDir: dir,
      mcpJson: path.join(dir, 'claude_desktop_config.json'),
      detected:
        fs.existsSync(dir) ||
        (!envPaths.homeOverridden && fs.existsSync('/Applications/Claude.app')),
      variant: 'macos',
    };
  }

  if (envPaths.platform === 'win32') {
    const standardDir = path.join(envPaths.appDataDir, 'Claude');
    const standardJson = path.join(standardDir, 'claude_desktop_config.json');
    const msixDir = findWindowsMsixClaudeDir(envPaths.localAppDataDir);
    const msixJson = msixDir ? path.join(msixDir, 'claude_desktop_config.json') : null;

    if (
      msixDir &&
      msixJson &&
      !fs.existsSync(standardJson) &&
      (fs.existsSync(msixJson) || !fs.existsSync(standardDir))
    ) {
      return {
        configDir: msixDir,
        mcpJson: msixJson,
        detected: true,
        variant: 'msix',
      };
    }

    return {
      configDir: standardDir,
      mcpJson: standardJson,
      detected: fs.existsSync(standardDir) || Boolean(msixDir),
      variant: 'win32',
    };
  }

  const linuxDir = path.join(envPaths.xdgConfigDir, 'Claude');
  return {
    configDir: linuxDir,
    mcpJson: path.join(linuxDir, 'claude_desktop_config.json'),
    detected: fs.existsSync(linuxDir),
    variant: 'linux',
  };
}

export const claudeDesktopAdapter = {
  id: 'claude-desktop',
  aliases: ['claude'],
  displayName: 'Claude Desktop',
  baselineTier: 'B',
  dynamicTierUpgrade: 'A',
  tierInfo: CAPABILITY_TIERS.B,
  verificationByPlatform: VERIFICATION_BY_PLATFORM,
  capabilityNotes:
    'Negotiated dynamically at runtime: uses Tier A embedded MCP Apps UI when Claude Desktop declares io.modelcontextprotocol/ui during initialize, or Tier B default browser auto-return otherwise.',

  detect(envPaths, _options = {}, manifest = null) {
    const resolved = resolveClaudeDesktopPaths(envPaths);
    const status = inspectJsonMcpConfigStatus(resolved.mcpJson, manifest, this.id, MIC_SERVER_KEY);

    return {
      clientId: this.id,
      displayName: this.displayName,
      detected: resolved.detected,
      variant: resolved.variant,
      tier: this.baselineTier,
      dynamicTierUpgrade: this.dynamicTierUpgrade,
      tierLabel: `${CAPABILITY_TIERS.B.label}（握手声明 io.modelcontextprotocol/ui 时自动升 A级内嵌）`,
      verification: resolveVerificationStatus(VERIFICATION_BY_PLATFORM, envPaths.platform),
      configPath: resolved.mcpJson,
      micConfigured: status.micConfigured,
      micOwned: status.micOwned,
      ...(status.parseError ? { parseError: status.parseError } : {}),
    };
  },

  install({ envPaths, tx, existingManifest, allowUpgrade = false, nodePath = process.execPath }) {
    const resolved = resolveClaudeDesktopPaths(envPaths);
    const jsonRes = applyJsonMcpInstall({
      clientId: this.id,
      mcpJsonPath: resolved.mcpJson,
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
      configPath: resolved.mcpJson,
      variant: resolved.variant,
      backupPath: jsonRes.backupPath,
      clientUpdate: {
        configEntries: [jsonRes.configEntryRecord],
        managedFiles: {},
        managedDirs: [],
      },
      nextSteps: [
        '完全退出并重启 Claude Desktop（注意检查菜单栏 / 系统托盘后台进程）。',
        '运行时将按 MCP 握手协议真实能力自动选择内嵌 MCP Apps 视图（A级）或本地浏览器零复制自动回传（B级）。',
      ],
    };
  },

  prepareUninstall({ envPaths, manifest, dryRun = false }) {
    const recorded = manifest?.clients?.[this.id]?.configEntries?.[0]?.filePath;
    const mcpJson = recorded ? path.resolve(recorded) : resolveClaudeDesktopPaths(envPaths).mcpJson;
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
