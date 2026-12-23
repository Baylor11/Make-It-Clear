/**
 * Generic Standard MCP Snippet Adapter — Tier C (Unlisted / Custom MCP Hosts).
 * Syncs permanent `<MIC_HOME>/runtime/` and writes a ready-to-paste `generic-mcp-snippet.json`
 * pointing to the permanent runtime path.
 *
 * Safety Guarantees:
 * - NEVER overwrites or deletes an existing file at `--snippet-out` unless ownership is proven
 *   via `install-manifest.json` SHA-256 or strict single-server MIC snippet structure.
 * - NEVER uses an empty SHA-256 fingerprint as a deletion basis.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ConfigSafetyError,
  fingerprintMcpEntry,
  isMicOwnedJsonEntry,
  isPlainObject,
  parseStrictMcpJson,
} from '../scripts/lib/configFormats.mjs';
import { sha256Buffer, sha256File } from '../scripts/lib/transaction.mjs';
import {
  CAPABILITY_TIERS,
  MIC_SERVER_KEY,
  buildStandardStdioEntry,
  resolveVerificationStatus,
} from './shared.mjs';

const VERIFICATION_BY_PLATFORM = {
  darwin: 'verified',
  win32: 'verified',
  linux: 'pending_real_device',
};

function resolveGenericSnippetPath(envPaths, options = {}) {
  if (options.snippetOut) {
    return path.resolve(options.snippetOut);
  }
  return path.join(envPaths.configDir, 'generic-mcp-snippet.json');
}

/**
 * Verifies whether an existing file at `snippetPath` is owned by MIC's generic snippet adapter.
 * Without a manifest record, requires strict JSON containing ONLY `mcpServers['make-it-clear']`
 * whose entry matches MIC's deterministic runtime signature.
 */
function inspectGenericSnippetOwnership(snippetPath, manifestFileRecord = null) {
  if (!fs.existsSync(snippetPath)) {
    return { exists: false, owned: true, modified: false, reason: 'not_present' };
  }
  if (!fs.lstatSync(snippetPath).isFile()) {
    return { exists: true, owned: false, modified: false, reason: 'not_a_regular_file' };
  }

  const currentSha = sha256File(snippetPath);
  if (manifestFileRecord && typeof manifestFileRecord.sha256 === 'string' && manifestFileRecord.sha256.length === 64) {
    if (currentSha === manifestFileRecord.sha256.toLowerCase()) {
      return { exists: true, owned: true, modified: false, sha256: currentSha, reason: 'manifest_sha256_match' };
    }
    return { exists: true, owned: true, modified: true, sha256: currentSha, reason: 'manifest_recorded_but_user_modified' };
  }

  // No manifest: strictly require a single-server MIC snippet with no foreign servers or extra keys
  try {
    const raw = fs.readFileSync(snippetPath, 'utf8');
    const parsed = parseStrictMcpJson(raw, snippetPath);
    const topKeys = Object.keys(parsed);
    if (topKeys.length !== 1 || topKeys[0] !== 'mcpServers' || !isPlainObject(parsed.mcpServers)) {
      return { exists: true, owned: false, modified: false, sha256: currentSha, reason: 'foreign_json_structure' };
    }
    const serverKeys = Object.keys(parsed.mcpServers);
    if (serverKeys.length !== 1 || serverKeys[0] !== MIC_SERVER_KEY) {
      return { exists: true, owned: false, modified: false, sha256: currentSha, reason: 'contains_other_servers' };
    }
    if (!isMicOwnedJsonEntry(parsed.mcpServers[MIC_SERVER_KEY], null)) {
      return { exists: true, owned: false, modified: false, sha256: currentSha, reason: 'foreign_make_it_clear_entry' };
    }
    return { exists: true, owned: true, modified: false, sha256: currentSha, reason: 'verified_mic_snippet_structure' };
  } catch {
    return { exists: true, owned: false, modified: false, sha256: currentSha, reason: 'unparseable_or_non_mic_file' };
  }
}

export const genericAdapter = {
  id: 'generic',
  aliases: ['standard-mcp', 'custom'],
  displayName: 'Generic Standard MCP Host',
  baselineTier: 'C',
  dynamicTierUpgrade: 'A/B',
  tierInfo: CAPABILITY_TIERS.C,
  verificationByPlatform: VERIFICATION_BY_PLATFORM,
  capabilityNotes:
    'Installs permanent <MIC_HOME>/runtime/ and outputs standard stdio mcpServers JSON; runtime negotiates Tier A (MCP Apps) or Tier B (browser auto-return) automatically via MCP handshake.',

  detect(envPaths, options = {}, manifest = null) {
    const snippetPath = resolveGenericSnippetPath(envPaths, options);
    const exists = fs.existsSync(snippetPath);
    const clientRecord = manifest?.clients?.[this.id] || null;
    const fileRec = clientRecord?.managedFiles?.[path.resolve(snippetPath)] || null;
    const ownership = exists ? inspectGenericSnippetOwnership(snippetPath, fileRec) : null;

    return {
      clientId: this.id,
      displayName: this.displayName,
      detected: true,
      alwaysAvailable: true,
      tier: this.baselineTier,
      tierLabel: this.tierInfo.label,
      verification: resolveVerificationStatus(VERIFICATION_BY_PLATFORM, envPaths.platform),
      configPath: snippetPath,
      micConfigured: exists || Boolean(clientRecord),
      micOwned: exists ? Boolean(ownership?.owned) : Boolean(clientRecord),
    };
  },

  install({
    envPaths,
    tx,
    existingManifest,
    allowUpgrade = false,
    nodePath = process.execPath,
    options = {},
  }) {
    const snippetPath = resolveGenericSnippetPath(envPaths, options);
    const entry = buildStandardStdioEntry(envPaths, { nodePath, waitOnFallback: true });
    const snippetObj = {
      mcpServers: {
        [MIC_SERVER_KEY]: entry,
      },
    };
    const serialized = `${JSON.stringify(snippetObj, null, 2)}\n`;
    const existingClientRecord = existingManifest?.clients?.[this.id] || null;
    const prevFileRecord = existingClientRecord?.managedFiles?.[path.resolve(snippetPath)] || null;

    const existedSame =
      fs.existsSync(snippetPath) &&
      fs.lstatSync(snippetPath).isFile() &&
      fs.readFileSync(snippetPath, 'utf8') === serialized;

    let backupPath = null;
    if (fs.existsSync(snippetPath) && !existedSame) {
      const ownership = inspectGenericSnippetOwnership(snippetPath, prevFileRecord);
      if (!ownership.owned) {
        throw new ConfigSafetyError(
          'FOREIGN_SAME_NAME_SERVICE',
          `Refusing to overwrite existing file at ${snippetPath} (${ownership.reason}): file was not created by Make It Clear. Please specify a different "--snippet-out" path.`
        );
      }
      if (ownership.modified && !allowUpgrade) {
        throw new ConfigSafetyError(
          'UPGRADE_REQUIRED',
          `Existing Make It Clear snippet at ${snippetPath} was modified by the user. Choose a different "--snippet-out" path or re-run with "--upgrade" (creates a backup first).`
        );
      }
    }

    const existedBefore = fs.existsSync(snippetPath) || Boolean(existingClientRecord);

    if (!existedSame) {
      const writeRes = tx.backupAndWriteText(snippetPath, serialized, {
        backup: fs.existsSync(snippetPath),
        mode: 0o600,
      });
      backupPath = writeRes.backupPath || null;
    }

    const action = existedSame ? 'unchanged' : existedBefore ? 'updated' : 'created';
    const fp = fingerprintMcpEntry(entry);

    return {
      clientId: this.id,
      displayName: this.displayName,
      tier: this.baselineTier,
      installed: false,
      installStatus: 'snippet_generated',
      runtimeInstalled: true,
      clientConfigured: false,
      manualMergeRequired: true,
      action,
      configPath: snippetPath,
      snippetPath,
      snippet: snippetObj,
      backupPath,
      clientUpdate: {
        configEntries: [
          {
            format: 'json-snippet',
            filePath: snippetPath,
            serverKey: MIC_SERVER_KEY,
            fingerprint: fp,
            lastBackupPath: backupPath,
          },
        ],
        managedFiles: {
          [snippetPath]: {
            sha256: sha256Buffer(Buffer.from(serialized, 'utf8')),
            purpose: 'generic-mcp-snippet',
            updatedAt: new Date().toISOString(),
          },
        },
        managedDirs: [],
      },
      nextSteps: [
        `将 ${snippetPath} 中的 mcpServers.make-it-clear 配置合并到你的 MCP 客户端配置文件。`,
        '若你的客户端支持工具超时（tool timeout）配置，建议设为 >= 300000 ms（5 分钟）以配合浏览器批注回传模式。',
        '运行时将根据客户端 MCP initialize 握手协议真实能力自动选择内嵌 UI（A级）或本地浏览器自动回传（B级）。',
      ],
    };
  },

  prepareUninstall({ envPaths, manifest, options = {} }) {
    const clientRecord = manifest?.clients?.[this.id] || null;
    const snippetPath =
      clientRecord?.configEntries?.[0]?.filePath || resolveGenericSnippetPath(envPaths, options);

    let fallbackManagedFiles = null;
    const preservedUnverifiedFiles = [];
    let removeAction = fs.existsSync(snippetPath) ? 'removed' : 'not_found';

    if (!clientRecord && fs.existsSync(snippetPath)) {
      const ownership = inspectGenericSnippetOwnership(snippetPath, null);
      if (ownership.owned && !ownership.modified && ownership.sha256) {
        fallbackManagedFiles = {
          [snippetPath]: {
            sha256: ownership.sha256,
            purpose: 'generic-mcp-snippet',
            updatedAt: new Date().toISOString(),
          },
        };
      } else {
        // Never delete unverified/foreign files or use an empty fingerprint!
        fallbackManagedFiles = {};
        removeAction = 'preserved_unverified';
        preservedUnverifiedFiles.push({
          file: snippetPath,
          reason: ownership.reason || 'unverified_ownership_without_manifest',
        });
      }
    }

    return {
      configPath: snippetPath,
      removeClientConfigFn: () => ({
        action: removeAction,
        configPath: snippetPath,
      }),
      fallbackManagedFiles,
      fallbackManagedDirs: null,
      preservedUnverifiedFiles,
    };
  },
};
