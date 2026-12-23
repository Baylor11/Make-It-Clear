#!/usr/bin/env node
/**
 * Legacy Windows Uninstaller compatibility entrypoint -> delegates to unified `./uninstall.mjs`.
 */
import { isMainModule } from './install.mjs';
import { runUninstallCli } from './uninstall.mjs';

export { runUninstallCli };

if (isMainModule(import.meta.url)) {
  process.exitCode = runUninstallCli(process.argv.slice(2));
}
