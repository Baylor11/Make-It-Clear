export const MIC_APP_DIR_NAME: string;

export interface ResolveEnvPathsOptions {
  platform?: string;
  arch?: string;
  homeDir?: string;
  appDataDir?: string;
  localAppDataDir?: string;
  xdgConfigDir?: string;
  xdgDataDir?: string;
  dshHomeDir?: string;
  micHome?: string;
  dataDir?: string;
}

export interface MicEnvPaths {
  platform: string;
  osName: string;
  arch: string;
  homeOverridden: boolean;
  homeDir: string;
  appDataDir: string;
  localAppDataDir: string;
  xdgConfigDir: string;
  xdgDataDir: string;
  dshHomeDir: string;
  micHome: string;
  runtimeDir: string;
  runtimeServerPath: string;
  runtimeHtmlPath: string;
  dataDir: string;
  configDir: string;
  backupsDir: string;
  logsDir: string;
  manifestDir: string;
  manifestFile: string;
}

export function osDisplayName(platform: string): string;
export function resolveEnvPaths(options?: ResolveEnvPathsOptions): MicEnvPaths;
export function resolveSourceRuntimeBundle(packageRoot: string): string | null;
