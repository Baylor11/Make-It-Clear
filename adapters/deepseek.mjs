/**
 * DeepSeek Harness Client Adapter — Tier B (Local Stdio MCP + Browser Auto-Return).
 * Uses `cordisYaml.mjs` structural YAML parser for `$DSH_HOME/profiles/web/cordis.patch.yml`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ConfigSafetyError } from '../scripts/lib/configFormats.mjs';
import {
  CORDIS_MIC_SERVICE_ID,
  buildDesiredCordisEntry,
  inspectCordisPatchYaml,
  isMicOwnedCordisItem,
  planCordisYamlRemove,
  planCordisYamlUpsert,
  renderCordisStandaloneBlock,
} from '../scripts/lib/cordisYaml.mjs';
import { extractDataDirFromArgs, migrateLegacyMicData } from '../scripts/lib/dataMigration.mjs';
import { findManifestConfigRecord } from '../scripts/lib/manifest.mjs';
import { createConfigBackup, sha256Buffer, writeFileAtomic } from '../scripts/lib/transaction.mjs';
import { CAPABILITY_TIERS, resolveVerificationStatus } from './shared.mjs';

const VERIFICATION_BY_PLATFORM = {
  darwin: 'legacy_baseline_verified',
  win32: 'legacy_baseline_verified',
  linux: 'pending_real_device',
};

function resolvePatchFile(envPaths) {
  return path.join(envPaths.dshHomeDir, 'profiles', 'web', 'cordis.patch.yml');
}

export const deepseekAdapter = {
  id: 'deepseek',
  aliases: ['dsh', 'deepseek-harness'],
  displayName: 'DeepSeek Harness',
  baselineTier: 'B',
  tierInfo: CAPABILITY_TIERS.B,
  verificationByPlatform: VERIFICATION_BY_PLATFORM,
  capabilityNotes:
    'Registers via @deepseek-ai/dsh-mcp-client in cordis.patch.yml (toolCallTimeoutMs: 300000); opens default browser on mic_open and auto-returns structured coordinates.',

  detect(envPaths, _options = {}, manifest = null) {
    const patchFile = resolvePatchFile(envPaths);
    const detected = fs.existsSync(envPaths.dshHomeDir) || fs.existsSync(patchFile);

    let micConfigured = false;
    let micOwned = false;
    let parseError = null;

    if (fs.existsSync(patchFile)) {
      try {
        const raw = fs.readFileSync(patchFile, 'utf8');
        const info = inspectCordisPatchYaml(raw, patchFile);
        if (info.idMatches.length > 0) {
          micConfigured = true;
          const rec = findManifestConfigRecord(manifest, this.id, patchFile, CORDIS_MIC_SERVICE_ID);
          micOwned = info.idMatches.every((m) => isMicOwnedCordisItem(m.item.parsed, rec));
        }
      } catch (err) {
        parseError = err instanceof Error ? err.message : String(err);
      }
    }

    return {
      clientId: this.id,
      displayName: this.displayName,
      detected,
      tier: this.baselineTier,
      tierLabel: this.tierInfo.label,
      verification: resolveVerificationStatus(VERIFICATION_BY_PLATFORM, envPaths.platform),
      configPath: patchFile,
      micConfigured,
      micOwned,
      ...(parseError ? { parseError } : {}),
    };
  },

  install({ envPaths, tx, existingManifest, allowUpgrade = false, nodePath = process.execPath, options = {} }) {
    const patchFile = resolvePatchFile(envPaths);
    const fileExists = fs.existsSync(patchFile);
    const rawExisting = fileExists ? fs.readFileSync(patchFile, 'utf8') : '';

    const desiredEntry = buildDesiredCordisEntry({
      command: nodePath,
      serverPath: envPaths.runtimeServerPath,
      dataDir: envPaths.dataDir,
      waitOnFallback: true,
      toolCallTimeoutMs: 300000,
    });

    const manifestRec = findManifestConfigRecord(
      existingManifest,
      this.id,
      patchFile,
      CORDIS_MIC_SERVICE_ID
    );

    let legacyDataDir = null;
    if (fileExists && rawExisting.trim()) {
      try {
        const inspected = inspectCordisPatchYaml(rawExisting, patchFile);
        const ownedMatch = inspected.idMatches.find((m) =>
          isMicOwnedCordisItem(m.item.parsed, manifestRec)
        );
        if (ownedMatch) {
          legacyDataDir = extractDataDirFromArgs(ownedMatch.item.parsed?.config?.args);
        }
      } catch {
        // Let planCordisYamlUpsert raise the proper ConfigSafetyError
      }
    }

    const plan = planCordisYamlUpsert({
      rawExisting,
      fileExists,
      filePath: patchFile,
      desiredEntry,
      manifestConfigRecord: manifestRec,
      allowUpgrade,
    });

    const migration =
      legacyDataDir && (allowUpgrade || plan.action === 'updated')
        ? migrateLegacyMicData({
            oldDataDir: legacyDataDir,
            envPaths,
            tx,
            clientId: this.id,
          })
        : null;

    let backupPath = manifestRec?.lastBackupPath ?? null;
    if (plan.action !== 'unchanged') {
      const res = tx.backupAndWriteText(patchFile, plan.serialized);
      if (res.backupPath) backupPath = res.backupPath;
    }

    // Also store a clean reference snippet inside `<MIC_HOME>/config/cordis.patch.snippet.yml`
    const snippetText = renderCordisStandaloneBlock(desiredEntry);
    const snippetPath = options.snippetOut
      ? path.resolve(options.snippetOut)
      : path.join(envPaths.configDir, 'cordis.patch.snippet.yml');

    tx.backupAndWriteText(snippetPath, snippetText, { backup: false, mode: 0o600 });

    return {
      clientId: this.id,
      displayName: this.displayName,
      tier: this.baselineTier,
      installed: true,
      action: plan.action,
      configPath: patchFile,
      snippetPath,
      backupPath,
      ...(migration ? { migration } : {}),
      clientUpdate: {
        configEntries: [
          {
            format: 'cordis-yaml',
            filePath: patchFile,
            keyPath: `insert.${CORDIS_MIC_SERVICE_ID}`,
            serverKey: CORDIS_MIC_SERVICE_ID,
            fingerprint: plan.fingerprint,
            lastBackupPath: backupPath,
          },
        ],
        managedFiles: {
          [snippetPath]: {
            sha256: sha256Buffer(Buffer.from(snippetText, 'utf8')),
            purpose: 'deepseek-reference-snippet',
            updatedAt: new Date().toISOString(),
          },
        },
        managedDirs: [],
      },
      nextSteps: [
        '重启或重新加载 DeepSeek Harness。',
        '工具将自动注册为 mcp__mic__mic_open、mcp__mic__mic_get、mcp__mic__mic_clear_session。',
        '调用 mic_open 时系统默认浏览器将自动打开本地批注页，点击「提交给 Agent」零复制自动回传坐标。',
      ],
    };
  },

  prepareUninstall({ envPaths, manifest, dryRun = false }) {
    const patchFile = resolvePatchFile(envPaths);
    return {
      configPath: patchFile,
      removeClientConfigFn: () => {
        if (!fs.existsSync(patchFile)) {
          return { action: 'not_found', configPath: patchFile, backupPath: null };
        }
        const raw = fs.readFileSync(patchFile, 'utf8');
        const rec = findManifestConfigRecord(manifest, this.id, patchFile, CORDIS_MIC_SERVICE_ID);
        const plan = planCordisYamlRemove({
          rawExisting: raw,
          filePath: patchFile,
          serviceId: CORDIS_MIC_SERVICE_ID,
          manifestConfigRecord: rec,
        });

        let backupPath = null;
        if (plan.action === 'removed' && !dryRun) {
          backupPath = createConfigBackup(envPaths.backupsDir, 'deepseek-uninstall', patchFile, {
            dryRun: false,
            platform: envPaths.platform,
          });
          writeFileAtomic(patchFile, plan.serialized, fs.statSync(patchFile).mode & 0o777);
        }
        return {
          action: plan.action,
          configPath: patchFile,
          backupPath,
        };
      },
      fallbackManagedFiles: null,
      fallbackManagedDirs: null,
    };
  },
};
