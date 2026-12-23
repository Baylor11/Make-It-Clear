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
 * Creates a realistic legacy v0.5.0-alpha.2 Antigravity plugin directory
 * (no `version.json`, no `install-manifest.json`, older `plugin.json` version).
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
  // Simulated legacy bundled server containing genuine MIC markers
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
    expect(newPluginJson.version).toBe('0.6.0-beta.2');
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
});
