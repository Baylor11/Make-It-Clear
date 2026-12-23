/**
 * ChatGPT Desktop / Non-Local-Stdio Client Reserved Adapter — Tier D.
 *
 * Principle: Never pretend a client supports local stdio MCP configuration when it does not,
 * and never touch undocumented internal app files. Instead, detect the client honestly, explain
 * why local stdio MCP cannot be auto-registered today, and provide the standalone offline Web
 * edition workflow while reserving the standard adapter hook for future official local MCP support.
 */
import fs from 'node:fs';
import path from 'node:path';
import { CAPABILITY_TIERS, resolveVerificationStatus } from './shared.mjs';

const VERIFICATION_BY_PLATFORM = {
  darwin: 'pending_real_device',
  win32: 'pending_real_device',
  linux: 'pending_real_device',
};

function detectChatGptDesktopPresence(envPaths) {
  if (envPaths.platform === 'darwin') {
    const appSupport = path.join(
      envPaths.homeDir,
      'Library',
      'Application Support',
      'com.openai.chat'
    );
    return (
      fs.existsSync(appSupport) ||
      (!envPaths.homeOverridden && fs.existsSync('/Applications/ChatGPT.app'))
    );
  }

  if (envPaths.platform === 'win32') {
    const roaming = path.join(envPaths.appDataDir, 'ChatGPT');
    if (fs.existsSync(roaming)) return true;
    const packagesDir = path.join(envPaths.localAppDataDir, 'Packages');
    if (fs.existsSync(packagesDir)) {
      try {
        return fs
          .readdirSync(packagesDir)
          .some((name) => name.startsWith('OpenAI.ChatGPT-Desktop'));
      } catch {
        return false;
      }
    }
  }

  return false;
}

export const chatgptDesktopAdapter = {
  id: 'chatgpt-desktop',
  aliases: ['chatgpt', 'web-only'],
  displayName: 'ChatGPT Desktop / Web-Only Clients',
  baselineTier: 'D',
  supportsLocalStdioInstall: false,
  tierInfo: CAPABILITY_TIERS.D,
  verificationByPlatform: VERIFICATION_BY_PLATFORM,
  capabilityNotes:
    'Does not currently expose a user-writable local stdio MCP config file (only remote HTTPS connectors in supported plans). Reserved extension slot + honest Tier D standalone Web fallback.',

  detect(envPaths) {
    const detected = detectChatGptDesktopPresence(envPaths);
    return {
      clientId: this.id,
      displayName: this.displayName,
      detected,
      supportsLocalStdioInstall: false,
      tier: this.baselineTier,
      tierLabel: this.tierInfo.label,
      verification: resolveVerificationStatus(VERIFICATION_BY_PLATFORM, envPaths.platform),
      configPath: null,
      micConfigured: false,
      micOwned: false,
      honestLimitation:
        '该客户端目前未开放本地用户级 stdio MCP 配置文件直连；Make It Clear 不会写入任何非官方内部目录，推荐使用纯本地单文件离线网页版（发行包直接双击 web/Make-It-Clear-Offline.html；源码包执行 npm run build:web:standalone 后双击 dist-standalone/Make-It-Clear-Offline.html）。',
    };
  },

  install({ packageRoot }) {
    const releaseOfflineHtml = packageRoot
      ? path.join(packageRoot, 'web', 'Make-It-Clear-Offline.html')
      : null;
    const sourceOfflineHtml = packageRoot
      ? path.join(packageRoot, 'dist-standalone', 'Make-It-Clear-Offline.html')
      : null;
    const detectedOfflinePath =
      releaseOfflineHtml && fs.existsSync(releaseOfflineHtml)
        ? releaseOfflineHtml
        : sourceOfflineHtml && fs.existsSync(sourceOfflineHtml)
          ? sourceOfflineHtml
          : 'web/Make-It-Clear-Offline.html (发行包) 或 dist-standalone/Make-It-Clear-Offline.html (源码构建后)';

    return {
      clientId: this.id,
      displayName: this.displayName,
      tier: this.baselineTier,
      installed: false,
      installStatus: 'guidance_only',
      runtimeInstalled: false,
      clientConfigured: false,
      manualMergeRequired: false,
      action: 'tier_d_standalone_guidance',
      configPath: null,
      backupPath: null,
      reason:
        'ChatGPT Desktop 及纯网页对话端目前未开放本地 stdio MCP 配置文件接口。遵循诚实兼容与零越权原则，MIC 未修改任何系统或客户端文件。',
      standaloneWebGuide: [
        '方案 A（发行包推荐 · 零依赖双击打开）：直接双击发行包内的 `web/Make-It-Clear-Offline.html`（无需 Node.js、无需联网、无需本地服务器，100% 本地隐私）。',
        '方案 B（源码仓库构建）：在源码根目录运行 `npm run build:web:standalone` 后，双击打开 `dist-standalone/Make-It-Clear-Offline.html`（或运行 `npm run preview` 本地预览）。',
        `当前检测到的离线网页版路径：${detectedOfflinePath}`,
        '使用方式：在网页版中点选/框选图片并输入修改意见后，点击「导出 AI 结构化提示词 / 带标注参考图」，直接粘贴到 ChatGPT 对话框即可获得同等级像素与归一化坐标精度。',
        '扩展预留：当客户端未来正式开放本地 stdio MCP 配置文件规范后，可通过本适配器（adapters/chatgpt-desktop.mjs）无缝升级至 B级 / A级。',
      ],
      nextSteps: [
        '无需重启 ChatGPT Desktop（未写入任何本地 MCP 配置文件）。',
        '若你同时安装了 Antigravity、Cursor、WorkBuddy、DeepSeek Harness 或 Claude Desktop，可显式指定对应 `--client <name>` 安装本地 MCP 插件。',
      ],
    };
  },

  prepareUninstall() {
    return {
      configPath: null,
      removeClientConfigFn: () => ({
        action: 'not_applicable_tier_d',
        configPath: null,
      }),
      fallbackManagedFiles: null,
      fallbackManagedDirs: null,
    };
  },
};
