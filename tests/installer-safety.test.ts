import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { MicSessionStore } from '../src/mcp/sessionStore';
import {
  ConfigSafetyError,
  planMcpJsonRemove,
  planMcpJsonUpsert,
} from '../scripts/lib/configFormats.mjs';
import {
  buildDesiredCordisEntry,
  inspectCordisPatchYaml,
  parseCordisPatchYaml,
  planCordisYamlRemove,
  planCordisYamlUpsert,
} from '../scripts/lib/cordisYaml.mjs';
import {
  CONFIRM_PURGE_MIC_DATA_TOKEN,
  buildUpdatedManifest,
  findManifestConfigRecord,
  installClientManagedFile,
  installClientManagedTree,
  loadInstallManifest,
  purgeMicUserData,
  saveInstallManifest,
  syncRuntimeToMicHome,
  uninstallClientFromManifest,
  verifyInstalledRuntimeIntegrity,
} from '../scripts/lib/manifest.mjs';
import { resolveEnvPaths } from '../scripts/lib/paths.mjs';
import {
  InstallTransaction,
  createConfigBackup,
  sha256File,
} from '../scripts/lib/transaction.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const releaseBundleDir = path.join(repoRoot, 'release', 'make-it-clear');

function copyDirRecursiveForTestFixture(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursiveForTestFixture(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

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

describe('Make It Clear v0.6.0-beta.1 — Installer Safety, Manifest & Rollback Engine', () => {
  let sandboxRoot: string;

  beforeEach(() => {
    sandboxRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-installer-safety-'));
  });

  afterEach(() => {
    fs.rmSync(sandboxRoot, { recursive: true, force: true });
  });

  it('resolves cross-platform stable <MIC_HOME> layouts across macOS, Windows, Linux, and sandbox override', () => {
    const mac = resolveEnvPaths({ platform: 'darwin', homeDir: '/Users/tester' });
    expect(mac.micHome).toBe(
      path.resolve('/Users/tester/Library/Application Support/MakeItClear')
    );
    expect(mac.runtimeServerPath).toBe(
      path.resolve('/Users/tester/Library/Application Support/MakeItClear/runtime/dist/server.mjs')
    );
    expect(mac.dataDir).toBe(
      path.resolve('/Users/tester/Library/Application Support/MakeItClear/data')
    );

    const win = resolveEnvPaths({
      platform: 'win32',
      homeDir: path.join(sandboxRoot, 'win-user'),
    });
    expect(win.micHome).toBe(
      path.join(sandboxRoot, 'win-user', 'AppData', 'Local', 'MakeItClear')
    );

    const linux = resolveEnvPaths({
      platform: 'linux',
      homeDir: path.join(sandboxRoot, 'linux-user'),
    });
    expect(linux.micHome).toBe(
      path.join(sandboxRoot, 'linux-user', '.local', 'share', 'MakeItClear')
    );

    const custom = resolveEnvPaths({
      homeDir: path.join(sandboxRoot, 'home'),
      micHome: path.join(sandboxRoot, 'custom-mic-home'),
    });
    expect(custom.micHome).toBe(path.join(sandboxRoot, 'custom-mic-home'));
  });

  it('[Risk 1: 同名防覆盖] refuses to overwrite or delete foreign same-name services in JSON, YAML, and plugin dirs', () => {
    const envPaths = resolveEnvPaths({ homeDir: path.join(sandboxRoot, 'home') });
    const desiredJsonEntry = {
      command: process.execPath,
      args: [envPaths.runtimeServerPath, '--data-dir', envPaths.dataDir, '--wait-on-fallback'],
    };

    // 1. Foreign JSON service named "make-it-clear"
    const foreignJson = JSON.stringify(
      {
        mcpServers: {
          'make-it-clear': {
            command: 'python3',
            args: ['/Users/alice/tools/custom-clear-agent.py'],
            env: { API_TOKEN: 'secret' },
          },
          github: {
            command: 'npx',
            args: ['-y', '@modelcontextprotocol/server-github'],
          },
        },
      },
      null,
      2
    );

    expectSafetyErrorCode(
      () =>
        planMcpJsonUpsert({
          rawExisting: foreignJson,
          fileExists: true,
          filePath: '/mock/mcp.json',
          desiredEntry: desiredJsonEntry,
          allowUpgrade: true,
        }),
      'FOREIGN_SAME_NAME_SERVICE'
    );

    expectSafetyErrorCode(
      () =>
        planMcpJsonRemove({
          rawExisting: foreignJson,
          filePath: '/mock/mcp.json',
        }),
      'FOREIGN_SAME_NAME_SERVICE'
    );

    // 2. Foreign DeepSeek Cordis YAML service with `id: mcp-make-it-clear`
    const desiredCordis = buildDesiredCordisEntry({
      command: process.execPath,
      serverPath: envPaths.runtimeServerPath,
      dataDir: envPaths.dataDir,
    });

    const foreignYaml = `- insert:
    - id: mcp-make-it-clear
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: other
        transport: stdio
        command: python3
        args:
          - '/Users/alice/other-mcp/server.py'
`;
    expectSafetyErrorCode(
      () =>
        planCordisYamlUpsert({
          rawExisting: foreignYaml,
          fileExists: true,
          filePath: '/mock/cordis.patch.yml',
          desiredEntry: desiredCordis,
          allowUpgrade: true,
        }),
      'FOREIGN_SAME_NAME_SERVICE'
    );
    expectSafetyErrorCode(
      () =>
        planCordisYamlRemove({
          rawExisting: foreignYaml,
          filePath: '/mock/cordis.patch.yml',
        }),
      'FOREIGN_SAME_NAME_SERVICE'
    );

    // Foreign Cordis entry containing custom nested `env:` secrets must also be rejected
    const foreignYamlWithEnv = `- insert:
    - id: mcp-make-it-clear
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: mic
        transport: stdio
        command: node
        args:
          - '${envPaths.runtimeServerPath}'
        env:
          CUSTOM_SECRET: 'do-not-wipe'
`;
    expectSafetyErrorCode(
      () =>
        planCordisYamlUpsert({
          rawExisting: foreignYamlWithEnv,
          fileExists: true,
          filePath: '/mock/cordis.patch.yml',
          desiredEntry: desiredCordis,
          allowUpgrade: true,
        }),
      'FOREIGN_SAME_NAME_SERVICE'
    );

    // 3. Foreign plugin directory named `make-it-clear`
    const foreignPluginDir = path.join(
      envPaths.homeDir,
      '.gemini',
      'config',
      'plugins',
      'make-it-clear'
    );
    fs.mkdirSync(foreignPluginDir, { recursive: true });
    fs.writeFileSync(
      path.join(foreignPluginDir, 'plugin.json'),
      JSON.stringify({ name: 'make-it-clear', displayName: 'Someone Else Plugin' }),
      'utf8'
    );

    const tx = new InstallTransaction({ backupsDir: envPaths.backupsDir, clientId: 'antigravity' });
    expectSafetyErrorCode(
      () =>
        installClientManagedTree({
          sourceDir: releaseBundleDir,
          targetDir: foreignPluginDir,
          tx,
          allowUpgrade: true,
        }),
      'FOREIGN_SAME_NAME_SERVICE'
    );
  });

  it('[Risk 2: 异常 JSON / 非法 YAML 防重置] fails closed on JSONC, malformed JSON, unexpected JSON types, and invalid/unsupported YAML', () => {
    const envPaths = resolveEnvPaths({ homeDir: path.join(sandboxRoot, 'home') });
    const desiredJsonEntry = {
      command: process.execPath,
      args: [envPaths.runtimeServerPath, '--data-dir', envPaths.dataDir],
    };

    // JSONC line comments
    expectSafetyErrorCode(
      () =>
        planMcpJsonUpsert({
          rawExisting: '{\n  // user comment\n  "mcpServers": {}\n}\n',
          fileExists: true,
          filePath: 'settings.json',
          desiredEntry: desiredJsonEntry,
        }),
      'INVALID_JSON'
    );

    // Trailing comma
    expectSafetyErrorCode(
      () =>
        planMcpJsonUpsert({
          rawExisting: '{\n  "mcpServers": {\n    "foo": {"command": "node", "args": []},\n  }\n}',
          fileExists: true,
          filePath: 'mcp.json',
          desiredEntry: desiredJsonEntry,
        }),
      'INVALID_JSON'
    );

    // Top-level JSON array must NEVER be reset to `{}`
    expectSafetyErrorCode(
      () =>
        planMcpJsonUpsert({
          rawExisting: '[{"server": "existing"}]',
          fileExists: true,
          filePath: 'mcp.json',
          desiredEntry: desiredJsonEntry,
        }),
      'UNEXPECTED_JSON_ROOT'
    );

    // Non-object `mcpServers` field must NEVER be reset to `{}`
    expectSafetyErrorCode(
      () =>
        planMcpJsonUpsert({
          rawExisting: '{"theme": "dark", "mcpServers": ["unexpected-array"]}',
          fileExists: true,
          filePath: 'settings.json',
          desiredEntry: desiredJsonEntry,
        }),
      'UNEXPECTED_MCPSERVERS_TYPE'
    );

    // Invalid / unsupported YAML constructs in DeepSeek `cordis.patch.yml`
    const desiredCordis = buildDesiredCordisEntry({
      command: process.execPath,
      serverPath: envPaths.runtimeServerPath,
      dataDir: envPaths.dataDir,
    });

    const invalidYamlSamples: Array<{ yaml: string; code: string }> = [
      {
        yaml: '- insert:\n\t- id: mcp-other\n',
        code: 'INVALID_YAML', // Tab indentation
      },
      {
        yaml: "- insert:\n    - id: 'unclosed-quote\n",
        code: 'INVALID_YAML', // Unclosed single quote
      },
      {
        yaml: '- insert: [{ id: mcp-other }]\n',
        code: 'UNSUPPORTED_YAML', // Flow-style insert list
      },
      {
        yaml: 'mcpServers:\n  mic:\n    command: node\n',
        code: 'UNEXPECTED_YAML_ROOT', // Mapping root instead of Cordis sequence
      },
      {
        yaml: '---\n- remove:\n    id: a\n---\n- remove:\n    id: b\n',
        code: 'UNSUPPORTED_YAML', // Multi-document stream
      },
      {
        yaml: '- insert:\n    - id: &anchor mcp-other\n      name: *anchor\n',
        code: 'UNSUPPORTED_YAML', // YAML anchors/aliases
      },
      {
        yaml: '- insert:\n    - id: mcp-other\n   badIndent: true\n',
        code: 'INVALID_YAML', // Broken indentation inside item
      },
    ];

    for (const sample of invalidYamlSamples) {
      expectSafetyErrorCode(
        () =>
          planCordisYamlUpsert({
            rawExisting: sample.yaml,
            fileExists: true,
            filePath: 'cordis.patch.yml',
            desiredEntry: desiredCordis,
          }),
        sample.code
      );
    }
  });

  it('[Risk 3: YAML 同块多服务精准卸载] removes ONLY id: mcp-make-it-clear when sharing - insert: block with user services', () => {
    const envPaths = resolveEnvPaths({ homeDir: path.join(sandboxRoot, 'home') });

    // Subcase A: MIC is the FIRST item in a shared `- insert:` block (legacy regex used to wipe the entire block!)
    const sharedFirstYaml = `# Global DeepSeek profile patch
- update:
    id: builtin-web-tool
    config:
      timeout: 5000

- insert:
    - id: mcp-make-it-clear
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: mic
        transport: stdio
        command: '${process.execPath}'
        args:
          - '${envPaths.runtimeServerPath}'
          - '--data-dir'
          - '${envPaths.dataDir}'
          - '--wait-on-fallback'
        toolCallTimeoutMs: 300000
    # User's GitHub MCP service (must never be deleted!)
    - id: mcp-user-github
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: github
        transport: stdio
        command: npx
        args:
          - '-y'
          - '@modelcontextprotocol/server-github'
        env: {}
`;

    const removedFirst = planCordisYamlRemove({
      rawExisting: sharedFirstYaml,
      filePath: 'cordis.patch.yml',
    });
    expect(removedFirst.action).toBe('removed');
    expect(removedFirst.serialized).not.toContain('mcp-make-it-clear');
    expect(removedFirst.serialized).toContain('- update:');
    expect(removedFirst.serialized).toContain('- insert:');
    expect(removedFirst.serialized).toContain("# User's GitHub MCP service (must never be deleted!)");
    expect(removedFirst.serialized).toContain('- id: mcp-user-github');

    const parsedAfterFirst = parseCordisPatchYaml(removedFirst.serialized);
    expect(parsedAfterFirst.blocks).toHaveLength(2);
    expect(parsedAfterFirst.blocks[1].op).toBe('insert');
    expect(parsedAfterFirst.blocks[1].items).toHaveLength(1);
    expect(parsedAfterFirst.blocks[1].items[0].parsed.id).toBe('mcp-user-github');

    // Subcase B: MIC is in the MIDDLE of 3 services in one `- insert:` block
    const sharedMiddleYaml = `- insert:
    - id: mcp-postgres
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        command: npx
        args: []
    - id: mcp-make-it-clear
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: mic
        transport: stdio
        command: node
        args:
          - '${envPaths.runtimeServerPath}'
          - '--data-dir'
          - '${envPaths.dataDir}'
    - id: mcp-filesystem
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        command: node
        args:
          - '/Users/alice/fs #1/index.js'
`;
    const removedMiddle = planCordisYamlRemove({
      rawExisting: sharedMiddleYaml,
      filePath: 'cordis.patch.yml',
    });
    expect(removedMiddle.action).toBe('removed');
    const astMiddle = parseCordisPatchYaml(removedMiddle.serialized);
    expect(astMiddle.blocks).toHaveLength(1);
    expect(astMiddle.blocks[0].items.map((i) => i.parsed.id)).toEqual([
      'mcp-postgres',
      'mcp-filesystem',
    ]);
    expect(astMiddle.blocks[0].items[1].parsed.config.args).toEqual([
      '/Users/alice/fs #1/index.js',
    ]);

    // Subcase C: MIC is the SOLE service in its `- insert:` block -> removes entire `- insert:` block & MIC header comment
    const standaloneMicYaml = `- insert:
    - id: mcp-keep-me
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        command: node
        args:
          - '/Users/alice/keep.mjs'

# Make It Clear (MIC) v0.6.0-beta.1 — DeepSeek Harness MCP Server
- insert:
    - id: mcp-make-it-clear
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: mic
        transport: stdio
        command: node
        args:
          - '${envPaths.runtimeServerPath}'
          - '--data-dir'
          - '${envPaths.dataDir}'
`;
    const removedStandalone = planCordisYamlRemove({
      rawExisting: standaloneMicYaml,
      filePath: 'cordis.patch.yml',
    });
    expect(removedStandalone.action).toBe('removed');
    expect(removedStandalone.serialized).not.toContain('Make It Clear (MIC)');
    expect(removedStandalone.serialized).not.toContain('mcp-make-it-clear');
    const astStandalone = parseCordisPatchYaml(removedStandalone.serialized);
    expect(astStandalone.blocks).toHaveLength(1);
    expect(astStandalone.blocks[0].items[0].parsed.id).toBe('mcp-keep-me');
  });

  it('[Risk 4: WorkBuddy 用户自定义文件保留 & 数据默认保留] unlinks only manifest-tracked files non-recursively and protects <MIC_HOME>/data/', () => {
    const envPaths = resolveEnvPaths({ homeDir: path.join(sandboxRoot, 'wb-home') });
    const wbDir = path.join(envPaths.homeDir, '.workbuddy');
    const wbMcpJson = path.join(wbDir, 'mcp.json');
    const wbSkillDir = path.join(wbDir, 'skills', 'make-it-clear');
    const wbSkillFile = path.join(wbSkillDir, 'SKILL.md');

    fs.mkdirSync(wbDir, { recursive: true });
    fs.writeFileSync(
      wbMcpJson,
      JSON.stringify(
        {
          mcpServers: {
            'team-knowledge-base': { command: 'node', args: ['/opt/kb/server.js'] },
          },
        },
        null,
        2
      ),
      'utf8'
    );

    // Install MIC runtime + WorkBuddy config + WorkBuddy SKILL.md via transaction & manifest
    const tx = new InstallTransaction({
      backupsDir: envPaths.backupsDir,
      clientId: 'workbuddy',
    });
    const runtimeSync = syncRuntimeToMicHome({
      packageRoot: repoRoot,
      envPaths,
      tx,
    });

    const desiredEntry = {
      command: process.execPath,
      args: [envPaths.runtimeServerPath, '--data-dir', envPaths.dataDir, '--wait-on-fallback'],
    };
    const jsonPlan = planMcpJsonUpsert({
      rawExisting: fs.readFileSync(wbMcpJson, 'utf8'),
      fileExists: true,
      filePath: wbMcpJson,
      desiredEntry,
    });
    const { backupPath } = tx.backupAndWriteText(wbMcpJson, jsonPlan.serialized);

    const skillInstall = installClientManagedFile({
      srcPath: path.join(envPaths.runtimeDir, 'skills', 'make-it-clear', 'SKILL.md'),
      destPath: wbSkillFile,
      tx,
      purpose: 'workbuddy-skill',
      managedRootBoundary: path.join(wbDir, 'skills'),
    });

    const manifest = buildUpdatedManifest({
      existingManifest: null,
      envPaths,
      version: runtimeSync.version,
      runtimeSyncResult: runtimeSync,
      clientId: 'workbuddy',
      clientUpdate: {
        configEntries: [
          {
            format: 'json',
            filePath: wbMcpJson,
            serverKey: 'make-it-clear',
            fingerprint: jsonPlan.fingerprint,
            lastBackupPath: backupPath,
          },
        ],
        managedFiles: {
          [skillInstall.absDest]: skillInstall.record,
        },
        managedDirs: skillInstall.managedDirs,
      },
    });
    saveInstallManifest(envPaths, manifest, tx);
    tx.commit();

    // Verify restricted backup was created during install
    expect(backupPath).toBeTruthy();
    expect(fs.existsSync(backupPath!)).toBe(true);
    if (process.platform !== 'win32') {
      expect(fs.statSync(backupPath!).mode & 0o777).toBe(0o600);
    }

    // User adds custom team files inside `~/.workbuddy/skills/make-it-clear/`
    const userCustomNote = path.join(wbSkillDir, 'my-team-custom-prompt.md');
    const userCustomNested = path.join(wbSkillDir, 'templates', 'ui-review.txt');
    fs.mkdirSync(path.dirname(userCustomNested), { recursive: true });
    fs.writeFileSync(userCustomNote, '# Team Custom Prompt — DO NOT DELETE\n', 'utf8');
    fs.writeFileSync(userCustomNested, 'Nested custom template', 'utf8');

    // User creates real annotation session & history inside `<MIC_HOME>/data/`
    const storeBefore = new MicSessionStore(envPaths.dataDir);
    const userSession = storeBefore.openSession({ demo: true, title: '用户重要设计稿' });
    storeBefore.submit({
      sessionId: userSession.sessionId,
      imageVersion: userSession.imageVersion,
      revision: 1,
      annotations: [{ id: 'u1', x: 0.5, y: 0.5, text: '卸载后也必须保留这条历史批注' }],
    });

    // Run non-recursive safe uninstall for WorkBuddy
    const uninstallRes = uninstallClientFromManifest({
      envPaths,
      clientId: 'workbuddy',
      removeClientConfigFn: ({ manifest: loaded }) => {
        const rec = findManifestConfigRecord(loaded, 'workbuddy', wbMcpJson, 'make-it-clear');
        const rem = planMcpJsonRemove({
          rawExisting: fs.readFileSync(wbMcpJson, 'utf8'),
          filePath: wbMcpJson,
          manifestConfigRecord: rec,
        });
        if (rem.action === 'removed') {
          createConfigBackup(envPaths.backupsDir, 'workbuddy-uninstall', wbMcpJson);
          fs.writeFileSync(wbMcpJson, rem.serialized, 'utf8');
        }
        return rem;
      },
    });

    // 1. Sibling MCP server in WorkBuddy mcp.json is untouched; MIC entry is gone
    const afterMcp = JSON.parse(fs.readFileSync(wbMcpJson, 'utf8'));
    expect(afterMcp.mcpServers['make-it-clear']).toBeUndefined();
    expect(afterMcp.mcpServers['team-knowledge-base']).toEqual({
      command: 'node',
      args: ['/opt/kb/server.js'],
    });

    // 2. MIC's managed SKILL.md was removed, while user's custom files in skills/make-it-clear/ remain 100% intact!
    expect(fs.existsSync(wbSkillFile)).toBe(false);
    expect(fs.existsSync(userCustomNote)).toBe(true);
    expect(fs.readFileSync(userCustomNote, 'utf8')).toBe('# Team Custom Prompt — DO NOT DELETE\n');
    expect(fs.existsSync(userCustomNested)).toBe(true);
    expect(uninstallRes.clientCleanup.preservedNonEmptyDirs.length).toBeGreaterThan(0);

    // 3. Runtime was cleaned up (no remaining clients)
    expect(fs.existsSync(envPaths.runtimeServerPath)).toBe(false);

    // 4. `<MIC_HOME>/data/` user annotations & controlled images are 100% preserved by default!
    const storeAfter = new MicSessionStore(envPaths.dataDir);
    const preservedSub = storeAfter.getSubmission(userSession.sessionId, 1);
    expect(preservedSub.payload.items[0].userText).toBe('卸载后也必须保留这条历史批注');

    // 5. Purging `<MIC_HOME>/data/` requires explicit CONFIRM_PURGE_MIC_DATA_TOKEN
    expectSafetyErrorCode(() => purgeMicUserData(envPaths), 'PURGE_CONFIRMATION_REQUIRED');
    expectSafetyErrorCode(
      () => purgeMicUserData(envPaths, { confirmToken: 'wrong-token' }),
      'PURGE_CONFIRMATION_REQUIRED'
    );
    expect(fs.existsSync(path.join(envPaths.dataDir, 'sessions', `${userSession.sessionId}.json`))).toBe(true);

    const purged = purgeMicUserData(envPaths, {
      confirmToken: CONFIRM_PURGE_MIC_DATA_TOKEN,
      alsoRemoveBackupsAndLogs: true,
    });
    expect(purged.purged).toBe(true);
    expect(fs.existsSync(envPaths.dataDir)).toBe(false);
  });

  it('[Risk 5: DeepSeek 与 JSON 旧路径原地升级 + 幂等] requires --upgrade to replace legacy extracted paths and stays idempotent on repeat', () => {
    const envPaths = resolveEnvPaths({ homeDir: path.join(sandboxRoot, 'upgrade-home') });

    // Legacy v0.5.0-alpha.2 DeepSeek config inside a 2-space shared `- insert:` block with Windows paths
    const legacyCordis = `- insert:
  - id: mcp-other-tool
    name: '@deepseek-ai/dsh-mcp-client'
    config:
      command: node
      args:
        - 'C:\\Tools\\other\\index.mjs'
  - id: mcp-make-it-clear
    name: '@deepseek-ai/dsh-mcp-client'
    config:
      serverName: mic
      transport: stdio
      command: 'C:\\Program Files\\nodejs\\node.exe'
      args:
        - 'C:\\Users\\Alice\\Downloads\\Windows-Universal-MIC\\make-it-clear\\dist\\server.mjs'
        - '--data-dir'
        - 'C:\\Users\\Alice\\Downloads\\Windows-Universal-MIC\\mic-data'
        - '--wait-on-fallback'
      toolCallTimeoutMs: 300000
`;

    const desiredCordis = buildDesiredCordisEntry({
      command: process.execPath,
      serverPath: envPaths.runtimeServerPath,
      dataDir: envPaths.dataDir,
    });

    // Without `--upgrade`, overwriting legacy path MUST be blocked with UPGRADE_REQUIRED
    expectSafetyErrorCode(
      () =>
        planCordisYamlUpsert({
          rawExisting: legacyCordis,
          fileExists: true,
          filePath: 'cordis.patch.yml',
          desiredEntry: desiredCordis,
          allowUpgrade: false,
        }),
      'UPGRADE_REQUIRED'
    );

    // With `--upgrade`, updates in-place at exact 2-space childIndent to `<MIC_HOME>/runtime/dist/server.mjs`
    const upgraded = planCordisYamlUpsert({
      rawExisting: legacyCordis,
      fileExists: true,
      filePath: 'cordis.patch.yml',
      desiredEntry: desiredCordis,
      allowUpgrade: true,
    });
    expect(upgraded.action).toBe('updated');
    expect(upgraded.serialized).not.toContain('Windows-Universal-MIC');
    expect(upgraded.serialized).toContain(envPaths.runtimeServerPath);
    expect(upgraded.serialized).toContain('mcp-other-tool');

    const inspected = inspectCordisPatchYaml(upgraded.serialized);
    expect(inspected.idMatches).toHaveLength(1);
    expect(inspected.idMatches[0].item.childIndent).toBe(2);
    expect(inspected.idMatches[0].item.parsed.config.args[0]).toBe(envPaths.runtimeServerPath);

    // Re-running with identical config is 100% idempotent (`unchanged`) even without allowUpgrade
    const idempotentRepeat = planCordisYamlUpsert({
      rawExisting: upgraded.serialized,
      fileExists: true,
      filePath: 'cordis.patch.yml',
      desiredEntry: desiredCordis,
      allowUpgrade: false,
    });
    expect(idempotentRepeat.action).toBe('unchanged');
    expect(idempotentRepeat.serialized).toBe(upgraded.serialized);

    // Legacy JSON config path upgrade check
    const legacyJson = JSON.stringify(
      {
        mcpServers: {
          'make-it-clear': {
            command: 'node',
            args: ['/Users/alice/Downloads/old-mic/make-it-clear/dist/server.mjs', '--data-dir', '/tmp/old'],
          },
        },
      },
      null,
      2
    );
    const desiredJson = {
      command: process.execPath,
      args: [envPaths.runtimeServerPath, '--data-dir', envPaths.dataDir, '--wait-on-fallback'],
    };

    expectSafetyErrorCode(
      () =>
        planMcpJsonUpsert({
          rawExisting: legacyJson,
          fileExists: true,
          filePath: 'mcp.json',
          desiredEntry: desiredJson,
          allowUpgrade: false,
        }),
      'UPGRADE_REQUIRED'
    );

    const upgradedJson = planMcpJsonUpsert({
      rawExisting: legacyJson,
      fileExists: true,
      filePath: 'mcp.json',
      desiredEntry: desiredJson,
      allowUpgrade: true,
    });
    expect(upgradedJson.action).toBe('updated');
    expect(JSON.parse(upgradedJson.serialized).mcpServers['make-it-clear']).toEqual(desiredJson);
  });

  it('[中途异常自动回滚] restores modified client configs and removes partial runtime files when an error occurs mid-install', () => {
    const envPaths = resolveEnvPaths({ homeDir: path.join(sandboxRoot, 'rollback-home') });
    const cursorDir = path.join(envPaths.homeDir, '.cursor');
    const cursorMcpJson = path.join(cursorDir, 'mcp.json');
    fs.mkdirSync(cursorDir, { recursive: true });

    const originalCursorConfig = `${JSON.stringify(
      {
        mcpServers: {
          'existing-server': {
            command: 'npx',
            args: ['-y', '@example/mcp-existing'],
          },
        },
      },
      null,
      2
    )}\n`;
    fs.writeFileSync(cursorMcpJson, originalCursorConfig, 'utf8');
    const originalHash = sha256File(cursorMcpJson);

    // Fault injection: allow modifying mcp.json + creating dirs + copying a few runtime files, then fail before commit!
    const failingTx = new InstallTransaction({
      backupsDir: envPaths.backupsDir,
      clientId: 'cursor',
      faultAfterOps: 10,
    });

    let caughtErr: Error | null = null;
    try {
      const plan = planMcpJsonUpsert({
        rawExisting: fs.readFileSync(cursorMcpJson, 'utf8'),
        fileExists: true,
        filePath: cursorMcpJson,
        desiredEntry: {
          command: process.execPath,
          args: [envPaths.runtimeServerPath, '--data-dir', envPaths.dataDir],
        },
      });
      failingTx.backupAndWriteText(cursorMcpJson, plan.serialized);

      // Copy runtime files — op #11 will throw mid-copy!
      syncRuntimeToMicHome({
        packageRoot: repoRoot,
        envPaths,
        tx: failingTx,
      });
      failingTx.commit();
    } catch (err) {
      caughtErr = err as Error;
      failingTx.rollback();
    }

    expect(caughtErr).toBeTruthy();
    expect(caughtErr!.message).toMatch(/Simulated transaction failure/);
    expect(failingTx.rolledBack).toBe(true);

    // 1. Existing client config must be restored byte-for-byte
    expect(sha256File(cursorMcpJson)).toBe(originalHash);
    expect(fs.readFileSync(cursorMcpJson, 'utf8')).toBe(originalCursorConfig);

    // 2. Partial runtime files & manifest must NOT remain on disk
    expect(fs.existsSync(envPaths.runtimeServerPath)).toBe(false);
    expect(fs.existsSync(envPaths.manifestFile)).toBe(false);
    expect(fs.existsSync(envPaths.runtimeDir)).toBe(false);
  });

  it('[删安装包后继续运行] continues serving real stdio MCP sessions from <MIC_HOME>/runtime/ after temporary extracted package is deleted', async () => {
    const cnHome = path.join(sandboxRoot, '用户 主目录 (测试 #1)');
    const envPaths = resolveEnvPaths({ homeDir: cnHome });

    // Simulate user unzipping a release package into ~/Downloads/temp-extracted-mic/
    const tempDownloadsPkg = path.join(sandboxRoot, 'Downloads', 'MIC-Extracted-Temp-Package');
    copyDirRecursiveForTestFixture(
      releaseBundleDir,
      path.join(tempDownloadsPkg, 'make-it-clear')
    );

    // Perform complete transactional install from `tempDownloadsPkg` into stable `<MIC_HOME>/runtime/`
    const tx = new InstallTransaction({
      backupsDir: envPaths.backupsDir,
      clientId: 'cursor',
    });
    const runtimeSync = syncRuntimeToMicHome({
      packageRoot: tempDownloadsPkg,
      envPaths,
      tx,
    });

    const cursorMcpPath = path.join(envPaths.homeDir, '.cursor', 'mcp.json');
    const desiredEntry = {
      command: process.execPath,
      args: [envPaths.runtimeServerPath, '--data-dir', envPaths.dataDir],
    };
    const jsonPlan = planMcpJsonUpsert({
      fileExists: false,
      filePath: cursorMcpPath,
      desiredEntry,
    });
    tx.backupAndWriteText(cursorMcpPath, jsonPlan.serialized);

    const manifest = buildUpdatedManifest({
      existingManifest: null,
      envPaths,
      version: runtimeSync.version,
      runtimeSyncResult: runtimeSync,
      clientId: 'cursor',
      clientUpdate: {
        configEntries: [
          {
            format: 'json',
            filePath: cursorMcpPath,
            serverKey: 'make-it-clear',
            fingerprint: jsonPlan.fingerprint,
          },
        ],
      },
    });
    saveInstallManifest(envPaths, manifest, tx);
    tx.commit();

    // User deletes the downloaded archive & temporary extracted directory completely!
    fs.rmSync(tempDownloadsPkg, { recursive: true, force: true });
    expect(fs.existsSync(tempDownloadsPkg)).toBe(false);

    // Installed runtime integrity check & manifest load must pass 100%
    const loadedManifest = loadInstallManifest(envPaths.manifestFile);
    expect(loadedManifest?.version).toBe('0.6.0-beta.4');
    const integrity = verifyInstalledRuntimeIntegrity(envPaths, loadedManifest);
    expect(integrity.ok).toBe(true);

    // Launch real MCP Server using the exact command & args written in client's `.cursor/mcp.json`
    const savedClientConfig = JSON.parse(fs.readFileSync(cursorMcpPath, 'utf8')) as {
      mcpServers: { 'make-it-clear': { command: string; args: string[] } };
    };
    const serverCfg = savedClientConfig.mcpServers['make-it-clear'];
    expect(serverCfg.args[0]).toBe(envPaths.runtimeServerPath);

    const transport = new StdioClientTransport({
      command: serverCfg.command,
      args: serverCfg.args,
    });
    const client = new Client(
      { name: 'post-delete-verifier', version: '1.0.0' },
      { capabilities: {} }
    );

    await client.connect(transport);
    try {
      const opened = await client.callTool({
        name: 'mic_open',
        arguments: { demo: true },
      });
      const sc = (opened as { structuredContent: Record<string, unknown> }).structuredContent;
      const sessionId = sc.sessionId as string;
      const imageVersion = sc.imageVersion as string;
      expect(sessionId).toMatch(/^mic_/);

      await client.callTool({
        name: 'mic_submit',
        arguments: {
          sessionId,
          imageVersion,
          revision: 1,
          annotations: [
            {
              id: 'stable-1',
              x: 0.5,
              y: 0.5,
              text: '安装包已删除，稳定目录依然正常回传坐标！',
            },
          ],
        },
      });

      const fetched = await client.callTool({
        name: 'mic_get',
        arguments: { sessionId, revision: 1 },
      });
      const fetchedSc = (fetched as { structuredContent: Record<string, unknown> })
        .structuredContent;
      const items = (fetchedSc.items as Array<{ anchor: { px: number; py: number }; userText: string }>);
      expect(items).toHaveLength(1);
      expect(items[0].anchor.px).toBe(600);
      expect(items[0].anchor.py).toBe(400);
      expect(items[0].userText).toBe('安装包已删除，稳定目录依然正常回传坐标！');
    } finally {
      await client.close();
    }
  });

  it('retains <MIC_HOME>/runtime when uninstalling one of multiple active clients, and rmdirs empty managed dirs cleanly', () => {
    const envPaths = resolveEnvPaths({ homeDir: path.join(sandboxRoot, 'multi-client-home') });
    const wbSkillDir = path.join(envPaths.homeDir, '.workbuddy', 'skills', 'make-it-clear');
    const wbSkillFile = path.join(wbSkillDir, 'SKILL.md');

    const tx = new InstallTransaction({ backupsDir: envPaths.backupsDir, clientId: 'multi' });
    const runtimeSync = syncRuntimeToMicHome({ packageRoot: repoRoot, envPaths, tx });
    const skillInstall = installClientManagedFile({
      srcPath: path.join(envPaths.runtimeDir, 'skills', 'make-it-clear', 'SKILL.md'),
      destPath: wbSkillFile,
      tx,
      managedRootBoundary: path.join(envPaths.homeDir, '.workbuddy', 'skills'),
    });

    let manifest = buildUpdatedManifest({
      existingManifest: null,
      envPaths,
      version: runtimeSync.version,
      runtimeSyncResult: runtimeSync,
      clientId: 'workbuddy',
      clientUpdate: {
        managedFiles: { [skillInstall.absDest]: skillInstall.record },
        managedDirs: skillInstall.managedDirs,
      },
    });
    manifest = buildUpdatedManifest({
      existingManifest: manifest,
      envPaths,
      version: runtimeSync.version,
      clientId: 'cursor',
      clientUpdate: {
        configEntries: [{ format: 'json', filePath: '/mock/cursor.json', fingerprint: 'abc' }],
      },
    });
    saveInstallManifest(envPaths, manifest, tx);
    tx.commit();

    // Uninstalling workbuddy (no custom files in wbSkillDir) removes SKILL.md AND empty skills/make-it-clear dir,
    // while keeping <MIC_HOME>/runtime intact because `cursor` is still active!
    const firstUninstall = uninstallClientFromManifest({
      envPaths,
      clientId: 'workbuddy',
    });
    expect(fs.existsSync(wbSkillFile)).toBe(false);
    expect(fs.existsSync(wbSkillDir)).toBe(false);
    expect(firstUninstall.remainingClients).toEqual(['cursor']);
    expect(fs.existsSync(envPaths.runtimeServerPath)).toBe(true);

    // Uninstalling the last remaining client (`cursor`) now cleans up `<MIC_HOME>/runtime`
    const secondUninstall = uninstallClientFromManifest({
      envPaths,
      clientId: 'cursor',
    });
    expect(secondUninstall.remainingClients).toEqual([]);
    expect(fs.existsSync(envPaths.runtimeServerPath)).toBe(false);
  });

  it('rolls back failed mid-upgrade transaction to keep existing working installation intact', () => {
    const envPaths = resolveEnvPaths({ homeDir: path.join(sandboxRoot, 'upgrade-rollback-home') });
    const mcpJsonPath = path.join(envPaths.homeDir, '.cursor', 'mcp.json');

    // Initial successful install
    const tx1 = new InstallTransaction({ backupsDir: envPaths.backupsDir, clientId: 'cursor' });
    const sync1 = syncRuntimeToMicHome({ packageRoot: repoRoot, envPaths, tx: tx1 });
    const plan1 = planMcpJsonUpsert({
      fileExists: false,
      filePath: mcpJsonPath,
      desiredEntry: {
        command: process.execPath,
        args: [envPaths.runtimeServerPath, '--data-dir', envPaths.dataDir],
      },
    });
    tx1.backupAndWriteText(mcpJsonPath, plan1.serialized);
    const m1 = buildUpdatedManifest({
      existingManifest: null,
      envPaths,
      version: sync1.version,
      runtimeSyncResult: sync1,
      clientId: 'cursor',
      clientUpdate: {
        configEntries: [{ format: 'json', filePath: mcpJsonPath, fingerprint: plan1.fingerprint }],
      },
    });
    saveInstallManifest(envPaths, m1, tx1);
    tx1.commit();

    const preUpgradeConfigHash = sha256File(mcpJsonPath);
    const preUpgradeServerHash = sha256File(envPaths.runtimeServerPath);
    const preUpgradeManifestHash = sha256File(envPaths.manifestFile);

    // Simulated mid-upgrade failure after modifying mcp.json and overwriting part of runtime
    const tx2 = new InstallTransaction({
      backupsDir: envPaths.backupsDir,
      clientId: 'cursor',
      faultAfterOps: 4,
    });
    let upgradeError: Error | null = null;
    try {
      const plan2 = planMcpJsonUpsert({
        rawExisting: fs.readFileSync(mcpJsonPath, 'utf8'),
        fileExists: true,
        filePath: mcpJsonPath,
        desiredEntry: {
          command: process.execPath,
          args: [envPaths.runtimeServerPath, '--data-dir', envPaths.dataDir, '--wait-on-fallback'],
        },
        allowUpgrade: true,
      });
      tx2.backupAndWriteText(mcpJsonPath, plan2.serialized);
      syncRuntimeToMicHome({
        packageRoot: repoRoot,
        envPaths,
        tx: tx2,
        existingManifest: loadInstallManifest(envPaths.manifestFile),
      });
      tx2.commit();
    } catch (err) {
      upgradeError = err as Error;
      tx2.rollback();
    }

    expect(upgradeError).toBeTruthy();
    expect(sha256File(mcpJsonPath)).toBe(preUpgradeConfigHash);
    expect(sha256File(envPaths.runtimeServerPath)).toBe(preUpgradeServerHash);
    expect(sha256File(envPaths.manifestFile)).toBe(preUpgradeManifestHash);
    expect(verifyInstalledRuntimeIntegrity(envPaths).ok).toBe(true);
  });
});
