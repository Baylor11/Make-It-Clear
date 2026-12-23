export type DoctorCheckStatus = 'PASS' | 'FAIL' | 'WARN' | 'NOT TESTED';

export interface DoctorCheckItem {
  index: number;
  id: string;
  title: string;
  status: DoctorCheckStatus;
  summary: string;
  details: Record<string, unknown>;
}

export interface DoctorReport {
  schemaVersion: number;
  tool: string;
  generatedAt: string;
  sanitized: boolean;
  privacyNotice: string;
  overallStatus: DoctorCheckStatus;
  counts: Record<DoctorCheckStatus, number>;
  totalChecks: number;
  environment: {
    platform: string;
    osName: string;
    arch: string;
    simulatedPlatform: boolean;
    nodeVersion: string;
    micHome: string;
    runtimeSource: string;
    detectedClients: string[];
    configuredClients: string[];
  };
  runtimeCapability: {
    negotiated: boolean;
    tier: 'A' | 'B' | null;
    supportsEmbeddedUi: boolean;
    supportsMcpAppsUi: boolean;
    supportsAntigravityAuxPane: boolean;
    clientInfo?: unknown;
    reason: string;
  };
  checks: DoctorCheckItem[];
  realDeviceVerification: Array<{
    clientId: string;
    displayName: string;
    tier: string;
    platformBaseline: string;
    liveGuiStatus: DoctorCheckStatus;
    note: string;
  }>;
}

export function sanitizeDiagnosticText(input: string): string;
export function runDoctor(options?: Record<string, unknown>): Promise<DoctorReport>;
export function formatDoctorText(report: DoctorReport): string;
