export function sha256Buffer(buf: Buffer | Uint8Array): string;
export function sha256File(filePath: string): string;
export function ensurePrivateDir(dirPath: string, platform?: string): void;
export function writeFileAtomic(
  targetPath: string,
  contentBufferOrString: Buffer | string,
  mode?: number
): void;
export function createConfigBackup(
  backupsDir: string,
  clientId: string,
  targetFilePath: string,
  options?: { dryRun?: boolean; platform?: string }
): string | null;
export function appendInstallerLog(
  logsDir: string,
  event: string,
  details?: Record<string, unknown>,
  options?: { dryRun?: boolean; platform?: string }
): void;

export interface InstallTransactionOptions {
  dryRun?: boolean;
  backupsDir?: string | null;
  clientId?: string;
  platform?: string;
  faultAfterOps?: number | null;
}

export class InstallTransaction {
  dryRun: boolean;
  backupsDir: string | null;
  clientId: string;
  platform: string;
  faultAfterOps: number | null;
  opCount: number;
  createdDirs: string[];
  backupsCreated: string[];
  actions: Array<Record<string, unknown>>;
  committed: boolean;
  rolledBack: boolean;

  constructor(options?: InstallTransactionOptions);
  ensureDir(dirPath: string, options?: { private?: boolean }): string[];
  backupAndWriteText(
    targetPath: string,
    newContent: string,
    options?: { backup?: boolean; mode?: number }
  ): { backupPath: string | null };
  copyManagedFile(
    srcPath: string,
    destPath: string,
    options?: { backupIfModified?: boolean; mode?: number }
  ): { sha256: string };
  commit(): void;
  rollback(): void;
}
