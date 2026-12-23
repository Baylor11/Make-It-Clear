export interface SmokeCheckResult {
  id: string;
  title: string;
  status: 'PASS' | 'FAIL' | 'WARN' | 'NOT TESTED';
  summary: string;
  details: Record<string, unknown>;
}

export interface SmokeSuiteResult {
  ok: boolean;
  failed?: number;
  warned?: number;
  target: {
    source: string;
    runtimeDir: string;
    serverPath: string;
  };
  checks: Record<string, SmokeCheckResult>;
}

export function resolveSmokeRuntimeTarget(options?: Record<string, unknown>): {
  source: string;
  runtimeDir: string;
  serverPath: string;
  appHtmlPath: string;
};

export function runSmokeSuite(options?: Record<string, unknown>): Promise<SmokeSuiteResult>;
