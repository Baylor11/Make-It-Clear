import type { MicEnvPaths } from './paths.mjs';
import type { InstallTransaction } from './transaction.mjs';

export interface LegacyDataMigrationResult {
  migrated: boolean;
  reason: string;
  fromDataDir?: string;
  toDataDir?: string;
  copiedImages?: string[];
  skippedImages?: string[];
  migratedSessions?: string[];
  skippedSessions?: string[];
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
