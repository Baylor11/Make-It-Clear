export interface ParsedUninstallArgs {
  client?: string;
  dryRun?: boolean;
  json?: boolean;
  purgeData?: boolean;
  confirmPurge?: string;
  alsoRemoveBackupsAndLogs?: boolean;
  help?: boolean;
  platform?: string;
  homeDir?: string;
  micHome?: string;
  dataDir?: string;
  appDataDir?: string;
  localAppDataDir?: string;
  xdgConfigDir?: string;
  xdgDataDir?: string;
  dshHomeDir?: string;
  projectDir?: string;
  workbuddyDir?: string;
  snippetOut?: string;
  unknownFlags?: string[];
}

export interface ExecuteUninstallResult {
  ok: boolean;
  dryRun: boolean;
  micHome: string;
  dataDir: string;
  dataPreserved: boolean;
  dataPurgeResult: { purged: boolean; removedFiles: string[]; removedDirs: string[] } | null;
  remainingClients: string[];
  clientResults: Array<{
    clientId: string;
    configPath?: string | null;
    configAction?: string;
    removedManagedFiles?: string[];
    removedManagedDirs?: string[];
    preservedModifiedFiles?: Array<{ file: string; reason: string; backupPath?: string }>;
    preservedUnverifiedFiles?: Array<{ file: string; reason: string }>;
    preservedNonEmptyDirs?: Array<{ dir: string; remainingEntries: string[] }>;
    runtimeRemoved?: boolean;
    remainingClients?: string[];
    action?: string;
  }>;
}

export function parseUninstallArgs(argv?: string[]): ParsedUninstallArgs;
export function formatUninstallHelp(): string;
export function executeUninstall(options?: ParsedUninstallArgs): ExecuteUninstallResult;
export function runUninstallCli(
  argv?: string[],
  io?: { stdout?: (msg: string) => void; stderr?: (msg: string) => void }
): number;
