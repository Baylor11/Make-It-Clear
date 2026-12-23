export const KNOWN_LEGACY_FILE_HASHES: Readonly<Record<string, readonly string[]>>;
export const KNOWN_ANTIGRAVITY_PLUGIN_FILES: readonly string[];

export interface LegacyAntigravityVerification {
  recognized: boolean;
  version: string | null;
  reason: string;
  verifiedFiles: Set<string>;
}

export interface ManagedFileOwnershipResult {
  exists: boolean;
  owned: boolean;
  modified: boolean;
  reason: string;
  sha256?: string;
}

export function isKnownLegacyFileHash(relPath: string, sha256Hex: string): boolean;
export function verifyLegacyAntigravityPluginDir(pluginDir: string): LegacyAntigravityVerification;
export function verifyManagedFileOwnership(
  destPath: string,
  options?: {
    expectedSrcPath?: string | null;
    manifestFileRecord?: { sha256?: string } | null;
    relPath?: string | null;
    legacyPluginVerification?: LegacyAntigravityVerification | null;
  }
): ManagedFileOwnershipResult;
