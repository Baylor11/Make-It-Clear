/**
 * Trusted File Ownership & Legacy MIC Installation Verification.
 *
 * Pure Node.js 20+ ESM — zero external dependencies.
 *
 * Replaces fragile keyword heuristics (such as matching `Make It Clear|mic_open|mic_get`)
 * with deterministic ownership checks:
 * 1. When an installation manifest exists: verify against the recorded SHA-256 hash.
 *    Files modified by the user after installation are flagged (`modified: true`) and
 *    preserved by default on uninstall.
 * 2. When no manifest exists (e.g., upgrading or uninstalling legacy `v0.5.0-alpha.2`):
 *    verify against known official SHA-256 digests or strict multi-file structural
 *    signatures for legacy Antigravity plugin directories.
 * 3. Any file whose ownership cannot be proven is NEVER overwritten or deleted.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isPlainObject } from './configFormats.mjs';
import { sha256File } from './transaction.mjs';

/**
 * Known official SHA-256 digests from prior published MIC builds
 * (`v0.5.0-alpha.2` macOS/Windows/All, `v0.6.0-beta.1`, `v0.6.0-beta.2`, `v0.6.0-beta.3`),
 * keyed by bundle-relative path.
 */
export const KNOWN_LEGACY_FILE_HASHES = Object.freeze({
  'skills/make-it-clear/SKILL.md': Object.freeze([
    // v0.5.0-alpha.2 skills/make-it-clear/SKILL.md
    '8029c94976e71de3f895675454d2ae4ce902d0ca7ac8c6fa4d77eafa120294d3',
    // v0.5.0-alpha.2 AGENT-RULES.md (installed as WorkBuddy skills/make-it-clear/SKILL.md)
    'a582180730184006ea0f76a67493a732bb3093fe3e107045571010e8591204d1',
    // v0.6.0-beta.1 / beta.2 / beta.3 skills/make-it-clear/SKILL.md
    'c2588b94659b4326586a9c3468b8d7d4e29178b4ce1cc14ea73850651f9f4f18',
    // v0.6.0-beta.1 AGENT-RULES.md
    '58d16ea7fe9fd0ff4d1f4a41673df05ead302620b5ea1e13b3957a2c59aefccb',
  ]),
  'plugin.json': Object.freeze([
    // v0.5.0-alpha.2 (macOS / Windows / All)
    '652edafac0e11f27027869d610802d95731f9eb3bf6a3c10c73ecd7d906ac07e',
    // v0.6.0-beta.1
    '7f985835135bdebe69ca3b05eeb57139a5142f841d40781693148400ba03ffaa',
    // v0.6.0-beta.2
    'cd829d6816273e30186da3c4b9667b4010a47b6f80a4a867355f05639dabab46',
    // v0.6.0-beta.3
    '39ad29e020727164115ee5f86a71a294b390cc8d85f7922d35d25c99323bffb4',
  ]),
  'mcp_config.json': Object.freeze([
    // v0.5.0-alpha.2, v0.6.0-beta.1, v0.6.0-beta.2, v0.6.0-beta.3
    '4d727649c68a5f59690fced925a9cc3b2f60a8fa42783eb94f42e93e1db7b14d',
  ]),
  'dist/server.mjs': Object.freeze([
    // v0.5.0-alpha.2 (MAC-Universal-Make-It-Clear-v0.5.0-alpha.2.zip, verified from original release archive)
    '196e56d4e19bed277acd7f011d8c14fc76a9c9bfd3e7556f68a36f87af67c9d5',
    // v0.5.0-alpha.2 (Windows-Universal & Universal-Make-It-Clear-v0.5.0-alpha.2.zip)
    '50d86b3fb9adb98ae29fdbdc8f4604c2ab63f2b0b0ff3900638b067e96019e4a',
    // v0.6.0-beta.1
    '000e129d05fa1370df7c307f5a9987775d66be0d4d757f916a039281315399d8',
    // v0.6.0-beta.2
    '8329b894771b0f8de484a82721a9c0e4099241596c740867bc1cfc734784bcb4',
    // v0.6.0-beta.3
    'bd394be6e3618ca6d7bc054cf9198016df5dfecdfcc1e4615d6bb7307b2e4a5c',
  ]),
  'dist/app.html': Object.freeze([
    // v0.5.0-alpha.2 (macOS / Windows / All)
    '2ce1a34d8d01d196fce82216032c7e671e24c167e679cdf36b78e95f32d70bbb',
    // v0.6.0-beta.1
    '1c3c872b9cd720c59fe5b8954f068303403434bb65bfe6faf8379df9f90bd959',
    // v0.6.0-beta.2 / beta.3
    'fd751bf361fde95f5bdf5f8c15f850c84395299fde8a76b703b205fb00233cc8',
  ]),
  'dist/THIRD-PARTY-NOTICES.txt': Object.freeze([
    '26a93566e0f3c467fa7ad3eeb265b6877d79f2391e09d4ea00db3e56088a2eee',
  ]),
  'assets/logo.svg': Object.freeze([
    'cdea43759511e88248417bd8db4977f9d90f28469ba55cbaae26a431866f1191',
  ]),
  'assets/sample-three-bars.png': Object.freeze([
    '5fd14d0cc7241d207ec51f26d3ab2045609d7bea9d51ba46dbed683f089b0467',
  ]),
  LICENSE: Object.freeze([
    'a546fc796f2878adcb4728a2fbc7b5d42d436ca27bc0f66f40ab553eb9148cc8',
  ]),
  'version.json': Object.freeze([
    // v0.6.0-beta.1
    '7a81a2701dc16576adddcb1ac8cc32f81ca1a937ad2945f1e071aaaec84fcae4',
    // v0.6.0-beta.2
    '94ff685e5fba1a9612d8a9cfe816c2740c2da4df2aff51b836c9e57a4d693fe9',
    // v0.6.0-beta.3
    'b138c203e3c700933125c25f20fabb47f508f9cf4d68501afb6b5548db839386',
  ]),
});

export const KNOWN_ANTIGRAVITY_PLUGIN_FILES = Object.freeze([
  'dist/server.mjs',
  'dist/app.html',
  'dist/THIRD-PARTY-NOTICES.txt',
  'assets/logo.svg',
  'assets/sample-three-bars.png',
  'skills/make-it-clear/SKILL.md',
  'plugin.json',
  'mcp_config.json',
  'LICENSE',
  'version.json',
]);

const KNOWN_LEGACY_MIC_VERSION_RE = /^0\.(?:[456])\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/;

export function isKnownLegacyFileHash(relPath, sha256Hex) {
  if (!relPath || !sha256Hex) return false;
  const normalized = String(relPath).replace(/\\/g, '/');
  const lower = String(sha256Hex).toLowerCase();
  const list = KNOWN_LEGACY_FILE_HASHES[normalized];
  return Array.isArray(list) && list.includes(lower);
}

/**
 * Verifies whether a directory on disk is a genuine legacy Make It Clear Antigravity
 * plugin installation (e.g., `v0.5.0-alpha.2` which predates `install-manifest.json`
 * and `version.json`, or `v0.6.0-beta.1` when manifest was removed).
 *
 * Requires ALL of:
 * 1. `plugin.json` parses cleanly with `name === "make-it-clear"`, `displayName === "Make It Clear"`,
 *    and a valid MIC semver version (`0.4.x`–`0.6.x`).
 * 2. `mcp_config.json` parses cleanly with `mcpServers.mic` pointing to `${PLUGIN_ROOT}/dist/server.mjs`.
 * 3. `dist/server.mjs` and `dist/app.html` both exist as regular files, and `dist/server.mjs`
 *    either matches a known official SHA-256 digest OR contains MIC's bundled MCP server markers
 *    (`ui://make-it-clear/editor.html` + `mic_open` + `mic_get`).
 */
export function verifyLegacyAntigravityPluginDir(pluginDir) {
  if (!pluginDir || !fs.existsSync(pluginDir)) {
    return { recognized: false, version: null, reason: 'dir_missing', verifiedFiles: new Set() };
  }

  const pluginJsonPath = path.join(pluginDir, 'plugin.json');
  const mcpConfigPath = path.join(pluginDir, 'mcp_config.json');
  const serverMjsPath = path.join(pluginDir, 'dist', 'server.mjs');
  const appHtmlPath = path.join(pluginDir, 'dist', 'app.html');

  if (
    !fs.existsSync(pluginJsonPath) ||
    !fs.existsSync(mcpConfigPath) ||
    !fs.existsSync(serverMjsPath) ||
    !fs.existsSync(appHtmlPath)
  ) {
    return { recognized: false, version: null, reason: 'missing_core_plugin_files', verifiedFiles: new Set() };
  }

  let pluginJson;
  let mcpConfig;
  try {
    pluginJson = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
    mcpConfig = JSON.parse(fs.readFileSync(mcpConfigPath, 'utf8'));
  } catch {
    return { recognized: false, version: null, reason: 'invalid_plugin_metadata_json', verifiedFiles: new Set() };
  }

  const version = typeof pluginJson?.version === 'string' ? pluginJson.version.trim() : '';
  if (
    pluginJson?.name !== 'make-it-clear' ||
    pluginJson?.displayName !== 'Make It Clear' ||
    !KNOWN_LEGACY_MIC_VERSION_RE.test(version)
  ) {
    return { recognized: false, version: null, reason: 'plugin_json_mismatch', verifiedFiles: new Set() };
  }

  const micServer = mcpConfig?.mcpServers?.mic;
  const hasExpectedMcpConfig =
    isPlainObject(micServer) &&
    typeof micServer.command === 'string' &&
    Array.isArray(micServer.args) &&
    micServer.args.some((a) => typeof a === 'string' && a.includes('${PLUGIN_ROOT}/dist/server.mjs'));

  if (!hasExpectedMcpConfig) {
    return { recognized: false, version: null, reason: 'mcp_config_mismatch', verifiedFiles: new Set() };
  }

  // Verify dist/server.mjs via known hash or deterministic MIC bundle markers
  const serverSha = sha256File(serverMjsPath);
  let serverVerified = isKnownLegacyFileHash('dist/server.mjs', serverSha);
  if (!serverVerified) {
    try {
      const serverText = fs.readFileSync(serverMjsPath, 'utf8');
      serverVerified =
        serverText.includes('ui://make-it-clear/editor.html') &&
        serverText.includes('mic_open') &&
        serverText.includes('mic_get');
    } catch {
      serverVerified = false;
    }
  }

  if (!serverVerified) {
    return { recognized: false, version: null, reason: 'server_bundle_unverified', verifiedFiles: new Set() };
  }

  // Build the set of files inside pluginDir whose individual integrity/ownership is verified.
  // NEVER blindly trust the 4 core files just because the directory looks like MIC —
  // every single file MUST independently match either a known official legacy SHA-256
  // or a valid `version.json` SHA-256 entry so user customizations are never overwritten or deleted.
  const verifiedFiles = new Set();

  // If version.json exists and is valid, trust individual files matching its SHA-256 entries
  const versionJsonPath = path.join(pluginDir, 'version.json');
  if (fs.existsSync(versionJsonPath)) {
    try {
      const vj = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
      if (
        isPlainObject(vj) &&
        vj.name === 'make-it-clear' &&
        typeof vj.version === 'string' &&
        KNOWN_LEGACY_MIC_VERSION_RE.test(vj.version.trim()) &&
        isPlainObject(vj.files)
      ) {
        const entries = Object.entries(vj.files).filter(([rel]) =>
          KNOWN_ANTIGRAVITY_PLUGIN_FILES.includes(rel)
        );
        let matchedCount = 0;
        for (const [rel, expectedSha] of entries) {
          const abs = path.join(pluginDir, ...rel.split('/'));
          if (fs.existsSync(abs) && fs.lstatSync(abs).isFile() && sha256File(abs) === String(expectedSha).toLowerCase()) {
            verifiedFiles.add(rel);
            matchedCount += 1;
          }
        }
        // Trust version.json itself only if its hash is known OR all listed core files matched verbatim
        if (
          isKnownLegacyFileHash('version.json', sha256File(versionJsonPath)) ||
          (entries.length > 0 && matchedCount === entries.length)
        ) {
          verifiedFiles.add('version.json');
        }
      }
    } catch {
      // Ignore malformed version.json and fall back to known legacy hashes below
    }
  }

  for (const rel of KNOWN_ANTIGRAVITY_PLUGIN_FILES) {
    const abs = path.join(pluginDir, ...rel.split('/'));
    if (!fs.existsSync(abs) || !fs.lstatSync(abs).isFile()) continue;
    const sha = sha256File(abs);
    if (isKnownLegacyFileHash(rel, sha)) {
      verifiedFiles.add(rel);
    }
  }

  return {
    recognized: true,
    version,
    reason: 'verified_legacy_antigravity_plugin',
    verifiedFiles,
  };
}

/**
 * Reliably verifies whether an existing file at `destPath` is owned by Make It Clear.
 *
 * Never uses loose keyword matching (like `Make It Clear|mic_open|mic_get`).
 */
export function verifyManagedFileOwnership(
  destPath,
  {
    expectedSrcPath = null,
    manifestFileRecord = null,
    relPath = null,
    legacyPluginVerification = null,
  } = {}
) {
  if (!destPath || !fs.existsSync(destPath)) {
    return { exists: false, owned: true, modified: false, reason: 'file_not_present' };
  }

  const stat = fs.lstatSync(destPath);
  if (!stat.isFile()) {
    return { exists: true, owned: false, modified: false, reason: 'not_a_regular_file' };
  }

  const currentSha = sha256File(destPath);

  // 1. Exact match with current release source file
  if (expectedSrcPath && fs.existsSync(expectedSrcPath) && fs.lstatSync(expectedSrcPath).isFile()) {
    if (currentSha === sha256File(expectedSrcPath)) {
      return { exists: true, owned: true, modified: false, reason: 'current_bundle_sha256_match', sha256: currentSha };
    }
  }

  // 2. Manifest-tracked file: compare against recorded SHA-256
  if (manifestFileRecord && typeof manifestFileRecord.sha256 === 'string') {
    if (currentSha === manifestFileRecord.sha256.toLowerCase()) {
      return { exists: true, owned: true, modified: false, reason: 'manifest_sha256_match', sha256: currentSha };
    }
    return {
      exists: true,
      owned: true,
      modified: true,
      reason: 'manifest_recorded_but_user_modified',
      sha256: currentSha,
    };
  }

  // 3. No manifest: check known official legacy SHA-256 hashes
  const normalizedRel = relPath ? String(relPath).replace(/\\/g, '/') : null;
  if (normalizedRel && isKnownLegacyFileHash(normalizedRel, currentSha)) {
    return { exists: true, owned: true, modified: false, reason: 'known_legacy_sha256_match', sha256: currentSha };
  }

  // Also allow SKILL.md installed directly under skills/make-it-clear/SKILL.md (e.g., WorkBuddy)
  if (!normalizedRel && path.basename(destPath) === 'SKILL.md') {
    if (isKnownLegacyFileHash('skills/make-it-clear/SKILL.md', currentSha)) {
      return { exists: true, owned: true, modified: false, reason: 'known_legacy_skill_sha256_match', sha256: currentSha };
    }
  }

  // 4. Verified legacy Antigravity plugin directory (for upgrade/uninstall of authentic legacy MIC bundles)
  if (
    legacyPluginVerification?.recognized &&
    normalizedRel &&
    legacyPluginVerification.verifiedFiles?.has(normalizedRel)
  ) {
    return {
      exists: true,
      owned: true,
      modified: false,
      reason: 'verified_legacy_antigravity_plugin_file',
      sha256: currentSha,
    };
  }

  return {
    exists: true,
    owned: false,
    modified: false,
    reason: 'unverified_ownership',
    sha256: currentSha,
  };
}
