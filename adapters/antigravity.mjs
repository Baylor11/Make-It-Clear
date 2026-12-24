/**
 * Antigravity Client Adapter — Tier A (Native MCP Apps + Right Side Pane `aux_pane`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ConfigSafetyError } from '../scripts/lib/configFormats.mjs';
import {
  KNOWN_ANTIGRAVITY_PLUGIN_FILES,
  verifyLegacyAntigravityPluginDir,
} from '../scripts/lib/legacyOwnership.mjs';
import { installClientManagedTree } from '../scripts/lib/manifest.mjs';
import { sha256File } from '../scripts/lib/transaction.mjs';
import { CAPABILITY_TIERS, resolveVerificationStatus } from './shared.mjs';

const VERIFICATION_BY_PLATFORM = {
  darwin: 'legacy_baseline_verified',
  win32: 'legacy_baseline_verified',
  linux: 'pending_real_device',
};

function resolvePluginDir(envPaths, options = {}) {
  if (options.projectDir) {
    return path.join(path.resolve(options.projectDir), '.agents', 'plugins', 'make-it-clear');
  }
  return path.join(envPaths.homeDir, '.gemini', 'config', 'plugins', 'make-it-clear');
}

function isRecognizedAntigravityMicDir(pluginDir) {
  return verifyLegacyAntigravityPluginDir(pluginDir).recognized;
}

export const antigravityAdapter = {
  id: 'antigravity',
  aliases: ['agy'],
  displayName: 'Antigravity',
  baselineTier: 'A',
  tierInfo: CAPABILITY_TIERS.A,
  verificationByPlatform: VERIFICATION_BY_PLATFORM,
  capabilityNotes:
    'Declares com.google.antigravity/ui (aux_pane right side panel) and io.modelcontextprotocol/ui during MCP handshake.',

  detect(envPaths, options = {}) {
    const pluginDir = resolvePluginDir(envPaths, options);
    const pluginsParent = path.dirname(pluginDir);
    const agyDataDir = path.join(envPaths.homeDir, '.gemini', 'antigravity');
    const winAppDataAgy = path.join(envPaths.appDataDir, 'Antigravity');

    const detected =
      fs.existsSync(pluginsParent) ||
      fs.existsSync(agyDataDir) ||
      (envPaths.platform === 'win32' && fs.existsSync(winAppDataAgy));

    const dirExists = fs.existsSync(pluginDir);
    const micOwned = dirExists ? isRecognizedAntigravityMicDir(pluginDir) : false;

    return {
      clientId: this.id,
      displayName: this.displayName,
      detected,
      tier: this.baselineTier,
      tierLabel: this.tierInfo.label,
      verification: resolveVerificationStatus(VERIFICATION_BY_PLATFORM, envPaths.platform),
      configPath: pluginDir,
      micConfigured: dirExists,
      micOwned,
    };
  },

  install({ sourceBundleDir, envPaths, tx, existingManifest, allowUpgrade = false, options = {} }) {
    const bundleSrc = sourceBundleDir || envPaths.runtimeDir;
    const pluginDir = resolvePluginDir(envPaths, options);
    const existingClientRecord = existingManifest?.clients?.[this.id] || null;

    // Check if every managed file already exists with identical SHA-256 for clean idempotency reporting
    let allIdenticalBefore = fs.existsSync(pluginDir) && isRecognizedAntigravityMicDir(pluginDir);
    if (allIdenticalBefore) {
      for (const rel of KNOWN_ANTIGRAVITY_PLUGIN_FILES) {
        const src = path.join(bundleSrc, ...rel.split('/'));
        const dst = path.join(pluginDir, ...rel.split('/'));
        if (fs.existsSync(src)) {
          if (!fs.existsSync(dst) || sha256File(src) !== sha256File(dst)) {
            allIdenticalBefore = false;
            break;
          }
        }
      }
    }
    const existedBefore = fs.existsSync(pluginDir);

    const installed = installClientManagedTree({
      sourceDir: bundleSrc,
      targetDir: pluginDir,
      tx,
      existingClientRecord,
      allowUpgrade,
      purpose: 'antigravity-native-plugin',
    });

    const action = allIdenticalBefore ? 'unchanged' : existedBefore ? 'updated' : 'created';
    const versionJsonFile = path.join(bundleSrc, 'version.json');
    const fp = fs.existsSync(versionJsonFile)
      ? sha256File(versionJsonFile).slice(0, 24)
      : 'antigravity-mic';

    return {
      clientId: this.id,
      displayName: this.displayName,
      tier: this.baselineTier,
      installed: true,
      action,
      configPath: pluginDir,
      backupPath: null,
      clientUpdate: {
        configEntries: [
          {
            format: 'plugin-dir',
            filePath: pluginDir,
            serverKey: 'mic',
            fingerprint: fp,
          },
        ],
        managedFiles: installed.managedFiles,
        managedDirs: installed.managedDirs,
      },
      nextSteps: [
        '重启 Antigravity 以刷新插件与侧边栏 UI 资源缓存。',
        '在 Plugins Manager 中确认 "Make It Clear" 处于启用状态。',
        '对 Agent 说：「用 MIC 打开三根蓝柱的测试图」即可在右侧栏直接批注。',
      ],
    };
  },

  prepareUninstall({ envPaths, manifest, options = {} }) {
    const clientRecord = manifest?.clients?.[this.id] || null;
    const recordedDir = clientRecord?.configEntries?.[0]?.filePath;
    const pluginDir = recordedDir ? path.resolve(recordedDir) : resolvePluginDir(envPaths, options);

    let fallbackManagedFiles = null;
    let fallbackManagedDirs = null;
    const preservedUnverifiedFiles = [];

    if (!clientRecord && fs.existsSync(pluginDir)) {
      const legacyCheck = verifyLegacyAntigravityPluginDir(pluginDir);
      if (!legacyCheck.recognized) {
        throw new ConfigSafetyError(
          'FOREIGN_SAME_NAME_SERVICE',
          `Refusing to uninstall ${pluginDir}: directory was not recognized as an authentic Make It Clear plugin (${legacyCheck.reason}).`
        );
      }
      fallbackManagedFiles = {};
      for (const rel of KNOWN_ANTIGRAVITY_PLUGIN_FILES) {
        const abs = path.join(pluginDir, ...rel.split('/'));
        if (!fs.existsSync(abs) || !fs.lstatSync(abs).isFile()) continue;
        if (legacyCheck.verifiedFiles.has(rel)) {
          fallbackManagedFiles[abs] = {
            sha256: sha256File(abs),
            purpose: 'legacy-antigravity-plugin',
            updatedAt: new Date().toISOString(),
          };
        } else {
          preservedUnverifiedFiles.push({
            file: abs,
            reason: 'unverified_or_user_modified_without_manifest',
          });
        }
      }
      fallbackManagedDirs = [
        path.join(pluginDir, 'dist'),
        path.join(pluginDir, 'assets'),
        path.join(pluginDir, 'skills', 'make-it-clear'),
        path.join(pluginDir, 'skills'),
        pluginDir,
      ];
    }

    return {
      configPath: pluginDir,
      removeClientConfigFn: () => ({
        action: fs.existsSync(pluginDir) ? 'removed' : 'not_found',
        configPath: pluginDir,
      }),
      fallbackManagedFiles,
      fallbackManagedDirs,
      preservedUnverifiedFiles,
    };
  },
};
