import type { ManifestConfigEntryRecord } from './configFormats.mjs';

export const CORDIS_MIC_SERVICE_ID: string;
export const CORDIS_DSH_MCP_PLUGIN: string;

export interface CordisMcpEntry {
  id: string;
  name: string;
  config: {
    serverName: string;
    transport: string;
    command: string;
    args: string[];
    toolCallTimeoutMs?: number;
    [key: string]: unknown;
  };
}

export interface ParsedCordisServiceItem extends CordisMcpEntry {
  topKeys: string[];
  configKeys: string[];
  hasCustomNested: boolean;
}

export interface CordisAstItem {
  dashLine: number;
  startLine: number;
  endLine: number;
  childIndent: number;
  parsed: ParsedCordisServiceItem;
}

export interface CordisAstBlock {
  op: string;
  micHeaderStartLine: number;
  startLine: number;
  contentEndLine: number;
  childIndent: number | null;
  items: CordisAstItem[];
}

export interface CordisAst {
  eol: string;
  lines: string[];
  blocks: CordisAstBlock[];
  nonInsertMicIdFound: boolean;
}

export function yamlSingleQuote(value: string): string;
export function countLeadingSpaces(line: string): number;
export function stripYamlCommentAndValidateQuotes(
  line: string,
  lineNumber?: number,
  filePath?: string
): { code: string; comment: string };
export function parseYamlScalar(
  rawValue: string,
  lineNumber?: number,
  filePath?: string,
  options?: { allowBalancedFlowOnSibling?: boolean }
): unknown;
export function parseCordisPatchYaml(rawContent: string, filePath?: string): CordisAst;
export function buildDesiredCordisEntry(params: {
  command: string;
  serverPath: string;
  dataDir: string;
  waitOnFallback?: boolean;
  toolCallTimeoutMs?: number;
}): CordisMcpEntry;
export function fingerprintCordisEntry(entry: CordisMcpEntry): string;
export function isMicOwnedCordisItem(
  parsedItem: unknown,
  manifestConfigRecord?: ManifestConfigEntryRecord | null
): boolean;
export function renderCordisItemLines(entry: CordisMcpEntry, childIndent?: number): string[];
export function renderCordisStandaloneBlock(
  entry: CordisMcpEntry,
  options?: { versionLabel?: string; eol?: string }
): string;
export function inspectCordisPatchYaml(
  rawContent: string,
  filePath?: string
): {
  ast: CordisAst;
  idMatches: Array<{ blockIndex: number; itemIndex: number; block: CordisAstBlock; item: CordisAstItem }>;
  micLikeItems: Array<{ blockIndex: number; itemIndex: number; block: CordisAstBlock; item: CordisAstItem }>;
};
export function planCordisYamlUpsert(params: {
  rawExisting?: string;
  fileExists: boolean;
  filePath?: string;
  desiredEntry: CordisMcpEntry;
  manifestConfigRecord?: ManifestConfigEntryRecord | null;
  allowUpgrade?: boolean;
  versionLabel?: string;
}): {
  action: 'created' | 'updated' | 'unchanged';
  serialized: string;
  fingerprint: string;
};
export function planCordisYamlRemove(params: {
  rawExisting: string;
  filePath?: string;
  serviceId?: string;
  manifestConfigRecord?: ManifestConfigEntryRecord | null;
}): {
  action: 'removed' | 'not_found';
  serialized: string;
};
