/**
 * Cross-platform user-level directory resolution for Make It Clear (MIC).
 * Pure Node.js 20+ ESM — zero external dependencies.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MIC_APP_DIR_NAME = 'MakeItClear';

export function osDisplayName(platform) {
  if (platform === 'darwin') return 'macOS';
  if (platform === 'win32') return 'Windows';
  if (platform === 'linux') return 'Linux';
  return String(platform);
}

/**
 * Resolves platform directories with full override support for isolated sandbox testing.
 *
 * Stable MIC installation layout:
 *   macOS:   ~/Library/Application Support/MakeItClear/
 *   Windows: %LOCALAPPDATA%\MakeItClear\
 *   Linux:   ${XDG_DATA_HOME:-~/.local/share}/MakeItClear/
 *
 * Subdirectories:
 *   runtime/   Self-contained server.mjs, app.html, assets, skills, version.json
 *   data/      User controlled images & annotation sessions (preserved across upgrade/uninstall)
 *   config/    Local MIC settings
 *   backups/   Mode 0700/0600 pre-edit client config backups
 *   logs/      Sanitized install/uninstall/doctor logs
 *   manifest/  install-manifest.json tracking managed files & config entries
 */
export function resolveEnvPaths(options = {}) {
  const platform = (options.platform || process.platform).toLowerCase();
  const arch = options.arch || process.arch;
  const homeOverridden = Boolean(options.homeDir);

  const homeDir = options.homeDir
    ? path.resolve(options.homeDir)
    : platform === 'win32'
      ? path.resolve(process.env.USERPROFILE || os.homedir())
      : path.resolve(os.homedir());

  const appDataDir = options.appDataDir
    ? path.resolve(options.appDataDir)
    : !homeOverridden && platform === 'win32' && process.env.APPDATA
      ? path.resolve(process.env.APPDATA)
      : path.join(homeDir, 'AppData', 'Roaming');

  const localAppDataDir = options.localAppDataDir
    ? path.resolve(options.localAppDataDir)
    : !homeOverridden && platform === 'win32' && process.env.LOCALAPPDATA
      ? path.resolve(process.env.LOCALAPPDATA)
      : path.join(homeDir, 'AppData', 'Local');

  const xdgConfigDir = options.xdgConfigDir
    ? path.resolve(options.xdgConfigDir)
    : !homeOverridden && process.env.XDG_CONFIG_HOME
      ? path.resolve(process.env.XDG_CONFIG_HOME)
      : path.join(homeDir, '.config');

  const xdgDataDir = options.xdgDataDir
    ? path.resolve(options.xdgDataDir)
    : !homeOverridden && process.env.XDG_DATA_HOME
      ? path.resolve(process.env.XDG_DATA_HOME)
      : path.join(homeDir, '.local', 'share');

  const dshHomeDir = options.dshHomeDir
    ? path.resolve(options.dshHomeDir)
    : !homeOverridden && process.env.DSH_HOME
      ? path.resolve(process.env.DSH_HOME)
      : path.join(homeDir, '.dsh');

  let micHome;
  if (options.micHome) {
    micHome = path.resolve(options.micHome);
  } else if (!homeOverridden && process.env.MIC_HOME) {
    micHome = path.resolve(process.env.MIC_HOME);
  } else if (platform === 'darwin') {
    micHome = path.join(homeDir, 'Library', 'Application Support', MIC_APP_DIR_NAME);
  } else if (platform === 'win32') {
    micHome = path.join(localAppDataDir, MIC_APP_DIR_NAME);
  } else {
    micHome = path.join(xdgDataDir, MIC_APP_DIR_NAME);
  }

  const dataDir = options.dataDir
    ? path.resolve(options.dataDir)
    : path.join(micHome, 'data');

  return {
    platform,
    osName: osDisplayName(platform),
    arch,
    homeOverridden,
    homeDir,
    appDataDir,
    localAppDataDir,
    xdgConfigDir,
    xdgDataDir,
    dshHomeDir,
    micHome,
    runtimeDir: path.join(micHome, 'runtime'),
    runtimeServerPath: path.join(micHome, 'runtime', 'dist', 'server.mjs'),
    runtimeHtmlPath: path.join(micHome, 'runtime', 'dist', 'app.html'),
    dataDir,
    configDir: path.join(micHome, 'config'),
    backupsDir: path.join(micHome, 'backups'),
    logsDir: path.join(micHome, 'logs'),
    manifestDir: path.join(micHome, 'manifest'),
    manifestFile: path.join(micHome, 'manifest', 'install-manifest.json'),
  };
}

/**
 * Locates the packaged `make-it-clear` runtime bundle inside either:
 * - A release package root (`<root>/make-it-clear/dist/server.mjs`)
 * - The source repository after `npm run build:mcp` (`<root>/release/make-it-clear/dist/server.mjs`)
 */
export function resolveSourceRuntimeBundle(packageRoot) {
  const candidates = [
    path.join(packageRoot, 'make-it-clear'),
    path.join(packageRoot, 'release', 'make-it-clear'),
  ];
  for (const dir of candidates) {
    const server = path.join(dir, 'dist', 'server.mjs');
    const html = path.join(dir, 'dist', 'app.html');
    if (fs.existsSync(server) && fs.existsSync(html)) {
      return dir;
    }
  }
  return null;
}
