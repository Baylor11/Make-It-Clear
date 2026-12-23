import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatDoctorText, runDoctor, sanitizeDiagnosticText } from '../doctor.mjs';
import { executeInstall } from '../install.mjs';
import { resolveEnvPaths } from '../scripts/lib/paths.mjs';
import { runSmokeSuite } from '../smoke.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

describe('Make It Clear v0.6.0-beta.1 — Diagnostics (doctor.mjs) & Offline Smoke (smoke.mjs)', () => {
  let tmpHome: string;

  beforeEach(() => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-doctor-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  });

  it('runs smoke.mjs offline suite across all 7 runtime checks without touching user data', async () => {
    const res = await runSmokeSuite({ homeDir: tmpHome });
    expect(res.ok).toBe(true);
    expect(res.checks.mcp_startup.status).toBe('PASS');
    expect(res.checks.test_image_load.status).toBe('PASS');
    expect(res.checks.coordinate_return.status).toBe('PASS');
    expect(res.checks.chinese_annotation.status).toBe('PASS');
    expect(res.checks.multi_revision_isolation.status).toBe('PASS');
    expect(res.checks.restart_persistence.status).toBe('PASS');
    expect(['PASS', 'WARN']).toContain(res.checks.browser_fallback_mode.status);
  });

  it('passes all 15 doctor.mjs checks in a healthy installed sandbox and keeps report strictly sanitized', async () => {
    // Seed a third-party MCP server with sensitive API key in WorkBuddy mcp.json
    const wbDir = path.join(tmpHome, '.workbuddy');
    fs.mkdirSync(wbDir, { recursive: true });
    const secretApiKey = ['sk', 'testsecretkey99998888777766665555'].join('-');
    fs.writeFileSync(
      path.join(wbDir, 'mcp.json'),
      JSON.stringify(
        {
          mcpServers: {
            'other-ai-tool': {
              command: 'node',
              args: ['/opt/other/server.js'],
              env: {
                OPENAI_API_KEY: secretApiKey,
              },
            },
          },
        },
        null,
        2
      )
    );

    // Install WorkBuddy + DeepSeek into sandbox
    const wbRes = executeInstall({ client: 'workbuddy', homeDir: tmpHome });
    expect(wbRes.ok).toBe(true);

    fs.mkdirSync(path.join(tmpHome, '.dsh', 'profiles', 'web'), { recursive: true });
    const dshRes = executeInstall({ client: 'deepseek', homeDir: tmpHome });
    expect(dshRes.ok).toBe(true);

    // Plant a synthetic "real user private annotation" inside <MIC_HOME>/data/sessions to verify zero leakage
    const envPaths = resolveEnvPaths({ homeDir: tmpHome });
    const userPrivateText = 'USER_PRIVATE_CONFIDENTIAL_ANNOTATION_DO_NOT_LEAK';
    fs.mkdirSync(path.join(envPaths.dataDir, 'sessions'), { recursive: true });
    fs.writeFileSync(
      path.join(envPaths.dataDir, 'sessions', 'mic_private_session.json'),
      JSON.stringify({ secretNote: userPrivateText }),
      'utf8'
    );

    const report = await runDoctor({ homeDir: tmpHome });
    expect(report.totalChecks).toBe(15);
    expect(report.checks.map((c) => c.index)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    ]);
    expect(report.counts.FAIL).toBe(0);
    expect(report.sanitized).toBe(true);

    // Verify specific checks passed
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId.system_arch.status).toBe('PASS');
    expect(byId.node_runtime.status).toBe('PASS');
    expect(byId.installed_version.status).toBe('PASS');
    expect(byId.runtime_integrity.status).toBe('PASS');
    expect(byId.mcp_config_validity.status).toBe('PASS');
    expect(byId.configured_paths_exist.status).toBe('PASS');
    expect(byId.duplicate_mic_services.status).toBe('PASS');
    expect(byId.mcp_startup.status).toBe('PASS');
    expect(byId.test_image_load.status).toBe('PASS');
    expect(byId.coordinate_return.status).toBe('PASS');
    expect(byId.chinese_annotation.status).toBe('PASS');
    expect(byId.multi_revision_isolation.status).toBe('PASS');
    expect(['PASS', 'WARN']).toContain(byId.browser_fallback_mode.status);
    expect(byId.restart_persistence.status).toBe('PASS');
    expect(byId.user_data_dir_rw.status).toBe('PASS');

    // Verify real-device honesty: offline doctor NEVER claims live GUI verified
    expect(report.realDeviceVerification.every((r) => r.liveGuiStatus === 'NOT TESTED')).toBe(true);

    // Verify strict sanitization on both JSON and text reports
    const jsonOut = JSON.stringify(report);
    const textOut = formatDoctorText(report);
    expect(jsonOut).not.toContain(secretApiKey);
    expect(textOut).not.toContain(secretApiKey);
    expect(jsonOut).not.toContain(userPrivateText);
    expect(textOut).not.toContain(userPrivateText);
    expect(jsonOut).not.toContain('OPENAI_API_KEY');
  });

  it('detects tampered runtime checksum (FAIL), duplicate MIC services (WARN), and broken runtime paths (FAIL)', async () => {
    const wbDir = path.join(tmpHome, '.workbuddy');
    fs.mkdirSync(wbDir, { recursive: true });
    executeInstall({ client: 'workbuddy', homeDir: tmpHome });

    const envPaths = resolveEnvPaths({ homeDir: tmpHome });

    // 1. Add a duplicate MIC entry pointing to a non-existent path
    const mcpJsonPath = path.join(wbDir, 'mcp.json');
    const doc = JSON.parse(fs.readFileSync(mcpJsonPath, 'utf8'));
    doc.mcpServers['mic-legacy-dup'] = {
      command: process.execPath,
      args: [path.join(tmpHome, 'deleted-old-folder', 'make-it-clear', 'dist', 'server.mjs')],
    };
    fs.writeFileSync(mcpJsonPath, JSON.stringify(doc, null, 2));

    // 2. Tamper with installed runtime/dist/app.html
    fs.appendFileSync(envPaths.runtimeHtmlPath, '\n<!-- tampered -->');

    const report = await runDoctor({ homeDir: tmpHome, skipRuntimeTests: true });
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));

    expect(byId.runtime_integrity.status).toBe('FAIL');
    expect(byId.configured_paths_exist.status).toBe('FAIL');
    expect(byId.duplicate_mic_services.status).toBe('WARN');
    expect(byId.mcp_startup.status).toBe('NOT TESTED');
    expect(report.overallStatus).toBe('FAIL');
  });

  it('marks simulated platform as WARN and uninstalled runtime checks as NOT TESTED when skipped', async () => {
    const simulatedTarget = process.platform === 'win32' ? 'darwin' : 'win32';
    const report = await runDoctor({
      homeDir: tmpHome,
      platform: simulatedTarget,
      skipRuntimeTests: true,
    });

    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId.system_arch.status).toBe('WARN');
    expect(byId.installed_version.status).toBe('WARN');
    expect(byId.configured_paths_exist.status).toBe('NOT TESTED');
    expect(byId.duplicate_mic_services.status).toBe('NOT TESTED');
    expect(byId.mcp_startup.status).toBe('NOT TESTED');
    expect(report.environment.simulatedPlatform).toBe(true);
    expect(report.counts.FAIL).toBe(0);
  });

  it('redacts tokens, API keys, and base64 image payloads via sanitizeDiagnosticText', () => {
    const raw =
      'GET http://127.0.0.1:9999/?token=abc123def456 Bearer eyJhbGciOiJIUzI1NiJ9 sk-1234567890abcdefghij data:image/png;base64,iVBORw0KGgo=';
    const cleaned = sanitizeDiagnosticText(raw);
    expect(cleaned).not.toContain('abc123def456');
    expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(cleaned).not.toContain('sk-1234567890abcdefghij');
    expect(cleaned).not.toContain('iVBORw0KGgo=');
    expect(cleaned).toContain('[REDACTED]');
  });

  it('executes smoke.mjs and doctor.mjs CLIs end-to-end with --json', () => {
    const smokeStdout = execFileSync(
      process.execPath,
      [path.join(repoRoot, 'smoke.mjs'), '--json', '--home-dir', tmpHome],
      { encoding: 'utf8' }
    );
    const smokeParsed = JSON.parse(smokeStdout);
    expect(smokeParsed.ok).toBe(true);

    const doctorStdout = execFileSync(
      process.execPath,
      [path.join(repoRoot, 'doctor.mjs'), '--json', '--home-dir', tmpHome, '--skip-runtime-tests'],
      { encoding: 'utf8' }
    );
    const doctorParsed = JSON.parse(doctorStdout);
    expect(doctorParsed.totalChecks).toBe(15);
    expect(doctorParsed.counts.FAIL).toBe(0);
  });
});
