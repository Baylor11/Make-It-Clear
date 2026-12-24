import type { InstallManifest, ClientManifestRecord, ManagedFileRecord } from '../scripts/lib/manifest.mjs';
import type { LegacyDataMigrationResult } from '../scripts/lib/dataMigration.mjs';
import type { ManifestConfigEntryRecord } from '../scripts/lib/configFormats.mjs';
import type { MicEnvPaths } from '../scripts/lib/paths.mjs';
import type { InstallTransaction } from '../scripts/lib/transaction.mjs';

export type CapabilityTierCode = 'A' | 'B' | 'C' | 'D';

export interface CapabilityTierInfo {
  tier: CapabilityTierCode;
  label: string;
  labelEn: string;
  protocolMechanism: string;
  userExperience: string;
}

export const CAPABILITY_TIERS: Readonly<Record<CapabilityTierCode, CapabilityTierInfo>>;
export const MIC_SERVER_KEY: string;

export type VerificationStatusCode =
  | 'verified'
  | 'legacy_baseline_verified'
  | 'pending_real_device';

export interface VerificationStatusInfo {
  status: VerificationStatusCode;
  label: string;
  currentVersionVerified?: boolean;
  baselineVerifiedVersion?: string | null;
}

export interface AdapterDetectResult {
  clientId: string;
  displayName: string;
  detected: boolean;
  alwaysAvailable?: boolean;
  supportsLocalStdioInstall?: boolean;
  variant?: string;
  tier: CapabilityTierCode;
  dynamicTierUpgrade?: string;
  tierLabel: string;
  verification: VerificationStatusInfo;
  configPath: string | null;
  skillPath?: string;
  micConfigured: boolean;
  clientConfigured?: boolean;
  manualMergeRequired?: boolean;
  snippetExists?: boolean;
  snippetGenerated?: boolean;
  runtimeInstalled?: boolean;
  micOwned: boolean;
  parseError?: string;
  honestLimitation?: string;
}

export type InstallStatusCode =
  | 'planned'
  | 'snippet_generated'
  | 'installed'
  | 'guidance_only'
  | 'unsupported'
  | 'failed';

export interface AdapterInstallResult {
  clientId: string;
  displayName: string;
  tier: CapabilityTierCode;
  dynamicTierUpgrade?: string;
  installed: boolean;
  installStatus?: InstallStatusCode;
  runtimeInstalled?: boolean;
  clientConfigured?: boolean;
  manualMergeRequired?: boolean;
  reusedExistingUnownedFile?: boolean;
  preservedOwnershipReason?: string | null;
  action: 'created' | 'updated' | 'unchanged' | 'tier_d_standalone_guidance';
  configPath: string | null;
  skillPath?: string;
  snippetPath?: string;
  snippet?: Record<string, unknown>;
  variant?: string;
  backupPath: string | null;
  migration?: LegacyDataMigrationResult;
  reason?: string;
  standaloneWebGuide?: string[];
  clientUpdate?: {
    configEntries: ManifestConfigEntryRecord[];
    managedFiles: Record<string, ManagedFileRecord>;
    managedDirs: string[];
  };
  nextSteps: string[];
}

export interface ClientAdapter {
  id: string;
  aliases?: string[];
  displayName: string;
  baselineTier: CapabilityTierCode;
  dynamicTierUpgrade?: string;
  supportsLocalStdioInstall?: boolean;
  tierInfo: CapabilityTierInfo;
  verificationByPlatform?: Record<string, string>;
  capabilityNotes?: string;
  detect(
    envPaths: MicEnvPaths,
    options?: Record<string, unknown>,
    manifest?: InstallManifest | null
  ): AdapterDetectResult;
  install(ctx: {
    packageRoot?: string;
    sourceBundleDir?: string;
    envPaths: MicEnvPaths;
    tx: InstallTransaction;
    existingManifest: InstallManifest | null;
    allowUpgrade?: boolean;
    nodePath?: string;
    options?: Record<string, unknown>;
  }): AdapterInstallResult;
  prepareUninstall?(ctx: {
    envPaths: MicEnvPaths;
    manifest: InstallManifest | null;
    dryRun?: boolean;
    options?: Record<string, unknown>;
  }): {
    configPath: string | null;
    removeClientConfigFn: ((ctx: {
      manifest: InstallManifest | null;
      clientRecord: ClientManifestRecord | null;
    }) => unknown) | null;
    fallbackManagedFiles: Record<string, ManagedFileRecord> | null;
    fallbackManagedDirs: string[] | null;
  };
}

export function resolveRuntimeCapabilityTier(handshakeSnapshot: unknown): {
  negotiated: boolean;
  tier: CapabilityTierCode | null;
  supportsEmbeddedUi?: boolean;
  supportsMcpAppsUi?: boolean;
  supportsAntigravityAuxPane?: boolean;
  clientInfo?: unknown;
  reason: string;
};

export function buildStandardStdioEntry(
  envPaths: MicEnvPaths,
  options?: { nodePath?: string; waitOnFallback?: boolean }
): { command: string; args: string[] };

export function resolveVerificationStatus(
  verificationMap: Record<string, string> | undefined,
  platform: string
): VerificationStatusInfo;

export function registerAdapter(adapter: ClientAdapter): ClientAdapter;
export function listAdapters(): ClientAdapter[];
export function listAdapterIds(): string[];
export function getAdapter(clientIdOrAlias: string): ClientAdapter | null;
export function readRecordedHandshake(envPaths: MicEnvPaths): Record<string, unknown> | null;
export function detectAllClients(
  envPaths: MicEnvPaths,
  options?: Record<string, unknown>
): {
  platform: string;
  osName: string;
  simulatedPlatform: boolean;
  arch: string;
  nodeVersion: string;
  nodePath: string;
  micHome: string;
  runtimeDir: string;
  runtimeServerPath: string;
  dataDir: string;
  manifestFile: string;
  installedVersion: string | null;
  manifestClients: string[];
  manifestError?: string;
  lastRuntimeHandshake: ReturnType<typeof resolveRuntimeCapabilityTier>;
  detectedClients: string[];
  configuredClients: string[];
  capabilityTiers: Readonly<Record<CapabilityTierCode, CapabilityTierInfo>>;
  clients: Record<string, AdapterDetectResult>;
};
