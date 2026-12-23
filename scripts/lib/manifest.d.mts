import type { ManifestConfigEntryRecord } from './configFormats.mjs';
import type { MicEnvPaths } from './paths.mjs';
import type { InstallTransaction } from './transaction.mjs';

export const MANIFEST_SCHEMA_VERSION: number;
export const CONFIRM_PURGE_MIC_DATA_TOKEN: string;
export const REQUIRED_RUNTIME_BUNDLE_FILES: readonly string[];

export interface ManagedFileRecord {
  relPath?: string;
  sha256: string;
  purpose?: string;
  updatedAt: string;
}

export interface ClientManifestRecord {
  clientId: string;
  version: string;
  installedAt: string;
  updatedAt: string;
  configEntries: ManifestConfigEntryRecord[];
  managedFiles: Record<string, ManagedFileRecord>;
  managedDirs: string[];
}

export interface InstallManifest {
  schemaVersion: number;
  appName: string;
  version: string;
  micHome: string;
  runtimeDir: string;
  dataDir: string;
  installedAt: string;
  updatedAt: string;
  runtimeFiles: Record<string, ManagedFileRecord>;
  managedDirs: string[];
  clients: Record<string, ClientManifestRecord>;
}

export interface RuntimeSyncResult {
  version: string;
  bundleDir: string;
  runtimeFiles: Record<string, ManagedFileRecord>;
  managedRuntimeDirs: string[];
  createdDirs: string[];
}

export function createEmptyManifest(envPaths: MicEnvPaths, version?: string): InstallManifest;
export function loadInstallManifest(manifestFilePath: string): InstallManifest | null;
export function saveInstallManifest(
  envPaths: MicEnvPaths,
  manifest: InstallManifest,
  tx?: InstallTransaction | null
): InstallManifest;
export function findManifestConfigRecord(
  manifest: InstallManifest | null,
  clientId: string,
  filePath: string,
  serverKeyOrId?: string | null
): ManifestConfigEntryRecord | null;
export function verifyRuntimeBundleIntegrity(bundleDir: string): {
  version: string;
  bundleDir: string;
  files: Array<{ relPath: string; absPath: string; sha256: string }>;
};
export function verifyInstalledRuntimeIntegrity(
  envPaths: MicEnvPaths,
  manifest?: InstallManifest | null
): {
  ok: boolean;
  version: string;
  runtimeDir: string;
  serverPath: string;
  htmlPath: string;
  fileCount: number;
};
export function syncRuntimeToMicHome(params: {
  packageRoot?: string;
  bundleDir?: string | null;
  envPaths: MicEnvPaths;
  tx: InstallTransaction;
  existingManifest?: InstallManifest | null;
}): RuntimeSyncResult;
export function installClientManagedFile(params: {
  srcPath: string;
  destPath: string;
  tx: InstallTransaction;
  existingClientRecord?: ClientManifestRecord | null;
  allowUpgrade?: boolean;
  purpose?: string;
  managedRootBoundary?: string | null;
}): {
  absDest: string;
  record: ManagedFileRecord;
  managedDirs: string[];
};
export function installClientManagedTree(params: {
  sourceDir: string;
  targetDir: string;
  tx: InstallTransaction;
  existingClientRecord?: ClientManifestRecord | null;
  allowUpgrade?: boolean;
  purpose?: string;
}): {
  managedFiles: Record<string, ManagedFileRecord>;
  managedDirs: string[];
};
export function buildUpdatedManifest(params: {
  existingManifest: InstallManifest | null;
  envPaths: MicEnvPaths;
  version?: string;
  runtimeSyncResult?: RuntimeSyncResult | null;
  clientId?: string | null;
  clientUpdate?: {
    configEntries?: ManifestConfigEntryRecord[];
    managedFiles?: Record<string, ManagedFileRecord>;
    managedDirs?: string[];
  } | null;
}): InstallManifest;
export function removeManagedFilesNonRecursive(params: {
  managedFiles?: Record<string, ManagedFileRecord>;
  managedDirs?: string[];
  protectedDirs?: string[];
  backupsDir?: string | null;
  clientId?: string;
  platform?: string;
  dryRun?: boolean;
}): {
  removedFiles: string[];
  missingFiles: string[];
  backedUpModifiedFiles: Array<{ file: string; backupPath: string }>;
  preservedModifiedFiles: Array<{ file: string; reason: string; backupPath?: string }>;
  preservedUnverifiedFiles: Array<{ file: string; reason: string }>;
  removedDirs: string[];
  preservedNonEmptyDirs: Array<{ dir: string; remainingEntries: string[] }>;
};
export function uninstallClientFromManifest(params: {
  envPaths: MicEnvPaths;
  clientId: string;
  removeClientConfigFn?: ((ctx: {
    manifest: InstallManifest | null;
    clientRecord: ClientManifestRecord | null;
  }) => unknown) | null;
  fallbackManagedFiles?: Record<string, ManagedFileRecord> | null;
  fallbackManagedDirs?: string[] | null;
  removeRuntimeIfNoClients?: boolean;
  dryRun?: boolean;
}): {
  clientId: string;
  configResult: unknown;
  clientCleanup: ReturnType<typeof removeManagedFilesNonRecursive>;
  runtimeCleanup: ReturnType<typeof removeManagedFilesNonRecursive> | null;
  remainingClients: string[];
  dataPreservedAt: string;
};
export function purgeMicUserData(
  envPaths: MicEnvPaths,
  options?: {
    confirmToken?: string;
    alsoRemoveBackupsAndLogs?: boolean;
    dryRun?: boolean;
  }
): {
  purged: boolean;
  removedFiles: string[];
  preservedModifiedFiles: Array<{ file: string; reason: string; backupPath?: string }>;
  preservedUnverifiedFiles: Array<{ file: string; reason: string }>;
  removedDirs: string[];
};
