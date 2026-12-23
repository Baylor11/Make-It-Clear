#!/usr/bin/env node
/**
 * Make It Clear (MIC) v0.6.0-beta.2 — Unified Cross-Platform Non-Recursive Safe Uninstaller
 *
 * Usage:
 *   node ./uninstall.mjs --client <antigravity|workbuddy|deepseek|claude-desktop|cursor|claude-code|gemini-cli|generic|all> [--dry-run] [--json]
 *   node ./uninstall.mjs --client all --purge-data --confirm-purge CONFIRM_PURGE_MIC_USER_DATA
 *
 * Safety Guardrails:
 * - Removes ONLY MIC-owned config entries and manifest-tracked files (never runs `rmSync(..., { recursive: true })`).
 * - Preserves user-created files in shared plugin/skill directories (e.g. `~/.workbuddy/skills/make-it-clear/`).
 * - Preserves `<MIC_HOME>/data/` (user controlled images & annotation history) by default.
 * - Purging `<MIC_HOME>/data/` requires BOTH `--purge-data` AND `--confirm-purge CONFIRM_PURGE_MIC_USER_DATA`.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  getAdapter,
  listAdapterIds,
  listAdapters,
} from './adapters/index.mjs';
import { isMainModule } from './install.mjs';
import { ConfigSafetyError } from './scripts/lib/configFormats.mjs';
import {
  CONFIRM_PURGE_MIC_DATA_TOKEN,
  loadInstallManifest,
  purgeMicUserData,
  uninstallClientFromManifest,
} from './scripts/lib/manifest.mjs';
import { resolveEnvPaths } from './scripts/lib/paths.mjs';
import { appendInstallerLog } from './scripts/lib/transaction.mjs';

export function parseUninstallArgs(argv = []) {
  const parsed = {
    client: '',
    dryRun: false,
    json: false,
    purgeData: false,
    confirmPurge: '',
    alsoRemoveBackupsAndLogs: false,
    help: false,
    platform: undefined,
    homeDir: undefined,
    micHome: undefined,
    dataDir: undefined,
    appDataDir: undefined,
    localAppDataDir: undefined,
    xdgConfigDir: undefined,
    xdgDataDir: undefined,
    dshHomeDir: undefined,
    projectDir: undefined,
    workbuddyDir: undefined,
    snippetOut: undefined,
    unknownFlags: [],
  };

  const readValue = (flag, idx) => {
    if (idx + 1 >= argv.length) {
      throw new ConfigSafetyError('INVALID_CLI_ARGS', `Missing value for flag "${flag}".`);
    }
    return argv[idx + 1];
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      parsed.dryRun = true;
    } else if (arg === '--json') {
      parsed.json = true;
    } else if (arg === '--purge-data') {
      parsed.purgeData = true;
    } else if (arg === '--confirm-purge') {
      parsed.confirmPurge = readValue(arg, i).trim();
      i += 1;
    } else if (arg.startsWith('--confirm-purge=')) {
      parsed.confirmPurge = arg.slice('--confirm-purge='.length).trim();
    } else if (arg === '--remove-backups-and-logs') {
      parsed.alsoRemoveBackupsAndLogs = true;
    } else if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--client') {
      parsed.client = readValue(arg, i).trim().toLowerCase();
      i += 1;
    } else if (arg.startsWith('--client=')) {
      parsed.client = arg.slice('--client='.length).trim().toLowerCase();
    } else if (arg === '--platform') {
      parsed.platform = readValue(arg, i).trim().toLowerCase();
      i += 1;
    } else if (arg.startsWith('--platform=')) {
      parsed.platform = arg.slice('--platform='.length).trim().toLowerCase();
    } else if (arg === '--home-dir') {
      parsed.homeDir = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--home-dir=')) {
      parsed.homeDir = path.resolve(arg.slice('--home-dir='.length));
    } else if (arg === '--mic-home') {
      parsed.micHome = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--mic-home=')) {
      parsed.micHome = path.resolve(arg.slice('--mic-home='.length));
    } else if (arg === '--data-dir') {
      parsed.dataDir = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--data-dir=')) {
      parsed.dataDir = path.resolve(arg.slice('--data-dir='.length));
    } else if (arg === '--appdata-dir') {
      parsed.appDataDir = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--appdata-dir=')) {
      parsed.appDataDir = path.resolve(arg.slice('--appdata-dir='.length));
    } else if (arg === '--localappdata-dir') {
      parsed.localAppDataDir = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--localappdata-dir=')) {
      parsed.localAppDataDir = path.resolve(arg.slice('--localappdata-dir='.length));
    } else if (arg === '--xdg-config-dir') {
      parsed.xdgConfigDir = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--xdg-config-dir=')) {
      parsed.xdgConfigDir = path.resolve(arg.slice('--xdg-config-dir='.length));
    } else if (arg === '--xdg-data-dir') {
      parsed.xdgDataDir = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--xdg-data-dir=')) {
      parsed.xdgDataDir = path.resolve(arg.slice('--xdg-data-dir='.length));
    } else if (arg === '--dsh-home') {
      parsed.dshHomeDir = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--dsh-home=')) {
      parsed.dshHomeDir = path.resolve(arg.slice('--dsh-home='.length));
    } else if (arg === '--project-dir') {
      parsed.projectDir = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--project-dir=')) {
      parsed.projectDir = path.resolve(arg.slice('--project-dir='.length));
    } else if (arg === '--workbuddy-dir') {
      parsed.workbuddyDir = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--workbuddy-dir=')) {
      parsed.workbuddyDir = path.resolve(arg.slice('--workbuddy-dir='.length));
    } else if (arg === '--snippet-out') {
      parsed.snippetOut = path.resolve(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--snippet-out=')) {
      parsed.snippetOut = path.resolve(arg.slice('--snippet-out='.length));
    } else {
      parsed.unknownFlags.push(arg);
    }
  }

  return parsed;
}

export function formatUninstallHelp() {
  return `Make It Clear (MIC) v0.6.0-beta.2 — Non-Recursive Safe Uninstaller

Usage:
  node ./uninstall.mjs --client <${listAdapterIds().join('|')}|all> [--dry-run] [--json]

Optional Explicit User Data Purge (preserved by default!):
  node ./uninstall.mjs --client all --purge-data --confirm-purge ${CONFIRM_PURGE_MIC_DATA_TOKEN}

Options:
  --client <target>              Remove Make It Clear from one client (or "all" configured clients)
  --dry-run                      Preview files & config entries to be removed without modifying disk
  --json                         Emit machine-readable JSON output
  --purge-data                   Request deletion of user controlled images & annotations in <MIC_HOME>/data/
  --confirm-purge <TOKEN>        Mandatory confirmation token (${CONFIRM_PURGE_MIC_DATA_TOKEN}) for --purge-data
  --remove-backups-and-logs      With --purge-data: also remove <MIC_HOME>/backups/ and <MIC_HOME>/logs/
  --help, -h                     Show this help message
`;
}

export function executeUninstall(rawOptions = {}) {
  if (Array.isArray(rawOptions.unknownFlags) && rawOptions.unknownFlags.length > 0) {
    throw new ConfigSafetyError(
      'UNKNOWN_CLI_FLAG',
      `Unknown option(s): ${rawOptions.unknownFlags.join(', ')}. Run "node ./uninstall.mjs --help" for usage.`
    );
  }

  const envPaths = resolveEnvPaths({
    platform: rawOptions.platform,
    homeDir: rawOptions.homeDir,
    micHome: rawOptions.micHome,
    dataDir: rawOptions.dataDir,
    appDataDir: rawOptions.appDataDir,
    localAppDataDir: rawOptions.localAppDataDir,
    xdgConfigDir: rawOptions.xdgConfigDir,
    xdgDataDir: rawOptions.xdgDataDir,
    dshHomeDir: rawOptions.dshHomeDir,
  });

  const dryRun = Boolean(rawOptions.dryRun);
  const purgeData = Boolean(rawOptions.purgeData);
  const clientArg = String(rawOptions.client || '').trim().toLowerCase();

  if (!clientArg && !purgeData) {
    throw new ConfigSafetyError(
      'CLIENT_REQUIRED',
      `Missing "--client <target>". Specify a target client (${listAdapterIds().join(', ')}) or "--client all".`
    );
  }

  // Validate purge token BEFORE uninstalling anything so an invalid purge request fails atomically
  if (purgeData && rawOptions.confirmPurge !== CONFIRM_PURGE_MIC_DATA_TOKEN) {
    throw new ConfigSafetyError(
      'PURGE_CONFIRMATION_REQUIRED',
      `Refusing to purge user data in ${envPaths.dataDir}: "--purge-data" requires "--confirm-purge ${CONFIRM_PURGE_MIC_DATA_TOKEN}".`
    );
  }

  const adapterOptions = {
    projectDir: rawOptions.projectDir,
    workbuddyDir: rawOptions.workbuddyDir,
    snippetOut: rawOptions.snippetOut,
  };

  let targetAdapters = [];
  if (clientArg === 'all') {
    targetAdapters = listAdapters().filter((a) => a.supportsLocalStdioInstall !== false);
  } else if (clientArg) {
    const adapter = getAdapter(clientArg);
    if (!adapter) {
      throw new ConfigSafetyError(
        'UNKNOWN_CLIENT',
        `Unknown client "${clientArg}". Supported targets: ${listAdapterIds().join(', ')}, all.`
      );
    }
    targetAdapters = [adapter];
  }

  const clientResults = [];
  for (const adapter of targetAdapters) {
    const currentManifest = loadInstallManifest(envPaths.manifestFile);
    if (adapter.supportsLocalStdioInstall === false) {
      clientResults.push({
        clientId: adapter.id,
        action: 'not_applicable_tier_d',
        removedFiles: [],
      });
      continue;
    }

    const prep = adapter.prepareUninstall
      ? adapter.prepareUninstall({
          envPaths,
          manifest: currentManifest,
          dryRun,
          options: adapterOptions,
        })
      : {
          configPath: null,
          removeClientConfigFn: null,
          fallbackManagedFiles: null,
          fallbackManagedDirs: null,
        };

    const res = uninstallClientFromManifest({
      envPaths,
      clientId: adapter.id,
      removeClientConfigFn: prep.removeClientConfigFn,
      fallbackManagedFiles: prep.fallbackManagedFiles,
      fallbackManagedDirs: prep.fallbackManagedDirs,
      preservedUnverifiedFiles: prep.preservedUnverifiedFiles || [],
      removeRuntimeIfNoClients: true,
      dryRun,
    });

    const configAction =
      res.configResult && typeof res.configResult === 'object' && 'action' in res.configResult
        ? res.configResult.action
        : 'none';

    clientResults.push({
      clientId: adapter.id,
      configPath: prep.configPath,
      configAction,
      removedManagedFiles: res.clientCleanup.removedFiles,
      removedManagedDirs: res.clientCleanup.removedDirs,
      preservedModifiedFiles: res.clientCleanup.preservedModifiedFiles,
      preservedUnverifiedFiles: res.clientCleanup.preservedUnverifiedFiles,
      preservedNonEmptyDirs: res.clientCleanup.preservedNonEmptyDirs,
      runtimeRemoved: Boolean(res.runtimeCleanup && res.runtimeCleanup.removedFiles.length > 0),
      remainingClients: res.remainingClients,
    });
  }

  const postManifest = loadInstallManifest(envPaths.manifestFile);
  const remainingClients = postManifest
    ? dryRun && clientArg === 'all'
      ? []
      : dryRun && clientArg
        ? Object.keys(postManifest.clients).filter((c) => c !== getAdapter(clientArg)?.id)
        : Object.keys(postManifest.clients)
    : [];

  let dataPurgeResult = null;
  if (purgeData) {
    if (remainingClients.length > 0) {
      throw new ConfigSafetyError(
        'ACTIVE_CLIENTS_REMAIN',
        `Refusing to purge ${envPaths.dataDir} while active client(s) still depend on it: ${remainingClients.join(', ')}. Uninstall all clients ("--client all") first.`
      );
    }
    dataPurgeResult = purgeMicUserData(envPaths, {
      confirmToken: rawOptions.confirmPurge,
      alsoRemoveBackupsAndLogs: Boolean(rawOptions.alsoRemoveBackupsAndLogs),
      dryRun,
    });
  }

  if (!dryRun && (!purgeData || !rawOptions.alsoRemoveBackupsAndLogs)) {
    appendInstallerLog(
      envPaths.logsDir,
      'uninstall_complete',
      {
        requestedClient: clientArg || '(data-purge-only)',
        remainingClients,
        dataPurged: Boolean(dataPurgeResult?.purged),
      },
      { dryRun, platform: envPaths.platform }
    );
  }

  return {
    ok: true,
    dryRun,
    micHome: envPaths.micHome,
    dataDir: envPaths.dataDir,
    dataPreserved: !dataPurgeResult?.purged,
    dataPurgeResult,
    remainingClients,
    clientResults,
  };
}

function formatUninstallHuman(outcome) {
  const prefix = outcome.dryRun ? '[DRY RUN 预演 · 未修改磁盘] ' : '';
  const lines = [`${prefix}Make It Clear — 安全卸载结果`];

  let touchedAny = false;
  for (const item of outcome.clientResults) {
    const removedCount = item.removedManagedFiles?.length || 0;
    const preservedModCount = item.preservedModifiedFiles?.length || 0;
    const preservedUnverifiedCount = item.preservedUnverifiedFiles?.length || 0;
    if (
      item.configAction === 'removed' ||
      removedCount > 0 ||
      preservedModCount > 0 ||
      preservedUnverifiedCount > 0 ||
      item.runtimeRemoved
    ) {
      touchedAny = true;
      lines.push(
        `  - ${item.clientId}: 配置=${item.configAction}，移除受管文件=${removedCount} 个${item.runtimeRemoved ? '，已清理共享 <MIC_HOME>/runtime/' : ''}`
      );
      if (preservedModCount > 0) {
        for (const p of item.preservedModifiedFiles) {
          lines.push(`    * 已默认保留用户修改过的受管文件: ${p.file} (${p.reason})`);
        }
      }
      if (preservedUnverifiedCount > 0) {
        for (const p of item.preservedUnverifiedFiles) {
          lines.push(`    * 已默认保留无法确认归属的文件: ${p.file} (${p.reason})`);
        }
      }
      if (Array.isArray(item.preservedNonEmptyDirs) && item.preservedNonEmptyDirs.length > 0) {
        for (const p of item.preservedNonEmptyDirs) {
          lines.push(`    * 已保护并保留非空目录（含用户自定义文件）: ${p.dir}`);
        }
      }
    }
  }

  if (!touchedAny && !outcome.dataPurgeResult) {
    lines.push('  未发现指定客户端的已安装 Make It Clear 条目。');
  }

  if (outcome.remainingClients.length > 0) {
    lines.push(`  其余仍在使用 MIC 的客户端（共享 runtime 已保留）: ${outcome.remainingClients.join(', ')}`);
  }

  if (outcome.dataPurgeResult?.purged) {
    lines.push(
      `  用户数据清除: 已按显式确认令牌清除 ${outcome.dataPurgeResult.removedFiles.length} 个会话/受控图片文件。`
    );
  } else {
    lines.push(
      `  用户数据保留: ${outcome.dataDir}（历史图片与批注已默认完整保留）`,
      `  提示: 如需彻底删除历史批注与受控图片副本，请独立执行：\n    node ./uninstall.mjs --client all --purge-data --confirm-purge ${CONFIRM_PURGE_MIC_DATA_TOKEN}`
    );
  }

  return lines.join('\n');
}

export function runUninstallCli(argv = process.argv.slice(2), io = {}) {
  const writeOut = io.stdout || ((msg) => console.log(msg));
  const writeErr = io.stderr || ((msg) => console.error(msg));

  let args;
  try {
    args = parseUninstallArgs(argv);
  } catch (err) {
    const code = err instanceof ConfigSafetyError ? err.code : 'INVALID_CLI_ARGS';
    const message = err instanceof Error ? err.message : String(err);
    if (argv.includes('--json')) {
      writeOut(JSON.stringify({ ok: false, code, error: message }, null, 2));
    } else {
      writeErr(`Error [${code}]: ${message}`);
    }
    return 1;
  }

  if (args.help) {
    writeOut(formatUninstallHelp());
    return 0;
  }

  try {
    const outcome = executeUninstall(args);
    if (args.json) {
      writeOut(JSON.stringify(outcome, null, 2));
    } else {
      writeOut(formatUninstallHuman(outcome));
    }
    return 0;
  } catch (err) {
    const code = err instanceof ConfigSafetyError ? err.code : 'UNINSTALL_ERROR';
    const message = err instanceof Error ? err.message : String(err);
    if (args.json) {
      writeOut(JSON.stringify({ ok: false, code, error: message }, null, 2));
    } else {
      writeErr(`Error [${code}]: ${message}`);
    }
    return 1;
  }
}

if (isMainModule(import.meta.url)) {
  const exitCode = runUninstallCli(process.argv.slice(2));
  process.exit(exitCode);
}
