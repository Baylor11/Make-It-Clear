/**
 * Stable Runtime Synchronization, Installation Manifest Manager,
 * Non-Recursive Safe Uninstaller, & User Data Protection Engine.
 *
 * Pure Node.js 20+ ESM — zero external dependencies.
 *
 * Key Guarantees:
 * 1. Copies self-contained runtime assets into `<MIC_HOME>/runtime/` so every client configuration
 *    points to a permanent user-level location (deleting the downloaded ZIP, extracted folder,
 *    or temporary `git clone` directory never breaks Make It Clear).
 * 2. Maintains `<MIC_HOME>/manifest/install-manifest.json` recording SHA-256 hashes of all managed
 *    runtime/client files, created directories, and modified client configuration fingerprints.
 * 3. Strictly NON-RECURSIVE uninstall: unlinks ONLY individual files tracked in the manifest and
 *    calls `fs.rmdirSync` ONLY on empty directories — NEVER calls `rmSync(..., { recursive: true })`,
 *    preventing accidental deletion of user-authored files in shared directories (such as
 *    `~/.workbuddy/skills/make-it-clear/` or `~/.gemini/config/plugins/make-it-clear/`).
 * 4. Preserves `<MIC_HOME>/data/` (controlled images, annotations, and history) across both
 *    upgrades and uninstalls by default; purging user data requires an independent explicit token
 *    (`CONFIRM_PURGE_MIC_USER_DATA`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigSafetyError, isPlainObject } from './configFormats.mjs';
import {
  verifyLegacyAntigravityPluginDir,
  verifyManagedFileOwnership,
} from './legacyOwnership.mjs';
import { resolveSourceRuntimeBundle } from './paths.mjs';
import {
  createConfigBackup,
  sha256File,
  writeFileAtomic,
} from './transaction.mjs';

export const MANIFEST_SCHEMA_VERSION = 1;
export const CONFIRM_PURGE_MIC_DATA_TOKEN = 'CONFIRM_PURGE_MIC_USER_DATA';
export const REQUIRED_RUNTIME_BUNDLE_FILES = Object.freeze([
  'dist/server.mjs',
  'dist/app.html',
  'dist/THIRD-PARTY-NOTICES.txt',
  'assets/logo.svg',
  'assets/sample-three-bars.png',
  'skills/make-it-clear/SKILL.md',
  'plugin.json',
  'mcp_config.json',
  'LICENSE',
]);

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;
const IGNORED_OS_JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

export function createEmptyManifest(envPaths, version = '0.6.0-beta.3') {
  const now = new Date().toISOString();
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    appName: 'make-it-clear',
    version,
    micHome: envPaths.micHome,
    runtimeDir: envPaths.runtimeDir,
    dataDir: envPaths.dataDir,
    installedAt: now,
    updatedAt: now,
    runtimeFiles: {},
    managedDirs: [],
    clients: {},
  };
}

/**
 * Loads and validates `<MIC_HOME>/manifest/install-manifest.json`.
 * Returns `null` if no manifest exists yet.
 */
export function loadInstallManifest(manifestFilePath) {
  if (!manifestFilePath || !fs.existsSync(manifestFilePath)) {
    return null;
  }

  let parsed;
  try {
    const raw = fs.readFileSync(manifestFilePath, 'utf8').replace(/^\uFEFF/, '');
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new ConfigSafetyError(
      'INVALID_MANIFEST',
      `Failed to parse Make It Clear manifest at ${manifestFilePath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!isPlainObject(parsed) || !isPlainObject(parsed.clients)) {
    throw new ConfigSafetyError(
      'INVALID_MANIFEST',
      `Invalid Make It Clear manifest structure at ${manifestFilePath}.`
    );
  }

  return {
    schemaVersion: parsed.schemaVersion ?? MANIFEST_SCHEMA_VERSION,
    appName: parsed.appName ?? 'make-it-clear',
    version: typeof parsed.version === 'string' ? parsed.version : '0.0.0',
    micHome: parsed.micHome ?? path.dirname(path.dirname(manifestFilePath)),
    runtimeDir: parsed.runtimeDir ?? '',
    dataDir: parsed.dataDir ?? '',
    installedAt: parsed.installedAt ?? new Date().toISOString(),
    updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    runtimeFiles: isPlainObject(parsed.runtimeFiles) ? { ...parsed.runtimeFiles } : {},
    managedDirs: Array.isArray(parsed.managedDirs) ? [...parsed.managedDirs] : [],
    clients: { ...parsed.clients },
  };
}

export function saveInstallManifest(envPaths, manifest, tx = null) {
  const next = {
    ...manifest,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
  };
  const serialized = `${JSON.stringify(next, null, 2)}\n`;
  if (tx) {
    tx.ensureDir(envPaths.manifestDir, { private: true });
    tx.backupAndWriteText(envPaths.manifestFile, serialized, {
      backup: false,
      mode: 0o600,
    });
  } else {
    fs.mkdirSync(envPaths.manifestDir, { recursive: true, mode: 0o700 });
    writeFileAtomic(envPaths.manifestFile, serialized, 0o600);
  }
  return next;
}

export function findManifestConfigRecord(manifest, clientId, filePath, serverKeyOrId = null) {
  const clientRecord = manifest?.clients?.[clientId];
  if (!clientRecord || !Array.isArray(clientRecord.configEntries)) return null;
  const resolvedTarget = path.resolve(filePath);
  return (
    clientRecord.configEntries.find((entry) => {
      if (!entry || typeof entry.filePath !== 'string') return false;
      if (path.resolve(entry.filePath) !== resolvedTarget) return false;
      if (serverKeyOrId && entry.serverKey && entry.serverKey !== serverKeyOrId) return false;
      return true;
    }) || null
  );
}

function listBundleFilesWalk(baseDir, currentRel = '') {
  const results = [];
  const dir = currentRel ? path.join(baseDir, currentRel) : baseDir;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_OS_JUNK.has(entry.name)) continue;
    const rel = currentRel ? `${currentRel}/${entry.name}` : entry.name;
    const abs = path.join(baseDir, ...rel.split('/'));
    if (entry.isDirectory()) {
      results.push(...listBundleFilesWalk(baseDir, rel));
    } else if (entry.isFile()) {
      results.push({ relPath: rel, absPath: abs });
    }
  }
  return results;
}

function isSafeBundleRelPath(rel) {
  if (typeof rel !== 'string' || rel.trim().length === 0) return false;
  if (rel.startsWith('/') || rel.startsWith('\\') || /^[a-zA-Z]:/.test(rel)) return false;
  if (rel.includes('\\')) return false;
  const segments = rel.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return false;
  return true;
}

/**
 * Strictly verifies the source or installed `make-it-clear` runtime bundle before copying
 * into `<MIC_HOME>/runtime/` or modifying any user client config.
 *
 * Mandatory guarantees:
 * 1. `version.json` MUST exist and parse as a valid JSON object.
 * 2. `version.json` MUST have a non-empty `version` string and a non-empty `files` object.
 * 3. All required runtime files (`REQUIRED_RUNTIME_BUNDLE_FILES`) MUST be listed in `version.json`.
 * 4. Every listed path MUST be a safe relative path with a valid 64-char SHA-256 hex digest.
 * 5. Every listed file MUST exist on disk and match its SHA-256 digest byte-for-byte.
 */
export function verifyRuntimeBundleIntegrity(bundleDir) {
  if (!bundleDir || !fs.existsSync(bundleDir)) {
    throw new ConfigSafetyError(
      'RUNTIME_BUNDLE_MISSING',
      `Make It Clear runtime bundle directory does not exist: ${bundleDir || '(empty)'}`
    );
  }

  const versionJsonPath = path.join(bundleDir, 'version.json');
  if (!fs.existsSync(versionJsonPath)) {
    throw new ConfigSafetyError(
      'RUNTIME_VERSION_MISSING',
      `Runtime bundle at ${bundleDir} is missing required integrity manifest "version.json". Refusing to install unverified runtime files.`
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new ConfigSafetyError(
      'RUNTIME_VERSION_CORRUPT',
      `Corrupted version.json in runtime bundle ${bundleDir}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!isPlainObject(parsed)) {
    throw new ConfigSafetyError(
      'RUNTIME_VERSION_INVALID',
      `Invalid version.json in runtime bundle ${bundleDir}: root must be a JSON object.`
    );
  }

  if (parsed.name !== undefined && parsed.name !== 'make-it-clear') {
    throw new ConfigSafetyError(
      'RUNTIME_VERSION_INVALID',
      `Invalid version.json in runtime bundle ${bundleDir}: unexpected package name "${String(parsed.name)}".`
    );
  }

  if (typeof parsed.version !== 'string' || parsed.version.trim().length === 0) {
    throw new ConfigSafetyError(
      'RUNTIME_VERSION_INVALID',
      `Invalid version.json in runtime bundle ${bundleDir}: "version" must be a non-empty string.`
    );
  }
  const version = parsed.version.trim();

  if (!isPlainObject(parsed.files)) {
    throw new ConfigSafetyError(
      'RUNTIME_VERSION_INVALID',
      `Invalid version.json in runtime bundle ${bundleDir}: "files" must be a non-empty object mapping relative paths to SHA-256 digests.`
    );
  }

  const fileEntries = Object.entries(parsed.files);
  if (fileEntries.length === 0) {
    throw new ConfigSafetyError(
      'RUNTIME_VERSION_INVALID',
      `Invalid version.json in runtime bundle ${bundleDir}: "files" manifest cannot be empty.`
    );
  }

  const expectedHashes = new Map();
  for (const [rel, rawSha] of fileEntries) {
    if (!isSafeBundleRelPath(rel)) {
      throw new ConfigSafetyError(
        'RUNTIME_VERSION_INVALID',
        `Invalid file path "${rel}" in version.json at ${bundleDir}.`
      );
    }
    if (typeof rawSha !== 'string' || !SHA256_HEX_REGEX.test(rawSha)) {
      throw new ConfigSafetyError(
        'RUNTIME_VERSION_INVALID',
        `Invalid SHA-256 digest for "${rel}" in version.json at ${bundleDir}.`
      );
    }
    expectedHashes.set(rel, rawSha.toLowerCase());
  }

  const missingManifestEntries = REQUIRED_RUNTIME_BUNDLE_FILES.filter(
    (reqRel) => !expectedHashes.has(reqRel)
  );
  if (missingManifestEntries.length > 0) {
    throw new ConfigSafetyError(
      'RUNTIME_VERSION_INCOMPLETE',
      `Runtime bundle ${bundleDir} version.json is missing required file entries: ${missingManifestEntries.join(', ')}.`
    );
  }

  const resolvedBundleRoot = path.resolve(bundleDir);
  for (const [rel, expectedSha] of expectedHashes.entries()) {
    const abs = path.resolve(resolvedBundleRoot, ...rel.split('/'));
    if (
      abs !== resolvedBundleRoot &&
      !abs.startsWith(resolvedBundleRoot + path.sep)
    ) {
      throw new ConfigSafetyError(
        'RUNTIME_VERSION_INVALID',
        `Path traversal detected in version.json entry "${rel}" at ${bundleDir}.`
      );
    }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      throw new ConfigSafetyError(
        'RUNTIME_FILE_MISSING',
        `Runtime bundle ${bundleDir} is missing required file "${rel}" listed in version.json.`
      );
    }
    const actualSha = sha256File(abs).toLowerCase();
    if (actualSha !== expectedSha) {
      throw new ConfigSafetyError(
        'RUNTIME_CHECKSUM_MISMATCH',
        `SHA-256 mismatch for "${rel}" in ${bundleDir} (expected ${expectedSha.slice(0, 12)}..., got ${actualSha.slice(0, 12)}...).`
      );
    }
  }

  const discovered = listBundleFilesWalk(bundleDir);
  const files = discovered.map(({ relPath, absPath }) => ({
    relPath,
    absPath,
    sha256: sha256File(absPath),
  }));

  return {
    version,
    bundleDir: resolvedBundleRoot,
    files,
  };
}

/**
 * Verifies the installed runtime under `<MIC_HOME>/runtime/` against `version.json`
 * and optional `install-manifest.json`.
 */
export function verifyInstalledRuntimeIntegrity(envPaths, manifest = null) {
  const checked = verifyRuntimeBundleIntegrity(envPaths.runtimeDir);
  const loadedManifest = manifest || loadInstallManifest(envPaths.manifestFile);
  const mismatches = [];

  if (loadedManifest && isPlainObject(loadedManifest.runtimeFiles)) {
    for (const [absFile, record] of Object.entries(loadedManifest.runtimeFiles)) {
      if (!fs.existsSync(absFile)) {
        mismatches.push({ path: absFile, reason: 'missing' });
        continue;
      }
      if (record?.sha256 && sha256File(absFile) !== record.sha256) {
        mismatches.push({ path: absFile, reason: 'sha256_mismatch' });
      }
    }
  }

  if (mismatches.length > 0) {
    throw new ConfigSafetyError(
      'INSTALLED_RUNTIME_TAMPERED',
      `Installed Make It Clear runtime failed integrity verification: ${mismatches.map((m) => `${m.path} (${m.reason})`).join(', ')}`
    );
  }

  return {
    ok: true,
    version: checked.version,
    runtimeDir: envPaths.runtimeDir,
    serverPath: envPaths.runtimeServerPath,
    htmlPath: envPaths.runtimeHtmlPath,
    fileCount: checked.files.length,
  };
}

function mergeUniqueDirs(existingDirs = [], newDirs = []) {
  const seen = new Set();
  const out = [];
  for (const d of [...existingDirs, ...newDirs]) {
    if (typeof d !== 'string' || !d) continue;
    const abs = path.resolve(d);
    if (!seen.has(abs)) {
      seen.add(abs);
      out.push(abs);
    }
  }
  return out;
}

/**
 * Synchronizes the self-contained runtime bundle into `<MIC_HOME>/runtime/` inside an
 * `InstallTransaction`. Ensures `<MIC_HOME>/data/` is created with private permissions and
 * never wiped on upgrade.
 */
export function syncRuntimeToMicHome({
  packageRoot,
  bundleDir = null,
  envPaths,
  tx,
  existingManifest = null,
}) {
  const resolvedBundle = bundleDir
    ? path.resolve(bundleDir)
    : packageRoot
      ? resolveSourceRuntimeBundle(packageRoot)
      : null;

  if (!resolvedBundle) {
    throw new ConfigSafetyError(
      'RUNTIME_BUNDLE_MISSING',
      `Could not locate Make It Clear runtime bundle under ${packageRoot || '(unspecified package root)'}. Run "npm run build:mcp" first or extract the full release archive.`
    );
  }

  const verified = verifyRuntimeBundleIntegrity(resolvedBundle);
  const createdDirs = [];

  createdDirs.push(...tx.ensureDir(envPaths.micHome, { private: true }));
  createdDirs.push(...tx.ensureDir(envPaths.runtimeDir));
  createdDirs.push(...tx.ensureDir(envPaths.dataDir, { private: true }));
  createdDirs.push(...tx.ensureDir(envPaths.configDir, { private: true }));
  createdDirs.push(...tx.ensureDir(envPaths.backupsDir, { private: true }));
  createdDirs.push(...tx.ensureDir(envPaths.logsDir, { private: true }));
  createdDirs.push(...tx.ensureDir(envPaths.manifestDir, { private: true }));

  const now = new Date().toISOString();
  const runtimeFiles = {};
  const runtimeSubdirs = [envPaths.runtimeDir];

  for (const fileInfo of verified.files) {
    const destPath = path.join(envPaths.runtimeDir, ...fileInfo.relPath.split('/'));
    const destParent = path.dirname(destPath);
    createdDirs.push(...tx.ensureDir(destParent));
    runtimeSubdirs.push(destParent);

    const { sha256 } = tx.copyManagedFile(fileInfo.absPath, destPath, {
      mode: 0o644,
    });
    runtimeFiles[path.resolve(destPath)] = {
      relPath: fileInfo.relPath,
      sha256,
      updatedAt: now,
    };
  }

  // Optional AGENT-RULES.md from package root
  if (packageRoot) {
    const agentRulesSrc = path.join(packageRoot, 'AGENT-RULES.md');
    if (fs.existsSync(agentRulesSrc) && fs.statSync(agentRulesSrc).isFile()) {
      const destRules = path.join(envPaths.runtimeDir, 'AGENT-RULES.md');
      const { sha256 } = tx.copyManagedFile(agentRulesSrc, destRules, { mode: 0o644 });
      runtimeFiles[path.resolve(destRules)] = {
        relPath: 'AGENT-RULES.md',
        sha256,
        updatedAt: now,
      };
    }
  }

  // Safely clean up any obsolete runtime files from older MIC versions (snapshot first for rollback)
  if (existingManifest && isPlainObject(existingManifest.runtimeFiles)) {
    for (const oldAbsPath of Object.keys(existingManifest.runtimeFiles)) {
      const resolvedOld = path.resolve(oldAbsPath);
      if (!Object.prototype.hasOwnProperty.call(runtimeFiles, resolvedOld) && fs.existsSync(resolvedOld)) {
        if (!tx.dryRun) {
          tx._snapshotFileOnce(resolvedOld);
          tx._tickFaultInjection(`remove-obsolete ${resolvedOld}`);
          fs.unlinkSync(resolvedOld);
        }
      }
    }
  }

  const managedRuntimeDirs = mergeUniqueDirs(
    existingManifest?.managedDirs || [],
    runtimeSubdirs
  );

  return {
    version: verified.version,
    bundleDir: verified.bundleDir,
    runtimeFiles,
    managedRuntimeDirs,
    createdDirs,
  };
}

/**
 * Installs a single MIC-managed file into a client directory (e.g. WorkBuddy `skills/make-it-clear/SKILL.md`)
 * without touching any sibling user-created files in that directory.
 *
 * Uses deterministic file ownership verification (manifest SHA-256, current bundle SHA-256,
 * known official legacy SHA-256, or verified legacy Antigravity plugin bundle) — NEVER loose keyword heuristics.
 */
export function installClientManagedFile({
  srcPath,
  destPath,
  tx,
  existingClientRecord = null,
  allowUpgrade = false,
  purpose = 'client-managed-file',
  managedRootBoundary = null,
  relPath = null,
  legacyPluginVerification = null,
}) {
  const absSrc = path.resolve(srcPath);
  const absDest = path.resolve(destPath);
  const prevRecord = existingClientRecord?.managedFiles?.[absDest] || null;

  if (fs.existsSync(absDest)) {
    const ownership = verifyManagedFileOwnership(absDest, {
      expectedSrcPath: absSrc,
      manifestFileRecord: prevRecord,
      relPath,
      legacyPluginVerification,
    });
    if (!ownership.owned) {
      throw new ConfigSafetyError(
        'FOREIGN_SAME_NAME_SERVICE',
        `Refusing to overwrite ${absDest}: existing file could not be verified as an unmodified official Make It Clear file (${ownership.reason}). Original directory and files were left untouched; if this is a custom or manually modified installation, back up or move the existing directory out of the way and re-run install.`
      );
    }
    const existingSha = sha256File(absDest);
    const desiredSha = sha256File(absSrc);
    if (existingSha !== desiredSha && !allowUpgrade) {
      throw new ConfigSafetyError(
        'UPGRADE_REQUIRED',
        `An existing Make It Clear file at ${absDest} differs from the current version. Re-run with "--upgrade" to update it safely.`
      );
    }
  }

  const newlyCreatedDirs = tx.ensureDir(path.dirname(absDest));
  const { sha256 } = tx.copyManagedFile(absSrc, absDest, {
    backupIfModified: Boolean(prevRecord && fs.existsSync(absDest) && sha256File(absDest) !== prevRecord.sha256),
    mode: 0o644,
  });

  const candidateDirs = [...newlyCreatedDirs];
  if (managedRootBoundary) {
    const absBoundary = path.resolve(managedRootBoundary);
    let cur = path.dirname(absDest);
    while (cur.startsWith(absBoundary) && cur.length >= absBoundary.length) {
      candidateDirs.push(cur);
      const next = path.dirname(cur);
      if (next === cur) break;
      cur = next;
    }
  } else {
    candidateDirs.push(path.dirname(absDest));
  }

  return {
    absDest,
    record: {
      sha256,
      purpose,
      updatedAt: new Date().toISOString(),
    },
    managedDirs: mergeUniqueDirs([], candidateDirs),
  };
}

/**
 * Installs a directory of MIC-managed files (e.g. Antigravity plugin bundle) file-by-file
 * WITHOUT `rmSync(..., { recursive: true })`, preserving any extra user files placed in `targetDir`.
 */
export function installClientManagedTree({
  sourceDir,
  targetDir,
  tx,
  existingClientRecord = null,
  allowUpgrade = false,
  purpose = 'client-plugin-bundle',
}) {
  const absSource = path.resolve(sourceDir);
  const absTarget = path.resolve(targetDir);
  const files = listBundleFilesWalk(absSource);

  // Pre-check ownership if targetDir already exists before mutating anything
  let legacyPluginVerification = null;
  if (fs.existsSync(absTarget)) {
    const hasPrevManifest =
      existingClientRecord &&
      isPlainObject(existingClientRecord.managedFiles) &&
      Object.keys(existingClientRecord.managedFiles).length > 0;

    if (!hasPrevManifest) {
      legacyPluginVerification = verifyLegacyAntigravityPluginDir(absTarget);
      if (!legacyPluginVerification.recognized) {
        throw new ConfigSafetyError(
          'FOREIGN_SAME_NAME_SERVICE',
          `Refusing to overwrite directory ${absTarget}: existing directory is not recognized as an authentic Make It Clear installation (${legacyPluginVerification.reason}). Original directory was left untouched; back up or move it manually before re-running install.`
        );
      }
    }
  }

  const managedFiles = {};
  let managedDirs = [];

  for (const item of files) {
    const destFile = path.join(absTarget, ...item.relPath.split('/'));
    const installed = installClientManagedFile({
      srcPath: item.absPath,
      destPath: destFile,
      tx,
      existingClientRecord,
      allowUpgrade,
      purpose,
      managedRootBoundary: absTarget,
      relPath: item.relPath,
      legacyPluginVerification,
    });
    managedFiles[installed.absDest] = installed.record;
    managedDirs = mergeUniqueDirs(managedDirs, installed.managedDirs);
  }

  // Remove obsolete MIC-managed files from a prior MIC version (never touches untracked user files!)
  if (existingClientRecord && isPlainObject(existingClientRecord.managedFiles)) {
    for (const oldFile of Object.keys(existingClientRecord.managedFiles)) {
      const absOld = path.resolve(oldFile);
      if (!Object.prototype.hasOwnProperty.call(managedFiles, absOld) && fs.existsSync(absOld)) {
        if (!tx.dryRun) {
          tx._snapshotFileOnce(absOld);
          tx._tickFaultInjection(`remove-obsolete-client-file ${absOld}`);
          fs.unlinkSync(absOld);
        }
      }
    }
  }

  return {
    managedFiles,
    managedDirs: mergeUniqueDirs(existingClientRecord?.managedDirs || [], managedDirs),
  };
}

/**
 * Updates `manifest.clients[clientId]` with the latest managed files, directories, and config entries.
 */
export function buildUpdatedManifest({
  existingManifest,
  envPaths,
  version,
  runtimeSyncResult,
  clientId = null,
  clientUpdate = null,
}) {
  const base = existingManifest
    ? {
        ...existingManifest,
        version: version || existingManifest.version,
        micHome: envPaths.micHome,
        runtimeDir: envPaths.runtimeDir,
        dataDir: envPaths.dataDir,
        runtimeFiles: { ...existingManifest.runtimeFiles },
        managedDirs: [...existingManifest.managedDirs],
        clients: { ...existingManifest.clients },
      }
    : createEmptyManifest(envPaths, version);

  if (runtimeSyncResult) {
    base.version = runtimeSyncResult.version || base.version;
    base.runtimeFiles = { ...runtimeSyncResult.runtimeFiles };
    base.managedDirs = mergeUniqueDirs(base.managedDirs, runtimeSyncResult.managedRuntimeDirs);
  }

  if (clientId && clientUpdate) {
    const now = new Date().toISOString();
    const prev = base.clients[clientId];
    base.clients[clientId] = {
      clientId,
      version: base.version,
      installedAt: prev?.installedAt ?? now,
      updatedAt: now,
      configEntries: Array.isArray(clientUpdate.configEntries) ? clientUpdate.configEntries : [],
      managedFiles: isPlainObject(clientUpdate.managedFiles) ? clientUpdate.managedFiles : {},
      managedDirs: mergeUniqueDirs(prev?.managedDirs || [], clientUpdate.managedDirs || []),
    };
  }

  return base;
}

function sortDirsDeepestFirst(dirs) {
  return [...new Set(dirs.map((d) => path.resolve(d)))].sort((a, b) => {
    const depthDiff = b.split(path.sep).length - a.split(path.sep).length;
    return depthDiff !== 0 ? depthDiff : b.length - a.length;
  });
}

/**
 * Strictly NON-RECURSIVE file & empty-directory removal.
 * - Unlinks ONLY explicit file paths recorded in `managedFiles` whose SHA-256 still matches
 *   the recorded install hash (or has no modification).
 * - If a tracked file was modified by the user since installation, PRESERVES it by default
 *   (never deletes user edits) and reports it in `preservedModifiedFiles`.
 * - Reports any unverified files passed via `preservedUnverifiedFiles`.
 * - Calls `fs.rmdirSync` ONLY on directories in `managedDirs` that are completely empty (`readdirSync().length === 0`).
 * - NEVER calls `fs.rmSync(..., { recursive: true })`.
 */
export function removeManagedFilesNonRecursive({
  managedFiles = {},
  managedDirs = [],
  protectedDirs = [],
  backupsDir = null,
  clientId = 'mic',
  platform = process.platform,
  dryRun = false,
  preservedUnverifiedFiles = [],
}) {
  const protectedSet = new Set(
    protectedDirs.filter(Boolean).map((d) => path.resolve(d))
  );

  const removedFiles = [];
  const missingFiles = [];
  const backedUpModifiedFiles = [];
  const preservedModifiedFiles = [];
  const unverifiedPreserved = Array.isArray(preservedUnverifiedFiles)
    ? [...preservedUnverifiedFiles]
    : [];
  const removedDirs = [];
  const preservedNonEmptyDirs = [];

  for (const [rawFilePath, meta] of Object.entries(managedFiles)) {
    const absFile = path.resolve(rawFilePath);
    if (!fs.existsSync(absFile)) {
      missingFiles.push(absFile);
      continue;
    }

    const stat = fs.lstatSync(absFile);
    if (stat.isDirectory()) {
      continue;
    }

    // Never allow deletion based on an empty or malformed SHA-256 fingerprint
    const expectedSha = typeof meta?.sha256 === 'string' ? meta.sha256.trim().toLowerCase() : '';
    if (stat.isFile() && !SHA256_HEX_REGEX.test(expectedSha)) {
      unverifiedPreserved.push({
        file: absFile,
        reason: 'missing_or_invalid_sha256_fingerprint',
      });
      continue;
    }

    if (
      stat.isFile() &&
      sha256File(absFile) !== expectedSha
    ) {
      let backupPath = null;
      if (backupsDir) {
        backupPath = createConfigBackup(backupsDir, clientId, absFile, {
          dryRun,
          platform,
        });
        if (backupPath) backedUpModifiedFiles.push({ file: absFile, backupPath });
      }
      preservedModifiedFiles.push({
        file: absFile,
        reason: 'user_modified_since_install',
        ...(backupPath ? { backupPath } : {}),
      });
      continue;
    }

    if (!dryRun) {
      fs.unlinkSync(absFile);
    }
    removedFiles.push(absFile);
  }

  const sortedDirs = sortDirsDeepestFirst(managedDirs);
  for (const dir of sortedDirs) {
    if (protectedSet.has(dir)) continue;
    if (!fs.existsSync(dir)) continue;

    let stat;
    try {
      stat = fs.lstatSync(dir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;

    const entries = fs.readdirSync(dir);
    if (entries.length === 0) {
      if (!dryRun) {
        fs.rmdirSync(dir);
      }
      removedDirs.push(dir);
    } else {
      preservedNonEmptyDirs.push({
        dir,
        remainingEntries: entries,
      });
    }
  }

  return {
    removedFiles,
    missingFiles,
    backedUpModifiedFiles,
    preservedModifiedFiles,
    preservedUnverifiedFiles: unverifiedPreserved,
    removedDirs,
    preservedNonEmptyDirs,
  };
}

/**
 * Safely uninstalls a specific client tracked in `install-manifest.json` (and cleans up
 * `<MIC_HOME>/runtime/` when no active clients remain), while ALWAYS preserving `<MIC_HOME>/data/`,
 * `<MIC_HOME>/backups/`, and any user-authored or user-modified files in client directories.
 */
export function uninstallClientFromManifest({
  envPaths,
  clientId,
  removeClientConfigFn = null,
  fallbackManagedFiles = null,
  fallbackManagedDirs = null,
  preservedUnverifiedFiles = [],
  removeRuntimeIfNoClients = true,
  dryRun = false,
}) {
  const manifest = loadInstallManifest(envPaths.manifestFile);
  const clientRecord = manifest?.clients?.[clientId] || null;

  let configResult = null;
  if (typeof removeClientConfigFn === 'function') {
    configResult = removeClientConfigFn({ manifest, clientRecord });
  }

  const protectedDirs = [
    envPaths.homeDir,
    envPaths.appDataDir,
    envPaths.localAppDataDir,
    envPaths.xdgConfigDir,
    envPaths.xdgDataDir,
    envPaths.dshHomeDir,
    envPaths.micHome,
    envPaths.dataDir,
    envPaths.backupsDir,
    envPaths.logsDir,
    envPaths.configDir,
    envPaths.manifestDir,
  ];

  const filesToRemove = clientRecord?.managedFiles ?? fallbackManagedFiles ?? {};
  const dirsToCheck = clientRecord?.managedDirs ?? fallbackManagedDirs ?? [];

  const clientCleanup = removeManagedFilesNonRecursive({
    managedFiles: filesToRemove,
    managedDirs: dirsToCheck,
    protectedDirs,
    backupsDir: envPaths.backupsDir,
    clientId,
    platform: envPaths.platform,
    dryRun,
    preservedUnverifiedFiles,
  });

  let runtimeCleanup = null;
  let updatedManifest = manifest;

  if (manifest) {
    const nextClients = { ...manifest.clients };
    delete nextClients[clientId];
    const remainingClientIds = Object.keys(nextClients);

    let nextRuntimeFiles = { ...manifest.runtimeFiles };
    let nextManagedDirs = [...manifest.managedDirs];

    if (removeRuntimeIfNoClients && remainingClientIds.length === 0) {
      runtimeCleanup = removeManagedFilesNonRecursive({
        managedFiles: manifest.runtimeFiles,
        managedDirs: manifest.managedDirs,
        protectedDirs,
        backupsDir: envPaths.backupsDir,
        clientId: 'runtime',
        platform: envPaths.platform,
        dryRun,
      });
      nextRuntimeFiles = {};
      nextManagedDirs = [];
    }

    updatedManifest = {
      ...manifest,
      clients: nextClients,
      runtimeFiles: nextRuntimeFiles,
      managedDirs: nextManagedDirs,
      updatedAt: new Date().toISOString(),
    };

    if (!dryRun) {
      saveInstallManifest(envPaths, updatedManifest);
    }
  }

  return {
    clientId,
    configResult,
    clientCleanup,
    runtimeCleanup,
    remainingClients: updatedManifest ? Object.keys(updatedManifest.clients) : [],
    dataPreservedAt: envPaths.dataDir,
  };
}

function assertSafePurgeTarget(targetDir, envPaths) {
  const resolved = path.resolve(targetDir);
  const parsed = path.parse(resolved);
  const forbiddenExact = new Set(
    [
      parsed.root,
      path.resolve(envPaths.homeDir),
      path.resolve(os.homedir()),
      path.resolve(os.tmpdir()),
      path.resolve(process.cwd()),
      envPaths.appDataDir ? path.resolve(envPaths.appDataDir) : '',
      envPaths.localAppDataDir ? path.resolve(envPaths.localAppDataDir) : '',
      envPaths.xdgConfigDir ? path.resolve(envPaths.xdgConfigDir) : '',
      envPaths.xdgDataDir ? path.resolve(envPaths.xdgDataDir) : '',
    ].filter(Boolean)
  );

  if (forbiddenExact.has(resolved)) {
    throw new ConfigSafetyError(
      'UNSAFE_PURGE_PATH',
      `Refusing to purge unsafe directory boundary: ${resolved}`
    );
  }
}

/**
 * Separate, explicit user-data purge workflow.
 * Never invoked by default during upgrade or uninstall.
 * Requires `confirmToken === CONFIRM_PURGE_MIC_DATA_TOKEN` and removes ONLY MIC session/image files
 * non-recursively.
 */
export function purgeMicUserData(envPaths, options = {}) {
  const { confirmToken, alsoRemoveBackupsAndLogs = false, dryRun = false } = options;

  if (confirmToken !== CONFIRM_PURGE_MIC_DATA_TOKEN) {
    throw new ConfigSafetyError(
      'PURGE_CONFIRMATION_REQUIRED',
      `Refusing to delete user images and annotation history in ${envPaths.dataDir}: explicit confirmation token "${CONFIRM_PURGE_MIC_DATA_TOKEN}" is required.`
    );
  }

  assertSafePurgeTarget(envPaths.dataDir, envPaths);

  const removedFiles = [];
  const removedDirs = [];
  const candidateDirs = [];

  const sessionsDir = path.join(envPaths.dataDir, 'sessions');
  const imagesDir = path.join(envPaths.dataDir, 'images');

  if (fs.existsSync(sessionsDir) && fs.lstatSync(sessionsDir).isDirectory()) {
    candidateDirs.push(sessionsDir);
    for (const name of fs.readdirSync(sessionsDir)) {
      if (/^mic_[a-zA-Z0-9_-]{4,64}\.json(?:\..+\.tmp)?$/.test(name)) {
        const fp = path.join(sessionsDir, name);
        if (fs.lstatSync(fp).isFile()) {
          if (!dryRun) fs.unlinkSync(fp);
          removedFiles.push(fp);
        }
      }
    }
  }

  if (fs.existsSync(imagesDir) && fs.lstatSync(imagesDir).isDirectory()) {
    candidateDirs.push(imagesDir);
    for (const name of fs.readdirSync(imagesDir)) {
      if (
        /^img_[a-f0-9]{12}(?:-preview)?\.(?:png|jpg|jpeg)(?:\..+\.tmp.*)?$/i.test(name) ||
        /^sample-three-bars-\d+x\d+\.png$/i.test(name)
      ) {
        const fp = path.join(imagesDir, name);
        if (fs.lstatSync(fp).isFile()) {
          if (!dryRun) fs.unlinkSync(fp);
          removedFiles.push(fp);
        }
      }
    }
  }

  candidateDirs.push(envPaths.dataDir);

  if (alsoRemoveBackupsAndLogs) {
    if (fs.existsSync(envPaths.backupsDir) && fs.lstatSync(envPaths.backupsDir).isDirectory()) {
      candidateDirs.push(envPaths.backupsDir);
      for (const name of fs.readdirSync(envPaths.backupsDir)) {
        if (name.endsWith('.bak')) {
          const fp = path.join(envPaths.backupsDir, name);
          if (fs.lstatSync(fp).isFile()) {
            if (!dryRun) fs.unlinkSync(fp);
            removedFiles.push(fp);
          }
        }
      }
    }

    const installerLog = path.join(envPaths.logsDir, 'installer.log');
    if (fs.existsSync(installerLog) && fs.lstatSync(installerLog).isFile()) {
      if (!dryRun) fs.unlinkSync(installerLog);
      removedFiles.push(installerLog);
    }
    candidateDirs.push(envPaths.logsDir);
    candidateDirs.push(envPaths.configDir);

    const manifest = loadInstallManifest(envPaths.manifestFile);
    if (
      manifest &&
      Object.keys(manifest.clients).length === 0 &&
      Object.keys(manifest.runtimeFiles).length === 0
    ) {
      if (fs.existsSync(envPaths.manifestFile)) {
        if (!dryRun) fs.unlinkSync(envPaths.manifestFile);
        removedFiles.push(envPaths.manifestFile);
      }
      candidateDirs.push(envPaths.manifestDir);
      candidateDirs.push(envPaths.micHome);
    }
  }

  for (const dir of sortDirsDeepestFirst(candidateDirs)) {
    if (!fs.existsSync(dir)) continue;
    if (!fs.lstatSync(dir).isDirectory()) continue;
    if (fs.readdirSync(dir).length === 0) {
      if (!dryRun) fs.rmdirSync(dir);
      removedDirs.push(dir);
    }
  }

  return {
    purged: true,
    removedFiles,
    removedDirs,
  };
}
