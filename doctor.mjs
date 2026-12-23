#!/usr/bin/env node
/**
 * Make It Clear (MIC) — 15-Check Unified Diagnostics & Self-Check System (`doctor.mjs`).
 *
 * Pure Node.js 20+ ESM — zero external dependencies.
 * Supports both human-readable text output and `--json`, strictly classifies every
 * check as `PASS` | `FAIL` | `WARN` | `NOT TESTED`, sanitizes all output (zero API keys,
 * zero user images, zero real user annotations), and clearly marks real-device boundaries.
 *
 * Usage:
 *   node ./doctor.mjs
 *   node ./doctor.mjs --json
 *   node ./doctor.mjs --client workbuddy
 *   node ./doctor.mjs --home-dir /tmp/sandbox --json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectAllClients,
  getAdapter,
  listAdapters,
  resolveRuntimeCapabilityTier,
} from './adapters/index.mjs';
import {
  isMicOwnedJsonEntry,
  isPlainObject,
  parseStrictMcpJson,
} from './scripts/lib/configFormats.mjs';
import {
  CORDIS_MIC_SERVICE_ID,
  inspectCordisPatchYaml,
  isMicOwnedCordisItem,
} from './scripts/lib/cordisYaml.mjs';
import {
  findManifestConfigRecord,
  loadInstallManifest,
  verifyInstalledRuntimeIntegrity,
  verifyRuntimeBundleIntegrity,
} from './scripts/lib/manifest.mjs';
import { resolveEnvPaths, resolveSourceRuntimeBundle } from './scripts/lib/paths.mjs';
import { appendInstallerLog } from './scripts/lib/transaction.mjs';
import { resolveSmokeRuntimeTarget, runSmokeSuite } from './smoke.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DOCTOR_STATUS = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  WARN: 'WARN',
  NOT_TESTED: 'NOT TESTED',
});

/**
 * Redacts potential secrets, tokens, or API keys from diagnostic text.
 */
export function sanitizeDiagnosticText(input) {
  if (typeof input !== 'string') return '';
  return input
    .replace(/([?&]token=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1[REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{12,})\b/g, '[REDACTED]')
    .replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, 'data:image/[REDACTED]');
}

function commandExistsOnSystem(command, platform = process.platform) {
  if (!command || typeof command !== 'string') return false;
  const trimmed = command.trim();
  if (!trimmed) return false;

  // Explicit path (contains / or \)
  if (trimmed.includes('/') || trimmed.includes('\\') || path.isAbsolute(trimmed)) {
    return fs.existsSync(trimmed);
  }

  // Bare command name (e.g. "node"): search PATH
  const pathEnv = process.env.PATH || '';
  const sep = platform === 'win32' ? ';' : ':';
  const exts = platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const dir of pathEnv.split(sep)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, `${trimmed}${ext}`);
      if (fs.existsSync(candidate)) return true;
    }
  }
  return false;
}

function extractServerArgFromArgs(args) {
  if (!Array.isArray(args)) return null;
  for (const item of args) {
    if (typeof item !== 'string') continue;
    const normalized = item.replace(/\\/g, '/').toLowerCase();
    if (normalized.endsWith('/server.mjs') || normalized === 'server.mjs' || normalized.endsWith('dist/server.mjs')) {
      return item;
    }
  }
  return null;
}

function isUnderDir(filePath, parentDir) {
  if (!filePath || !parentDir) return false;
  const rel = path.relative(path.resolve(parentDir), path.resolve(filePath));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Inspects all target clients' config files for:
 *  - Check 5: MCP config validity & ownership
 *  - Check 6: Referenced runtime paths & commands actually exist on disk
 *  - Check 7: Duplicate MIC service entries inside the same config file
 *
 * Strictly ignores and never outputs third-party MCP server env vars or secrets.
 */
function inspectClientConfigurations(detection, envPaths, manifest, filterClientId = null) {
  const targetClientIds = filterClientId
    ? [filterClientId]
    : Object.keys(detection.clients);

  const configResults = [];
  const pathResults = [];
  const duplicateResults = [];

  for (const clientId of targetClientIds) {
    const info = detection.clients[clientId];
    if (!info) continue;
    if (clientId === 'generic' || clientId === 'chatgpt-desktop') {
      continue;
    }

    // Antigravity native plugin bundle
    if (clientId === 'antigravity') {
      const pluginDir = info.configPath;
      if (!fs.existsSync(pluginDir)) {
        continue;
      }
      const pluginJsonPath = path.join(pluginDir, 'plugin.json');
      const mcpJsonPath = path.join(pluginDir, 'mcp_config.json');
      const serverPath = path.join(pluginDir, 'dist', 'server.mjs');
      const htmlPath = path.join(pluginDir, 'dist', 'app.html');

      if (!info.micOwned) {
        configResults.push({
          clientId,
          configPath: pluginDir,
          valid: false,
          reason: '插件目录已存在但 plugin.json 不属于 Make It Clear（防覆盖冲突）',
        });
        continue;
      }

      if (!fs.existsSync(mcpJsonPath)) {
        configResults.push({
          clientId,
          configPath: mcpJsonPath,
          valid: false,
          reason: '缺少 Antigravity 插件 mcp_config.json',
        });
      } else {
        try {
          const doc = parseStrictMcpJson(fs.readFileSync(mcpJsonPath, 'utf8'), mcpJsonPath);
          const servers = isPlainObject(doc.mcpServers) ? doc.mcpServers : {};
          const micKeys = Object.keys(servers).filter((k) => {
            const entry = servers[k];
            return k === 'mic' || k === 'make-it-clear' || isMicOwnedJsonEntry(entry, null);
          });
          configResults.push({
            clientId,
            configPath: pluginDir,
            valid: micKeys.length >= 1,
            reason: micKeys.length >= 1 ? 'Antigravity 原生插件配置合法' : 'mcp_config.json 未注册 MIC 服务',
          });
          if (micKeys.length > 1) {
            duplicateResults.push({
              clientId,
              configPath: mcpJsonPath,
              severity: 'WARN',
              keys: micKeys,
              reason: `mcp_config.json 中存在 ${micKeys.length} 个 MIC 服务条目`,
            });
          }
        } catch (err) {
          configResults.push({
            clientId,
            configPath: mcpJsonPath,
            valid: false,
            reason: sanitizeDiagnosticText(err instanceof Error ? err.message : String(err)),
          });
        }
      }

      pathResults.push({
        clientId,
        configPath: pluginDir,
        commandExists: commandExistsOnSystem('node', envPaths.platform),
        serverPath,
        serverExists: fs.existsSync(serverPath) && fs.existsSync(htmlPath),
        usesStableRuntime: true,
      });
      continue;
    }

    // DeepSeek Harness cordis.patch.yml
    if (clientId === 'deepseek') {
      const patchFile = info.configPath;
      if (!patchFile || !fs.existsSync(patchFile)) {
        continue;
      }
      try {
        const raw = fs.readFileSync(patchFile, 'utf8');
        const parsed = inspectCordisPatchYaml(raw, patchFile);
        const rec = findManifestConfigRecord(manifest, clientId, patchFile, CORDIS_MIC_SERVICE_ID);

        // Scan every item across all - insert: blocks for MIC ownership
        const micOwnedItems = [];
        for (const block of parsed.ast.blocks) {
          for (const item of block.items) {
            if (isMicOwnedCordisItem(item.parsed, rec)) {
              micOwnedItems.push(item);
            }
          }
        }

        if (parsed.idMatches.length > 0) {
          const allOwned = parsed.idMatches.every((m) => isMicOwnedCordisItem(m.item.parsed, rec));
          configResults.push({
            clientId,
            configPath: patchFile,
            valid: allOwned,
            reason: allOwned
              ? 'DeepSeek cordis.patch.yml 语法合法且归属 MIC'
              : '发现同名 id: mcp-make-it-clear 但不属于 MIC（防覆盖冲突）',
          });
        } else if (micOwnedItems.length > 0) {
          configResults.push({
            clientId,
            configPath: patchFile,
            valid: true,
            reason: 'DeepSeek cordis.patch.yml 语法合法且包含 MIC 条目',
          });
        }

        if (parsed.idMatches.length > 1) {
          duplicateResults.push({
            clientId,
            configPath: patchFile,
            severity: 'FAIL',
            keys: parsed.idMatches.map((m) => `${CORDIS_MIC_SERVICE_ID}@line${m.item.startLine + 1}`),
            reason: `cordis.patch.yml 中存在 ${parsed.idMatches.length} 个重复的 id: ${CORDIS_MIC_SERVICE_ID}`,
          });
        } else if (micOwnedItems.length > 1) {
          duplicateResults.push({
            clientId,
            configPath: patchFile,
            severity: 'WARN',
            keys: micOwnedItems.map((it) => `${it.parsed.id || 'unnamed'}@line${it.startLine + 1}`),
            reason: `cordis.patch.yml 中存在 ${micOwnedItems.length} 个指向 MIC 的重复服务条目`,
          });
        }

        for (const item of micOwnedItems) {
          const cfg = item.parsed?.config || {};
          const cmd = cfg.command || item.parsed?.command || '';
          const serverArg = extractServerArgFromArgs(cfg.args || item.parsed?.args || []);
          pathResults.push({
            clientId,
            configPath: patchFile,
            commandExists: commandExistsOnSystem(cmd, envPaths.platform),
            serverPath: serverArg,
            serverExists: Boolean(serverArg && fs.existsSync(serverArg)),
            usesStableRuntime: Boolean(serverArg && isUnderDir(serverArg, envPaths.runtimeDir)),
          });
        }
      } catch (err) {
        configResults.push({
          clientId,
          configPath: patchFile,
          valid: false,
          reason: sanitizeDiagnosticText(err instanceof Error ? err.message : String(err)),
        });
      }
      continue;
    }

    // Standard JSON MCP clients (workbuddy, claude-desktop, cursor, claude-code, gemini-cli)
    const configPath = info.configPath;
    if (!configPath || !fs.existsSync(configPath)) {
      continue;
    }

    try {
      const raw = fs.readFileSync(configPath, 'utf8');
      const doc = parseStrictMcpJson(raw, configPath);
      const servers = isPlainObject(doc.mcpServers) ? doc.mcpServers : {};

      const micKeys = [];
      let foreignCollision = false;

      for (const [key, entry] of Object.entries(servers)) {
        const rec = findManifestConfigRecord(manifest, clientId, configPath, key);
        const owned = isMicOwnedJsonEntry(entry, rec);
        if (owned) {
          micKeys.push(key);
          const cmd = isPlainObject(entry) && typeof entry.command === 'string' ? entry.command : '';
          const serverArg = isPlainObject(entry) ? extractServerArgFromArgs(entry.args) : null;
          pathResults.push({
            clientId,
            serverKey: key,
            configPath,
            commandExists: commandExistsOnSystem(cmd, envPaths.platform),
            serverPath: serverArg,
            serverExists: Boolean(serverArg && fs.existsSync(serverArg)),
            usesStableRuntime: Boolean(serverArg && isUnderDir(serverArg, envPaths.runtimeDir)),
          });
        } else if (key === 'make-it-clear') {
          foreignCollision = true;
        }
      }

      if (foreignCollision) {
        configResults.push({
          clientId,
          configPath,
          valid: false,
          reason: '存在同名 make-it-clear 条目但非 MIC 自管（防覆盖冲突）',
        });
      } else if (micKeys.length > 0) {
        configResults.push({
          clientId,
          configPath,
          valid: true,
          reason: `JSON 配置合法（MIC 服务键：${micKeys.join(', ')}）`,
        });
      }

      if (micKeys.length > 1) {
        duplicateResults.push({
          clientId,
          configPath,
          severity: 'WARN',
          keys: micKeys,
          reason: `同一配置文件中检测到 ${micKeys.length} 个重复的 MIC 服务条目（${micKeys.join(', ')}）`,
        });
      }
    } catch (err) {
      configResults.push({
        clientId,
        configPath,
        valid: false,
        reason: sanitizeDiagnosticText(err instanceof Error ? err.message : String(err)),
      });
    }
  }

  return { configResults, pathResults, duplicateResults };
}

function checkUserDataDirReadWrite(envPaths) {
  const dataDir = envPaths.dataDir;
  const existed = fs.existsSync(dataDir);
  const probeName = `.mic-doctor-rw-probe-${process.pid}-${Date.now()}.tmp`;

  try {
    if (existed) {
      const probePath = path.join(dataDir, probeName);
      fs.writeFileSync(probePath, 'ok', { encoding: 'utf8', mode: 0o600 });
      const content = fs.readFileSync(probePath, 'utf8');
      fs.unlinkSync(probePath);
      if (content !== 'ok') {
        throw new Error('Read-back verification mismatch on data directory probe file.');
      }
      return {
        status: DOCTOR_STATUS.PASS,
        summary: `用户数据目录可正常读写（${dataDir}）`,
        details: { dataDir, existed: true, writable: true },
      };
    }

    // If dataDir doesn't exist yet, test writability of the nearest existing parent directory
    // without leaving behind unexpected directories if MIC hasn't been installed yet.
    let probeParent = dataDir;
    while (!fs.existsSync(probeParent)) {
      const next = path.dirname(probeParent);
      if (next === probeParent) break;
      probeParent = next;
    }

    const probePath = path.join(probeParent, probeName);
    fs.writeFileSync(probePath, 'ok', { encoding: 'utf8', mode: 0o600 });
    fs.unlinkSync(probePath);

    return {
      status: DOCTOR_STATUS.WARN,
      summary: `用户数据目录尚未创建（${dataDir}），但其父目录可正常读写（首次安装或运行后将自动创建）`,
      details: { dataDir, existed: false, parentWritable: true },
    };
  } catch (err) {
    return {
      status: DOCTOR_STATUS.FAIL,
      summary: `用户数据目录不可读写：${sanitizeDiagnosticText(err instanceof Error ? err.message : String(err))}`,
      details: { dataDir, existed, writable: false },
    };
  }
}

function buildRealDeviceMatrix(detection) {
  const simulated = detection.simulatedPlatform;
  const rows = [];
  for (const adapter of listAdapters()) {
    const info = detection.clients[adapter.id];
    if (!info) continue;
    let status = DOCTOR_STATUS.NOT_TESTED;
    let note = '待真机验证（离线诊断仅验证协议与配置，不代表客户端真机 UI 实测）';

    if (simulated) {
      status = DOCTOR_STATUS.NOT_TESTED;
      note = `当前为跨平台沙盒模拟（${detection.platform}），非真实目标系统真机`;
    } else if (adapter.id === 'chatgpt-desktop') {
      status = DOCTOR_STATUS.NOT_TESTED;
      note = 'D级客户端暂不支持本地 stdio MCP 直连，请使用独立离线网页版';
    } else if (adapter.id === 'generic') {
      status = DOCTOR_STATUS.NOT_TESTED;
      note = 'C级通用配置片段，需结合具体宿主客户端真机验证';
    } else if (info.verification?.status === 'verified') {
      status = DOCTOR_STATUS.NOT_TESTED;
      note = `v0.5.0-alpha.2 基线已在 ${detection.osName} 完成真机两轮批注验证；当前命令为离线诊断，本次未触发实时客户端 GUI 交互`;
    }

    rows.push({
      clientId: adapter.id,
      displayName: adapter.displayName,
      tier: info.tier,
      platformBaseline: info.verification?.label || '待真机验证',
      liveGuiStatus: status,
      note,
    });
  }
  return rows;
}

/**
 * Executes all 15 unified Make It Clear diagnostic checks and returns a sanitized report.
 */
export async function runDoctor(options = {}) {
  const envPaths = resolveEnvPaths({
    platform: options.platform,
    arch: options.arch,
    homeDir: options.homeDir,
    appDataDir: options.appDataDir,
    localAppDataDir: options.localAppDataDir,
    xdgConfigDir: options.xdgConfigDir,
    xdgDataDir: options.xdgDataDir,
    dshHomeDir: options.dshHomeDir,
    micHome: options.micHome,
    dataDir: options.dataDir,
  });

  let filterClientId = null;
  if (options.client) {
    const adapter = getAdapter(options.client);
    if (!adapter) {
      throw new Error(`Unknown client "${options.client}". Supported: ${listAdapters().map((a) => a.id).join(', ')}`);
    }
    filterClientId = adapter.id;
  }

  const detection = detectAllClients(envPaths, options);

  let manifest = null;
  let manifestParseError = null;
  try {
    manifest = loadInstallManifest(envPaths.manifestFile);
  } catch (err) {
    manifestParseError = sanitizeDiagnosticText(err instanceof Error ? err.message : String(err));
  }

  const checks = [];

  // 1. 系统与架构
  const supportedPlatforms = new Set(['darwin', 'win32', 'linux']);
  const isSimulated = envPaths.platform !== process.platform;
  checks.push({
    index: 1,
    id: 'system_arch',
    title: '系统与架构',
    status: !supportedPlatforms.has(envPaths.platform)
      ? DOCTOR_STATUS.FAIL
      : isSimulated
        ? DOCTOR_STATUS.WARN
        : DOCTOR_STATUS.PASS,
    summary: isSimulated
      ? `模拟平台 ${envPaths.osName} (${envPaths.platform}/${envPaths.arch})，宿主实际为 ${process.platform}/${process.arch}（仅限离线模拟，非真机）`
      : `${envPaths.osName} (${envPaths.platform}/${envPaths.arch})`,
    details: {
      osName: envPaths.osName,
      platform: envPaths.platform,
      arch: envPaths.arch,
      simulatedPlatform: isSimulated,
      osRelease: isSimulated ? 'simulated' : os.release(),
    },
  });

  // 2. Node 版本与路径
  const nodeVersionStr = process.version;
  const nodeMajor = Number.parseInt(nodeVersionStr.replace(/^v/, '').split('.')[0], 10);
  const nodePath = options.nodePath || process.execPath;
  const nodeExists = fs.existsSync(nodePath);
  checks.push({
    index: 2,
    id: 'node_runtime',
    title: 'Node 版本与路径',
    status: nodeMajor >= 20 && nodeExists ? DOCTOR_STATUS.PASS : DOCTOR_STATUS.FAIL,
    summary:
      nodeMajor >= 20 && nodeExists
        ? `Node.js ${nodeVersionStr}（满足 >= 20 要求），路径有效`
        : `Node.js 不满足要求（当前 ${nodeVersionStr}，需要 >= v20.0.0，路径存在=${nodeExists}）`,
    details: {
      nodeVersion: nodeVersionStr,
      nodeMajor,
      minRequiredMajor: 20,
      nodePath,
      nodeExists,
    },
  });

  // 3. MIC 安装版本
  const runtimeVersionFile = path.join(envPaths.runtimeDir, 'version.json');
  let runtimeVersion = null;
  if (fs.existsSync(runtimeVersionFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(runtimeVersionFile, 'utf8'));
      runtimeVersion = typeof parsed?.version === 'string' ? parsed.version : null;
    } catch {
      runtimeVersion = null;
    }
  }
  const manifestVersion = manifest?.version ?? null;
  let versionStatus = DOCTOR_STATUS.WARN;
  let versionSummary = '尚未安装到稳定用户目录（<MIC_HOME>/runtime），请先运行 node ./install.mjs --client <name>';
  if (manifestParseError) {
    versionStatus = DOCTOR_STATUS.FAIL;
    versionSummary = `安装清单损坏：${manifestParseError}`;
  } else if (manifestVersion && runtimeVersion && manifestVersion === runtimeVersion) {
    versionStatus = DOCTOR_STATUS.PASS;
    versionSummary = `已安装 Make It Clear v${runtimeVersion}（清单与运行时版本一致）`;
  } else if (manifestVersion || runtimeVersion) {
    versionStatus = DOCTOR_STATUS.WARN;
    versionSummary = `检测到部分版本信息（清单=${manifestVersion || '缺失'}，运行时=${runtimeVersion || '缺失'}），建议执行 --upgrade 同步`;
  }
  checks.push({
    index: 3,
    id: 'installed_version',
    title: 'MIC 安装版本',
    status: versionStatus,
    summary: versionSummary,
    details: {
      manifestVersion,
      runtimeVersion,
      micHome: envPaths.micHome,
      installedClients: manifest ? Object.keys(manifest.clients) : [],
    },
  });

  // 4. 核心运行文件完整性
  let integrityStatus = DOCTOR_STATUS.WARN;
  let integritySummary = '';
  let integrityDetails = {};
  if (fs.existsSync(envPaths.runtimeDir)) {
    try {
      const verified = verifyInstalledRuntimeIntegrity(envPaths, manifest);
      integrityStatus = DOCTOR_STATUS.PASS;
      integritySummary = `稳定目录核心运行文件完整，${verified.fileCount} 个文件 SHA-256 校验全部通过`;
      integrityDetails = {
        source: 'installed_mic_home',
        runtimeDir: envPaths.runtimeDir,
        fileCount: verified.fileCount,
        version: verified.version,
      };
    } catch (err) {
      integrityStatus = DOCTOR_STATUS.FAIL;
      integritySummary = `核心运行文件完整性校验失败：${sanitizeDiagnosticText(err instanceof Error ? err.message : String(err))}`;
      integrityDetails = {
        source: 'installed_mic_home',
        runtimeDir: envPaths.runtimeDir,
      };
    }
  } else {
    const fallbackBundle = resolveSourceRuntimeBundle(__dirname);
    if (fallbackBundle) {
      try {
        const checked = verifyRuntimeBundleIntegrity(fallbackBundle);
        integrityStatus = DOCTOR_STATUS.WARN;
        integritySummary = `尚未安装到稳定目录，但当前包内构建产物完整（v${checked.version}，${checked.files.length} 个文件 SHA-256 校验通过）`;
        integrityDetails = {
          source: 'workspace_bundle',
          bundleDir: fallbackBundle,
          fileCount: checked.files.length,
        };
      } catch (err) {
        integrityStatus = DOCTOR_STATUS.FAIL;
        integritySummary = `包内核心运行文件损坏：${sanitizeDiagnosticText(err instanceof Error ? err.message : String(err))}`;
      }
    } else {
      integrityStatus = DOCTOR_STATUS.FAIL;
      integritySummary = '未找到已安装的稳定运行目录，也未在当前目录找到已编译的运行包';
    }
  }
  checks.push({
    index: 4,
    id: 'runtime_integrity',
    title: '核心运行文件完整性',
    status: integrityStatus,
    summary: integritySummary,
    details: integrityDetails,
  });

  // Inspect client configurations for Checks 5, 6, 7
  const { configResults, pathResults, duplicateResults } = inspectClientConfigurations(
    detection,
    envPaths,
    manifest,
    filterClientId
  );

  // 5. MCP 配置正确性
  const invalidConfigs = configResults.filter((c) => !c.valid);
  let cfgStatus;
  let cfgSummary;
  if (invalidConfigs.length > 0) {
    cfgStatus = DOCTOR_STATUS.FAIL;
    cfgSummary = `${invalidConfigs.length} 个客户端配置存在语法错误或冲突：${invalidConfigs.map((c) => `${c.clientId}(${c.reason})`).join('；')}`;
  } else if (configResults.length > 0) {
    cfgStatus = DOCTOR_STATUS.PASS;
    cfgSummary = `已验证 ${configResults.length} 个客户端的 MIC 配置合法且归属正确（${configResults.map((c) => c.clientId).join(', ')}）`;
  } else {
    cfgStatus = DOCTOR_STATUS.WARN;
    cfgSummary = filterClientId
      ? `客户端 ${filterClientId} 尚未配置 Make It Clear`
      : '尚未在任何客户端中检测到已配置的 Make It Clear（可运行 node ./install.mjs --detect 查看）';
  }
  checks.push({
    index: 5,
    id: 'mcp_config_validity',
    title: 'MCP 配置正确性',
    status: cfgStatus,
    summary: cfgSummary,
    details: { checkedConfigs: configResults },
  });

  // 6. 运行路径真实存在
  let pathStatus;
  let pathSummary;
  if (pathResults.length === 0) {
    pathStatus = DOCTOR_STATUS.NOT_TESTED;
    pathSummary = '当前无已配置的客户端运行路径可供核验';
  } else {
    const brokenPaths = pathResults.filter((p) => !p.commandExists || !p.serverExists);
    const nonStablePaths = pathResults.filter((p) => p.serverExists && !p.usesStableRuntime);
    if (brokenPaths.length > 0) {
      pathStatus = DOCTOR_STATUS.FAIL;
      pathSummary = `${brokenPaths.length} 个客户端配置的运行路径不存在（${brokenPaths.map((p) => p.clientId).join(', ')}），请重新安装或升级`;
    } else if (nonStablePaths.length > 0) {
      pathStatus = DOCTOR_STATUS.WARN;
      pathSummary = `路径真实存在，但 ${nonStablePaths.map((p) => p.clientId).join(', ')} 仍指向非稳定目录（删除解压包后将失效），建议运行 --upgrade 迁移`;
    } else {
      pathStatus = DOCTOR_STATUS.PASS;
      pathSummary = `全部 ${pathResults.length} 处客户端配置引用的 Node 命令与稳定运行路径均真实存在`;
    }
  }
  checks.push({
    index: 6,
    id: 'configured_paths_exist',
    title: '运行路径真实存在',
    status: pathStatus,
    summary: pathSummary,
    details: { paths: pathResults },
  });

  // 7. 重复 MIC 服务检测
  let dupStatus;
  let dupSummary;
  if (configResults.length === 0 && duplicateResults.length === 0) {
    dupStatus = DOCTOR_STATUS.NOT_TESTED;
    dupSummary = '当前无已配置的客户端，跳过重复服务检测';
  } else if (duplicateResults.some((d) => d.severity === 'FAIL')) {
    dupStatus = DOCTOR_STATUS.FAIL;
    dupSummary = duplicateResults.map((d) => `${d.clientId}: ${d.reason}`).join('；');
  } else if (duplicateResults.length > 0) {
    dupStatus = DOCTOR_STATUS.WARN;
    dupSummary = duplicateResults.map((d) => `${d.clientId}: ${d.reason}`).join('；');
  } else {
    dupStatus = DOCTOR_STATUS.PASS;
    dupSummary = '所有已检测客户端配置文件中均未发现重复注册的 MIC 服务';
  }
  checks.push({
    index: 7,
    id: 'duplicate_mic_services',
    title: '重复 MIC 服务检测',
    status: dupStatus,
    summary: dupSummary,
    details: { duplicates: duplicateResults },
  });

  // 8–14. 运行时离线 MCP 自检（复用 smoke.mjs）
  const runtimeCheckSpecs = [
    { index: 8, id: 'mcp_startup', title: 'MCP 正常启动' },
    { index: 9, id: 'test_image_load', title: '测试图加载' },
    { index: 10, id: 'coordinate_return', title: '点选/框选/画圈坐标回传' },
    { index: 11, id: 'chinese_annotation', title: '中文批注保存读取' },
    { index: 12, id: 'multi_revision_isolation', title: '多轮批注版本隔离' },
    { index: 13, id: 'browser_fallback_mode', title: '外部浏览器回传模式' },
    { index: 14, id: 'restart_persistence', title: '重启后读取历史批注' },
  ];

  let smokeTarget = null;
  if (options.skipRuntimeTests) {
    for (const spec of runtimeCheckSpecs) {
      checks.push({
        index: spec.index,
        id: spec.id,
        title: spec.title,
        status: DOCTOR_STATUS.NOT_TESTED,
        summary: '已通过 --skip-runtime-tests 跳过运行时离线自检',
        details: {},
      });
    }
  } else {
    smokeTarget = resolveSmokeRuntimeTarget({
      envPaths,
      runtimeDir: options.runtimeDir,
      serverPath: options.serverPath,
    });
    const smokeResult = await runSmokeSuite({
      envPaths,
      runtimeDir: options.runtimeDir,
      serverPath: options.serverPath,
      nodePath,
      timeoutMs: options.timeoutMs,
    });
    for (const spec of runtimeCheckSpecs) {
      const c = smokeResult.checks[spec.id];
      checks.push({
        index: spec.index,
        id: spec.id,
        title: spec.title,
        status: c?.status || DOCTOR_STATUS.NOT_TESTED,
        summary: sanitizeDiagnosticText(c?.summary || '未执行'),
        details: c?.details || {},
      });
    }
  }

  // 15. 用户数据目录可读写
  const rwResult = checkUserDataDirReadWrite(envPaths);
  checks.push({
    index: 15,
    id: 'user_data_dir_rw',
    title: '用户数据目录可读写',
    status: rwResult.status,
    summary: rwResult.summary,
    details: rwResult.details,
  });

  // Aggregate counts
  const counts = {
    PASS: checks.filter((c) => c.status === DOCTOR_STATUS.PASS).length,
    FAIL: checks.filter((c) => c.status === DOCTOR_STATUS.FAIL).length,
    WARN: checks.filter((c) => c.status === DOCTOR_STATUS.WARN).length,
    'NOT TESTED': checks.filter((c) => c.status === DOCTOR_STATUS.NOT_TESTED).length,
  };

  const overallStatus =
    counts.FAIL > 0
      ? DOCTOR_STATUS.FAIL
      : counts.WARN > 0
        ? DOCTOR_STATUS.WARN
        : DOCTOR_STATUS.PASS;

  // Unified runtime handshake capability classification (identical rule to server.ts & adapters/shared.mjs)
  let handshakeSnapshot = null;
  const handshakePath = path.join(envPaths.dataDir, 'handshake.json');
  if (fs.existsSync(handshakePath)) {
    try {
      handshakeSnapshot = JSON.parse(fs.readFileSync(handshakePath, 'utf8'));
    } catch {
      handshakeSnapshot = null;
    }
  }
  const runtimeCapability = resolveRuntimeCapabilityTier(handshakeSnapshot);

  const report = {
    schemaVersion: 1,
    tool: 'make-it-clear-doctor',
    generatedAt: new Date().toISOString(),
    sanitized: true,
    privacyNotice:
      '本诊断报告已脱敏：不包含 API Key、访问令牌、用户原图内容、用户真实批注文本或第三方 MCP 环境变量。',
    overallStatus,
    counts,
    totalChecks: checks.length,
    environment: {
      platform: envPaths.platform,
      osName: envPaths.osName,
      arch: envPaths.arch,
      simulatedPlatform: isSimulated,
      nodeVersion: nodeVersionStr,
      micHome: envPaths.micHome,
      runtimeSource: smokeTarget?.source || (fs.existsSync(envPaths.runtimeServerPath) ? 'installed_mic_home' : 'uninstalled'),
      detectedClients: detection.detectedClients,
      configuredClients: detection.configuredClients,
    },
    runtimeCapability,
    checks,
    realDeviceVerification: buildRealDeviceMatrix(detection),
  };

  if (options.writeLog) {
    appendInstallerLog(
      envPaths.logsDir,
      'doctor',
      {
        overallStatus,
        counts,
        filterClientId,
      },
      { platform: envPaths.platform }
    );
  }

  return report;
}

export function formatDoctorText(report) {
  const lines = [
    '========================================================================',
    'Make It Clear (MIC) — 15 项统一诊断与自检报告 (doctor.mjs)',
    '========================================================================',
    `生成时间: ${report.generatedAt}`,
    `运行环境: ${report.environment.osName} (${report.environment.platform}/${report.environment.arch}) | Node ${report.environment.nodeVersion}`,
    `稳定目录: ${report.environment.micHome}`,
    `已检测客户端: ${report.environment.detectedClients.join(', ') || '(无)'}`,
    `已配置客户端: ${report.environment.configuredClients.join(', ') || '(无)'}`,
    '------------------------------------------------------------------------',
  ];

  for (const check of report.checks) {
    const num = String(check.index).padStart(2, '0');
    const tag = `[${check.status.padEnd(10, ' ')}]`;
    lines.push(`${num}. ${tag} ${check.title}`);
    lines.push(`    ${check.summary}`);
  }

  lines.push('------------------------------------------------------------------------');
  lines.push(
    `汇总: PASS=${report.counts.PASS} | WARN=${report.counts.WARN} | FAIL=${report.counts.FAIL} | NOT TESTED=${report.counts['NOT TESTED']}  => 总体状态: ${report.overallStatus}`
  );
  lines.push('');
  lines.push('真机验证边界说明（绝不将离线/沙盒模拟冒充为真机实测）：');
  for (const row of report.realDeviceVerification) {
    lines.push(`  - ${row.displayName} (${row.clientId}, ${row.tier}级): 基线=${row.platformBaseline} | 本次实时UI=${row.liveGuiStatus} — ${row.note}`);
  }
  lines.push('');
  lines.push(`隐私脱敏声明: ${report.privacyNotice}`);
  lines.push('========================================================================');
  return lines.join('\n');
}

function parseDoctorArgs(argv) {
  const args = {
    json: false,
    help: false,
    skipRuntimeTests: false,
    writeLog: false,
    client: null,
    runtimeDir: null,
    serverPath: null,
    platform: null,
    arch: null,
    homeDir: null,
    micHome: null,
    dataDir: null,
    appDataDir: null,
    localAppDataDir: null,
    dshHomeDir: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--json') args.json = true;
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--skip-runtime-tests') args.skipRuntimeTests = true;
    else if (token === '--write-log') args.writeLog = true;
    else if (token === '--client') args.client = argv[++i];
    else if (token === '--runtime-dir') args.runtimeDir = argv[++i];
    else if (token === '--server') args.serverPath = argv[++i];
    else if (token === '--platform') args.platform = argv[++i];
    else if (token === '--arch') args.arch = argv[++i];
    else if (token === '--home-dir') args.homeDir = argv[++i];
    else if (token === '--mic-home') args.micHome = argv[++i];
    else if (token === '--data-dir') args.dataDir = argv[++i];
    else if (token === '--app-data-dir') args.appDataDir = argv[++i];
    else if (token === '--local-app-data-dir') args.localAppDataDir = argv[++i];
    else if (token === '--dsh-home') args.dshHomeDir = argv[++i];
  }
  return args;
}

function printDoctorHelp() {
  console.log(`Make It Clear (MIC) — 15-Check Unified Diagnostics (doctor.mjs)

Usage:
  node ./doctor.mjs [options]

Options:
  --json                  Output structured JSON report (sanitized)
  --client <name>         Focus client configuration checks on one adapter
  --skip-runtime-tests    Skip live stdio MCP runtime tests (checks 8-14 become NOT TESTED)
  --write-log             Append sanitized summary entry to <MIC_HOME>/logs/installer.log
  --runtime-dir <dir>     Explicit runtime directory for checks 8-14
  --server <path>         Explicit server.mjs path for checks 8-14
  --home-dir <dir>        Override user home directory (for isolated sandbox testing)
  --mic-home <dir>        Override <MIC_HOME> directory
  --platform <os>         Simulate target platform (darwin|win32|linux)
  -h, --help              Show this help message
`);
}

async function main() {
  const args = parseDoctorArgs(process.argv.slice(2));
  if (args.help) {
    printDoctorHelp();
    return;
  }

  const report = await runDoctor({
    client: args.client || undefined,
    skipRuntimeTests: args.skipRuntimeTests,
    writeLog: args.writeLog,
    runtimeDir: args.runtimeDir || undefined,
    serverPath: args.serverPath || undefined,
    platform: args.platform || undefined,
    arch: args.arch || undefined,
    homeDir: args.homeDir || undefined,
    micHome: args.micHome || undefined,
    dataDir: args.dataDir || undefined,
    appDataDir: args.appDataDir || undefined,
    localAppDataDir: args.localAppDataDir || undefined,
    dshHomeDir: args.dshHomeDir || undefined,
  });

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatDoctorText(report));
  }

  if (report.overallStatus === DOCTOR_STATUS.FAIL) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`[MIC doctor] Fatal error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
