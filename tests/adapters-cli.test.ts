import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MicSessionStore } from '../src/mcp/sessionStore';
import {
  CAPABILITY_TIERS,
  getAdapter,
  listAdapterIds,
  registerAdapter,
  resolveRuntimeCapabilityTier,
} from '../adapters/index.mjs';
import { runInstallCli } from '../install.mjs';
import { CONFIRM_PURGE_MIC_DATA_TOKEN } from '../scripts/lib/manifest.mjs';
import { resolveEnvPaths } from '../scripts/lib/paths.mjs';
import { runUninstallCli } from '../uninstall.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function invokeInstall(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runInstallCli(argv, {
    stdout: (m) => out.push(m),
    stderr: (m) => err.push(m),
  });
  return {
    code,
    stdout: out.join('\n'),
    stderr: err.join('\n'),
  };
}

function invokeUninstall(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runUninstallCli(argv, {
    stdout: (m) => out.push(m),
    stderr: (m) => err.push(m),
  });
  return {
    code,
    stdout: out.join('\n'),
    stderr: err.join('\n'),
  };
}

describe('Make It Clear v0.6.0-beta.1 — Extensible Client Adapters & Unified CLI', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-adapters-cli-'));
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('classifies capability tiers by real MCP handshake protocol capabilities rather than client name', () => {
    expect(Object.keys(CAPABILITY_TIERS)).toEqual(['A', 'B', 'C', 'D']);
    expect(listAdapterIds()).toEqual([
      'antigravity',
      'workbuddy',
      'deepseek',
      'claude-desktop',
      'cursor',
      'claude-code',
      'gemini-cli',
      'generic',
      'chatgpt-desktop',
    ]);

    // Never guess by clientInfo.name: a client named "antigravity" that omits UI extensions gets Tier B
    const nameOnlyNoUi = resolveRuntimeCapabilityTier({
      clientInfo: { name: 'antigravity', version: '1.0.0' },
      supportsMcpAppsUi: false,
      supportsAntigravityAuxPane: false,
    });
    expect(nameOnlyNoUi.negotiated).toBe(true);
    expect(nameOnlyNoUi.tier).toBe('B');

    // Conversely, an unknown future client that declares `io.modelcontextprotocol/ui` gets Tier A
    const unknownWithMcpApps = resolveRuntimeCapabilityTier({
      clientInfo: { name: 'future-custom-ide', version: '2.0.0' },
      supportsMcpAppsUi: true,
      supportsAntigravityAuxPane: false,
    });
    expect(unknownWithMcpApps.negotiated).toBe(true);
    expect(unknownWithMcpApps.tier).toBe('A');

    // Honest verification status: unverified clients on current hardware report pending_real_device
    expect(getAdapter('cursor')?.detect(resolveEnvPaths({ homeDir: tmpRoot })).verification.status).toBe(
      'pending_real_device'
    );
    expect(
      getAdapter('antigravity')?.detect(resolveEnvPaths({ platform: 'darwin', homeDir: tmpRoot }))
        .verification.status
    ).toBe('verified');
    expect(
      getAdapter('antigravity')?.detect(resolveEnvPaths({ platform: 'linux', homeDir: tmpRoot }))
        .verification.status
    ).toBe('pending_real_device');
  });

  it('strictly forbids default auto-install and multi-client batch install even when multiple clients are detected', () => {
    const homeDir = path.join(tmpRoot, 'home');
    fs.mkdirSync(path.join(homeDir, '.cursor'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.workbuddy'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.dsh'), { recursive: true });

    // 1. Omitting `--client` and `--detect` MUST refuse and write nothing
    const noClient = invokeInstall(['--home-dir', homeDir, '--json']);
    expect(noClient.code).toBe(1);
    expect(JSON.parse(noClient.stdout).code).toBe('CLIENT_REQUIRED');

    // 2. `--client all` MUST be rejected
    const allClients = invokeInstall(['--client', 'all', '--home-dir', homeDir, '--json']);
    expect(allClients.code).toBe(1);
    expect(JSON.parse(allClients.stdout).code).toBe('BATCH_INSTALL_FORBIDDEN');

    // 3. Comma-separated or repeated `--client` flags MUST be rejected
    const commaClients = invokeInstall([
      '--client',
      'cursor,workbuddy',
      '--home-dir',
      homeDir,
      '--json',
    ]);
    expect(commaClients.code).toBe(1);
    expect(JSON.parse(commaClients.stdout).code).toBe('BATCH_INSTALL_FORBIDDEN');

    const multiFlags = invokeInstall([
      '--client',
      'cursor',
      '--client',
      'workbuddy',
      '--home-dir',
      homeDir,
      '--json',
    ]);
    expect(multiFlags.code).toBe(1);
    expect(JSON.parse(multiFlags.stdout).code).toBe('BATCH_INSTALL_FORBIDDEN');

    // Verify none of the detected client directories had config files created
    expect(fs.existsSync(path.join(homeDir, '.cursor', 'mcp.json'))).toBe(false);
    expect(fs.existsSync(path.join(homeDir, '.workbuddy', 'mcp.json'))).toBe(false);
  });

  it('guarantees --dry-run validates configs and plans actions with zero filesystem mutations', () => {
    const homeDir = path.join(tmpRoot, 'dryrun-home');
    const envPaths = resolveEnvPaths({ homeDir });

    for (const target of ['antigravity', 'workbuddy', 'deepseek', 'cursor', 'generic']) {
      const res = invokeInstall([
        '--client',
        target,
        '--dry-run',
        '--home-dir',
        homeDir,
        '--json',
      ]);
      expect(res.code).toBe(0);
      const parsed = JSON.parse(res.stdout);
      expect(parsed.dryRun).toBe(true);
      expect(parsed.actionsPlanned.length).toBeGreaterThan(0);
    }

    // Not a single directory or file may have been created on disk
    expect(fs.existsSync(envPaths.micHome)).toBe(false);
    expect(fs.existsSync(homeDir)).toBe(false);
  });

  it('handles Tier D (chatgpt-desktop) honestly with zero config writes and standalone Web guidance', () => {
    const homeDir = path.join(tmpRoot, 'tier-d-home');
    const chatGptSupportDir = path.join(
      homeDir,
      'Library',
      'Application Support',
      'com.openai.chat'
    );
    fs.mkdirSync(chatGptSupportDir, { recursive: true });

    const detectRes = invokeInstall([
      '--detect',
      '--json',
      '--platform',
      'darwin',
      '--home-dir',
      homeDir,
    ]);
    expect(detectRes.code).toBe(0);
    const detectJson = JSON.parse(detectRes.stdout);
    expect(detectJson.clients['chatgpt-desktop'].detected).toBe(true);
    expect(detectJson.clients['chatgpt-desktop'].tier).toBe('D');

    const installRes = invokeInstall([
      '--client',
      'chatgpt-desktop',
      '--platform',
      'darwin',
      '--home-dir',
      homeDir,
      '--json',
    ]);
    expect(installRes.code).toBe(0);
    const installJson = JSON.parse(installRes.stdout);
    expect(installJson.result.tier).toBe('D');
    expect(installJson.result.installed).toBe(false);
    expect(installJson.result.standaloneWebGuide.length).toBeGreaterThan(0);

    // Must not create <MIC_HOME> or write inside com.openai.chat
    const envPaths = resolveEnvPaths({ platform: 'darwin', homeDir });
    expect(fs.existsSync(envPaths.micHome)).toBe(false);
    expect(fs.readdirSync(chatGptSupportDir)).toEqual([]);
  });

  it('simulates Windows (including MSIX Claude Desktop), macOS, and Linux multi-adapter lifecycle end-to-end', () => {
    // 1. Simulated Windows environment with Windows Store MSIX Claude Desktop + WorkBuddy Intl + DeepSeek + Gemini CLI
    const winHome = path.join(tmpRoot, 'win-home');
    const msixClaudeDir = path.join(
      winHome,
      'AppData',
      'Local',
      'Packages',
      'Claude_pzs8sxrjxfjjc',
      'LocalCache',
      'Roaming',
      'Claude'
    );
    fs.mkdirSync(msixClaudeDir, { recursive: true });
    fs.mkdirSync(path.join(winHome, '.workbuddy-ai'), { recursive: true });
    fs.mkdirSync(path.join(winHome, '.dsh', 'profiles', 'web'), { recursive: true });
    fs.mkdirSync(path.join(winHome, '.gemini'), { recursive: true });
    fs.writeFileSync(
      path.join(winHome, '.gemini', 'settings.json'),
      JSON.stringify({ theme: 'Default', selectedAuthType: 'oauth-personal' }, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      path.join(winHome, '.claude.json'),
      JSON.stringify({ oauthAccount: { email: 'test@example.com' }, projects: {} }, null, 2),
      'utf8'
    );

    const detectWin = invokeInstall([
      '--detect',
      '--json',
      '--platform',
      'win32',
      '--home-dir',
      winHome,
    ]);
    expect(detectWin.code).toBe(0);
    const reportWin = JSON.parse(detectWin.stdout);
    expect(reportWin.simulatedPlatform).toBe(process.platform !== 'win32');
    expect(reportWin.clients['claude-desktop'].detected).toBe(true);
    expect(reportWin.clients['claude-desktop'].variant).toBe('msix');
    expect(reportWin.clients['claude-desktop'].configPath).toBe(
      path.join(msixClaudeDir, 'claude_desktop_config.json')
    );

    // Install across claude-desktop (MSIX), workbuddy (.workbuddy-ai), deepseek, claude-code, gemini-cli, generic, antigravity
    for (const target of [
      'claude-desktop',
      'workbuddy',
      'deepseek',
      'claude-code',
      'gemini-cli',
      'generic',
      'antigravity',
    ]) {
      const first = invokeInstall([
        '--client',
        target,
        '--platform',
        'win32',
        '--home-dir',
        winHome,
        '--json',
      ]);
      expect(first.code).toBe(0);
      expect(JSON.parse(first.stdout).result.action).toBe('created');

      // Repeat install must be idempotent (`unchanged`)
      const second = invokeInstall([
        '--client',
        target,
        '--platform',
        'win32',
        '--home-dir',
        winHome,
        '--json',
      ]);
      expect(second.code).toBe(0);
      expect(JSON.parse(second.stdout).result.action).toBe('unchanged');
    }

    // Existing non-MCP settings in ~/.gemini/settings.json and ~/.claude.json must be preserved
    const geminiSettings = JSON.parse(
      fs.readFileSync(path.join(winHome, '.gemini', 'settings.json'), 'utf8')
    );
    expect(geminiSettings.theme).toBe('Default');
    expect(geminiSettings.mcpServers['make-it-clear']).toBeDefined();

    const claudeCodeSettings = JSON.parse(
      fs.readFileSync(path.join(winHome, '.claude.json'), 'utf8')
    );
    expect(claudeCodeSettings.oauthAccount.email).toBe('test@example.com');
    expect(claudeCodeSettings.mcpServers['make-it-clear']).toBeDefined();

    // Add user session data into `<MIC_HOME>/data/` and a custom user file inside Antigravity plugin dir
    const winEnv = resolveEnvPaths({ platform: 'win32', homeDir: winHome });
    const store = new MicSessionStore(winEnv.dataDir);
    const session = store.openSession({ demo: true });
    store.submit({
      sessionId: session.sessionId,
      imageVersion: session.imageVersion,
      revision: 1,
      annotations: [{ id: '1', x: 0.25, y: 0.5, text: '跨适配器保留数据验证' }],
    });

    const agyUserFile = path.join(
      winHome,
      '.gemini',
      'config',
      'plugins',
      'make-it-clear',
      'my-custom-note.txt'
    );
    fs.writeFileSync(agyUserFile, 'keep me safe', 'utf8');

    // Attempt `--purge-data` while only uninstalling one client -> must refuse with ACTIVE_CLIENTS_REMAIN
    const badActivePurge = invokeUninstall([
      '--client',
      'cursor',
      '--purge-data',
      '--confirm-purge',
      CONFIRM_PURGE_MIC_DATA_TOKEN,
      '--platform',
      'win32',
      '--home-dir',
      winHome,
      '--json',
    ]);
    expect(badActivePurge.code).toBe(1);
    expect(JSON.parse(badActivePurge.stdout).code).toBe('ACTIVE_CLIENTS_REMAIN');

    // Uninstall all clients WITHOUT `--purge-data` -> preserves user custom file AND `<MIC_HOME>/data/`
    const uninstallAll = invokeUninstall([
      '--client',
      'all',
      '--platform',
      'win32',
      '--home-dir',
      winHome,
      '--json',
    ]);
    expect(uninstallAll.code).toBe(0);
    const uninstallAllJson = JSON.parse(uninstallAll.stdout);
    expect(uninstallAllJson.dataPreserved).toBe(true);
    expect(uninstallAllJson.remainingClients).toEqual([]);
    expect(fs.existsSync(agyUserFile)).toBe(true);
    expect(fs.existsSync(winEnv.runtimeServerPath)).toBe(false);

    // User session in `<MIC_HOME>/data/` is still 100% readable
    const storeVerify = new MicSessionStore(winEnv.dataDir);
    expect(storeVerify.getSubmission(session.sessionId, 1).payload.items[0].userText).toBe(
      '跨适配器保留数据验证'
    );

    // `--purge-data` without confirmation token fails closed
    const unconfirmedPurge = invokeUninstall([
      '--purge-data',
      '--platform',
      'win32',
      '--home-dir',
      winHome,
      '--json',
    ]);
    expect(unconfirmedPurge.code).toBe(1);
    expect(JSON.parse(unconfirmedPurge.stdout).code).toBe('PURGE_CONFIRMATION_REQUIRED');

    // Confirmed data purge succeeds cleanly
    const confirmedPurge = invokeUninstall([
      '--purge-data',
      '--confirm-purge',
      CONFIRM_PURGE_MIC_DATA_TOKEN,
      '--remove-backups-and-logs',
      '--platform',
      'win32',
      '--home-dir',
      winHome,
      '--json',
    ]);
    expect(confirmedPurge.code).toBe(0);
    expect(fs.existsSync(winEnv.dataDir)).toBe(false);
  });

  it('supports registering custom external adapters and executing legacy install-mac/install-win CLI entrypoints', () => {
    // 1. Extensibility via `registerAdapter`
    registerAdapter({
      id: 'zed-preview-test',
      displayName: 'Zed Preview (Test Extension)',
      baselineTier: 'C',
      tierInfo: CAPABILITY_TIERS.C,
      detect: () => ({
        clientId: 'zed-preview-test',
        displayName: 'Zed Preview (Test Extension)',
        detected: false,
        tier: 'C',
        tierLabel: CAPABILITY_TIERS.C.label,
        verification: { status: 'pending_real_device', label: '待真机验证' },
        configPath: null,
        micConfigured: false,
        micOwned: false,
      }),
      install: () => ({
        clientId: 'zed-preview-test',
        displayName: 'Zed Preview (Test Extension)',
        tier: 'C',
        installed: false,
        action: 'tier_d_standalone_guidance',
        configPath: null,
        backupPath: null,
        nextSteps: [],
      }),
    });
    expect(getAdapter('zed-preview-test')?.displayName).toBe('Zed Preview (Test Extension)');

    // 2. Real subprocess execution of legacy `install-mac.mjs`, `install-win.mjs`, `uninstall-mac.mjs`, `uninstall-win.mjs`
    const subHome = path.join(tmpRoot, 'subprocess-home');
    const installMacOut = execFileSync(
      process.execPath,
      [
        path.join(repoRoot, 'install-mac.mjs'),
        '--client',
        'cursor',
        '--home-dir',
        subHome,
        '--json',
      ],
      { encoding: 'utf8' }
    );
    expect(JSON.parse(installMacOut).result.action).toBe('created');

    const detectWinOut = execFileSync(
      process.execPath,
      [
        path.join(repoRoot, 'install-win.mjs'),
        '--detect',
        '--home-dir',
        subHome,
        '--json',
      ],
      { encoding: 'utf8' }
    );
    expect(JSON.parse(detectWinOut).configuredClients).toContain('cursor');

    const uninstallOut = execFileSync(
      process.execPath,
      [
        path.join(repoRoot, 'uninstall-mac.mjs'),
        '--client',
        'cursor',
        '--home-dir',
        subHome,
        '--json',
      ],
      { encoding: 'utf8' }
    );
    expect(JSON.parse(uninstallOut).remainingClients).toEqual([]);
  });

  it('unifies Tier A/B capability judgment (aux_pane alone => Tier B) and distinguishes installStatus semantics', async () => {
    const { resolveRuntimeCapabilityTier } = await import('../adapters/index.mjs');
    const { runDoctor } = await import('../doctor.mjs');

    // 1. Declaring aux_pane WITHOUT io.modelcontextprotocol/ui must be Tier B across adapter & doctor
    const auxOnly = resolveRuntimeCapabilityTier({
      supportsMcpAppsUi: false,
      supportsAntigravityAuxPane: true,
      clientInfo: { name: 'custom-aux-host', version: '1.0.0' },
    });
    expect(auxOnly.tier).toBe('B');
    expect(auxOnly.supportsEmbeddedUi).toBe(false);

    // Declaring io.modelcontextprotocol/ui enables Tier A
    const mcpUi = resolveRuntimeCapabilityTier({
      supportsMcpAppsUi: true,
      supportsAntigravityAuxPane: true,
      clientInfo: { name: 'antigravity', version: '1.0.0' },
    });
    expect(mcpUi.tier).toBe('A');
    expect(mcpUi.supportsEmbeddedUi).toBe(true);

    // Doctor reads handshake.json and matches the exact same Tier B verdict for aux_pane-only
    const docHome = path.join(tmpRoot, 'home-cap-doctor');
    const docMicHome = path.join(tmpRoot, 'mic-cap-doctor');
    const docDataDir = path.join(docMicHome, 'data');
    fs.mkdirSync(docDataDir, { recursive: true });
    fs.writeFileSync(
      path.join(docDataDir, 'handshake.json'),
      JSON.stringify({
        recordedAt: new Date().toISOString(),
        clientInfo: { name: 'aux-only-host', version: '0.1' },
        supportsMcpAppsUi: false,
        supportsAntigravityAuxPane: true,
      }),
      'utf8'
    );
    const docReport = await runDoctor({
      homeDir: docHome,
      micHome: docMicHome,
      skipRuntimeTests: true,
    });
    expect(docReport.runtimeCapability.tier).toBe('B');
    expect(docReport.runtimeCapability.supportsEmbeddedUi).toBe(false);

    // 2. Tier D guidance returns installed=false & installStatus='guidance_only', never "installed"
    const tierDJson = invokeInstall([
      '--client',
      'chatgpt-desktop',
      '--home-dir',
      docHome,
      '--mic-home',
      docMicHome,
      '--json',
    ]);
    expect(tierDJson.code).toBe(0);
    const parsedD = JSON.parse(tierDJson.stdout);
    expect(parsedD.installed).toBe(false);
    expect(parsedD.installStatus).toBe('guidance_only');
    expect(parsedD.result.installed).toBe(false);

    const tierDHuman = invokeInstall([
      '--client',
      'chatgpt-desktop',
      '--home-dir',
      docHome,
      '--mic-home',
      docMicHome,
    ]);
    expect(tierDHuman.code).toBe(0);
    expect(tierDHuman.stdout).toContain('installed=false');
    expect(tierDHuman.stdout).toContain('未安装客户端插件');

    // 3. Dry-run on workbuddy returns installed=false, installStatus='planned', runtimeInstalled=false, clientConfigured=false
    const wbDry = invokeInstall([
      '--client',
      'workbuddy',
      '--dry-run',
      '--home-dir',
      docHome,
      '--mic-home',
      docMicHome,
      '--json',
    ]);
    expect(wbDry.code).toBe(0);
    const parsedDry = JSON.parse(wbDry.stdout);
    expect(parsedDry.installed).toBe(false);
    expect(parsedDry.installStatus).toBe('planned');
    expect(parsedDry.runtimeInstalled).toBe(false);
    expect(parsedDry.clientConfigured).toBe(false);
    expect(parsedDry.result.installed).toBe(false);
    expect(parsedDry.result.installStatus).toBe('planned');

    // 4. Generic adapter returns installed=false, installStatus='snippet_generated', runtimeInstalled=true, clientConfigured=false, manualMergeRequired=true
    const genericRes = invokeInstall([
      '--client',
      'generic',
      '--home-dir',
      docHome,
      '--mic-home',
      docMicHome,
      '--json',
    ]);
    expect(genericRes.code).toBe(0);
    const parsedGeneric = JSON.parse(genericRes.stdout);
    expect(parsedGeneric.installed).toBe(false);
    expect(parsedGeneric.installStatus).toBe('snippet_generated');
    expect(parsedGeneric.runtimeInstalled).toBe(true);
    expect(parsedGeneric.clientConfigured).toBe(false);
    expect(parsedGeneric.manualMergeRequired).toBe(true);
    expect(parsedGeneric.result.installed).toBe(false);
    expect(parsedGeneric.result.installStatus).toBe('snippet_generated');

    // 4b. Immediately running --detect after generic snippet generation MUST NOT report
    //     micConfigured=true or "已真机验证 [已配置 MIC]" — must report "已生成片段，待合并"
    const detectAfterGenericJson = invokeInstall([
      '--detect',
      '--home-dir',
      docHome,
      '--mic-home',
      docMicHome,
      '--json',
    ]);
    expect(detectAfterGenericJson.code).toBe(0);
    const parsedDetectAfterGeneric = JSON.parse(detectAfterGenericJson.stdout);
    expect(parsedDetectAfterGeneric.clients.generic.micConfigured).toBe(false);
    expect(parsedDetectAfterGeneric.clients.generic.clientConfigured).toBe(false);
    expect(parsedDetectAfterGeneric.clients.generic.snippetExists).toBe(true);
    expect(parsedDetectAfterGeneric.clients.generic.snippetGenerated).toBe(true);
    expect(parsedDetectAfterGeneric.clients.generic.runtimeInstalled).toBe(true);
    expect(parsedDetectAfterGeneric.clients.generic.verification.status).toBe('pending_real_device');

    const detectAfterGenericHuman = invokeInstall([
      '--detect',
      '--home-dir',
      docHome,
      '--mic-home',
      docMicHome,
    ]);
    expect(detectAfterGenericHuman.code).toBe(0);
    const genericLine = detectAfterGenericHuman.stdout
      .split('\n')
      .find((line) => line.trimStart().startsWith('- generic'));
    expect(genericLine).toBeTruthy();
    expect(genericLine).toContain('[已生成片段，待合并]');
    expect(genericLine).not.toContain('[已配置 MIC]');
    expect(genericLine).not.toContain('已真机验证');

    // 4c. AI guide documents must use actual runtime error codes (FOREIGN_SAME_NAME_SERVICE, UNSUPPORTED_YAML)
    const installForAi = fs.readFileSync(path.join(repoRoot, 'INSTALL-FOR-AI.md'), 'utf8');
    const agentRules = fs.readFileSync(path.join(repoRoot, 'AGENT-RULES.md'), 'utf8');
    expect(installForAi).not.toContain('FOREIGN_SERVER_COLLISION');
    expect(agentRules).not.toContain('FOREIGN_SERVER_COLLISION');
    expect(installForAi).toContain('FOREIGN_SAME_NAME_SERVICE');
    expect(installForAi).toContain('UNSUPPORTED_YAML');
    expect(installForAi).toContain('migration.warnings');
    expect(installForAi).toContain('migration.conflicts');
    expect(agentRules).toContain('FOREIGN_SAME_NAME_SERVICE');
    expect(agentRules).toContain('UNSUPPORTED_YAML');

    // 5. Normal install returns installed=true, installStatus='installed', runtimeInstalled=true, clientConfigured=true
    const okInstall = invokeInstall([
      '--client',
      'cursor',
      '--home-dir',
      docHome,
      '--mic-home',
      docMicHome,
      '--json',
    ]);
    expect(okInstall.code).toBe(0);
    const parsedOk = JSON.parse(okInstall.stdout);
    expect(parsedOk.installed).toBe(true);
    expect(parsedOk.installStatus).toBe('installed');
    expect(parsedOk.runtimeInstalled).toBe(true);
    expect(parsedOk.clientConfigured).toBe(true);
    expect(parsedOk.manualMergeRequired).toBe(false);

    // 6. Failed install returns ok=false, installed=false, installStatus='failed'
    const failedInstall = invokeInstall(['--client', 'nonexistent-client', '--json']);
    expect(failedInstall.code).toBe(1);
    const parsedFail = JSON.parse(failedInstall.stdout);
    expect(parsedFail.ok).toBe(false);
    expect(parsedFail.installed).toBe(false);
    expect(parsedFail.installStatus).toBe('failed');
    expect(parsedFail.runtimeInstalled).toBe(false);
    expect(parsedFail.clientConfigured).toBe(false);
  });
});
