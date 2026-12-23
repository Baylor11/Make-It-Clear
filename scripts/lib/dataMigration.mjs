/**
 * Legacy MIC User Data Migration Engine (`v0.5.0-alpha.2` -> `v0.6.0-beta.2+`).
 *
 * Pure Node.js 20+ ESM — zero external dependencies.
 *
 * Safely migrates legacy `mic-data/` directories (referenced by `--data-dir` in older
 * WorkBuddy or DeepSeek configurations) into the permanent `<MIC_HOME>/data/` location:
 * 1. Backs up legacy session metadata (and any colliding target files) before mutating anything.
 * 2. Copies controlled images and generated preview images without deleting or altering legacy data.
 * 3. Rewrites internal paths (`controlledImagePath`, preview image paths, and submission image paths)
 *    inside migrated session JSON files to point to `<MIC_HOME>/data/`.
 * 4. Verifies every migrated session JSON and referenced image file after writing; if verification
 *    fails, throws `ConfigSafetyError` so `InstallTransaction.rollback()` restores everything cleanly.
 * 5. NEVER deletes the user's legacy `mic-data` directory.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ConfigSafetyError, isPlainObject } from './configFormats.mjs';
import { createConfigBackup, sha256File } from './transaction.mjs';

const SESSION_ID_REGEX = /^mic_[a-zA-Z0-9_-]{4,64}$/;

/**
 * Extracts the `--data-dir` path from an MCP server `args` array (supports both
 * `['--data-dir', '/path']` and `['--data-dir=/path']`).
 */
export function extractDataDirFromArgs(args) {
  if (!Array.isArray(args)) return null;
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (typeof token !== 'string') continue;
    if (token === '--data-dir' && typeof args[i + 1] === 'string' && args[i + 1].trim()) {
      return args[i + 1].trim();
    }
    if (token.startsWith('--data-dir=')) {
      const val = token.slice('--data-dir='.length).trim();
      if (val) return val;
    }
  }
  return null;
}

function normalizePathForCompare(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPathInsideDir(candidatePath, baseDir) {
  if (typeof candidatePath !== 'string' || !candidatePath.trim()) return false;
  const normCandidate = normalizePathForCompare(candidatePath);
  const normBase = normalizePathForCompare(baseDir);
  return normCandidate === normBase || normCandidate.startsWith(normBase + path.sep);
}

/**
 * Rewrites a path located under `oldDataDir` (or whose basename exists in `targetImagesDir`
 * when matching legacy `images/<file>`) to the equivalent path under `newDataDir`.
 */
function rewriteLegacyDataPath(rawPath, oldDataDir, newDataDir, copiedImageNames) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return rawPath;

  const trimmed = rawPath.trim();
  // Match exact prefix under oldDataDir
  if (isPathInsideDir(trimmed, oldDataDir)) {
    const rel = path.relative(path.resolve(oldDataDir), path.resolve(trimmed));
    return path.join(path.resolve(newDataDir), rel);
  }

  // Handle cross-separator or relative legacy paths pointing to `images/<filename>`
  const normalizedSlash = trimmed.replace(/\\/g, '/');
  const imagesMarker = '/images/';
  const markerIdx = normalizedSlash.lastIndexOf(imagesMarker);
  if (markerIdx !== -1) {
    const fileName = normalizedSlash.slice(markerIdx + imagesMarker.length);
    if (fileName && !fileName.includes('/') && copiedImageNames.has(fileName)) {
      return path.join(path.resolve(newDataDir), 'images', fileName);
    }
  }

  return rawPath;
}

function rewriteSessionRecordPaths(session, oldDataDir, newDataDir, copiedImageNames) {
  const cloned = JSON.parse(JSON.stringify(session));

  if (typeof cloned.controlledImagePath === 'string') {
    cloned.controlledImagePath = rewriteLegacyDataPath(
      cloned.controlledImagePath,
      oldDataDir,
      newDataDir,
      copiedImageNames
    );
  }
  if (typeof cloned.previewImagePath === 'string') {
    cloned.previewImagePath = rewriteLegacyDataPath(
      cloned.previewImagePath,
      oldDataDir,
      newDataDir,
      copiedImageNames
    );
  }
  if (typeof cloned.previewPath === 'string') {
    cloned.previewPath = rewriteLegacyDataPath(
      cloned.previewPath,
      oldDataDir,
      newDataDir,
      copiedImageNames
    );
  }
  // Preserve user's original sourceRef unless it literally resided inside oldDataDir
  if (typeof cloned.sourceRef === 'string' && isPathInsideDir(cloned.sourceRef, oldDataDir)) {
    cloned.sourceRef = rewriteLegacyDataPath(
      cloned.sourceRef,
      oldDataDir,
      newDataDir,
      copiedImageNames
    );
  }

  if (Array.isArray(cloned.submissions)) {
    for (const sub of cloned.submissions) {
      if (!isPlainObject(sub)) continue;
      if (isPlainObject(sub.image)) {
        if (typeof sub.image.controlledImagePath === 'string') {
          sub.image.controlledImagePath = rewriteLegacyDataPath(
            sub.image.controlledImagePath,
            oldDataDir,
            newDataDir,
            copiedImageNames
          );
        }
        if (typeof sub.image.previewImagePath === 'string') {
          sub.image.previewImagePath = rewriteLegacyDataPath(
            sub.image.previewImagePath,
            oldDataDir,
            newDataDir,
            copiedImageNames
          );
        }
        if (typeof sub.image.previewPath === 'string') {
          sub.image.previewPath = rewriteLegacyDataPath(
            sub.image.previewPath,
            oldDataDir,
            newDataDir,
            copiedImageNames
          );
        }
        if (typeof sub.image.sourceRef === 'string' && isPathInsideDir(sub.image.sourceRef, oldDataDir)) {
          sub.image.sourceRef = rewriteLegacyDataPath(
            sub.image.sourceRef,
            oldDataDir,
            newDataDir,
            copiedImageNames
          );
        }
      }
      if (typeof sub.controlledImagePath === 'string') {
        sub.controlledImagePath = rewriteLegacyDataPath(
          sub.controlledImagePath,
          oldDataDir,
          newDataDir,
          copiedImageNames
        );
      }
      if (typeof sub.previewImagePath === 'string') {
        sub.previewImagePath = rewriteLegacyDataPath(
          sub.previewImagePath,
          oldDataDir,
          newDataDir,
          copiedImageNames
        );
      }
    }
  }

  return cloned;
}

/**
 * Safely migrates legacy MIC user data (`images/` and `sessions/`) from `oldDataDir`
 * into `envPaths.dataDir` inside the active `InstallTransaction`.
 */
export function migrateLegacyMicData({
  oldDataDir,
  envPaths,
  tx,
  clientId = 'legacy',
}) {
  if (!oldDataDir || typeof oldDataDir !== 'string') {
    return { migrated: false, reason: 'no_legacy_data_dir' };
  }

  const resolvedOld = path.resolve(oldDataDir);
  const resolvedNew = path.resolve(envPaths.dataDir);

  if (normalizePathForCompare(resolvedOld) === normalizePathForCompare(resolvedNew)) {
    return { migrated: false, reason: 'same_data_dir', fromDataDir: resolvedOld, toDataDir: resolvedNew };
  }

  if (!fs.existsSync(resolvedOld) || !fs.statSync(resolvedOld).isDirectory()) {
    return { migrated: false, reason: 'legacy_data_dir_not_found', fromDataDir: resolvedOld, toDataDir: resolvedNew };
  }

  const oldImagesDir = path.join(resolvedOld, 'images');
  const oldSessionsDir = path.join(resolvedOld, 'sessions');
  const hasOldImages = fs.existsSync(oldImagesDir) && fs.statSync(oldImagesDir).isDirectory();
  const hasOldSessions = fs.existsSync(oldSessionsDir) && fs.statSync(oldSessionsDir).isDirectory();

  if (!hasOldImages && !hasOldSessions) {
    return { migrated: false, reason: 'no_legacy_mic_data', fromDataDir: resolvedOld, toDataDir: resolvedNew };
  }

  const imageEntries = hasOldImages
    ? fs.readdirSync(oldImagesDir, { withFileTypes: true }).filter((e) => e.isFile())
    : [];
  const sessionEntries = hasOldSessions
    ? fs.readdirSync(oldSessionsDir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.json'))
    : [];

  if (imageEntries.length === 0 && sessionEntries.length === 0) {
    return { migrated: false, reason: 'legacy_data_empty', fromDataDir: resolvedOld, toDataDir: resolvedNew };
  }

  const targetImagesDir = path.join(resolvedNew, 'images');
  const targetSessionsDir = path.join(resolvedNew, 'sessions');
  tx.ensureDir(resolvedNew, { private: true });
  tx.ensureDir(targetImagesDir, { private: true });
  tx.ensureDir(targetSessionsDir, { private: true });

  const backupTag = `${clientId}-data-migration`;
  const backups = [];
  const copiedImages = [];
  const skippedImages = [];
  const copiedImageNames = new Set();

  // Record already-present target images so path rewrites know they exist
  if (fs.existsSync(targetImagesDir)) {
    for (const entry of fs.readdirSync(targetImagesDir, { withFileTypes: true })) {
      if (entry.isFile()) copiedImageNames.add(entry.name);
    }
  }

  // 1. Copy controlled images & previews into `<MIC_HOME>/data/images/`
  for (const entry of imageEntries) {
    const srcImg = path.join(oldImagesDir, entry.name);
    const dstImg = path.join(targetImagesDir, entry.name);
    copiedImageNames.add(entry.name);

    if (fs.existsSync(dstImg)) {
      if (sha256File(srcImg) === sha256File(dstImg)) {
        skippedImages.push(entry.name);
        continue;
      }
      // Different bytes with same filename: keep existing target image untouched and note it
      skippedImages.push(entry.name);
      continue;
    }

    tx.copyManagedFile(srcImg, dstImg, { mode: 0o600 });
    copiedImages.push(entry.name);
  }

  // 2. Backup legacy sessions & migrate with rewritten internal paths
  const migratedSessions = [];
  const skippedSessions = [];
  const warnings = [];
  const verificationTargets = [];

  for (const entry of sessionEntries) {
    const srcSessionFile = path.join(oldSessionsDir, entry.name);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(srcSessionFile, 'utf8'));
    } catch {
      warnings.push(`Skipped unreadable legacy session file: ${entry.name}`);
      skippedSessions.push(entry.name);
      continue;
    }

    if (!isPlainObject(parsed) || typeof parsed.sessionId !== 'string' || !SESSION_ID_REGEX.test(parsed.sessionId)) {
      warnings.push(`Skipped non-MIC session file: ${entry.name}`);
      skippedSessions.push(entry.name);
      continue;
    }

    // Pre-migration backup of the original legacy session JSON
    const legacyBackup = createConfigBackup(envPaths.backupsDir, backupTag, srcSessionFile, {
      dryRun: tx.dryRun,
      platform: envPaths.platform,
    });
    if (legacyBackup) backups.push(legacyBackup);

    const rewritten = rewriteSessionRecordPaths(parsed, resolvedOld, resolvedNew, copiedImageNames);
    const serialized = `${JSON.stringify(rewritten, null, 2)}\n`;
    const dstSessionFile = path.join(targetSessionsDir, `${parsed.sessionId}.json`);

    if (fs.existsSync(dstSessionFile)) {
      const existingRaw = fs.readFileSync(dstSessionFile, 'utf8');
      if (existingRaw === serialized) {
        skippedSessions.push(parsed.sessionId);
        continue;
      }
    }

    tx.backupAndWriteText(dstSessionFile, serialized, {
      backup: fs.existsSync(dstSessionFile),
      mode: 0o600,
    });
    migratedSessions.push(parsed.sessionId);
    verificationTargets.push({
      sessionId: parsed.sessionId,
      dstSessionFile,
      expectedSubmissionCount: Array.isArray(parsed.submissions) ? parsed.submissions.length : 0,
    });
  }

  // 3. Post-migration verification (skipped in dryRun; failures trigger InstallTransaction.rollback())
  if (!tx.dryRun) {
    for (const target of verificationTargets) {
      if (!fs.existsSync(target.dstSessionFile)) {
        throw new ConfigSafetyError(
          'DATA_MIGRATION_VERIFICATION_FAILED',
          `Migrated session file missing after write: ${target.dstSessionFile}`
        );
      }
      let verified;
      try {
        verified = JSON.parse(fs.readFileSync(target.dstSessionFile, 'utf8'));
      } catch (err) {
        throw new ConfigSafetyError(
          'DATA_MIGRATION_VERIFICATION_FAILED',
          `Migrated session JSON is invalid (${target.sessionId}): ${err instanceof Error ? err.message : String(err)}`
        );
      }

      if (verified.sessionId !== target.sessionId) {
        throw new ConfigSafetyError(
          'DATA_MIGRATION_VERIFICATION_FAILED',
          `Migrated sessionId mismatch for ${target.sessionId}.`
        );
      }

      if (
        typeof verified.controlledImagePath !== 'string' ||
        !isPathInsideDir(verified.controlledImagePath, resolvedNew) ||
        !fs.existsSync(verified.controlledImagePath)
      ) {
        throw new ConfigSafetyError(
          'DATA_MIGRATION_VERIFICATION_FAILED',
          `Migrated session ${target.sessionId} has invalid or missing controlledImagePath: ${String(verified.controlledImagePath)}`
        );
      }

      if (
        typeof verified.previewImagePath === 'string' &&
        isPathInsideDir(verified.previewImagePath, resolvedOld)
      ) {
        throw new ConfigSafetyError(
          'DATA_MIGRATION_VERIFICATION_FAILED',
          `Migrated session ${target.sessionId} still references legacy previewImagePath.`
        );
      }

      const subs = Array.isArray(verified.submissions) ? verified.submissions : [];
      if (subs.length !== target.expectedSubmissionCount) {
        throw new ConfigSafetyError(
          'DATA_MIGRATION_VERIFICATION_FAILED',
          `Migrated session ${target.sessionId} submission count mismatch (expected ${target.expectedSubmissionCount}, got ${subs.length}).`
        );
      }

      for (const sub of subs) {
        const subImgPath = sub?.image?.controlledImagePath;
        if (
          typeof subImgPath === 'string' &&
          (!isPathInsideDir(subImgPath, resolvedNew) || !fs.existsSync(subImgPath))
        ) {
          throw new ConfigSafetyError(
            'DATA_MIGRATION_VERIFICATION_FAILED',
            `Migrated submission ${sub?.submissionId || ''} in session ${target.sessionId} points to missing image: ${subImgPath}`
          );
        }
      }
    }
  }

  return {
    migrated: copiedImages.length > 0 || migratedSessions.length > 0,
    reason: copiedImages.length > 0 || migratedSessions.length > 0 ? 'migrated' : 'already_up_to_date',
    fromDataDir: resolvedOld,
    toDataDir: resolvedNew,
    copiedImages,
    skippedImages,
    migratedSessions,
    skippedSessions,
    backups,
    warnings,
    oldDataPreserved: true,
  };
}
