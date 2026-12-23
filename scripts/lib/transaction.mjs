/**
 * Transaction Journal, Restricted-Permission Backup Manager, & Automatic Rollback Engine.
 * Guarantees that any mid-install error restores all modified configs and removes partial files.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

export function ensurePrivateDir(dirPath, platform = process.platform) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  if (platform !== 'win32') {
    try {
      fs.chmodSync(dirPath, 0o700);
    } catch {
      // Ignore on filesystems without POSIX chmod
    }
  } else if (process.platform === 'win32' && process.env.USERNAME) {
    try {
      execFileSync(
        'icacls',
        [dirPath, '/inheritance:r', '/grant:r', `${process.env.USERNAME}:(OI)(CI)F`],
        { stdio: 'ignore', timeout: 5000, windowsHide: true }
      );
    } catch {
      // Best-effort ACL restriction on Windows
    }
  }
}

export function writeFileAtomic(targetPath, contentBufferOrString, mode = 0o600) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const nonce = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${targetPath}.mic-tx-${process.pid}-${nonce}.tmp`;
  if (typeof contentBufferOrString === 'string') {
    fs.writeFileSync(tmpPath, contentBufferOrString, { encoding: 'utf8', mode });
  } else {
    fs.writeFileSync(tmpPath, contentBufferOrString, { mode });
  }
  if (process.platform !== 'win32' && mode) {
    try {
      fs.chmodSync(tmpPath, mode);
    } catch {
      // Ignore
    }
  }
  fs.renameSync(tmpPath, targetPath);
}

/**
 * Creates a mode-0600 timestamped backup of an existing client configuration file
 * inside `<MIC_HOME>/backups/`. Never modifies anything in dryRun mode.
 */
export function createConfigBackup(backupsDir, clientId, targetFilePath, options = {}) {
  if (options.dryRun) return null;
  if (!fs.existsSync(targetFilePath)) return null;

  ensurePrivateDir(backupsDir, options.platform);
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const safeBase = path.basename(targetFilePath).replace(/[^a-zA-Z0-9._-]/g, '_');
  const nonce = crypto.randomBytes(3).toString('hex');
  const backupName = `${ts}-${clientId}-${nonce}-${safeBase}.bak`;
  const backupPath = path.join(backupsDir, backupName);

  const raw = fs.readFileSync(targetFilePath);
  writeFileAtomic(backupPath, raw, 0o600);
  return backupPath;
}

/**
 * Appends a sanitized operation log entry into `<MIC_HOME>/logs/installer.log` (mode 0600).
 * Never logs raw file contents, API keys, or user annotations.
 */
export function appendInstallerLog(logsDir, event, details = {}, options = {}) {
  if (options.dryRun) return;
  try {
    ensurePrivateDir(logsDir, options.platform);
    const logFile = path.join(logsDir, 'installer.log');
    const record = {
      timestamp: new Date().toISOString(),
      event,
      ...details,
    };
    fs.appendFileSync(logFile, `${JSON.stringify(record)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // Non-fatal if log dir is read-only
  }
}

export class InstallTransaction {
  constructor(options = {}) {
    this.dryRun = Boolean(options.dryRun);
    this.backupsDir = options.backupsDir || null;
    this.clientId = options.clientId || 'mic';
    this.platform = options.platform || process.platform;
    this.faultAfterOps =
      typeof options.faultAfterOps === 'number' ? options.faultAfterOps : null;

    this.opCount = 0;
    this.fileSnapshots = new Map(); // absPath -> { existed, content, mode }
    this.createdDirs = []; // absPath in creation order
    this.backupsCreated = []; // backup file paths
    this.actions = []; // human-readable audit trail
    this.committed = false;
    this.rolledBack = false;
  }

  _tickFaultInjection(label) {
    this.opCount += 1;
    if (this.faultAfterOps !== null && this.opCount > this.faultAfterOps) {
      throw new Error(`Simulated transaction failure during ${label} (op #${this.opCount})`);
    }
  }

  _snapshotFileOnce(targetPath) {
    const abs = path.resolve(targetPath);
    if (this.fileSnapshots.has(abs)) return;
    if (fs.existsSync(abs)) {
      const stat = fs.statSync(abs);
      if (stat.isDirectory()) {
        throw new Error(`Expected file path but found directory: ${abs}`);
      }
      this.fileSnapshots.set(abs, {
        existed: true,
        content: fs.readFileSync(abs),
        mode: stat.mode,
      });
    } else {
      this.fileSnapshots.set(abs, {
        existed: false,
        content: null,
        mode: null,
      });
    }
  }

  ensureDir(dirPath, options = {}) {
    const abs = path.resolve(dirPath);
    const parsed = path.parse(abs);
    const rel = abs.slice(parsed.root.length);
    const segments = rel.split(path.sep).filter(Boolean);
    let current = parsed.root;
    const newlyMade = [];

    for (const seg of segments) {
      current = path.join(current, seg);
      if (!fs.existsSync(current)) {
        newlyMade.push(current);
      }
    }

    if (newlyMade.length === 0) return [];
    this.actions.push({ type: 'mkdir', dirs: newlyMade });
    if (this.dryRun) return newlyMade;

    for (const d of newlyMade) {
      this._tickFaultInjection(`mkdir ${d}`);
      fs.mkdirSync(d, options.private ? { mode: 0o700 } : undefined);
      this.createdDirs.push(d);
    }
    return newlyMade;
  }

  backupAndWriteText(targetPath, newContent, options = {}) {
    const abs = path.resolve(targetPath);
    const existed = fs.existsSync(abs);
    this.actions.push({
      type: existed ? 'update-file' : 'create-file',
      path: abs,
    });
    if (this.dryRun) return { backupPath: null };

    this.ensureDir(path.dirname(abs));
    this._snapshotFileOnce(abs);

    let backupPath = null;
    if (existed && options.backup !== false && this.backupsDir) {
      backupPath = createConfigBackup(this.backupsDir, this.clientId, abs, {
        dryRun: false,
        platform: this.platform,
      });
      if (backupPath) {
        this.backupsCreated.push(backupPath);
      }
    }

    this._tickFaultInjection(`write ${abs}`);
    const prevMode = this.fileSnapshots.get(abs)?.mode;
    writeFileAtomic(abs, newContent, options.mode ?? (prevMode ? prevMode & 0o777 : 0o644));
    return { backupPath };
  }

  copyManagedFile(srcPath, destPath, options = {}) {
    const absSrc = path.resolve(srcPath);
    const absDest = path.resolve(destPath);
    const existed = fs.existsSync(absDest);
    this.actions.push({
      type: existed ? 'update-managed-file' : 'install-managed-file',
      path: absDest,
    });
    if (this.dryRun) {
      return { sha256: sha256File(absSrc) };
    }

    this.ensureDir(path.dirname(absDest));
    this._snapshotFileOnce(absDest);

    if (existed && options.backupIfModified && this.backupsDir) {
      const backupPath = createConfigBackup(this.backupsDir, this.clientId, absDest, {
        dryRun: false,
        platform: this.platform,
      });
      if (backupPath) this.backupsCreated.push(backupPath);
    }

    this._tickFaultInjection(`copy ${absDest}`);
    const buf = fs.readFileSync(absSrc);
    writeFileAtomic(absDest, buf, options.mode ?? 0o644);
    return { sha256: sha256Buffer(buf) };
  }

  commit() {
    this.committed = true;
  }

  rollback() {
    if (this.dryRun || this.committed || this.rolledBack) return;
    this.rolledBack = true;

    // 1. Restore or remove every touched file
    const entries = [...this.fileSnapshots.entries()].reverse();
    for (const [absPath, snap] of entries) {
      try {
        if (snap.existed) {
          writeFileAtomic(absPath, snap.content, snap.mode ? snap.mode & 0o777 : 0o600);
        } else if (fs.existsSync(absPath)) {
          fs.unlinkSync(absPath);
        }
      } catch {
        // Best effort during rollback
      }
    }

    // 2. Remove newly created directories in reverse order ONLY if empty
    for (let i = this.createdDirs.length - 1; i >= 0; i--) {
      const dir = this.createdDirs[i];
      try {
        if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
          fs.rmdirSync(dir);
        }
      } catch {
        // Never force-delete non-empty directory
      }
    }
  }
}
