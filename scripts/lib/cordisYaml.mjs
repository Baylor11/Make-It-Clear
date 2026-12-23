/**
 * Strict Structural YAML Block Parser & Non-Destructive Patcher
 * for DeepSeek Harness (`cordis.patch.yml`).
 *
 * Pure Node.js 20+ ESM — zero external dependencies.
 *
 * Security & Safety Guarantees:
 * - Zero broad regex deletion: parses top-level Cordis patch blocks (`- insert:`, `- update:`, etc.)
 *   and every child service item line range structurally by indentation.
 * - Fail-closed: immediately throws `ConfigSafetyError` without touching disk on tab indentation,
 *   unclosed quotes, non-sequence YAML roots, flow-style `- insert: [...]`, YAML anchors/aliases,
 *   multi-document streams, or broken indentation.
 * - Ownership verification: inspects `id: mcp-make-it-clear` items and refuses to overwrite or
 *   delete foreign/user-authored services sharing the same ID.
 * - Idempotency & In-place Upgrade: identical config returns `unchanged`; legacy or moved paths
 *   require `--upgrade` (`allowUpgrade: true`) and update in-place at the block's exact indentation
 *   to point to `<MIC_HOME>/runtime/dist/server.mjs`.
 * - Precision Uninstall: if a `- insert:` block contains sibling user services, removes ONLY the
 *   `id: mcp-make-it-clear` item range; removes the enclosing `- insert:` block ONLY when MIC is
 *   its sole item.
 */
import crypto from 'node:crypto';
import { ConfigSafetyError } from './configFormats.mjs';

export const CORDIS_MIC_SERVICE_ID = 'mcp-make-it-clear';
export const CORDIS_DSH_MCP_PLUGIN = '@deepseek-ai/dsh-mcp-client';

const MIC_HEADER_COMMENT_RE =
  /^\s*#\s*(?:Make It Clear \(MIC\)|Paste into:.*cordis\.patch\.yml)/i;

export function yamlSingleQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function countLeadingSpaces(line) {
  let count = 0;
  while (count < line.length && line[count] === ' ') {
    count += 1;
  }
  return count;
}

/**
 * Strips an inline `# ...` YAML comment outside quotes and verifies quote balance on the line.
 */
export function stripYamlCommentAndValidateQuotes(line, lineNumber = 1, filePath = '<cordis.patch.yml>') {
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inSingle) {
      if (ch === "'") {
        if (line[i + 1] === "'") {
          i += 1; // Escaped '' inside single-quoted YAML string
        } else {
          inSingle = false;
        }
      }
      continue;
    }

    if (inDouble) {
      if (ch === '\\') {
        i += 1; // Skip escaped character
        if (i >= line.length) {
          throw new ConfigSafetyError(
            'INVALID_YAML',
            `Refusing to modify ${filePath}: trailing backslash in double-quoted string on line ${lineNumber}.`
          );
        }
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) {
      return {
        code: line.slice(0, i).trimEnd(),
        comment: line.slice(i),
      };
    }
  }

  if (inSingle || inDouble) {
    throw new ConfigSafetyError(
      'INVALID_YAML',
      `Refusing to modify ${filePath}: unclosed ${inSingle ? 'single' : 'double'} quote on line ${lineNumber}.`
    );
  }

  return {
    code: line.trimEnd(),
    comment: '',
  };
}

/**
 * Parses a YAML scalar value strictly, rejecting anchors, aliases, tags, or malformed quotes.
 */
export function parseYamlScalar(rawValue, lineNumber = 1, filePath = '<cordis.patch.yml>', options = {}) {
  const trimmed = rawValue.trim();
  if (trimmed === '') return '';

  if (
    trimmed.startsWith('&') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('!') ||
    trimmed === '<<'
  ) {
    throw new ConfigSafetyError(
      'UNSUPPORTED_YAML',
      `Refusing to modify ${filePath}: YAML anchors, aliases, or tags ("${trimmed}") on line ${lineNumber} are not supported for automated editing.`
    );
  }

  if (trimmed.startsWith('[')) {
    if (trimmed === '[]') return [];
    if (!options.allowBalancedFlowOnSibling || !isBalancedSingleLineFlow(trimmed)) {
      throw new ConfigSafetyError(
        trimmed.endsWith(']') ? 'UNSUPPORTED_YAML' : 'INVALID_YAML',
        `Refusing to modify ${filePath}: flow-style sequence "${trimmed}" on line ${lineNumber} is not supported.`
      );
    }
    return trimmed;
  }

  if (trimmed.startsWith('{')) {
    if (trimmed === '{}') return {};
    if (!options.allowBalancedFlowOnSibling || !isBalancedSingleLineFlow(trimmed)) {
      throw new ConfigSafetyError(
        trimmed.endsWith('}') ? 'UNSUPPORTED_YAML' : 'INVALID_YAML',
        `Refusing to modify ${filePath}: flow-style mapping "${trimmed}" on line ${lineNumber} is not supported.`
      );
    }
    return trimmed;
  }

  if (trimmed.startsWith("'")) {
    let out = '';
    let closedAt = -1;
    for (let i = 1; i < trimmed.length; i++) {
      if (trimmed[i] === "'") {
        if (trimmed[i + 1] === "'") {
          out += "'";
          i += 1;
        } else {
          closedAt = i;
          break;
        }
      } else {
        out += trimmed[i];
      }
    }
    if (closedAt !== trimmed.length - 1) {
      throw new ConfigSafetyError(
        'INVALID_YAML',
        `Refusing to modify ${filePath}: malformed single-quoted value on line ${lineNumber}.`
      );
    }
    return out;
  }

  if (trimmed.startsWith('"')) {
    let out = '';
    let closedAt = -1;
    for (let i = 1; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch === '\\') {
        i += 1;
        const esc = trimmed[i];
        if (esc === undefined) {
          throw new ConfigSafetyError(
            'INVALID_YAML',
            `Refusing to modify ${filePath}: malformed escape sequence on line ${lineNumber}.`
          );
        }
        if (esc === 'n') out += '\n';
        else if (esc === 'r') out += '\r';
        else if (esc === 't') out += '\t';
        else if (esc === '"' || esc === '\\' || esc === '/') out += esc;
        else if (esc === 'u') {
          const hex = trimmed.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            throw new ConfigSafetyError(
              'INVALID_YAML',
              `Refusing to modify ${filePath}: invalid \\u escape on line ${lineNumber}.`
            );
          }
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else {
          out += esc;
        }
      } else if (ch === '"') {
        closedAt = i;
        break;
      } else {
        out += ch;
      }
    }
    if (closedAt !== trimmed.length - 1) {
      throw new ConfigSafetyError(
        'INVALID_YAML',
        `Refusing to modify ${filePath}: malformed double-quoted value on line ${lineNumber}.`
      );
    }
    return out;
  }

  // Unquoted scalar: disallow ambiguous nested `key: val` on the same line
  if (/:\s+\S/.test(trimmed)) {
    throw new ConfigSafetyError(
      'INVALID_YAML',
      `Refusing to modify ${filePath}: ambiguous unquoted colon in value "${trimmed}" on line ${lineNumber}.`
    );
  }
  if (/[[\]{}]/.test(trimmed)) {
    throw new ConfigSafetyError(
      'INVALID_YAML',
      `Refusing to modify ${filePath}: unexpected flow bracket in unquoted scalar on line ${lineNumber}.`
    );
  }

  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null' || trimmed === '~') return null;
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function isBalancedSingleLineFlow(text) {
  const stack = [];
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inSingle) {
      if (ch === "'" && text[i + 1] === "'") i += 1;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '[' || ch === '{') stack.push(ch === '[' ? ']' : '}');
    else if (ch === ']' || ch === '}') {
      if (stack.pop() !== ch) return false;
      if (stack.length === 0 && i !== text.length - 1) return false;
    }
  }
  return !inSingle && !inDouble && stack.length === 0;
}

function isBlockScalarHeader(val) {
  return /^[|>][+-]?\d*$/.test(val.trim());
}

function splitKeyValue(text, lineNumber, filePath) {
  const match = /^([a-zA-Z0-9_.@/-]+|'(?:[^']|'')+'|"(?:[^"\\]|\\.)+")\s*:(?:\s+(.*))?$/.exec(text);
  if (!match) {
    throw new ConfigSafetyError(
      'INVALID_YAML',
      `Refusing to modify ${filePath}: expected YAML mapping "key: value" on line ${lineNumber}.`
    );
  }
  const rawKey = match[1];
  const key =
    rawKey.startsWith("'") || rawKey.startsWith('"')
      ? String(parseYamlScalar(rawKey, lineNumber, filePath))
      : rawKey;
  if (key === '<<') {
    throw new ConfigSafetyError(
      'UNSUPPORTED_YAML',
      `Refusing to modify ${filePath}: YAML merge key "<<" on line ${lineNumber} is not supported.`
    );
  }
  return {
    key,
    rawRest: (match[2] ?? '').trim(),
  };
}

/**
 * Parses a single `- id: ...` service item inside an `- insert:` block.
 */
function parseInsertServiceItem(lines, dashLineIdx, contentEndIdx, childIndent, filePath) {
  const item = {
    id: null,
    name: null,
    topKeys: [],
    config: {},
    configKeys: [],
    hasCustomNested: false,
  };

  let propIndent = null;
  let configPropIndent = null;
  let inConfig = false;
  let inArgsList = false;
  let argsKeyIndent = null;
  let argsDashIndent = null;
  let skipBlockScalarMinIndent = null;

  const recordTopProp = (key, val) => {
    if (!item.topKeys.includes(key)) item.topKeys.push(key);
    if (key === 'id') item.id = val === null ? null : String(val);
    else if (key === 'name') item.name = val === null ? null : String(val);
    else item[key] = val;
  };

  for (let idx = dashLineIdx; idx <= contentEndIdx; idx++) {
    const rawLine = lines[idx];
    const lineNo = idx + 1;

    if (skipBlockScalarMinIndent !== null) {
      if (rawLine.trim() === '') continue;
      const ind = countLeadingSpaces(rawLine);
      if (ind > skipBlockScalarMinIndent) {
        continue;
      }
      skipBlockScalarMinIndent = null;
    }

    const { code } = stripYamlCommentAndValidateQuotes(rawLine, lineNo, filePath);
    if (code.trim() === '') continue;

    let indent = countLeadingSpaces(code);
    let content = code.slice(indent);

    if (idx === dashLineIdx) {
      if (content === '-') {
        continue;
      }
      if (!content.startsWith('- ')) {
        throw new ConfigSafetyError(
          'INVALID_YAML',
          `Refusing to modify ${filePath}: expected sequence item "- " on line ${lineNo}.`
        );
      }
      const afterDashOffset = content.slice(1).search(/\S/);
      propIndent = childIndent + 1 + afterDashOffset;
      indent = propIndent;
      content = content.slice(1 + afterDashOffset);
    } else {
      if (indent <= childIndent) {
        throw new ConfigSafetyError(
          'INVALID_YAML',
          `Refusing to modify ${filePath}: invalid indentation inside sequence item on line ${lineNo}.`
        );
      }
      if (propIndent === null) {
        propIndent = indent;
      }
    }

    // Check if we exited `args:` list
    if (inArgsList) {
      const stillInArgs =
        content.startsWith('- ') &&
        (argsDashIndent !== null ? indent === argsDashIndent : indent >= argsKeyIndent);
      if (stillInArgs) {
        if (argsDashIndent === null) argsDashIndent = indent;
        const scalarText = content.slice(2).trim();
        if (!scalarText) {
          throw new ConfigSafetyError(
            'INVALID_YAML',
            `Refusing to modify ${filePath}: unsupported nested block inside "args" on line ${lineNo}.`
          );
        }
        const parsedArg = parseYamlScalar(scalarText, lineNo, filePath, {
          allowBalancedFlowOnSibling: item.id !== CORDIS_MIC_SERVICE_ID,
        });
        if (!Array.isArray(item.config.args)) item.config.args = [];
        item.config.args.push(String(parsedArg));
        continue;
      }
      if (indent > (argsDashIndent ?? argsKeyIndent)) {
        throw new ConfigSafetyError(
          'INVALID_YAML',
          `Refusing to modify ${filePath}: unexpected indentation under "args" on line ${lineNo}.`
        );
      }
      inArgsList = false;
      argsKeyIndent = null;
      argsDashIndent = null;
    }

    // Check if we exited `config:`
    if (inConfig && indent <= propIndent) {
      inConfig = false;
      configPropIndent = null;
    }

    if (!inConfig) {
      if (indent < propIndent) {
        throw new ConfigSafetyError(
          'INVALID_YAML',
          `Refusing to modify ${filePath}: misaligned mapping key on line ${lineNo}.`
        );
      }
      if (indent > propIndent) {
        // Nested property under a non-config top-level key
        item.hasCustomNested = true;
        if (!content.startsWith('- ')) {
          const { rawRest } = splitKeyValue(content, lineNo, filePath);
          if (isBlockScalarHeader(rawRest)) {
            skipBlockScalarMinIndent = indent;
          } else if (rawRest) {
            parseYamlScalar(rawRest, lineNo, filePath, { allowBalancedFlowOnSibling: true });
          }
        }
        continue;
      }

      const { key, rawRest } = splitKeyValue(content, lineNo, filePath);
      if (key === 'config') {
        if (!item.topKeys.includes('config')) item.topKeys.push('config');
        if (rawRest === '') {
          inConfig = true;
          continue;
        }
        const parsedInline = parseYamlScalar(rawRest, lineNo, filePath, {
          allowBalancedFlowOnSibling: item.id !== CORDIS_MIC_SERVICE_ID,
        });
        item.config = parsedInline && typeof parsedInline === 'object' ? parsedInline : {};
        continue;
      }

      if (isBlockScalarHeader(rawRest)) {
        recordTopProp(key, '<block-scalar>');
        skipBlockScalarMinIndent = indent;
        continue;
      }

      const val =
        rawRest === ''
          ? null
          : parseYamlScalar(rawRest, lineNo, filePath, {
              allowBalancedFlowOnSibling: item.id !== CORDIS_MIC_SERVICE_ID && key !== 'id',
            });
      recordTopProp(key, val);
      continue;
    }

    // Inside `config:` block
    if (configPropIndent === null) {
      if (indent <= propIndent) {
        throw new ConfigSafetyError(
          'INVALID_YAML',
          `Refusing to modify ${filePath}: expected indented keys under "config:" on line ${lineNo}.`
        );
      }
      configPropIndent = indent;
    }

    if (indent < configPropIndent) {
      throw new ConfigSafetyError(
        'INVALID_YAML',
        `Refusing to modify ${filePath}: misaligned indentation under "config:" on line ${lineNo}.`
      );
    }

    if (indent > configPropIndent) {
      // Nested child under a non-args config property (e.g. `env:` on a user service)
      item.hasCustomNested = true;
      if (content.startsWith('- ')) {
        const rest = content.slice(2).trim();
        if (rest) {
          parseYamlScalar(rest, lineNo, filePath, { allowBalancedFlowOnSibling: true });
        }
      } else {
        const { rawRest } = splitKeyValue(content, lineNo, filePath);
        if (isBlockScalarHeader(rawRest)) {
          skipBlockScalarMinIndent = indent;
        } else if (rawRest) {
          parseYamlScalar(rawRest, lineNo, filePath, { allowBalancedFlowOnSibling: true });
        }
      }
      continue;
    }

    const { key: cfgKey, rawRest: cfgRest } = splitKeyValue(content, lineNo, filePath);
    if (!item.configKeys.includes(cfgKey)) item.configKeys.push(cfgKey);

    if (cfgKey === 'args') {
      if (cfgRest === '') {
        inArgsList = true;
        argsKeyIndent = indent;
        argsDashIndent = null;
        item.config.args = [];
        continue;
      }
      const inlineArgs = parseYamlScalar(cfgRest, lineNo, filePath, {
        allowBalancedFlowOnSibling: item.id !== CORDIS_MIC_SERVICE_ID,
      });
      if (Array.isArray(inlineArgs)) {
        item.config.args = inlineArgs;
      } else {
        item.config.args = inlineArgs;
      }
      continue;
    }

    if (isBlockScalarHeader(cfgRest)) {
      item.config[cfgKey] = '<block-scalar>';
      skipBlockScalarMinIndent = indent;
      continue;
    }

    item.config[cfgKey] =
      cfgRest === ''
        ? null
        : parseYamlScalar(cfgRest, lineNo, filePath, {
            allowBalancedFlowOnSibling: item.id !== CORDIS_MIC_SERVICE_ID,
          });
  }

  return item;
}

/**
 * Validates lines of a non-`insert` top-level Cordis directive (`- update:`, `- remove:`, etc.)
 * and detects whether `id: mcp-make-it-clear` appears outside `- insert:`.
 */
function validateNonInsertBlock(lines, startLine, contentEndLine, filePath) {
  let hasMicId = false;
  let skipBlockScalarMinIndent = null;

  for (let idx = startLine + 1; idx <= contentEndLine; idx++) {
    const rawLine = lines[idx];
    const lineNo = idx + 1;

    if (skipBlockScalarMinIndent !== null) {
      if (rawLine.trim() === '') continue;
      if (countLeadingSpaces(rawLine) > skipBlockScalarMinIndent) continue;
      skipBlockScalarMinIndent = null;
    }

    const { code } = stripYamlCommentAndValidateQuotes(rawLine, lineNo, filePath);
    if (code.trim() === '') continue;

    const indent = countLeadingSpaces(code);
    if (indent < 2) {
      throw new ConfigSafetyError(
        'INVALID_YAML',
        `Refusing to modify ${filePath}: invalid indentation (${indent}) on line ${lineNo}.`
      );
    }

    let content = code.slice(indent);
    if (content === '-') continue;
    if (content.startsWith('- ')) {
      content = content.slice(2).trim();
      if (!content) continue;
      if (!content.includes(':')) {
        parseYamlScalar(content, lineNo, filePath, { allowBalancedFlowOnSibling: true });
        continue;
      }
    }

    const { key, rawRest } = splitKeyValue(content, lineNo, filePath);
    if (isBlockScalarHeader(rawRest)) {
      skipBlockScalarMinIndent = indent;
      continue;
    }
    if (rawRest) {
      const val = parseYamlScalar(rawRest, lineNo, filePath, { allowBalancedFlowOnSibling: true });
      if (key === 'id' && String(val) === CORDIS_MIC_SERVICE_ID) {
        hasMicId = true;
      }
    }
  }

  return { hasMicId };
}

/**
 * Structurally parses a DeepSeek Harness `cordis.patch.yml` document.
 */
export function parseCordisPatchYaml(rawContent, filePath = '<cordis.patch.yml>') {
  const withoutBom = String(rawContent ?? '').replace(/^\uFEFF/, '');
  const eol = withoutBom.includes('\r\n') ? '\r\n' : '\n';
  const normalized = withoutBom.replace(/\r\n/g, '\n');

  if (normalized.trim() === '') {
    return {
      eol,
      lines: [],
      blocks: [],
      nonInsertMicIdFound: false,
    };
  }

  const lines = normalized.endsWith('\n')
    ? normalized.slice(0, -1).split('\n')
    : normalized.split('\n');

  const topStarts = [];
  let seenDocStart = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const lineNo = i + 1;

    if (/^[ \t]*\t/.test(raw)) {
      throw new ConfigSafetyError(
        'INVALID_YAML',
        `Refusing to modify ${filePath}: tab indentation detected on line ${lineNo}.`
      );
    }

    const { code } = stripYamlCommentAndValidateQuotes(raw, lineNo, filePath);
    const trimmed = code.trim();
    if (trimmed === '') continue;

    const indent = countLeadingSpaces(code);
    if (indent === 0) {
      if (trimmed === '...') {
        throw new ConfigSafetyError(
          'UNSUPPORTED_YAML',
          `Refusing to modify ${filePath}: multi-document YAML stream ("...") on line ${lineNo} is not supported.`
        );
      }
      if (trimmed === '---') {
        if (seenDocStart || topStarts.length > 0) {
          throw new ConfigSafetyError(
            'UNSUPPORTED_YAML',
            `Refusing to modify ${filePath}: multiple YAML documents ("---") on line ${lineNo} are not supported.`
          );
        }
        seenDocStart = true;
        continue;
      }

      const topMatch = /^-\s+([a-zA-Z0-9_-]+)\s*:(.*)$/.exec(code);
      if (!topMatch) {
        throw new ConfigSafetyError(
          'UNEXPECTED_YAML_ROOT',
          `Refusing to modify ${filePath}: expected top-level Cordis patch directive (e.g. "- insert:") on line ${lineNo}, found "${trimmed.slice(0, 40)}".`
        );
      }

      const op = topMatch[1];
      const inlineRest = topMatch[2].trim();
      if (inlineRest !== '') {
        throw new ConfigSafetyError(
          'UNSUPPORTED_YAML',
          `Refusing to modify ${filePath}: inline/flow value after "- ${op}:" on line ${lineNo} is not supported.`
        );
      }

      topStarts.push({ op, startLine: i });
    } else if (topStarts.length === 0) {
      throw new ConfigSafetyError(
        'INVALID_YAML',
        `Refusing to modify ${filePath}: unexpected indented content before first top-level sequence item on line ${lineNo}.`
      );
    } else if (indent < 2) {
      throw new ConfigSafetyError(
        'INVALID_YAML',
        `Refusing to modify ${filePath}: invalid 1-space indentation on line ${lineNo}.`
      );
    }
  }

  const blocks = [];
  let nonInsertMicIdFound = false;

  for (let b = 0; b < topStarts.length; b++) {
    const { op, startLine } = topStarts[b];
    const nextStart = b + 1 < topStarts.length ? topStarts[b + 1].startLine : lines.length;

    let micHeaderStartLine = startLine;
    while (
      micHeaderStartLine > 0 &&
      (b === 0 || micHeaderStartLine - 1 > blocks[b - 1].contentEndLine) &&
      MIC_HEADER_COMMENT_RE.test(lines[micHeaderStartLine - 1])
    ) {
      micHeaderStartLine -= 1;
    }

    let contentEndLine = startLine;
    for (let k = nextStart - 1; k > startLine; k--) {
      const { code } = stripYamlCommentAndValidateQuotes(lines[k], k + 1, filePath);
      if (code.trim() !== '') {
        contentEndLine = k;
        break;
      }
    }

    if (contentEndLine === startLine) {
      throw new ConfigSafetyError(
        'INVALID_YAML',
        `Refusing to modify ${filePath}: empty "- ${op}:" block on line ${startLine + 1}.`
      );
    }

    if (op !== 'insert') {
      const info = validateNonInsertBlock(lines, startLine, contentEndLine, filePath);
      if (info.hasMicId) nonInsertMicIdFound = true;
      blocks.push({
        op,
        micHeaderStartLine,
        startLine,
        contentEndLine,
        childIndent: null,
        items: [],
      });
      continue;
    }

    // Parse child sequence items inside `- insert:`
    let childIndent = null;
    const itemDashLines = [];

    for (let k = startLine + 1; k <= contentEndLine; k++) {
      const { code } = stripYamlCommentAndValidateQuotes(lines[k], k + 1, filePath);
      if (code.trim() === '') continue;

      const ind = countLeadingSpaces(code);
      const content = code.slice(ind);

      if (childIndent === null) {
        if (ind < 2 || !(content === '-' || content.startsWith('- '))) {
          throw new ConfigSafetyError(
            'INVALID_YAML',
            `Refusing to modify ${filePath}: expected indented sequence item "- ..." under "- insert:" on line ${k + 1}.`
          );
        }
        childIndent = ind;
        itemDashLines.push(k);
        continue;
      }

      if (ind < childIndent) {
        throw new ConfigSafetyError(
          'INVALID_YAML',
          `Refusing to modify ${filePath}: invalid indentation (${ind} < ${childIndent}) inside "- insert:" on line ${k + 1}.`
        );
      }

      if (ind === childIndent) {
        if (!(content === '-' || content.startsWith('- '))) {
          throw new ConfigSafetyError(
            'INVALID_YAML',
            `Refusing to modify ${filePath}: misaligned property at sequence indent ${childIndent} on line ${k + 1}.`
          );
        }
        itemDashLines.push(k);
      }
    }

    const items = [];
    for (let idx = 0; idx < itemDashLines.length; idx++) {
      const dashLine = itemDashLines[idx];
      const upperExclusive =
        idx + 1 < itemDashLines.length ? itemDashLines[idx + 1] : contentEndLine + 1;

      let itemStartLine = dashLine;
      const prevBound = idx > 0 ? items[idx - 1].endLine : startLine;
      while (
        itemStartLine - 1 > prevBound &&
        MIC_HEADER_COMMENT_RE.test(lines[itemStartLine - 1])
      ) {
        itemStartLine -= 1;
      }

      let itemEndLine = dashLine;
      for (let k = upperExclusive - 1; k > dashLine; k--) {
        const { code } = stripYamlCommentAndValidateQuotes(lines[k], k + 1, filePath);
        if (code.trim() !== '') {
          itemEndLine = k;
          break;
        }
      }

      const parsed = parseInsertServiceItem(lines, dashLine, itemEndLine, childIndent, filePath);
      items.push({
        dashLine,
        startLine: itemStartLine,
        endLine: itemEndLine,
        childIndent,
        parsed,
      });
    }

    blocks.push({
      op,
      micHeaderStartLine,
      startLine,
      contentEndLine,
      childIndent,
      items,
    });
  }

  return {
    eol,
    lines,
    blocks,
    nonInsertMicIdFound,
  };
}

export function buildDesiredCordisEntry({
  command,
  serverPath,
  dataDir,
  waitOnFallback = true,
  toolCallTimeoutMs = 300000,
}) {
  const args = [serverPath, '--data-dir', dataDir];
  if (waitOnFallback) {
    args.push('--wait-on-fallback');
  }
  return {
    id: CORDIS_MIC_SERVICE_ID,
    name: CORDIS_DSH_MCP_PLUGIN,
    config: {
      serverName: 'mic',
      transport: 'stdio',
      command,
      args,
      toolCallTimeoutMs,
    },
  };
}

export function fingerprintCordisEntry(entry) {
  const cfg = entry?.config ?? {};
  const canonical = JSON.stringify({
    id: entry?.id ?? null,
    name: entry?.name ?? null,
    config: {
      serverName: cfg.serverName ?? null,
      transport: cfg.transport ?? null,
      command: cfg.command ?? null,
      args: Array.isArray(cfg.args) ? cfg.args : [],
      toolCallTimeoutMs: cfg.toolCallTimeoutMs ?? null,
    },
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 24);
}

/**
 * Verifies whether a parsed Cordis `- insert:` item was created/managed by Make It Clear.
 */
export function isMicOwnedCordisItem(parsedItem, manifestConfigRecord = null) {
  if (!parsedItem || typeof parsedItem !== 'object') return false;

  const currentFp = fingerprintCordisEntry(parsedItem);
  if (manifestConfigRecord && manifestConfigRecord.fingerprint === currentFp) {
    return true;
  }

  if (parsedItem.hasCustomNested) return false;
  if (parsedItem.id !== CORDIS_MIC_SERVICE_ID) return false;
  if (parsedItem.name !== CORDIS_DSH_MCP_PLUGIN) return false;

  const allowedTopKeys = new Set(['id', 'name', 'config', 'enabled']);
  for (const key of parsedItem.topKeys || []) {
    if (!allowedTopKeys.has(key)) return false;
  }

  const cfg = parsedItem.config;
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false;

  const allowedCfgKeys = new Set([
    'serverName',
    'transport',
    'command',
    'args',
    'toolCallTimeoutMs',
  ]);
  for (const key of parsedItem.configKeys || Object.keys(cfg)) {
    if (!allowedCfgKeys.has(key)) return false;
  }

  if (cfg.transport !== undefined && cfg.transport !== 'stdio') return false;
  if (cfg.serverName !== undefined && cfg.serverName !== 'mic' && cfg.serverName !== 'make-it-clear') {
    return false;
  }
  if (typeof cfg.command !== 'string' || !Array.isArray(cfg.args)) return false;

  return cfg.args.some(
    (arg) =>
      typeof arg === 'string' &&
      (/[\\/]MakeItClear[\\/]runtime[\\/]dist[\\/]server\.mjs$/i.test(arg) ||
        /[\\/]make-it-clear[\\/]dist[\\/]server\.mjs$/i.test(arg) ||
        (cfg.serverName === 'mic' && /[\\/]runtime[\\/]dist[\\/]server\.mjs$/i.test(arg)))
  );
}

/**
 * Renders a Cordis service item at a specific child sequence indentation (default 4 spaces).
 */
export function renderCordisItemLines(entry, childIndent = 4) {
  const pad = ' '.repeat(childIndent);
  const propPad = ' '.repeat(childIndent + 2);
  const cfgPad = ' '.repeat(childIndent + 4);
  const argPad = ' '.repeat(childIndent + 6);

  const lines = [
    `${pad}- id: ${entry.id}`,
    `${propPad}name: ${yamlSingleQuote(entry.name)}`,
    `${propPad}config:`,
    `${cfgPad}serverName: ${entry.config.serverName}`,
    `${cfgPad}transport: ${entry.config.transport}`,
    `${cfgPad}command: ${yamlSingleQuote(entry.config.command)}`,
    `${cfgPad}args:`,
    ...entry.config.args.map((a) => `${argPad}- ${yamlSingleQuote(a)}`),
  ];

  if (entry.config.toolCallTimeoutMs !== undefined && entry.config.toolCallTimeoutMs !== null) {
    lines.push(`${cfgPad}toolCallTimeoutMs: ${entry.config.toolCallTimeoutMs}`);
  }

  return lines;
}

export function renderCordisStandaloneBlock(entry, options = {}) {
  const versionLabel = options.versionLabel || 'v0.6.0-beta.2';
  const eol = options.eol || '\n';
  const lines = [
    `# Make It Clear (MIC) ${versionLabel} — DeepSeek Harness MCP Server`,
    '- insert:',
    ...renderCordisItemLines(entry, 4),
  ];
  return `${lines.join(eol)}${eol}`;
}

function spliceDeleteRange(workingLines, startIdx, endIdx) {
  let removeStart = startIdx;
  let removeEnd = endIdx;

  // Collapse at most one redundant blank line created by deletion
  const prevBlank = removeStart > 0 && workingLines[removeStart - 1].trim() === '';
  const nextBlank =
    removeEnd + 1 < workingLines.length && workingLines[removeEnd + 1].trim() === '';

  if (prevBlank && nextBlank) {
    removeEnd += 1;
  } else if (removeStart === 0 && nextBlank) {
    removeEnd += 1;
  } else if (removeEnd === workingLines.length - 1 && prevBlank) {
    removeStart -= 1;
  }

  workingLines.splice(removeStart, removeEnd - removeStart + 1);
}

function serializeLines(workingLines, eol) {
  let end = workingLines.length;
  while (end > 0 && workingLines[end - 1].trim() === '') {
    end -= 1;
  }
  if (end === 0) return '';
  return `${workingLines.slice(0, end).join(eol)}${eol}`;
}

/**
 * Inspects a `cordis.patch.yml` file for MIC service matches and duplicate registrations.
 */
export function inspectCordisPatchYaml(rawContent, filePath = '<cordis.patch.yml>') {
  const ast = parseCordisPatchYaml(rawContent, filePath);
  const idMatches = [];
  const micLikeItems = [];

  for (let bIdx = 0; bIdx < ast.blocks.length; bIdx++) {
    const block = ast.blocks[bIdx];
    if (block.op !== 'insert') continue;
    for (let iIdx = 0; iIdx < block.items.length; iIdx++) {
      const item = block.items[iIdx];
      if (item.parsed.id === CORDIS_MIC_SERVICE_ID) {
        idMatches.push({ blockIndex: bIdx, itemIndex: iIdx, block, item });
      }
      const args = Array.isArray(item.parsed.config?.args) ? item.parsed.config.args : [];
      const pointsToMic =
        item.parsed.config?.serverName === 'mic' ||
        args.some((a) => typeof a === 'string' && /[\\/]dist[\\/]server\.mjs$/i.test(a));
      if (pointsToMic || item.parsed.id === CORDIS_MIC_SERVICE_ID) {
        micLikeItems.push({ blockIndex: bIdx, itemIndex: iIdx, block, item });
      }
    }
  }

  return { ast, idMatches, micLikeItems };
}

/**
 * Plans a safe, non-destructive upsert of Make It Clear into DeepSeek `cordis.patch.yml`.
 */
export function planCordisYamlUpsert({
  rawExisting,
  fileExists,
  filePath = '<cordis.patch.yml>',
  desiredEntry,
  manifestConfigRecord = null,
  allowUpgrade = false,
  versionLabel = 'v0.6.0-beta.2',
}) {
  const targetId = desiredEntry.id || CORDIS_MIC_SERVICE_ID;
  const desiredFp = fingerprintCordisEntry(desiredEntry);
  const existingText = fileExists ? String(rawExisting ?? '') : '';
  const { ast } = inspectCordisPatchYaml(existingText, filePath);

  if (ast.nonInsertMicIdFound) {
    throw new ConfigSafetyError(
      'FOREIGN_SAME_NAME_SERVICE',
      `Refusing to modify ${filePath}: "${targetId}" appears inside a non-insert directive and was not created by Make It Clear.`
    );
  }

  const matches = [];
  for (let bIdx = 0; bIdx < ast.blocks.length; bIdx++) {
    const block = ast.blocks[bIdx];
    if (block.op !== 'insert') continue;
    for (let iIdx = 0; iIdx < block.items.length; iIdx++) {
      const item = block.items[iIdx];
      if (item.parsed.id === targetId) {
        matches.push({ blockIndex: bIdx, itemIndex: iIdx, block, item });
      }
    }
  }

  if (matches.length > 0) {
    for (const m of matches) {
      if (!isMicOwnedCordisItem(m.item.parsed, manifestConfigRecord)) {
        throw new ConfigSafetyError(
          'FOREIGN_SAME_NAME_SERVICE',
          `Refusing to overwrite "${targetId}" in ${filePath}: an existing service with the same ID is present and was NOT recognized as managed by Make It Clear.`
        );
      }
    }

    if (matches.length === 1 && fingerprintCordisEntry(matches[0].item.parsed) === desiredFp) {
      return {
        action: 'unchanged',
        serialized: existingText,
        fingerprint: desiredFp,
      };
    }

    if (!allowUpgrade) {
      throw new ConfigSafetyError(
        'UPGRADE_REQUIRED',
        matches.length > 1
          ? `Multiple Make It Clear entries exist in ${filePath}. Re-run with "--upgrade" to consolidate and update safely.`
          : `An older or differently configured Make It Clear entry already exists in ${filePath}. Re-run with "--upgrade" to update it to the stable runtime path.`
      );
    }

    const workingLines = [...ast.lines];

    // If duplicate MIC entries existed, remove extra duplicates from bottom to top first
    const extrasByBlock = new Map();
    for (let k = 1; k < matches.length; k++) {
      const m = matches[k];
      if (!extrasByBlock.has(m.blockIndex)) extrasByBlock.set(m.blockIndex, []);
      extrasByBlock.get(m.blockIndex).push(m.item);
    }

    const extraBlockIndices = [...extrasByBlock.keys()].sort((a, b) => b - a);
    for (const bIdx of extraBlockIndices) {
      const block = ast.blocks[bIdx];
      const itemsToRemove = extrasByBlock.get(bIdx).sort((a, b) => b.startLine - a.startLine);
      const primaryInThisBlock = matches[0].blockIndex === bIdx ? 1 : 0;
      const remainingCount = block.items.length - itemsToRemove.length;

      if (remainingCount === 0 && primaryInThisBlock === 0) {
        spliceDeleteRange(workingLines, block.micHeaderStartLine, block.contentEndLine);
      } else {
        for (const it of itemsToRemove) {
          spliceDeleteRange(workingLines, it.startLine, it.endLine);
        }
      }
    }

    // Update the primary match in-place using its enclosing `- insert:` block's exact childIndent
    const primary = matches[0];
    const replacementLines = renderCordisItemLines(desiredEntry, primary.item.childIndent);
    workingLines.splice(
      primary.item.dashLine,
      primary.item.endLine - primary.item.dashLine + 1,
      ...replacementLines
    );

    const serialized = serializeLines(workingLines, ast.eol);
    // Post-condition structural validation before any disk write
    parseCordisPatchYaml(serialized, filePath);

    return {
      action: 'updated',
      serialized,
      fingerprint: desiredFp,
    };
  }

  // Fresh append as a clean standalone `- insert:` block
  const blockText = renderCordisStandaloneBlock(desiredEntry, {
    versionLabel,
    eol: ast.eol,
  });

  let serialized;
  if (ast.lines.length === 0) {
    serialized = blockText;
  } else {
    const base = serializeLines([...ast.lines], ast.eol);
    serialized = base ? `${base}${ast.eol}${blockText}` : blockText;
  }

  // Post-condition structural validation before any disk write
  parseCordisPatchYaml(serialized, filePath);

  return {
    action: 'created',
    serialized,
    fingerprint: desiredFp,
  };
}

/**
 * Plans a non-destructive removal of ONLY Make It Clear's `id: mcp-make-it-clear` item.
 * - If sibling services exist in the same `- insert:` block, ONLY the MIC item lines are removed.
 * - Only when a `- insert:` block contains exclusively MIC item(s) is the `- insert:` block removed.
 */
export function planCordisYamlRemove({
  rawExisting,
  filePath = '<cordis.patch.yml>',
  serviceId = CORDIS_MIC_SERVICE_ID,
  manifestConfigRecord = null,
}) {
  const existingText = String(rawExisting ?? '');
  const { ast } = inspectCordisPatchYaml(existingText, filePath);

  if (ast.nonInsertMicIdFound && serviceId === CORDIS_MIC_SERVICE_ID) {
    throw new ConfigSafetyError(
      'FOREIGN_SAME_NAME_SERVICE',
      `Refusing to remove "${serviceId}" from ${filePath}: found inside a non-insert block not created by Make It Clear.`
    );
  }

  const matchesByBlock = new Map();
  for (let bIdx = 0; bIdx < ast.blocks.length; bIdx++) {
    const block = ast.blocks[bIdx];
    if (block.op !== 'insert') continue;
    for (const item of block.items) {
      if (item.parsed.id === serviceId) {
        if (!isMicOwnedCordisItem(item.parsed, manifestConfigRecord)) {
          throw new ConfigSafetyError(
            'FOREIGN_SAME_NAME_SERVICE',
            `Refusing to remove "${serviceId}" from ${filePath}: entry was not created by Make It Clear.`
          );
        }
        if (!matchesByBlock.has(bIdx)) matchesByBlock.set(bIdx, []);
        matchesByBlock.get(bIdx).push(item);
      }
    }
  }

  if (matchesByBlock.size === 0) {
    return {
      action: 'not_found',
      serialized: existingText,
    };
  }

  const workingLines = [...ast.lines];
  const blockIndicesDesc = [...matchesByBlock.keys()].sort((a, b) => b - a);

  for (const bIdx of blockIndicesDesc) {
    const block = ast.blocks[bIdx];
    const itemsToRemove = matchesByBlock.get(bIdx).sort((a, b) => b.startLine - a.startLine);

    if (itemsToRemove.length === block.items.length) {
      // Sole item(s) in this `- insert:` block -> remove the entire `- insert:` block + MIC header comment
      spliceDeleteRange(workingLines, block.micHeaderStartLine, block.contentEndLine);
    } else {
      // Sibling user services exist in the same `- insert:` block -> remove ONLY MIC's item range
      for (const item of itemsToRemove) {
        spliceDeleteRange(workingLines, item.startLine, item.endLine);
      }
    }
  }

  const serialized = serializeLines(workingLines, ast.eol);
  if (serialized.trim() !== '') {
    parseCordisPatchYaml(serialized, filePath);
  }

  return {
    action: 'removed',
    serialized,
  };
}
