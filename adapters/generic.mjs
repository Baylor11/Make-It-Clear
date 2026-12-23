/**
 * Generic Standard MCP Snippet Adapter — Tier C (Unlisted / Custom MCP Hosts).
 * Syncs permanent `<MIC_HOME>/runtime/` and writes a ready-to-paste `generic-mcp-snippet.json`
 * pointing to the permanent runtime path.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fingerprintMcpEntry } from '../scripts/lib/configFormats.mjs';
import { sha256Buffer } from '../scripts/lib/transaction.mjs';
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
    const inManifest = Boolean(manifest?.clients?.[this.id]);

    return {
      clientId: this.id,
      displayName: this.displayName,
      detected: true,
      alwaysAvailable: true,
      tier: this.baselineTier,
      tierLabel: this.tierInfo.label,
      verification: resolveVerificationStatus(VERIFICATION_BY_PLATFORM, envPaths.platform),
      configPath: snippetPath,
      micConfigured: exists || inManifest,
      micOwned: exists || inManifest,
    };
  },

  install({
    envPaths,
    tx,
    existingManifest,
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
    const existedSame =
      fs.existsSync(snippetPath) && fs.readFileSync(snippetPath, 'utf8') === serialized;
    const existedBefore = fs.existsSync(snippetPath) || Boolean(existingManifest?.clients?.[this.id]);

    if (!existedSame) {
      tx.backupAndWriteText(snippetPath, serialized, { backup: false, mode: 0o600 });
    }

    const action = existedSame ? 'unchanged' : existedBefore ? 'updated' : 'created';
    const fp = fingerprintMcpEntry(entry);

    return {
      clientId: this.id,
      displayName: this.displayName,
      tier: this.baselineTier,
      installed: true,
      action,
      configPath: snippetPath,
      snippetPath,
      snippet: snippetObj,
      backupPath: null,
      clientUpdate: {
        configEntries: [
          {
            format: 'json-snippet',
            filePath: snippetPath,
            serverKey: MIC_SERVER_KEY,
            fingerprint: fp,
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

    const fallbackManagedFiles =
      !clientRecord && fs.existsSync(snippetPath)
        ? {
            [snippetPath]: {
              sha256: '',
              purpose: 'generic-mcp-snippet',
              updatedAt: new Date().toISOString(),
            },
          }
        : null;

    return {
      configPath: snippetPath,
      removeClientConfigFn: () => ({
        action: fs.existsSync(snippetPath) ? 'removed' : 'not_found',
        configPath: snippetPath,
      }),
      fallbackManagedFiles,
      fallbackManagedDirs: null,
    };
  },
};
