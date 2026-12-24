/**
 * WorkBuddy Client Adapter — Tier B (Local Stdio MCP + Skill + Browser Auto-Return).
 * Supports both `~/.workbuddy` (CN) and `~/.workbuddy-ai` (International), non-recursively
 * managing ONLY `skills/make-it-clear/SKILL.md` so user custom files in that folder stay safe.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isMicOwnedJsonEntry, parseStrictMcpJson } from '../scripts/lib/configFormats.mjs';
import { extractDataDirFromArgs, migrateLegacyMicData } from '../scripts/lib/dataMigration.mjs';
import { verifyManagedFileOwnership } from '../scripts/lib/legacyOwnership.mjs';
import { findManifestConfigRecord, installClientManagedFile } from '../scripts/lib/manifest.mjs';
import { sha256File } from '../scripts/lib/transaction.mjs';
import {
  CAPABILITY_TIERS,
  MIC_SERVER_KEY,
  applyJsonMcpInstall,
  applyJsonMcpUninstall,
  inspectJsonMcpConfigStatus,
  resolveVerificationStatus,
} from './shared.mjs';

const VERIFICATION_BY_PLATFORM = {
  darwin: 'legacy_baseline_verified',
  win32: 'legacy_baseline_verified',
  linux: 'pending_real_device',
};

function resolveWorkBuddyHome(envPaths, options = {}) {
  if (options.workbuddyDir) {
    return path.resolve(options.workbuddyDir);
  }
  const wbCn = path.join(envPaths.homeDir, '.workbuddy');
  const wbIntl = path.join(envPaths.homeDir, '.workbuddy-ai');
  if (fs.existsSync(wbCn)) return wbCn;
  if (fs.existsSync(wbIntl)) return wbIntl;
  return wbCn;
}

function detectLegacyWorkBuddyDataDir(mcpJsonPath, existingManifest, clientId) {
  if (!fs.existsSync(mcpJsonPath)) return null;
  try {
    const parsed = parseStrictMcpJson(fs.readFileSync(mcpJsonPath, 'utf8'), mcpJsonPath);
    const existingEntry = parsed?.mcpServers?.[MIC_SERVER_KEY];
    const rec = findManifestConfigRecord(existingManifest, clientId, mcpJsonPath, MIC_SERVER_KEY);
    if (!existingEntry || !isMicOwnedJsonEntry(existingEntry, rec)) return null;
    return extractDataDirFromArgs(existingEntry.args);
  } catch {
    return null;
  }
}

export const workbuddyAdapter = {
  id: 'workbuddy',
  aliases: ['workbuddy-ai', 'wb'],
  displayName: 'WorkBuddy',
  baselineTier: 'B',
  tierInfo: CAPABILITY_TIERS.B,
  verificationByPlatform: VERIFICATION_BY_PLATFORM,
  capabilityNotes:
    'Merges stdio server into ~/.workbuddy/mcp.json (or ~/.workbuddy-ai/mcp.json) and installs skills/make-it-clear/SKILL.md; auto-upgrades to Tier A if future WorkBuddy declares io.modelcontextprotocol/ui.',

  detect(envPaths, options = {}, manifest = null) {
    const wbCn = path.join(envPaths.homeDir, '.workbuddy');
    const wbIntl = path.join(envPaths.homeDir, '.workbuddy-ai');
    const wbDir = resolveWorkBuddyHome(envPaths, options);
    const mcpJson = path.join(wbDir, 'mcp.json');
    const skillFile = path.join(wbDir, 'skills', 'make-it-clear', 'SKILL.md');

    const detected = fs.existsSync(wbCn) || fs.existsSync(wbIntl);
    const status = inspectJsonMcpConfigStatus(mcpJson, manifest, this.id, MIC_SERVER_KEY);

    return {
      clientId: this.id,
      displayName: this.displayName,
      detected,
      tier: this.baselineTier,
      tierLabel: this.tierInfo.label,
      verification: resolveVerificationStatus(VERIFICATION_BY_PLATFORM, envPaths.platform),
      configPath: mcpJson,
      skillPath: skillFile,
      micConfigured: status.micConfigured,
      micOwned: status.micOwned,
      ...(status.parseError ? { parseError: status.parseError } : {}),
    };
  },

  install({
    sourceBundleDir,
    envPaths,
    tx,
    existingManifest,
    allowUpgrade = false,
    nodePath = process.execPath,
    options = {},
  }) {
    const bundleSrc = sourceBundleDir || envPaths.runtimeDir;
    const wbDir = resolveWorkBuddyHome(envPaths, options);
    const mcpJson = path.join(wbDir, 'mcp.json');
    const skillFile = path.join(wbDir, 'skills', 'make-it-clear', 'SKILL.md');
    const runtimeSkillSrc = path.join(bundleSrc, 'skills', 'make-it-clear', 'SKILL.md');
    const existingClientRecord = existingManifest?.clients?.[this.id] || null;

    const legacyDataDir = detectLegacyWorkBuddyDataDir(mcpJson, existingManifest, this.id);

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

    const migration =
      legacyDataDir && (allowUpgrade || jsonRes.action === 'updated')
        ? migrateLegacyMicData({
            oldDataDir: legacyDataDir,
            envPaths,
            tx,
            clientId: this.id,
          })
        : null;

    const skillExistedSame =
      fs.existsSync(skillFile) &&
      fs.existsSync(runtimeSkillSrc) &&
      sha256File(skillFile) === sha256File(runtimeSkillSrc);

    const skillInstall = installClientManagedFile({
      srcPath: runtimeSkillSrc,
      destPath: skillFile,
      tx,
      existingClientRecord,
      allowUpgrade,
      purpose: 'workbuddy-skill',
      managedRootBoundary: path.join(wbDir, 'skills'),
      relPath: 'skills/make-it-clear/SKILL.md',
    });

    const action =
      jsonRes.action === 'unchanged' && skillExistedSame
        ? 'unchanged'
        : jsonRes.action === 'created'
          ? 'created'
          : 'updated';

    return {
      clientId: this.id,
      displayName: this.displayName,
      tier: this.baselineTier,
      installed: true,
      action,
      configPath: mcpJson,
      skillPath: skillFile,
      backupPath: jsonRes.backupPath,
      ...(migration ? { migration } : {}),
      clientUpdate: {
        configEntries: [jsonRes.configEntryRecord],
        managedFiles: {
          [skillInstall.absDest]: skillInstall.record,
        },
        managedDirs: skillInstall.managedDirs,
      },
      nextSteps: [
        envPaths.platform === 'win32'
          ? '完全退出 WorkBuddy（右键右下角托盘图标 -> 退出）后重新打开。'
          : '完全退出 WorkBuddy（Cmd+Q）后重新打开。',
        '若连接器 / MCP 设置提示确认，请对 make-it-clear 点击「信任 / Trust」。',
      ],
    };
  },

  prepareUninstall({ envPaths, manifest, dryRun = false, options = {} }) {
    const clientRecord = manifest?.clients?.[this.id] || null;
    const candidateDirs = options.workbuddyDir
      ? [path.resolve(options.workbuddyDir)]
      : [
          path.join(envPaths.homeDir, '.workbuddy'),
          path.join(envPaths.homeDir, '.workbuddy-ai'),
        ];

    // If manifest recorded an exact mcp.json path, ensure its parent is included
    const recordedJson = clientRecord?.configEntries?.[0]?.filePath;
    if (recordedJson) {
      const parent = path.dirname(path.resolve(recordedJson));
      if (!candidateDirs.includes(parent)) candidateDirs.unshift(parent);
    }

    let fallbackManagedFiles = null;
    let fallbackManagedDirs = null;
    const preservedUnverifiedFiles = [];
    const runtimeSkillRef = path.join(envPaths.runtimeDir, 'skills', 'make-it-clear', 'SKILL.md');

    if (!clientRecord) {
      fallbackManagedFiles = {};
      fallbackManagedDirs = [];
      for (const wbDir of candidateDirs) {
        const skillFile = path.join(wbDir, 'skills', 'make-it-clear', 'SKILL.md');
        if (!fs.existsSync(skillFile) || !fs.lstatSync(skillFile).isFile()) continue;

        const ownership = verifyManagedFileOwnership(skillFile, {
          expectedSrcPath: fs.existsSync(runtimeSkillRef) ? runtimeSkillRef : null,
          relPath: 'skills/make-it-clear/SKILL.md',
        });

        if (ownership.owned && !ownership.modified) {
          fallbackManagedFiles[skillFile] = {
            sha256: ownership.sha256 || sha256File(skillFile),
            purpose: 'legacy-workbuddy-skill',
            updatedAt: new Date().toISOString(),
          };
          fallbackManagedDirs.push(
            path.join(wbDir, 'skills', 'make-it-clear'),
            path.join(wbDir, 'skills')
          );
        } else {
          preservedUnverifiedFiles.push({
            file: skillFile,
            reason: 'unverified_ownership_without_manifest',
          });
        }
      }
    }

    return {
      configPath: path.join(candidateDirs[0], 'mcp.json'),
      removeClientConfigFn: () => {
        const results = [];
        for (const wbDir of candidateDirs) {
          const mcpJson = path.join(wbDir, 'mcp.json');
          if (fs.existsSync(mcpJson)) {
            results.push(
              applyJsonMcpUninstall({
                clientId: this.id,
                mcpJsonPath: mcpJson,
                envPaths,
                manifest,
                dryRun,
                serverKey: MIC_SERVER_KEY,
              })
            );
          }
        }
        const removed = results.find((r) => r.action === 'removed');
        return removed || results[0] || { action: 'not_found', configPath: path.join(candidateDirs[0], 'mcp.json') };
      },
      fallbackManagedFiles,
      fallbackManagedDirs,
      preservedUnverifiedFiles,
    };
  },
};
