/**
 * Generic Standard MCP Snippet Adapter — Tier C (Unlisted / Custom MCP Hosts).
 * Syncs permanent `<MIC_HOME>/runtime/` and writes a ready-to-paste `generic-mcp-snippet.json`
 * pointing to the permanent runtime path.
 *
 * Safety Guarantees:
 * - NEVER overwrites or deletes an existing file at `--snippet-out` unless ownership is proven
 *   via an `install-manifest.json` SHA-256 record (matching the file's unmodified digest).
 * - Matching a MIC-like JSON structure alone is NOT sufficient to overwrite or delete a user file.
 * - If an unowned existing file happens to match the generated snippet byte-for-byte, it may be
 *   reused without modification, but MIC does NOT claim ownership or deletion rights over it.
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

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

const VERIFICATION_BY_PLATFORM = {
  darwin: 'pending_real_device',
  win32: 'pending_real_device',
  linux: 'pending_real_device',
};

function resolveGenericSnippetPath(envPaths, options = {}) {
  if (options.snippetOut) {
    return path.resolve(options.snippetOut);
  }
  return path.join(envPaths.configDir, 'generic-mcp-snippet.json');
}

/**
 * Classifies an existing file when no valid `install-manifest.json` record exists.
 * Always returns `owned: false`; the `reason` explains why the file is preserved.
 */
function classifyUnverifiedExistingFile(snippetPath, currentSha) {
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
    return {
      exists: true,
      owned: false,
      modified: false,
      sha256: currentSha,
      reason: 'unverified_mic_like_file_without_manifest',
    };
  } catch {
    return { exists: true, owned: false, modified: false, sha256: currentSha, reason: 'unparseable_or_non_mic_file' };
  }
}

/**
 * Verifies whether an existing file at `snippetPath` is owned by MIC's generic snippet adapter.
 * Ownership for overwrite/deletion strictly requires a valid 64-hex SHA-256 record in
 * `install-manifest.json`. Without a manifest record, existing files are NEVER considered
 * MIC-owned (even if their JSON structure looks like a MIC configuration).
 */
function inspectGenericSnippetOwnership(snippetPath, manifestFileRecord = null) {
  if (!fs.existsSync(snippetPath)) {
    return { exists: false, owned: true, modified: false, reason: 'not_present' };
  }
  if (!fs.lstatSync(snippetPath).isFile()) {
    return { exists: true, owned: false, modified: false, reason: 'not_a_regular_file' };
  }

  const currentSha = sha256File(snippetPath);
  if (
    manifestFileRecord &&
    typeof manifestFileRecord.sha256 === 'string' &&
    SHA256_HEX_REGEX.test(manifestFileRecord.sha256)
  ) {
    if (currentSha.toLowerCase() === manifestFileRecord.sha256.toLowerCase()) {
      return { exists: true, owned: true, modified: false, sha256: currentSha, reason: 'manifest_sha256_match' };
    }
    return { exists: true, owned: true, modified: true, sha256: currentSha, reason: 'manifest_recorded_but_user_modified' };
  }

  return classifyUnverifiedExistingFile(snippetPath, currentSha);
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
    const clientRecord = manifest?.clients?.[this.id] || null;
    const recordedPath = clientRecord?.configEntries?.[0]?.filePath
      ? path.resolve(clientRecord.configEntries[0].filePath)
      : null;
    const snippetPath = options.snippetOut
      ? path.resolve(options.snippetOut)
      : recordedPath || path.resolve(resolveGenericSnippetPath(envPaths, options));

    const pathExists = fs.existsSync(snippetPath);
    const exists = pathExists && fs.lstatSync(snippetPath).isFile();
    const fileRec = clientRecord?.managedFiles?.[snippetPath] || null;
    const ownership = pathExists ? inspectGenericSnippetOwnership(snippetPath, fileRec) : null;
    const micOwned = Boolean(exists && ownership?.owned);
    const reusedRecordedUnowned = Boolean(
      exists &&
        recordedPath === snippetPath &&
        clientRecord?.configEntries?.[0]?.ownedFile === false &&
        ownership?.reason === 'unverified_mic_like_file_without_manifest'
    );
    const snippetGenerated = Boolean(exists && (micOwned || reusedRecordedUnowned));
    const runtimeInstalled = fs.existsSync(envPaths.runtimeServerPath);

    return {
      clientId: this.id,
      displayName: this.displayName,
      detected: true,
      alwaysAvailable: true,
      tier: this.baselineTier,
      tierLabel: this.tierInfo.label,
      verification: resolveVerificationStatus(VERIFICATION_BY_PLATFORM, envPaths.platform),
      configPath: snippetPath,
      // Generic adapter only outputs a snippet for manual merge — it NEVER configures a host automatically.
      micConfigured: false,
      clientConfigured: false,
      manualMergeRequired: true,
      snippetExists: exists,
      snippetGenerated,
      runtimeInstalled,
      micOwned,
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
    const snippetPath = path.resolve(resolveGenericSnippetPath(envPaths, options));
    const entry = buildStandardStdioEntry(envPaths, { nodePath, waitOnFallback: true });
    const snippetObj = {
      mcpServers: {
        [MIC_SERVER_KEY]: entry,
      },
    };
    const serialized = `${JSON.stringify(snippetObj, null, 2)}\n`;
    const serializedBuf = Buffer.from(serialized, 'utf8');
    const existingClientRecord = existingManifest?.clients?.[this.id] || null;
    const prevFileRecord = existingClientRecord?.managedFiles?.[snippetPath] || null;

    const existed = fs.existsSync(snippetPath);
    const isRegularFile = existed && fs.lstatSync(snippetPath).isFile();
    const existedSame = isRegularFile && Buffer.compare(fs.readFileSync(snippetPath), serializedBuf) === 0;
    const ownership = inspectGenericSnippetOwnership(snippetPath, prevFileRecord);

    let backupPath = null;
    if (existed && !existedSame) {
      if (!ownership.owned) {
        throw new ConfigSafetyError(
          'FOREIGN_SAME_NAME_SERVICE',
          `Refusing to overwrite existing file at ${snippetPath} (${ownership.reason}): no verified Make It Clear installation manifest record owns this file. Original file preserved unchanged; please specify a different "--snippet-out" path.`
        );
      }
      if (ownership.modified && !allowUpgrade) {
        throw new ConfigSafetyError(
          'UPGRADE_REQUIRED',
          `Existing Make It Clear snippet at ${snippetPath} was modified by the user. Choose a different "--snippet-out" path or re-run with "--upgrade" (creates a backup first).`
        );
      }
    }

    const existedBefore = existed || Boolean(existingClientRecord);

    if (!existedSame) {
      const writeRes = tx.backupAndWriteText(snippetPath, serialized, {
        backup: existed,
        mode: 0o600,
      });
      backupPath = writeRes.backupPath || null;
    }

    const reusedExistingUnownedFile = existed && existedSame && !ownership.owned;
    const claimOwnership = !existed || !existedSame || ownership.owned;
    const nextManagedFiles = claimOwnership
      ? {
          [snippetPath]: {
            sha256: sha256Buffer(serializedBuf),
            purpose: 'generic-mcp-snippet',
            updatedAt: new Date().toISOString(),
          },
        }
      : Object.fromEntries(
          Object.entries(existingClientRecord?.managedFiles || {}).filter(([p]) => path.resolve(p) !== snippetPath)
        );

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
      reusedExistingUnownedFile,
      preservedOwnershipReason: reusedExistingUnownedFile ? ownership.reason : null,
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
            ownedFile: claimOwnership,
            lastBackupPath: backupPath,
          },
        ],
        managedFiles: nextManagedFiles,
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
    const snippetPath = path.resolve(
      options.snippetOut
        ? options.snippetOut
        : clientRecord?.configEntries?.[0]?.filePath || resolveGenericSnippetPath(envPaths, options)
    );
    const prevFileRecord = clientRecord?.managedFiles?.[snippetPath] || null;

    let fallbackManagedFiles = {};
    const preservedUnverifiedFiles = [];
    let removeAction = 'not_found';

    if (fs.existsSync(snippetPath)) {
      const ownership = inspectGenericSnippetOwnership(snippetPath, prevFileRecord);
      if (!ownership.owned) {
        // Never delete files without verified manifest ownership (even if JSON looks like MIC)
        fallbackManagedFiles = {};
        removeAction = 'preserved_unverified';
        preservedUnverifiedFiles.push({
          file: snippetPath,
          reason: ownership.reason || 'unverified_ownership_without_manifest',
        });
      } else if (ownership.modified) {
        removeAction = 'preserved_modified';
      } else {
        removeAction = 'removed';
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
