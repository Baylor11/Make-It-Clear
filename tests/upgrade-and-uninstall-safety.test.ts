import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executeInstall } from '../install.mjs';
import { executeUninstall } from '../uninstall.mjs';
import { ConfigSafetyError } from '../scripts/lib/configFormats.mjs';
import { resolveEnvPaths } from '../scripts/lib/paths.mjs';
import { MicSessionStore } from '../src/mcp/sessionStore';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const releaseBundleDir = path.join(repoRoot, 'release', 'make-it-clear');

function expectSafetyErrorCode(fn: () => unknown, expectedCode: string): void {
  let caught: unknown = null;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(ConfigSafetyError);
  expect((caught as ConfigSafetyError).code).toBe(expectedCode);
}

/**
 * Creates a realistic legacy Antigravity plugin directory with valid `version.json`
 * (no `install-manifest.json`), matching authentic MIC plugin files so individual
 * file integrity can be verified without blind trust.
 */
function createLegacyAntigravityPluginDir(pluginDir: string): void {
  fs.mkdirSync(path.join(pluginDir, 'dist'), { recursive: true });
  fs.mkdirSync(path.join(pluginDir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(pluginDir, 'skills', 'make-it-clear'), { recursive: true });

  fs.writeFileSync(
    path.join(pluginDir, 'plugin.json'),
    JSON.stringify(
      {
        name: 'make-it-clear',
        displayName: 'Make It Clear',
        version: '0.5.0-alpha.2',
        description: 'Visual image annotation inside Antigravity',
        logo: 'assets/logo.svg',
      },
      null,
      2
    ),
    'utf8'
  );
  fs.writeFileSync(
    path.join(pluginDir, 'mcp_config.json'),
    JSON.stringify(
      {
        mcpServers: {
          mic: {
            command: 'node',
            args: ['${PLUGIN_ROOT}/dist/server.mjs', '--data-dir', '${PLUGIN_DATA}'],
          },
        },
      },
      null,
      2
    ),
    'utf8'
  );
  fs.writeFileSync(
    path.join(pluginDir, 'dist', 'server.mjs'),
    '// legacy v0.5.0-alpha.2 bundle\nexport const URI = "ui://make-it-clear/editor.html";\n// mic_open mic_get\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(pluginDir, 'dist', 'app.html'),
    '<!doctype html><html><body>Legacy MIC v0.5.0-alpha.2</body></html>',
    'utf8'
  );
  fs.copyFileSync(
    path.join(releaseBundleDir, 'dist', 'THIRD-PARTY-NOTICES.txt'),
    path.join(pluginDir, 'dist', 'THIRD-PARTY-NOTICES.txt')
  );
  fs.copyFileSync(
    path.join(releaseBundleDir, 'assets', 'logo.svg'),
    path.join(pluginDir, 'assets', 'logo.svg')
  );
  fs.copyFileSync(
    path.join(releaseBundleDir, 'assets', 'sample-three-bars.png'),
    path.join(pluginDir, 'assets', 'sample-three-bars.png')
  );
  fs.copyFileSync(
    path.join(releaseBundleDir, 'LICENSE'),
    path.join(pluginDir, 'LICENSE')
  );
  fs.copyFileSync(
    path.join(releaseBundleDir, 'skills', 'make-it-clear', 'SKILL.md'),
    path.join(pluginDir, 'skills', 'make-it-clear', 'SKILL.md')
  );

  const tracked = [
    'dist/server.mjs',
    'dist/app.html',
    'dist/THIRD-PARTY-NOTICES.txt',
    'assets/logo.svg',
    'assets/sample-three-bars.png',
    'skills/make-it-clear/SKILL.md',
    'plugin.json',
    'mcp_config.json',
    'LICENSE',
  ];
  const files: Record<string, string> = {};
  for (const rel of tracked) {
    const abs = path.join(pluginDir, ...rel.split('/'));
    files[rel] = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
  }
  fs.writeFileSync(
    path.join(pluginDir, 'version.json'),
    JSON.stringify({ name: 'make-it-clear', version: '0.5.0-alpha.2', files }, null, 2),
    'utf8'
  );
}

describe('Make It Clear v0.6.0-beta.2 — Legacy Upgrade Migration & Safe Uninstall', () => {
  let sandboxRoot: string;

  beforeEach(() => {
    sandboxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-upgrade-uninstall-'));
  });

  afterEach(() => {
    fs.rmSync(sandboxRoot, { recursive: true, force: true });
  });

  it('upgrades authentic legacy v0.5.0-alpha.2 Antigravity plugin with --upgrade while rejecting foreign plugins', () => {
    const homeDir = path.join(sandboxRoot, 'home-agy');
    const micHome = path.join(sandboxRoot, 'mic-home-agy');
    const pluginDir = path.join(homeDir, '.gemini', 'config', 'plugins', 'make-it-clear');

    createLegacyAntigravityPluginDir(pluginDir);
    // User-authored custom file inside plugin dir must survive upgrade
    const userNote = path.join(pluginDir, 'user-custom-note.md');
    fs.writeFileSync(userNote, '# My personal note\nKeep me!\n', 'utf8');

    // Without --upgrade: must ask for --upgrade (not FOREIGN_SAME_NAME_SERVICE)
    expectSafetyErrorCode(
      () =>
        executeInstall({
          client: 'antigravity',
          packageRoot: repoRoot,
          platform: 'darwin',
          homeDir,
          micHome,
        }),
      'UPGRADE_REQUIRED'
    );

    // With --upgrade: succeeds cleanly and upgrades to v0.6.0-beta.2
    const upgraded = executeInstall({
      client: 'antigravity',
      packageRoot: repoRoot,
      platform: 'darwin',
      homeDir,
      micHome,
      upgrade: true,
    });
    expect(upgraded.ok).toBe(true);
    expect(upgraded.mode).toBe('install');
    if (upgraded.mode !== 'install') throw new Error('expected install mode');
    expect(upgraded.result.action).toBe('updated');
    const newPluginJson = JSON.parse(fs.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8'));
    expect(newPluginJson.version).toBe('0.6.0-beta.3');
    expect(fs.readFileSync(userNote, 'utf8')).toContain('Keep me!');

    // Foreign same-name plugin directory must still be rejected even with --upgrade
    const foreignHome = path.join(sandboxRoot, 'home-foreign-agy');
    const foreignPluginDir = path.join(foreignHome, '.gemini', 'config', 'plugins', 'make-it-clear');
    fs.mkdirSync(path.join(foreignPluginDir, 'dist'), { recursive: true });
    fs.writeFileSync(
      path.join(foreignPluginDir, 'plugin.json'),
      JSON.stringify({ name: 'make-it-clear', displayName: 'Make It Clear', version: '9.9.9' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(foreignPluginDir, 'mcp_config.json'),
      JSON.stringify({ mcpServers: { other: { command: 'python3', args: ['foreign.py'] } } }),
      'utf8'
    );
    fs.writeFileSync(path.join(foreignPluginDir, 'dist', 'server.mjs'), 'console.log("foreign");', 'utf8');
    fs.writeFileSync(path.join(foreignPluginDir, 'dist', 'app.html'), '<html>foreign</html>', 'utf8');

    expectSafetyErrorCode(
      () =>
        executeInstall({
          client: 'antigravity',
          packageRoot: repoRoot,
          platform: 'darwin',
          homeDir: foreignHome,
          micHome: path.join(sandboxRoot, 'mic-home-foreign'),
          upgrade: true,
        }),
      'FOREIGN_SAME_NAME_SERVICE'
    );
  });

  it('migrates WorkBuddy legacy mic-data on --upgrade, rewrites internal paths, preserves old data, and serves mic_get after restart', async () => {
    const homeDir = path.join(sandboxRoot, 'home-wb');
    const micHome = path.join(sandboxRoot, 'mic-home-wb');
    const legacyPkgDir = path.join(sandboxRoot, 'legacy-Universal-v0.5.0-alpha.2');
    const legacyDataDir = path.join(legacyPkgDir, 'mic-data');
    const legacyServerPath = path.join(legacyPkgDir, 'make-it-clear', 'dist', 'server.mjs');
    fs.mkdirSync(path.dirname(legacyServerPath), { recursive: true });
    fs.writeFileSync(legacyServerPath, '// legacy server\n', 'utf8');

    // 1. Create authentic legacy session, preview image, and submission in old mic-data
    const legacyStore = new MicSessionStore(legacyDataDir);
    const session = legacyStore.openSession({ demo: true, title: '旧版三蓝柱测试图' });
    const fakePreviewPath = path.join(legacyDataDir, 'images', `${session.imageVersion}-preview.jpg`);
    fs.writeFileSync(fakePreviewPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    legacyStore.submit({
      sessionId: session.sessionId,
      imageVersion: session.imageVersion,
      revision: 1,
      annotations: [
        {
          id: 'legacy-ann-1',
          x: 0.25,
          y: 0.5,
          text: '旧版批注：把第一根蓝柱改成橙色',
        },
      ],
    });

    // Inject previewImagePath field into legacy session JSON to verify preview path rewriting too
    const legacySessionJsonPath = path.join(legacyDataDir, 'sessions', `${session.sessionId}.json`);
    const rawLegacySession = JSON.parse(fs.readFileSync(legacySessionJsonPath, 'utf8'));
    rawLegacySession.previewImagePath = fakePreviewPath;
    rawLegacySession.submissions[0].image.previewImagePath = fakePreviewPath;
    fs.writeFileSync(legacySessionJsonPath, JSON.stringify(rawLegacySession, null, 2), 'utf8');

    // 2. Write legacy WorkBuddy mcp.json pointing to legacy server & legacy --data-dir
    const wbDir = path.join(homeDir, '.workbuddy');
    fs.mkdirSync(wbDir, { recursive: true });
    fs.writeFileSync(
      path.join(wbDir, 'mcp.json'),
      JSON.stringify(
        {
          mcpServers: {
            otherTool: { command: 'node', args: ['/other/tool.js'] },
            'make-it-clear': {
              command: process.execPath,
              args: [legacyServerPath, '--data-dir', legacyDataDir, '--wait-on-fallback'],
            },
          },
        },
        null,
        2
      ),
      'utf8'
    );

    // 3. Upgrade WorkBuddy to v0.6.0-beta.2
    const outcome = executeInstall({
      client: 'workbuddy',
      packageRoot: repoRoot,
      platform: 'darwin',
      homeDir,
      micHome,
      upgrade: true,
    });

    expect(outcome.ok).toBe(true);
    expect(outcome.mode).toBe('install');
    if (outcome.mode !== 'install') throw new Error('expected install mode');
    expect(outcome.result.migration?.migrated).toBe(true);
    expect(outcome.result.migration?.oldDataPreserved).toBe(true);
    expect(outcome.result.migration?.migratedSessions).toContain(session.sessionId);

    // 4. Verify legacy data directory is completely untouched
    expect(fs.existsSync(legacySessionJsonPath)).toBe(true);
    expect(fs.existsSync(fakePreviewPath)).toBe(true);

    // 5. Verify new session JSON internal paths were rewritten to <MIC_HOME>/data/
    const envPaths = resolveEnvPaths({ platform: 'darwin', homeDir, micHome });
    const migratedSessionPath = path.join(envPaths.dataDir, 'sessions', `${session.sessionId}.json`);
    expect(fs.existsSync(migratedSessionPath)).toBe(true);
    const migratedSession = JSON.parse(fs.readFileSync(migratedSessionPath, 'utf8'));
    expect(migratedSession.controlledImagePath.startsWith(envPaths.dataDir)).toBe(true);
    expect(migratedSession.previewImagePath.startsWith(envPaths.dataDir)).toBe(true);
    expect(migratedSession.submissions[0].image.controlledImagePath.startsWith(envPaths.dataDir)).toBe(true);
    expect(migratedSession.submissions[0].image.previewImagePath.startsWith(envPaths.dataDir)).toBe(true);
    expect(fs.existsSync(migratedSession.controlledImagePath)).toBe(true);
    expect(fs.existsSync(migratedSession.previewImagePath)).toBe(true);

    // 6. Launch new MCP server from <MIC_HOME>/runtime and verify mic_get reads legacy annotations!
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [envPaths.runtimeServerPath, '--data-dir', envPaths.dataDir],
    });
    const client = new Client({ name: 'upgrade-verify-client', version: '1.0.0' }, { capabilities: {} });
    try {
      await client.connect(transport);
      const getRes = await client.callTool({
        name: 'mic_get',
        arguments: { sessionId: session.sessionId },
      });
      const text = (getRes.content as Array<{ type: string; text?: string }>)
        .map((c) => c.text || '')
        .join('\n');
      expect(text).toContain('旧版批注：把第一根蓝柱改成橙色');
      expect(text).toContain('(300, 400)');
    } finally {
      await client.close();
    }
  });

  it('migrates DeepSeek Harness legacy mic-data on --upgrade and rolls back cleanly on mid-upgrade fault', () => {
    const homeDir = path.join(sandboxRoot, 'home-dsh');
    const micHome = path.join(sandboxRoot, 'mic-home-dsh');
    const dshHomeDir = path.join(homeDir, '.dsh');
    const legacyDataDir = path.join(sandboxRoot, 'old-dsh-mic-data');
    const legacyServerPath = path.join(sandboxRoot, 'old-dsh-pkg', 'make-it-clear', 'dist', 'server.mjs');

    const legacyStore = new MicSessionStore(legacyDataDir);
    const session = legacyStore.openSession({ demo: true, title: 'DeepSeek旧会话' });
    legacyStore.submit({
      sessionId: session.sessionId,
      imageVersion: session.imageVersion,
      revision: 1,
      annotations: [{ id: 'dsh-1', x: 0.5, y: 0.5, text: 'DeepSeek旧版批注保留' }],
    });

    const patchFile = path.join(dshHomeDir, 'profiles', 'web', 'cordis.patch.yml');
    fs.mkdirSync(path.dirname(patchFile), { recursive: true });
    const originalYaml = [
      '- insert:',
      '    - name: "@deepseek-ai/dsh-mcp-client"',
      '      id: mcp-make-it-clear',
      '      config:',
      '        serverName: mic',
      '        transport: stdio',
      `        command: ${JSON.stringify(process.execPath)}`,
      '        args:',
      `          - ${JSON.stringify(legacyServerPath)}`,
      "          - '--data-dir'",
      `          - ${JSON.stringify(legacyDataDir)}`,
      "          - '--wait-on-fallback'",
      '        toolCallTimeoutMs: 300000',
      '',
    ].join('\n');
    fs.writeFileSync(patchFile, originalYaml, 'utf8');

    // 1. Mid-upgrade fault injection must roll back YAML and leave legacy data intact
    expect(() =>
      executeInstall({
        client: 'deepseek',
        packageRoot: repoRoot,
        platform: 'darwin',
        homeDir,
        micHome,
        dshHomeDir,
        upgrade: true,
        faultAfterOps: 4,
      })
    ).toThrow(/Simulated transaction failure/i);
    expect(fs.readFileSync(patchFile, 'utf8')).toBe(originalYaml);
    expect(fs.existsSync(path.join(legacyDataDir, 'sessions', `${session.sessionId}.json`))).toBe(true);

    // 2. Normal --upgrade succeeds and migrates data
    const upgraded = executeInstall({
      client: 'deepseek',
      packageRoot: repoRoot,
      platform: 'darwin',
      homeDir,
      micHome,
      dshHomeDir,
      upgrade: true,
    });
    expect(upgraded.ok).toBe(true);
    expect(upgraded.mode).toBe('install');
    if (upgraded.mode !== 'install') throw new Error('expected install mode');
    expect(upgraded.result.migration?.migrated).toBe(true);

    const envPaths = resolveEnvPaths({ platform: 'darwin', homeDir, micHome, dshHomeDir });
    const newStore = new MicSessionStore(envPaths.dataDir);
    const sub = newStore.getSubmission(session.sessionId, 1);
    expect(sub.summaryText).toContain('DeepSeek旧版批注保留');
    expect(sub.image.controlledImagePath.startsWith(envPaths.dataDir)).toBe(true);
  });

  it('never deletes custom SKILL.md (even with MIC keywords) without manifest, and preserves user-modified managed files on uninstall', () => {
    // Case A: Missing manifest + user-authored SKILL.md containing "Make It Clear", "mic_open", "mic_get"
    const homeA = path.join(sandboxRoot, 'home-custom-skill');
    const micHomeA = path.join(sandboxRoot, 'MakeItClear');
    const wbDirA = path.join(homeA, '.workbuddy');
    const skillDirA = path.join(wbDirA, 'skills', 'make-it-clear');
    const customSkillA = path.join(skillDirA, 'SKILL.md');
    fs.mkdirSync(skillDirA, { recursive: true });
    const customContent = [
      '# My Custom Skill referencing Make It Clear',
      'Custom workflow using mic_open and mic_get with my own internal prompts.',
    ].join('\n');
    fs.writeFileSync(customSkillA, customContent, 'utf8');
    fs.writeFileSync(
      path.join(wbDirA, 'mcp.json'),
      JSON.stringify(
        {
          mcpServers: {
            'make-it-clear': {
              command: process.execPath,
              args: [
                path.join(micHomeA, 'runtime', 'dist', 'server.mjs'),
                '--data-dir',
                path.join(micHomeA, 'data'),
              ],
            },
          },
        },
        null,
        2
      ),
      'utf8'
    );

    const uninstallA = executeUninstall({
      client: 'workbuddy',
      platform: 'darwin',
      homeDir: homeA,
      micHome: micHomeA,
    });
    expect(uninstallA.ok).toBe(true);
    // Custom SKILL.md MUST remain untouched on disk and be explicitly reported
    expect(fs.existsSync(customSkillA)).toBe(true);
    expect(fs.readFileSync(customSkillA, 'utf8')).toBe(customContent);
    expect(uninstallA.clientResults[0].preservedUnverifiedFiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ file: customSkillA }),
      ])
    );

    // Case B: Installed with manifest, then user modifies SKILL.md -> uninstall must preserve user edit!
    const homeB = path.join(sandboxRoot, 'home-modified-skill');
    const micHomeB = path.join(sandboxRoot, 'mic-home-modified-skill');
    fs.mkdirSync(path.join(homeB, '.workbuddy'), { recursive: true });

    executeInstall({
      client: 'workbuddy',
      packageRoot: repoRoot,
      platform: 'darwin',
      homeDir: homeB,
      micHome: micHomeB,
    });

    const installedSkillB = path.join(homeB, '.workbuddy', 'skills', 'make-it-clear', 'SKILL.md');
    expect(fs.existsSync(installedSkillB)).toBe(true);
    fs.appendFileSync(installedSkillB, '\n<!-- user custom edit -->\n', 'utf8');

    const uninstallB = executeUninstall({
      client: 'workbuddy',
      platform: 'darwin',
      homeDir: homeB,
      micHome: micHomeB,
    });
    expect(uninstallB.ok).toBe(true);
    expect(fs.existsSync(installedSkillB)).toBe(true);
    expect(fs.readFileSync(installedSkillB, 'utf8')).toContain('<!-- user custom edit -->');
    expect(uninstallB.clientResults[0].preservedModifiedFiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: installedSkillB,
          reason: 'user_modified_since_install',
        }),
      ])
    );

    // Case C: Foreign same-name service in mcp.json must be refused on uninstall
    const homeC = path.join(sandboxRoot, 'home-foreign-wb');
    const micHomeC = path.join(sandboxRoot, 'mic-home-foreign-wb');
    const wbDirC = path.join(homeC, '.workbuddy');
    fs.mkdirSync(wbDirC, { recursive: true });
    const foreignMcpPath = path.join(wbDirC, 'mcp.json');
    const foreignRaw = JSON.stringify(
      { mcpServers: { 'make-it-clear': { command: 'python3', args: ['/thirdparty/app.py'] } } },
      null,
      2
    );
    fs.writeFileSync(foreignMcpPath, foreignRaw, 'utf8');

    expectSafetyErrorCode(
      () =>
        executeUninstall({
          client: 'workbuddy',
          platform: 'darwin',
          homeDir: homeC,
          micHome: micHomeC,
        }),
      'FOREIGN_SAME_NAME_SERVICE'
    );
    expect(fs.readFileSync(foreignMcpPath, 'utf8')).toBe(foreignRaw);
  });

  it('[Bug #1: 多客户端共用旧 mic-data] never overwrites newer rev 2 on 2nd client upgrade in BOTH orders, and preserves diverged conflicts & same-name images', async () => {
    for (const order of [
      ['workbuddy', 'deepseek'],
      ['deepseek', 'workbuddy'],
    ] as const) {
      const caseRoot = path.join(sandboxRoot, `shared-legacy-${order[0]}-then-${order[1]}`);
      const homeDir = path.join(caseRoot, 'home');
      const micHome = path.join(caseRoot, 'mic-home');
      const dshHomeDir = path.join(homeDir, '.dsh');
      const sharedLegacyDataDir = path.join(caseRoot, 'legacy-pkg', 'mic-data');
      const legacyServerPath = path.join(caseRoot, 'legacy-pkg', 'make-it-clear', 'dist', 'server.mjs');
      fs.mkdirSync(path.dirname(legacyServerPath), { recursive: true });
      fs.writeFileSync(legacyServerPath, '// legacy\n', 'utf8');

      // Create rev 1 in shared legacy mic-data
      const legacyStore = new MicSessionStore(sharedLegacyDataDir);
      const session = legacyStore.openSession({ demo: true, title: '共用旧目录测试图' });
      legacyStore.submit({
        sessionId: session.sessionId,
        imageVersion: session.imageVersion,
        revision: 1,
        annotations: [{ id: 'rev1', x: 0.25, y: 0.5, text: '第一版：旧版批注' }],
      });

      // Configure BOTH WorkBuddy and DeepSeek pointing to the SAME legacy mic-data
      const wbDir = path.join(homeDir, '.workbuddy');
      fs.mkdirSync(wbDir, { recursive: true });
      fs.writeFileSync(
        path.join(wbDir, 'mcp.json'),
        JSON.stringify(
          {
            mcpServers: {
              'make-it-clear': {
                command: process.execPath,
                args: [legacyServerPath, '--data-dir', sharedLegacyDataDir, '--wait-on-fallback'],
              },
            },
          },
          null,
          2
        ),
        'utf8'
      );

      const patchFile = path.join(dshHomeDir, 'profiles', 'web', 'cordis.patch.yml');
      fs.mkdirSync(path.dirname(patchFile), { recursive: true });
      fs.writeFileSync(
        patchFile,
        [
          '- insert:',
          '    - name: "@deepseek-ai/dsh-mcp-client"',
          '      id: mcp-make-it-clear',
          '      config:',
          '        serverName: mic',
          '        transport: stdio',
          `        command: ${JSON.stringify(process.execPath)}`,
          '        args:',
          `          - ${JSON.stringify(legacyServerPath)}`,
          "          - '--data-dir'",
          `          - ${JSON.stringify(sharedLegacyDataDir)}`,
          "          - '--wait-on-fallback'",
          '        toolCallTimeoutMs: 300000',
          '',
        ].join('\n'),
        'utf8'
      );

      // 1. Upgrade FIRST client -> migrates rev 1
      const firstUpgrade = executeInstall({
        client: order[0],
        packageRoot: repoRoot,
        platform: 'darwin',
        homeDir,
        micHome,
        dshHomeDir,
        upgrade: true,
      });
      expect(firstUpgrade.ok).toBe(true);

      // 2. Submit rev 2 in the NEW <MIC_HOME>/data/
      const envPaths = resolveEnvPaths({ platform: 'darwin', homeDir, micHome, dshHomeDir });
      const migratedStore = new MicSessionStore(envPaths.dataDir);
      migratedStore.submit({
        sessionId: session.sessionId,
        imageVersion: session.imageVersion,
        revision: 2,
        annotations: [
          { id: 'rev1', x: 0.25, y: 0.5, text: '第一版：旧版批注' },
          { id: 'rev2', x: 0.75, y: 0.5, text: '第二版：升级后新增批注' },
        ],
      });

      // 3. Upgrade SECOND client (which still points to old sharedLegacyDataDir with only rev 1!)
      const secondUpgrade = executeInstall({
        client: order[1],
        packageRoot: repoRoot,
        platform: 'darwin',
        homeDir,
        micHome,
        dshHomeDir,
        upgrade: true,
      });
      expect(secondUpgrade.ok).toBe(true);

      // 4. Restart store & verify BOTH rev 1 and rev 2 are intact and readable (rev 2 NOT overwritten!)
      const restartedStore = new MicSessionStore(envPaths.dataDir);
      const sub1 = restartedStore.getSubmission(session.sessionId, 1);
      const sub2 = restartedStore.getSubmission(session.sessionId, 2);
      const latest = restartedStore.getSubmission(session.sessionId);
      expect(sub1.summaryText).toContain('第一版：旧版批注');
      expect(sub2.summaryText).toContain('第二版：升级后新增批注');
      expect(latest.revision).toBe(2);
    }

    // Diverged revision conflict & same-name different-bytes image collision
    const conflictRoot = path.join(sandboxRoot, 'shared-conflict');
    const cHome = path.join(conflictRoot, 'home');
    const cMicHome = path.join(conflictRoot, 'mic-home');
    const cLegacyData = path.join(conflictRoot, 'old-mic-data');
    const cLegacyServer = path.join(conflictRoot, 'old-pkg', 'make-it-clear', 'dist', 'server.mjs');
    fs.mkdirSync(path.dirname(cLegacyServer), { recursive: true });
    fs.writeFileSync(cLegacyServer, '// legacy\n', 'utf8');

    const oldStore = new MicSessionStore(cLegacyData);
    const oldSession = oldStore.openSession({ demo: true });
    oldStore.submit({
      sessionId: oldSession.sessionId,
      imageVersion: oldSession.imageVersion,
      revision: 1,
      annotations: [{ id: 'a1', x: 0.2, y: 0.2, text: '旧分支 rev 1 内容' }],
    });
    // Put a custom preview image in old data
    const sameNameImg = 'custom-collision.png';
    fs.writeFileSync(path.join(cLegacyData, 'images', sameNameImg), Buffer.from('LEGACY_IMAGE_BYTES'));

    // Prepare target <MIC_HOME>/data with DIVERGED rev 1 for the SAME sessionId + same-name different image
    const cEnv = resolveEnvPaths({ platform: 'darwin', homeDir: cHome, micHome: cMicHome });
    const targetStore = new MicSessionStore(cEnv.dataDir);
    fs.copyFileSync(
      oldSession.controlledImagePath,
      path.join(cEnv.dataDir, 'images', path.basename(oldSession.controlledImagePath))
    );
    fs.writeFileSync(path.join(cEnv.dataDir, 'images', sameNameImg), Buffer.from('TARGET_IMAGE_BYTES'));

    // Copy session JSON with a DIFFERENT rev 1 payloadHash into target
    const targetSessionJson = JSON.parse(
      fs.readFileSync(path.join(cLegacyData, 'sessions', `${oldSession.sessionId}.json`), 'utf8')
    );
    targetSessionJson.controlledImagePath = path.join(
      cEnv.dataDir,
      'images',
      path.basename(oldSession.controlledImagePath)
    );
    targetSessionJson.submissions[0].image.controlledImagePath = targetSessionJson.controlledImagePath;
    targetSessionJson.submissions[0].payloadHash = 'diverged_target_hash';
    targetSessionJson.submissions[0].summaryText = '新版目标分支 rev 1 内容';
    fs.writeFileSync(
      path.join(cEnv.dataDir, 'sessions', `${oldSession.sessionId}.json`),
      JSON.stringify(targetSessionJson, null, 2),
      'utf8'
    );
    void targetStore;

    const wbDir = path.join(cHome, '.workbuddy');
    fs.mkdirSync(wbDir, { recursive: true });
    fs.writeFileSync(
      path.join(wbDir, 'mcp.json'),
      JSON.stringify({
        mcpServers: {
          'make-it-clear': {
            command: process.execPath,
            args: [cLegacyServer, '--data-dir', cLegacyData, '--wait-on-fallback'],
          },
        },
      }),
      'utf8'
    );

    const res = executeInstall({
      client: 'workbuddy',
      packageRoot: repoRoot,
      platform: 'darwin',
      homeDir: cHome,
      micHome: cMicHome,
      upgrade: true,
    });
    expect(res.ok).toBe(true);
    if (res.mode !== 'install') throw new Error('expected install');
    const conflicts = res.result.migration?.conflicts || [];
    expect(conflicts.some((c) => c.kind === 'session_history_conflict' && c.sessionId === oldSession.sessionId)).toBe(
      true
    );
    expect(conflicts.some((c) => c.kind === 'image_name_collision' && c.fileName === sameNameImg)).toBe(true);

    // Target session and target image MUST remain untouched; conflict copy MUST exist
    const afterTargetSession = JSON.parse(
      fs.readFileSync(path.join(cEnv.dataDir, 'sessions', `${oldSession.sessionId}.json`), 'utf8')
    );
    expect(afterTargetSession.submissions[0].summaryText).toBe('新版目标分支 rev 1 内容');
    expect(fs.readFileSync(path.join(cEnv.dataDir, 'images', sameNameImg), 'utf8')).toBe('TARGET_IMAGE_BYTES');
    const sessionConflict = conflicts.find((c) => c.kind === 'session_history_conflict');
    expect(sessionConflict && fs.existsSync(sessionConflict.preservedLegacyCopy)).toBe(true);
  });

  it('[Bug #2: 无清单旧版 Antigravity 自定义修改保护] refuses to overwrite modified mcp_config.json & dist/app.html on upgrade and preserves them on uninstall', () => {
    const setupCustomizedLegacy = (name: string) => {
      const root = path.join(sandboxRoot, name);
      const homeDir = path.join(root, 'home');
      const micHome = path.join(root, 'mic-home');
      const pluginDir = path.join(homeDir, '.gemini', 'config', 'plugins', 'make-it-clear');
      createLegacyAntigravityPluginDir(pluginDir);

      // User adds custom option in mcp_config.json and custom banner in dist/app.html
      const mcpCfgPath = path.join(pluginDir, 'mcp_config.json');
      const cfg = JSON.parse(fs.readFileSync(mcpCfgPath, 'utf8'));
      cfg.mcpServers.mic.env = { MY_CUSTOM_FLAG: '1' };
      fs.writeFileSync(mcpCfgPath, JSON.stringify(cfg, null, 2), 'utf8');

      const appHtmlPath = path.join(pluginDir, 'dist', 'app.html');
      fs.appendFileSync(appHtmlPath, '\n<!-- USER_CUSTOM_PATCH -->\n', 'utf8');

      return { homeDir, micHome, pluginDir, mcpCfgPath, appHtmlPath };
    };

    // 1. Upgrade must REFUSE to overwrite modified legacy files and leave both edits untouched
    const up = setupCustomizedLegacy('agy-custom-upgrade');
    expectSafetyErrorCode(
      () =>
        executeInstall({
          client: 'antigravity',
          packageRoot: repoRoot,
          platform: 'darwin',
          homeDir: up.homeDir,
          micHome: up.micHome,
          upgrade: true,
        }),
      'FOREIGN_SAME_NAME_SERVICE'
    );
    expect(fs.readFileSync(up.mcpCfgPath, 'utf8')).toContain('MY_CUSTOM_FLAG');
    expect(fs.readFileSync(up.appHtmlPath, 'utf8')).toContain('USER_CUSTOM_PATCH');

    // 2. Uninstall without manifest must PRESERVE both modified files and report them
    const un = setupCustomizedLegacy('agy-custom-uninstall');
    const unRes = executeUninstall({
      client: 'antigravity',
      platform: 'darwin',
      homeDir: un.homeDir,
      micHome: un.micHome,
    });
    expect(unRes.ok).toBe(true);
    expect(fs.existsSync(un.mcpCfgPath)).toBe(true);
    expect(fs.readFileSync(un.mcpCfgPath, 'utf8')).toContain('MY_CUSTOM_FLAG');
    expect(fs.existsSync(un.appHtmlPath)).toBe(true);
    expect(fs.readFileSync(un.appHtmlPath, 'utf8')).toContain('USER_CUSTOM_PATCH');
    const preservedPaths = (unRes.clientResults[0].preservedUnverifiedFiles || []).map((x) => x.file);
    expect(preservedPaths).toContain(un.mcpCfgPath);
    expect(preservedPaths).toContain(un.appHtmlPath);
  });

  it('[Bug #3: generic 适配器 --snippet-out 防覆盖与防误删] protects user JSON without manifest and preserves user-modified snippets on uninstall', () => {
    // 1. Foreign user JSON at --snippet-out (no manifest): install must refuse, uninstall must not delete
    const foreignHome1 = path.join(sandboxRoot, 'generic-foreign-install');
    const foreignMic1 = path.join(sandboxRoot, 'generic-foreign-mic1');
    const foreignFile1 = path.join(sandboxRoot, 'user-existing-mcp.json');
    const userJson = JSON.stringify(
      { mcpServers: { myCustomService: { command: 'python3', args: ['custom.py'] } } },
      null,
      2
    );
    fs.writeFileSync(foreignFile1, userJson, 'utf8');

    expectSafetyErrorCode(
      () =>
        executeInstall({
          client: 'generic',
          packageRoot: repoRoot,
          platform: 'darwin',
          homeDir: foreignHome1,
          micHome: foreignMic1,
          snippetOut: foreignFile1,
        }),
      'FOREIGN_SAME_NAME_SERVICE'
    );
    expect(fs.readFileSync(foreignFile1, 'utf8')).toBe(userJson);

    const foreignHome2 = path.join(sandboxRoot, 'generic-foreign-uninstall');
    const foreignMic2 = path.join(sandboxRoot, 'generic-foreign-mic2');
    const foreignFile2 = path.join(sandboxRoot, 'user-existing-mcp-2.json');
    fs.writeFileSync(foreignFile2, userJson, 'utf8');

    const unForeign = executeUninstall({
      client: 'generic',
      platform: 'darwin',
      homeDir: foreignHome2,
      micHome: foreignMic2,
      snippetOut: foreignFile2,
    });
    expect(unForeign.ok).toBe(true);
    expect(fs.existsSync(foreignFile2)).toBe(true);
    expect(fs.readFileSync(foreignFile2, 'utf8')).toBe(userJson);
    expect(unForeign.clientResults[0].preservedUnverifiedFiles).toEqual(
      expect.arrayContaining([expect.objectContaining({ file: foreignFile2 })])
    );

    // 2. Normal export -> idempotent repeat -> user modifies snippet -> uninstall preserves modification
    const normalHome = path.join(sandboxRoot, 'generic-normal');
    const normalMic = path.join(sandboxRoot, 'generic-normal-mic');
    const outSnippet = path.join(sandboxRoot, 'exported-mic-snippet.json');

    const first = executeInstall({
      client: 'generic',
      packageRoot: repoRoot,
      platform: 'darwin',
      homeDir: normalHome,
      micHome: normalMic,
      snippetOut: outSnippet,
    });
    expect(first.ok).toBe(true);
    expect(fs.existsSync(outSnippet)).toBe(true);

    const repeat = executeInstall({
      client: 'generic',
      packageRoot: repoRoot,
      platform: 'darwin',
      homeDir: normalHome,
      micHome: normalMic,
      snippetOut: outSnippet,
    });
    expect(repeat.ok).toBe(true);
    if (repeat.mode !== 'install') throw new Error('expected install');
    expect(repeat.result.action).toBe('unchanged');

    // User modifies the exported snippet -> uninstall must preserve it
    fs.appendFileSync(outSnippet, '\n', 'utf8');
    const unModified = executeUninstall({
      client: 'generic',
      platform: 'darwin',
      homeDir: normalHome,
      micHome: normalMic,
      snippetOut: outSnippet,
    });
    expect(unModified.ok).toBe(true);
    expect(fs.existsSync(outSnippet)).toBe(true);
    expect(unModified.clientResults[0].preservedModifiedFiles).toEqual(
      expect.arrayContaining([expect.objectContaining({ file: outSnippet })])
    );
  });
});
