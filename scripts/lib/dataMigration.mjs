/**
 * Legacy MIC User Data Migration Engine (`v0.5.0-alpha.2` -> `v0.6.0-beta.3+`).
 *
 * Pure Node.js 20+ ESM — zero external dependencies.
 *
 * Safely migrates legacy `mic-data/` directories (referenced by `--data-dir` in older
 * WorkBuddy or DeepSeek configurations) into the permanent `<MIC_HOME>/data/` location:
 * 1. Backs up legacy session metadata (and any target session before merging) before mutating.
 * 2. Copies controlled images and previews without deleting or altering legacy data.
 *    If a target image has the SAME filename but DIFFERENT bytes, preserves the target image
 *    untouched, writes the legacy image to a content-hashed filename, remaps legacy session
 *    references to the deduplicated copy, and records an explicit conflict notice.
 * 3. Compares sessions by `sessionId`, image identity (`imageVersion`), and revision content
 *    (`revision` + `payloadHash`) — NEVER overwrites newer target history blindly:
 *    - If target already contains all legacy submissions -> skip (preserve target intact).
 *    - If legacy is a strictly consistent incremental extension of the same chain -> merge safely.
 *    - If histories diverge (same revision with different payloadHash, or different imageVersion)
 *      -> preserve target intact, save legacy copy to `<MIC_HOME>/data/conflicts/`, and report conflict.
 * 4. Verifies every written/merged session JSON and referenced image file after writing; if
 *    verification fails, throws `ConfigSafetyError` so `InstallTransaction.rollback()` restores everything.
 * 5. NEVER deletes the user's legacy `mic-data` directory.
 */
import crypto from 'node:crypto';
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
 * Rewrites a path located under `oldDataDir` (or matching `images/<file>`) to the equivalent
 * path under `newDataDir`, honoring `remappedImageNames` when same-name image collisions occurred.
 */
function rewriteLegacyDataPath(rawPath, oldDataDir, newDataDir, copiedImageNames, remappedImageNames) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return rawPath;

  const trimmed = rawPath.trim();
  const baseName = path.basename(trimmed);

  // If this path points to an image under oldDataDir/images/ that collided with different bytes
  if (isPathInsideDir(trimmed, oldDataDir)) {
    const rel = path.relative(path.resolve(oldDataDir), path.resolve(trimmed));
    const relSlash = rel.replace(/\\/g, '/');
    if (relSlash.startsWith('images/') && !relSlash.slice('images/'.length).includes('/')) {
      const fileName = relSlash.slice('images/'.length);
      const mapped = remappedImageNames.get(fileName) || fileName;
      return path.join(path.resolve(newDataDir), 'images', mapped);
    }
    return path.join(path.resolve(newDataDir), rel);
  }

  // Handle cross-separator or relative legacy paths pointing to `images/<filename>`
  const normalizedSlash = trimmed.replace(/\\/g, '/');
  const imagesMarker = '/images/';
  const markerIdx = normalizedSlash.lastIndexOf(imagesMarker);
  if (markerIdx !== -1) {
    const fileName = normalizedSlash.slice(markerIdx + imagesMarker.length);
    if (fileName && !fileName.includes('/')) {
      if (remappedImageNames.has(fileName)) {
        return path.join(path.resolve(newDataDir), 'images', remappedImageNames.get(fileName));
      }
      if (copiedImageNames.has(fileName)) {
        return path.join(path.resolve(newDataDir), 'images', fileName);
      }
    }
  }

  if (remappedImageNames.has(baseName) && normalizedSlash.includes('images')) {
    return path.join(path.resolve(newDataDir), 'images', remappedImageNames.get(baseName));
  }

  return rawPath;
}

function rewriteSessionRecordPaths(session, oldDataDir, newDataDir, copiedImageNames, remappedImageNames) {
  const cloned = JSON.parse(JSON.stringify(session));

  const rw = (p) => rewriteLegacyDataPath(p, oldDataDir, newDataDir, copiedImageNames, remappedImageNames);

  if (typeof cloned.controlledImagePath === 'string') {
    cloned.controlledImagePath = rw(cloned.controlledImagePath);
  }
  if (typeof cloned.previewImagePath === 'string') {
    cloned.previewImagePath = rw(cloned.previewImagePath);
  }
  if (typeof cloned.previewPath === 'string') {
    cloned.previewPath = rw(cloned.previewPath);
  }
  // Preserve user's original sourceRef unless it literally resided inside oldDataDir
  if (typeof cloned.sourceRef === 'string' && isPathInsideDir(cloned.sourceRef, oldDataDir)) {
    cloned.sourceRef = rw(cloned.sourceRef);
  }

  if (Array.isArray(cloned.submissions)) {
    for (const sub of cloned.submissions) {
      if (!isPlainObject(sub)) continue;
      if (isPlainObject(sub.image)) {
        if (typeof sub.image.controlledImagePath === 'string') {
          sub.image.controlledImagePath = rw(sub.image.controlledImagePath);
        }
        if (typeof sub.image.previewImagePath === 'string') {
          sub.image.previewImagePath = rw(sub.image.previewImagePath);
        }
        if (typeof sub.image.previewPath === 'string') {
          sub.image.previewPath = rw(sub.image.previewPath);
        }
        if (typeof sub.image.sourceRef === 'string' && isPathInsideDir(sub.image.sourceRef, oldDataDir)) {
          sub.image.sourceRef = rw(sub.image.sourceRef);
        }
      }
      if (typeof sub.controlledImagePath === 'string') {
        sub.controlledImagePath = rw(sub.controlledImagePath);
      }
      if (typeof sub.previewImagePath === 'string') {
        sub.previewImagePath = rw(sub.previewImagePath);
      }
    }
  }

  return cloned;
}

function computeSubmissionContentDigest(sub) {
  if (typeof sub?.payloadHash === 'string' && sub.payloadHash.trim()) {
    return sub.payloadHash.trim();
  }
  const canonical = JSON.stringify({
    revision: sub?.revision ?? null,
    imageVersion: sub?.imageVersion ?? null,
    annotations: Array.isArray(sub?.annotations) ? sub.annotations : [],
    summaryText: typeof sub?.summaryText === 'string' ? sub.summaryText : '',
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

function normalizeDraftAnnotationForDigest(ann) {
  if (!isPlainObject(ann)) return null;
  const x = typeof ann.x === 'number' && Number.isFinite(ann.x) ? Math.round(ann.x * 1e6) / 1e6 : 0;
  const y = typeof ann.y === 'number' && Number.isFinite(ann.y) ? Math.round(ann.y * 1e6) / 1e6 : 0;
  const text = typeof ann.text === 'string' ? ann.text.trim() : '';
  const scopeShape = isPlainObject(ann.scopeShape)
    ? {
        kind: ann.scopeShape.kind ?? null,
        x: typeof ann.scopeShape.x === 'number' ? Math.round(ann.scopeShape.x * 1e6) / 1e6 : null,
        y: typeof ann.scopeShape.y === 'number' ? Math.round(ann.scopeShape.y * 1e6) / 1e6 : null,
        width: typeof ann.scopeShape.width === 'number' ? Math.round(ann.scopeShape.width * 1e6) / 1e6 : null,
        height: typeof ann.scopeShape.height === 'number' ? Math.round(ann.scopeShape.height * 1e6) / 1e6 : null,
      }
    : null;
  return {
    id: typeof ann.id === 'string' ? ann.id : '',
    x,
    y,
    text,
    scopeShape,
    scopeTargetMode: typeof ann.scopeTargetMode === 'string' ? ann.scopeTargetMode : 'whole_object',
  };
}

function computeDraftDigest(annotations) {
  const list = Array.isArray(annotations)
    ? annotations.map(normalizeDraftAnnotationForDigest).filter(Boolean)
    : [];
  return crypto.createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 16);
}

function getLatestSubmissionAnnotations(subsByRev) {
  let maxRev = -1;
  let latestSub = null;
  for (const [rev, sub] of subsByRev.entries()) {
    if (rev > maxRev) {
      maxRev = rev;
      latestSub = sub;
    }
  }
  return Array.isArray(latestSub?.annotations) ? latestSub.annotations : [];
}

function getMaxRevision(subsByRev) {
  let maxRev = 0;
  for (const rev of subsByRev.keys()) {
    if (rev > maxRev) maxRev = rev;
  }
  return maxRev;
}

/**
 * Compares an existing target session with an incoming legacy session (same `sessionId`).
 * Never decides blindly by revision number or wall-clock timestamps:
 * - Image identity mismatch (`imageVersion` differs or image bytes differ) -> `conflict`
 * - Any shared revision with different content digest -> `conflict`
 * - Compares uncommitted `draftAnnotations` independently against each side's latest committed baseline:
 *   - Equal drafts (or only target has a new uncommitted draft) when target contains all revisions -> `skip_already_contained`
 *   - Only legacy has a new uncommitted draft on the same committed baseline -> `merge` (`uncommitted_draft_migrated`)
 *   - Both sides have different uncommitted drafts, or legacy has an uncommitted draft while target moved ahead -> `conflict`
 * - Legacy has additional consistent revisions on the same chain (without conflicting target draft) -> `merge`
 */
function reconcileSessionHistories(existingSession, legacyRewritten) {
  // 1. Verify image identity
  const existingImgVer = typeof existingSession.imageVersion === 'string' ? existingSession.imageVersion : '';
  const legacyImgVer = typeof legacyRewritten.imageVersion === 'string' ? legacyRewritten.imageVersion : '';
  if (existingImgVer && legacyImgVer && existingImgVer !== legacyImgVer) {
    return {
      decision: 'conflict',
      reason: 'image_version_mismatch',
      detail: `Existing imageVersion (${existingImgVer}) differs from legacy (${legacyImgVer}).`,
    };
  }

  // Also check if controlledImagePath points to two different image files with different bytes
  if (
    typeof existingSession.controlledImagePath === 'string' &&
    typeof legacyRewritten.controlledImagePath === 'string' &&
    fs.existsSync(existingSession.controlledImagePath) &&
    fs.existsSync(legacyRewritten.controlledImagePath) &&
    normalizePathForCompare(existingSession.controlledImagePath) !==
      normalizePathForCompare(legacyRewritten.controlledImagePath) &&
    sha256File(existingSession.controlledImagePath) !== sha256File(legacyRewritten.controlledImagePath)
  ) {
    return {
      decision: 'conflict',
      reason: 'image_content_mismatch',
      detail: 'Controlled image bytes differ between target and legacy session.',
    };
  }

  const existingSubs = Array.isArray(existingSession.submissions) ? existingSession.submissions : [];
  const legacySubs = Array.isArray(legacyRewritten.submissions) ? legacyRewritten.submissions : [];

  const existingByRev = new Map();
  for (const s of existingSubs) {
    if (isPlainObject(s) && Number.isInteger(s.revision)) {
      existingByRev.set(s.revision, s);
    }
  }
  const legacyByRev = new Map();
  for (const s of legacySubs) {
    if (isPlainObject(s) && Number.isInteger(s.revision)) {
      legacyByRev.set(s.revision, s);
    }
  }

  // 2. Check all overlapping revisions for content identity
  for (const [rev, legacySub] of legacyByRev.entries()) {
    if (existingByRev.has(rev)) {
      const existingSub = existingByRev.get(rev);
      const existingDigest = computeSubmissionContentDigest(existingSub);
      const legacyDigest = computeSubmissionContentDigest(legacySub);
      if (existingDigest !== legacyDigest) {
        return {
          decision: 'conflict',
          reason: 'diverged_revision_history',
          detail: `Revision ${rev} diverged (target hash=${existingDigest}, legacy hash=${legacyDigest}).`,
        };
      }
    }
  }

  // 3. Independently compute committed baselines and uncommitted draft states (NO timestamp heuristics!)
  const existingDraftDigest = computeDraftDigest(existingSession.draftAnnotations);
  const legacyDraftDigest = computeDraftDigest(legacyRewritten.draftAnnotations);
  const existingBaselineDigest = computeDraftDigest(getLatestSubmissionAnnotations(existingByRev));
  const legacyBaselineDigest = computeDraftDigest(getLatestSubmissionAnnotations(legacyByRev));
  const existingHasDirtyDraft = existingDraftDigest !== existingBaselineDigest;
  const legacyHasDirtyDraft = legacyDraftDigest !== legacyBaselineDigest;
  const existingMaxRev = getMaxRevision(existingByRev);
  const legacyMaxRev = getMaxRevision(legacyByRev);

  // 4. Determine whether legacy adds any missing revisions
  const missingRevsInTarget = [];
  for (const [rev, legacySub] of legacyByRev.entries()) {
    if (!existingByRev.has(rev)) {
      missingRevsInTarget.push(legacySub);
    }
  }

  if (missingRevsInTarget.length === 0) {
    const sameCommittedSet = existingByRev.size === legacyByRev.size;

    // Drafts are identical -> nothing new to migrate
    if (existingDraftDigest === legacyDraftDigest) {
      return {
        decision: 'skip_already_contained',
        reason: 'target_already_contains_legacy_history',
      };
    }

    if (sameCommittedSet) {
      // Same committed revisions, drafts differ:
      // Safe to migrate ONLY when target draft is still at committed baseline and legacy has a new draft
      if (!existingHasDirtyDraft && legacyHasDirtyDraft) {
        return {
          decision: 'merge',
          reason: 'uncommitted_draft_migrated',
          addedRevisions: [],
          mergedSession: {
            ...existingSession,
            updatedAt: new Date().toISOString(),
            draftAnnotations: Array.isArray(legacyRewritten.draftAnnotations)
              ? legacyRewritten.draftAnnotations
              : [],
          },
        };
      }
      // Only target has a new uncommitted draft; legacy is still at committed baseline -> keep target intact
      if (existingHasDirtyDraft && !legacyHasDirtyDraft) {
        return {
          decision: 'skip_already_contained',
          reason: 'target_has_uncommitted_draft',
        };
      }
      // Both sides modified drafts independently -> preserve both via conflict copy
      return {
        decision: 'conflict',
        reason: 'diverged_uncommitted_draft',
        detail: `Both target and legacy have different uncommitted drafts (target draft=${existingDraftDigest}, legacy draft=${legacyDraftDigest}).`,
      };
    }

    // Target has strictly more committed revisions (e.g., target has rev 1+2, legacy has rev 1)
    if (!legacyHasDirtyDraft) {
      return {
        decision: 'skip_already_contained',
        reason: 'target_already_contains_legacy_history',
      };
    }

    // Legacy has an uncommitted draft on an older revision while target moved ahead -> conflict
    return {
      decision: 'conflict',
      reason: 'legacy_draft_diverged_from_newer_target_revision',
      detail: `Legacy has an uncommitted draft based on rev ${legacyMaxRev} (draft=${legacyDraftDigest}) while target already has rev ${existingMaxRev}.`,
    };
  }

  // 5. Legacy has additional consistent revisions missing from target.
  //    Reconcile drafts deterministically without relying on timestamps.
  let mergedDraftAnnotations;
  if (existingDraftDigest === legacyDraftDigest) {
    mergedDraftAnnotations = Array.isArray(existingSession.draftAnnotations)
      ? existingSession.draftAnnotations
      : [];
  } else if (legacyMaxRev >= existingMaxRev) {
    if (existingHasDirtyDraft) {
      return {
        decision: 'conflict',
        reason: 'target_draft_diverged_from_legacy_revisions',
        detail: `Target has an uncommitted draft (draft=${existingDraftDigest}) while legacy has newer committed rev ${legacyMaxRev}.`,
      };
    }
    mergedDraftAnnotations = Array.isArray(legacyRewritten.draftAnnotations)
      ? legacyRewritten.draftAnnotations
      : [];
  } else {
    // Target has a higher max revision than legacy, while legacy fills an earlier missing revision
    if (legacyHasDirtyDraft) {
      return {
        decision: 'conflict',
        reason: 'legacy_draft_diverged_from_newer_target_revision',
        detail: `Legacy has an uncommitted draft (draft=${legacyDraftDigest}) while target has higher rev ${existingMaxRev}.`,
      };
    }
    mergedDraftAnnotations = Array.isArray(existingSession.draftAnnotations)
      ? existingSession.draftAnnotations
      : [];
  }

  const mergedSubsMap = new Map(existingByRev);
  for (const sub of missingRevsInTarget) {
    mergedSubsMap.set(sub.revision, sub);
  }
  const mergedSubmissions = [...mergedSubsMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, s]) => s);

  const maxRev = mergedSubmissions.reduce(
    (acc, s) => Math.max(acc, Number.isInteger(s.revision) ? s.revision : 0),
    Math.max(existingSession.latestRevision || 0, legacyRewritten.latestRevision || 0)
  );

  const mergedSession = {
    ...existingSession,
    updatedAt: new Date().toISOString(),
    latestRevision: maxRev,
    draftAnnotations: mergedDraftAnnotations,
    submissions: mergedSubmissions,
  };

  return {
    decision: 'merge',
    reason: 'incremental_history_merged',
    addedRevisions: missingRevsInTarget.map((s) => s.revision).sort((a, b) => a - b),
    mergedSession,
  };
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
  const targetConflictsDir = path.join(resolvedNew, 'conflicts');
  tx.ensureDir(resolvedNew, { private: true });
  tx.ensureDir(targetImagesDir, { private: true });
  tx.ensureDir(targetSessionsDir, { private: true });

  const backupTag = `${clientId}-data-migration`;
  const backups = [];
  const copiedImages = [];
  const skippedImages = [];
  const conflicts = [];
  const copiedImageNames = new Set();
  const remappedImageNames = new Map();

  // Record already-present target images so path rewrites know they exist
  if (fs.existsSync(targetImagesDir)) {
    for (const entry of fs.readdirSync(targetImagesDir, { withFileTypes: true })) {
      if (entry.isFile()) copiedImageNames.add(entry.name);
    }
  }

  // 1. Copy controlled images & previews into `<MIC_HOME>/data/images/`
  //    Never overwrite a same-name image with different bytes; preserve both via content-hashed suffix.
  for (const entry of imageEntries) {
    const srcImg = path.join(oldImagesDir, entry.name);
    const dstImg = path.join(targetImagesDir, entry.name);
    copiedImageNames.add(entry.name);

    if (fs.existsSync(dstImg)) {
      const srcHash = sha256File(srcImg);
      const dstHash = sha256File(dstImg);
      if (srcHash === dstHash) {
        skippedImages.push(entry.name);
        continue;
      }
      // Same filename, different bytes: preserve existing target untouched & store legacy copy with hash suffix
      const ext = path.extname(entry.name);
      const stem = entry.name.slice(0, entry.name.length - ext.length);
      const dedupName = `${stem}-legacy-${srcHash.slice(0, 8)}${ext}`;
      const dedupDst = path.join(targetImagesDir, dedupName);
      remappedImageNames.set(entry.name, dedupName);
      copiedImageNames.add(dedupName);

      if (!fs.existsSync(dedupDst) || sha256File(dedupDst) !== srcHash) {
        tx.copyManagedFile(srcImg, dedupDst, { mode: 0o600 });
        copiedImages.push(dedupName);
      } else {
        skippedImages.push(dedupName);
      }

      conflicts.push({
        kind: 'image_name_collision',
        fileName: entry.name,
        preservedTarget: dstImg,
        preservedLegacyCopy: dedupDst,
        reason: 'Same image filename with different bytes; both copies preserved without overwriting.',
        recoveryHint: `Compare ${dstImg} and ${dedupDst}; legacy sessions were automatically remapped to ${dedupName}.`,
      });
      continue;
    }

    tx.copyManagedFile(srcImg, dstImg, { mode: 0o600 });
    copiedImages.push(entry.name);
  }

  // 2. Backup legacy sessions & migrate/merge with rewritten internal paths
  const migratedSessions = [];
  const mergedSessions = [];
  const skippedSessions = [];
  const warnings = conflicts
    .filter((c) => c.kind === 'image_name_collision')
    .map(
      (c) =>
        `Image filename collision for ${c.fileName}: target kept at ${c.preservedTarget} and legacy copy saved to ${c.preservedLegacyCopy}.`
    );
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

    const rewritten = rewriteSessionRecordPaths(
      parsed,
      resolvedOld,
      resolvedNew,
      copiedImageNames,
      remappedImageNames
    );
    const dstSessionFile = path.join(targetSessionsDir, `${parsed.sessionId}.json`);

    let finalToWrite = rewritten;
    let isMerge = false;

    if (fs.existsSync(dstSessionFile)) {
      let existingTarget;
      try {
        existingTarget = JSON.parse(fs.readFileSync(dstSessionFile, 'utf8'));
      } catch {
        existingTarget = null;
      }

      if (isPlainObject(existingTarget)) {
        const reconciled = reconcileSessionHistories(existingTarget, rewritten);

        if (reconciled.decision === 'skip_already_contained') {
          skippedSessions.push(parsed.sessionId);
          continue;
        }

        if (reconciled.decision === 'conflict') {
          tx.ensureDir(targetConflictsDir, { private: true });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          const conflictCopyPath = path.join(
            targetConflictsDir,
            `${parsed.sessionId}-${clientId}-legacy-${stamp}.json`
          );
          tx.backupAndWriteText(conflictCopyPath, `${JSON.stringify(rewritten, null, 2)}\n`, {
            backup: false,
            mode: 0o600,
          });
          conflicts.push({
            kind: 'session_history_conflict',
            sessionId: parsed.sessionId,
            reason: reconciled.reason,
            detail: reconciled.detail,
            preservedTarget: dstSessionFile,
            preservedLegacyCopy: conflictCopyPath,
            recoveryHint: `Compare target (${dstSessionFile}) with legacy conflict copy (${conflictCopyPath}). To restore the legacy version, back up the target file first, then replace it with the conflict copy and restart your MCP client.`,
          });
          warnings.push(
            `Session ${parsed.sessionId} has conflicting history or draft (${reconciled.reason}); target preserved intact and legacy copy saved to ${conflictCopyPath}.`
          );
          skippedSessions.push(parsed.sessionId);
          continue;
        }

        if (reconciled.decision === 'merge') {
          finalToWrite = reconciled.mergedSession;
          isMerge = true;
        }
      }
    }

    const serialized = `${JSON.stringify(finalToWrite, null, 2)}\n`;
    tx.backupAndWriteText(dstSessionFile, serialized, {
      backup: fs.existsSync(dstSessionFile),
      mode: 0o600,
    });

    if (isMerge) {
      mergedSessions.push(parsed.sessionId);
    } else {
      migratedSessions.push(parsed.sessionId);
    }

    verificationTargets.push({
      sessionId: parsed.sessionId,
      dstSessionFile,
      expectedSubmissionCount: Array.isArray(finalToWrite.submissions) ? finalToWrite.submissions.length : 0,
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

  const didMutate =
    copiedImages.length > 0 || migratedSessions.length > 0 || mergedSessions.length > 0;

  return {
    migrated: didMutate,
    reason: conflicts.length > 0
      ? didMutate
        ? 'migrated_with_conflicts'
        : 'conflicts_preserved'
      : didMutate
        ? 'migrated'
        : 'already_up_to_date',
    fromDataDir: resolvedOld,
    toDataDir: resolvedNew,
    copiedImages,
    skippedImages,
    migratedSessions,
    mergedSessions,
    skippedSessions,
    conflictCount: conflicts.length,
    conflictsDir: conflicts.length > 0 ? targetConflictsDir : null,
    conflicts,
    backups,
    warnings,
    oldDataPreserved: true,
  };
}
