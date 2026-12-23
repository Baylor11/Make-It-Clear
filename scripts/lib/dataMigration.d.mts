import type { MicEnvPaths } from './paths.mjs';
import type { InstallTransaction } from './transaction.mjs';

export interface LegacyDataMigrationConflict {
  kind: 'image_name_collision' | 'session_history_conflict';
  fileName?: string;
  sessionId?: string;
  reason: string;
  detail?: string;
  preservedTarget: string;
  preservedLegacyCopy: string;
  recoveryHint?: string;
}

export interface LegacyDataMigrationResult {
  migrated: boolean;
  reason: string;
  fromDataDir?: string;
  toDataDir?: string;
  copiedImages?: string[];
  skippedImages?: string[];
  migratedSessions?: string[];
  mergedSessions?: string[];
  skippedSessions?: string[];
  conflictCount?: number;
  conflictsDir?: string | null;
  conflicts?: LegacyDataMigrationConflict[];
  backups?: string[];
  warnings?: string[];
  oldDataPreserved?: boolean;
}

export function extractDataDirFromArgs(args: unknown): string | null;
export function migrateLegacyMicData(params: {
  oldDataDir: string | null | undefined;
  envPaths: MicEnvPaths;
  tx: InstallTransaction;
  clientId?: string;
}): LegacyDataMigrationResult;
