#!/usr/bin/env node
/**
 * Make It Clear (MIC) v0.6.0-beta.4 — Unified Cross-Platform Safe Installer
 *
 * Usage:
 *   node ./install.mjs --detect [--json]
 *   node ./install.mjs --client <antigravity|workbuddy|deepseek|claude-desktop|cursor|claude-code|gemini-cli|generic|chatgpt-desktop> [--dry-run] [--upgrade] [--json]
 *
 * Safety Guardrails:
 * - NEVER installs to all detected clients automatically; a single explicit `--client <name>` is mandatory.
 * - Syncs self-contained runtime into permanent `<MIC_HOME>/runtime/` so deleting the downloaded ZIP
 *   or temporary git clone folder never breaks installed clients.
 * - Creates mode-0600 backups before modifying client configs and rolls back automatically on any mid-install error.
 * - Refuses to overwrite foreign same-name services or malformed JSON/YAML files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectAllClients,
  getAdapter,
  listAdapterIds,
  listAdapters,
} from './adapters/index.mjs';
import { ConfigSafetyError } from './scripts/lib/configFormats.mjs';
import {
  buildUpdatedManifest,
  loadInstallManifest,
  saveInstallManifest,
  syncRuntimeToMicHome,
} from './scripts/lib/manifest.mjs';
import { resolveEnvPaths } from './scripts/lib/paths.mjs';
import {
  InstallTransaction,
  appendInstallerLog,
} from './scripts/lib/transaction.mjs';

const PACKAGE_ROOT = path.dirname(fileURLToPath(import.meta.url));

export function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    const invoked = fs.realpathSync.native(path.resolve(process.argv[1]));
    const self = fs.realpathSync.native(fileURLToPath(metaUrl));
    return path.relative(invoked, self) === '';
  } catch {
    return false;
  }
}

export function parseInstallArgs(argv = []) {
  const parsed = {
    detect: false,
    json: false,
    dryRun: false,
    upgrade: false,
    apply: false,
    help: false,
    version: false,
    clientsRequested: [],
    packageRoot: PACKAGE_ROOT,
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
    nodePath: undefined,
    faultAfterOps: null,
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
    if (arg === '--detect') {
      parsed.detect = true;
    } else if (arg === '--json') {
      parsed.json = true;
    } else if (arg === '--dry-run') {
      parsed.dryRun = true;
    } else if (arg === '--upgrade' || arg === '--force') {
      parsed.upgrade = true;
    } else if (arg === '--apply') {
      parsed.apply = true;
    } else if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--version' || arg === '-v') {
      parsed.version = true;
    } else if (arg === '--client') {
      parsed.clientsRequested.push(readValue(arg, i).trim());
      i += 1;
    } else if (arg.startsWith('--client=')) {
      parsed.clientsRequested.push(arg.slice('--client='.length).trim());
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
    } else if (arg === '--node-path') {
      parsed.nodePath = readValue(arg, i).trim();
      i += 1;
    } else if (arg.startsWith('--node-path=')) {
      parsed.nodePath = arg.slice('--node-path='.length).trim();
    } else if (arg === '--fault-after-ops') {
      parsed.faultAfterOps = Number(readValue(arg, i));
      i += 1;
    } else if (arg.startsWith('--fault-after-ops=')) {
      parsed.faultAfterOps = Number(arg.slice('--fault-after-ops='.length));
    } else {
      parsed.unknownFlags.push(arg);
    }
  }

  return parsed;
}

export function formatInstallHelp() {
  const rows = listAdapters()
    .map((a) => `  ${a.id.padEnd(16)} [${a.baselineTier}级] ${a.displayName}`)
    .join('\n');

  return `Make It Clear (MIC) v0.6.0-beta.4 — Unified Safe Installer

Usage:
  node ./install.mjs --detect [--json]
  node ./install.mjs --client <target> [--dry-run] [--upgrade] [--json]

Safety Policy:
  Batch auto-install across all detected clients is disabled by design.
  Always specify the single target client you want to configure via --client <target>.

Supported --client targets:
${rows}

Options:
  --detect            Scan environment, stable <MIC_HOME>, and client capability tiers
  --client <target>   Install Make It Clear for ONE specific AI client
  --dry-run           Validate configs and preview planned operations without writing to disk
  --upgrade           Update an existing older Make It Clear installation in-place
  --json              Emit machine-readable JSON output
  --mic-home <dir>    Override stable MakeItClear installation home directory
  --data-dir <dir>    Override user controlled image & annotation data directory
  --project-dir <dir> For Antigravity: install into <dir>/.agents/plugins/make-it-clear
  --help, -h          Show this help message
`;
}

function assertNode20Plus() {
  const major = parseInt(process.versions.node.split('.')[0], 10);
  if (!Number.isFinite(major) || major < 20) {
    throw new ConfigSafetyError(
      'NODE_VERSION_UNSUPPORTED',
      `Make It Clear requires Node.js >= 20.0.0, but detected ${process.version} (${process.execPath}). Please install Node.js 20 LTS or newer.`
    );
  }
}

/**
 * Executes detection or single-client installation programmatically.
 */
export function executeInstall(rawOptions = {}) {
  assertNode20Plus();

  if (Array.isArray(rawOptions.unknownFlags) && rawOptions.unknownFlags.length > 0) {
    throw new ConfigSafetyError(
      'UNKNOWN_CLI_FLAG',
      `Unknown option(s): ${rawOptions.unknownFlags.join(', ')}. Run "node ./install.mjs --help" for usage.`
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

  const adapterOptions = {
    projectDir: rawOptions.projectDir,
    workbuddyDir: rawOptions.workbuddyDir,
    snippetOut: rawOptions.snippetOut,
    nodePath: rawOptions.nodePath || process.execPath,
  };

  if (rawOptions.detect) {
    return {
      mode: 'detect',
      ok: true,
      report: detectAllClients(envPaths, adapterOptions),
    };
  }

  const clientsRequested = Array.isArray(rawOptions.clientsRequested)
    ? rawOptions.clientsRequested.filter(Boolean)
    : rawOptions.client
      ? [String(rawOptions.client).trim()]
      : [];

  if (clientsRequested.length === 0) {
    const detection = detectAllClients(envPaths, adapterOptions);
    throw new ConfigSafetyError(
      'CLIENT_REQUIRED',
      `Refusing to auto-install across detected clients (${detection.detectedClients.join(', ') || 'none'}). Make It Clear requires an explicit single "--client <name>" target (supported: ${listAdapterIds().join(', ')}), or run "--detect" first.`
    );
  }

  if (
    clientsRequested.length > 1 ||
    clientsRequested[0].includes(',') ||
    clientsRequested[0].toLowerCase() === 'all'
  ) {
    throw new ConfigSafetyError(
      'BATCH_INSTALL_FORBIDDEN',
      `Batch installation ("${clientsRequested.join(', ')}") is forbidden to protect client configurations. Please install one client at a time with "--client <single-client>".`
    );
  }

  const requestedName = clientsRequested[0];
  const adapter = getAdapter(requestedName);
  if (!adapter) {
    throw new ConfigSafetyError(
      'UNKNOWN_CLIENT',
      `Unknown client "${requestedName}". Supported targets: ${listAdapterIds().join(', ')}.`
    );
  }

  const packageRoot = rawOptions.packageRoot || PACKAGE_ROOT;
  const dryRun = Boolean(rawOptions.dryRun);
  const allowUpgrade = Boolean(rawOptions.upgrade);

  // Tier D clients (no local stdio MCP config): return honest guidance immediately without writing files
  if (adapter.supportsLocalStdioInstall === false) {
    const tx = new InstallTransaction({ dryRun: true, clientId: adapter.id });
    const tierDResult = adapter.install({
      packageRoot,
      envPaths,
      tx,
      existingManifest: null,
      allowUpgrade,
      nodePath: adapterOptions.nodePath,
      options: adapterOptions,
    });
    return {
      mode: 'install',
      ok: true,
      installed: false,
      installStatus: dryRun ? 'planned' : tierDResult.installStatus || 'guidance_only',
      runtimeInstalled: false,
      clientConfigured: false,
      manualMergeRequired: false,
      dryRun,
      simulatedPlatform: envPaths.platform !== process.platform,
      micHome: envPaths.micHome,
      runtimeServerPath: null,
      dataDir: envPaths.dataDir,
      actionsPlanned: [],
      result: {
        ...tierDResult,
        installed: false,
        installStatus: dryRun ? 'planned' : tierDResult.installStatus || 'guidance_only',
        runtimeInstalled: false,
        clientConfigured: false,
        manualMergeRequired: false,
      },
    };
  }

  const existingManifest = loadInstallManifest(envPaths.manifestFile);
  const tx = new InstallTransaction({
    dryRun,
    backupsDir: envPaths.backupsDir,
    clientId: adapter.id,
    platform: envPaths.platform,
    faultAfterOps:
      typeof rawOptions.faultAfterOps === 'number' && Number.isFinite(rawOptions.faultAfterOps)
        ? rawOptions.faultAfterOps
        : null,
  });

  try {
    const runtimeSync = syncRuntimeToMicHome({
      packageRoot,
      envPaths,
      tx,
      existingManifest,
    });

    const adapterResult = adapter.install({
      packageRoot,
      sourceBundleDir: runtimeSync.bundleDir,
      envPaths,
      tx,
      existingManifest,
      allowUpgrade,
      nodePath: adapterOptions.nodePath,
      options: adapterOptions,
    });

    const updatedManifest = buildUpdatedManifest({
      existingManifest,
      envPaths,
      version: runtimeSync.version,
      runtimeSyncResult: runtimeSync,
      clientId: adapter.id,
      clientUpdate: adapterResult.clientUpdate,
    });

    saveInstallManifest(envPaths, updatedManifest, tx);
    tx.commit();

    appendInstallerLog(
      envPaths.logsDir,
      'install_success',
      {
        clientId: adapter.id,
        tier: adapterResult.tier,
        action: adapterResult.action,
        version: runtimeSync.version,
        configPath: adapterResult.configPath,
        backupCreated: Boolean(adapterResult.backupPath),
      },
      { dryRun, platform: envPaths.platform }
    );

    const rawStatus =
      adapterResult.installStatus ||
      (adapterResult.installed ? 'installed' : 'guidance_only');
    const normalizedInstallStatus = dryRun ? 'planned' : rawStatus;
    const finalInstalled = dryRun ? false : Boolean(adapterResult.installed);
    const runtimeInstalled = dryRun
      ? false
      : adapterResult.runtimeInstalled !== undefined
        ? Boolean(adapterResult.runtimeInstalled)
        : true;
    const clientConfigured = dryRun
      ? false
      : adapterResult.clientConfigured !== undefined
        ? Boolean(adapterResult.clientConfigured)
        : finalInstalled;
    const manualMergeRequired = Boolean(adapterResult.manualMergeRequired);

    return {
      mode: 'install',
      ok: true,
      installed: finalInstalled,
      installStatus: normalizedInstallStatus,
      runtimeInstalled,
      clientConfigured,
      manualMergeRequired,
      dryRun,
      simulatedPlatform: envPaths.platform !== process.platform,
      version: runtimeSync.version,
      micHome: envPaths.micHome,
      runtimeDir: envPaths.runtimeDir,
      runtimeServerPath: envPaths.runtimeServerPath,
      dataDir: envPaths.dataDir,
      manifestFile: envPaths.manifestFile,
      actionsPlanned: tx.actions,
      backupsCreated: tx.backupsCreated,
      result: {
        ...adapterResult,
        installed: finalInstalled,
        installStatus: normalizedInstallStatus,
        runtimeInstalled,
        clientConfigured,
        manualMergeRequired,
      },
    };
  } catch (err) {
    tx.rollback();
    appendInstallerLog(
      envPaths.logsDir,
      'install_rolled_back',
      {
        clientId: adapter.id,
        errorCode: err instanceof ConfigSafetyError ? err.code : 'INSTALL_FAILED',
        rolledBack: tx.rolledBack,
      },
      { dryRun, platform: envPaths.platform }
    );
    throw err;
  }
}

function formatDetectHuman(report) {
  const lines = [
    `Make It Clear (MIC) — 环境与客户端协议能力检测${report.simulatedPlatform ? ` [沙盒模拟平台: ${report.osName}]` : ''}`,
    `  操作系统:     ${report.osName} (${report.platform}/${report.arch})`,
    `  Node.js:      ${report.nodeVersion} (${report.nodePath})`,
    `  稳定运行目录: ${report.micHome}`,
    `  用户数据目录: ${report.dataDir}`,
    `  已安装版本:   ${report.installedVersion || '(尚未安装)'}`,
    `  已检测客户端: ${report.detectedClients.length > 0 ? report.detectedClients.join(', ') : '(未检测到预设客户端目录，可使用 --client generic)'}`,
    '',
    '客户端能力分级（运行时按 MCP initialize 握手真实能力动态协商，绝不单凭名字臆测）：',
  ];

  for (const info of Object.values(report.clients)) {
    const statusTag = info.alwaysAvailable
      ? '随时可用'
      : info.detected
        ? '已检测到'
        : '未检测到';
    const micTag = info.manualMergeRequired
      ? info.snippetGenerated
        ? ' [已生成片段，待合并]'
        : info.snippetExists
          ? ' [目标路径存在未验证文件]'
          : ''
      : info.micConfigured
        ? info.micOwned
          ? ' [已配置 MIC]'
          : ' [存在非 MIC 同名配置]'
        : '';
    lines.push(
      `  - ${info.clientId.padEnd(16)} | ${statusTag} | ${info.tier}级 | ${info.verification.label}${micTag}`
    );
  }

  lines.push(
    '',
    '请显式指定单个目标客户端进行安装（禁止默认全量安装）：',
    '  node ./install.mjs --client <client-name> [--dry-run] [--upgrade]'
  );
  return lines.join('\n');
}

function formatInstallHuman(outcome) {
  const res = outcome.result;
  const prefix = outcome.dryRun ? '[DRY RUN 预演 · 未写入磁盘] ' : '';

  if (res.tier === 'D' && !res.installed) {
    const statusLabel =
      outcome.installStatus === 'planned'
        ? '演练预演（仅提供使用引导，未写入磁盘）'
        : outcome.installStatus === 'unsupported'
          ? '暂不支持自动安装'
          : '仅提供使用引导（未安装客户端插件）';
    const lines = [
      `${prefix}Make It Clear — ${res.displayName} [${res.tier}级 · ${statusLabel}]`,
      `  安装状态: ${outcome.installStatus || 'guidance_only'} (installed=false, runtimeInstalled=false, clientConfigured=false)`,
      `  说明: ${res.reason || '当前客户端未自动安装本地插件。'}`,
      '',
      '推荐可用方案：',
      ...(res.standaloneWebGuide || res.nextSteps || []).map((s, idx) => `  ${idx + 1}. ${s}`),
    ];
    return lines.join('\n');
  }

  const statusHeadline =
    outcome.installStatus === 'planned'
      ? `演练计划 (${res.action}，尚未写入磁盘)`
      : outcome.installStatus === 'snippet_generated'
        ? `已复制运行时并导出配置片段 (${res.action}，目标客户端仍待人工合并)`
        : `安装完成 (${res.action})`;

  const lines = [
    `${prefix}Make It Clear v${outcome.version} — ${res.displayName} · ${statusHeadline}`,
    `  安装状态:     ${outcome.installStatus} (installed=${outcome.installed}, runtimeInstalled=${outcome.runtimeInstalled}, clientConfigured=${outcome.clientConfigured}${outcome.manualMergeRequired ? ', manualMergeRequired=true' : ''})`,
    `  能力分级:     ${res.tier}级${res.dynamicTierUpgrade ? `（握手声明 MCP Apps UI 时自动升级为 ${res.dynamicTierUpgrade}级）` : ''}`,
    `  稳定服务端:   ${outcome.runtimeServerPath}`,
    `  用户数据目录: ${outcome.dataDir}`,
    `  客户端配置:   ${res.configPath}`,
  ];

  if (res.skillPath) {
    lines.push(`  客户端 Skill: ${res.skillPath}`);
  }
  if (res.snippetPath) {
    lines.push(`  配置片段备份: ${res.snippetPath}`);
  }
  if (res.backupPath) {
    lines.push(`  原配置备份:   ${res.backupPath} (0600)`);
  }
  if (res.migration) {
    const mig = res.migration;
    const migConflicts = Array.isArray(mig.conflicts) ? mig.conflicts : [];
    const migWarnings = Array.isArray(mig.warnings) ? mig.warnings : [];
    if (mig.migrated || migConflicts.length > 0 || migWarnings.length > 0) {
      const migratedCount = mig.migratedSessions?.length || 0;
      const mergedCount = mig.mergedSessions?.length || 0;
      const imageCount = mig.copiedImages?.length || 0;
      lines.push(
        `  旧版数据迁移: 新迁移 ${migratedCount} 个会话、合并 ${mergedCount} 个会话、复制 ${imageCount} 张图片至 ${mig.toDataDir}（旧目录 ${mig.fromDataDir} 已完整保留未删除）`
      );
      if (migConflicts.length > 0) {
        lines.push(
          `  ⚠️ 迁移冲突警告: 检测到 ${migConflicts.length} 项冲突（目标数据已原样保留，未发生覆盖；冲突副本已另存）：`
        );
        for (const c of migConflicts) {
          const targetLabel = c.sessionId ? `会话 ${c.sessionId}` : `图片 ${c.fileName || 'unknown'}`;
          lines.push(`    - [${c.kind}] ${targetLabel} (${c.reason})${c.detail ? `: ${c.detail}` : ''}`);
          lines.push(`      目标保留: ${c.preservedTarget}`);
          lines.push(`      冲突副本: ${c.preservedLegacyCopy}`);
          lines.push(
            `      恢复方式: ${c.recoveryHint || `比对目标文件与冲突副本；如需恢复旧版内容，请先备份 ${c.preservedTarget} 后再手动替换并重启客户端。`}`
          );
        }
      }
      if (migWarnings.length > 0) {
        lines.push(`  ⚠️ 迁移警告 (${migWarnings.length} 条):`);
        for (const w of migWarnings) {
          lines.push(`    - ${w}`);
        }
      }
    }
  }
  if (res.snippet) {
    lines.push('', '标准 MCP 配置片段：', JSON.stringify(res.snippet, null, 2));
  }
  if (outcome.dryRun) {
    lines.push('', `计划执行操作数: ${outcome.actionsPlanned.length} 项（未实际修改磁盘文件）`);
  }
  if (Array.isArray(res.nextSteps) && res.nextSteps.length > 0) {
    lines.push('', '下一步：', ...res.nextSteps.map((s, i) => `  ${i + 1}. ${s}`));
  }

  return lines.join('\n');
}

export function runInstallCli(argv = process.argv.slice(2), io = {}) {
  const writeOut = io.stdout || ((msg) => console.log(msg));
  const writeErr = io.stderr || ((msg) => console.error(msg));

  let args;
  try {
    args = parseInstallArgs(argv);
  } catch (err) {
    const code = err instanceof ConfigSafetyError ? err.code : 'INVALID_CLI_ARGS';
    const message = err instanceof Error ? err.message : String(err);
    if (argv.includes('--json')) {
      writeOut(
        JSON.stringify(
          {
            ok: false,
            installed: false,
            installStatus: 'failed',
            runtimeInstalled: false,
            clientConfigured: false,
            manualMergeRequired: false,
            code,
            error: message,
          },
          null,
          2
        )
      );
    } else {
      writeErr(`Error [${code}]: ${message}`);
    }
    return 1;
  }

  if (args.help) {
    writeOut(formatInstallHelp());
    return 0;
  }

  if (args.version) {
    const pkg = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'));
    writeOut(args.json ? JSON.stringify({ name: pkg.name, version: pkg.version }) : pkg.version);
    return 0;
  }

  try {
    const outcome = executeInstall(args);
    if (args.json) {
      writeOut(
        JSON.stringify(
          outcome.mode === 'detect' ? outcome.report : outcome,
          null,
          2
        )
      );
    } else if (outcome.mode === 'detect') {
      writeOut(formatDetectHuman(outcome.report));
    } else {
      writeOut(formatInstallHuman(outcome));
    }
    return 0;
  } catch (err) {
    const code = err instanceof ConfigSafetyError ? err.code : 'INSTALL_ERROR';
    const message = err instanceof Error ? err.message : String(err);
    if (args.json) {
      writeOut(
        JSON.stringify(
          {
            ok: false,
            installed: false,
            installStatus: 'failed',
            runtimeInstalled: false,
            clientConfigured: false,
            manualMergeRequired: false,
            code,
            error: message,
          },
          null,
          2
        )
      );
    } else {
      writeErr(`Error [${code}]: ${message}`);
    }
    return 1;
  }
}

if (isMainModule(import.meta.url)) {
  process.exitCode = runInstallCli(process.argv.slice(2));
}
