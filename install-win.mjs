#!/usr/bin/env node
/**
 * Legacy Windows CLI compatibility entrypoint -> delegates to unified `./install.mjs`.
 */
import { isMainModule, runInstallCli } from './install.mjs';

export { runInstallCli };

if (isMainModule(import.meta.url)) {
  process.exitCode = runInstallCli(process.argv.slice(2));
}
