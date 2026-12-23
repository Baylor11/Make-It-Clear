import type { AdapterInstallResult, detectAllClients } from './adapters/index.mjs';

export interface ParsedInstallArgs {
  detect: boolean;
  json: boolean;
  dryRun: boolean;
  upgrade: boolean;
  apply: boolean;
  help: boolean;
  version: boolean;
  clientsRequested: string[];
  packageRoot?: string;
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
  nodePath?: string;
  faultAfterOps?: number | null;
  unknownFlags?: string[];
  client?: string;
}

export type ExecuteInstallResult =
  | {
      mode: 'detect';
      ok: true;
      report: ReturnType<typeof detectAllClients>;
    }
  | {
      mode: 'install';
      ok: true;
      installed: boolean;
      installStatus:
        | 'planned'
        | 'snippet_generated'
        | 'installed'
        | 'guidance_only'
        | 'unsupported'
        | 'failed';
      runtimeInstalled: boolean;
      clientConfigured: boolean;
      manualMergeRequired: boolean;
      dryRun: boolean;
      simulatedPlatform: boolean;
      version?: string;
      micHome: string;
      runtimeDir?: string;
      runtimeServerPath: string | null;
      dataDir: string;
      manifestFile?: string;
      actionsPlanned: Array<Record<string, unknown>>;
      backupsCreated?: string[];
      result: AdapterInstallResult;
    };

export function isMainModule(metaUrl: string): boolean;
export function parseInstallArgs(argv?: string[]): ParsedInstallArgs;
export function formatInstallHelp(): string;
export function executeInstall(options?: Partial<ParsedInstallArgs>): ExecuteInstallResult;
export function runInstallCli(
  argv?: string[],
  io?: { stdout?: (msg: string) => void; stderr?: (msg: string) => void }
): number;
