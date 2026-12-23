export class ConfigSafetyError extends Error {
  code: string;
  constructor(code: string, message: string);
}

export interface StdioMcpEntry {
  command: string;
  args: string[];
  type?: string;
  timeout?: number;
  env?: Record<string, string>;
  [key: string]: unknown;
}

export interface ManifestConfigEntryRecord {
  fingerprint?: string;
  filePath?: string;
  serverKey?: string;
  format?: string;
  [key: string]: unknown;
}

export function fingerprintMcpEntry(entry: StdioMcpEntry): string;
export function detectJsoncFeatures(raw: string): string | null;
export function isPlainObject(val: unknown): val is Record<string, unknown>;
export function parseStrictMcpJson(rawContent: string, filePath?: string): Record<string, unknown>;
export function isMicOwnedJsonEntry(
  existingEntry: unknown,
  manifestConfigRecord?: ManifestConfigEntryRecord | null
): boolean;
export function entriesEqual(a: StdioMcpEntry, b: StdioMcpEntry): boolean;

export function planMcpJsonUpsert(params: {
  rawExisting?: string;
  fileExists: boolean;
  filePath: string;
  serverKey?: string;
  desiredEntry: StdioMcpEntry;
  manifestConfigRecord?: ManifestConfigEntryRecord | null;
  allowUpgrade?: boolean;
}): {
  action: 'created' | 'updated' | 'unchanged';
  serialized: string;
  fingerprint: string;
};

export function planMcpJsonRemove(params: {
  rawExisting: string;
  filePath: string;
  serverKey?: string;
  manifestConfigRecord?: ManifestConfigEntryRecord | null;
}): {
  action: 'removed' | 'not_found';
  serialized: string;
};
