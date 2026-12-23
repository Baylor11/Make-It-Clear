/**
 * Lightweight zero-dependency XML parser tailored for OOXML (.pptx) documents.
 * Works identically in browsers and Node (Vitest) without DOMParser or external dependencies.
 */

export interface XmlNode {
  tag: string;
  localName: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeXmlEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const cp = parseInt(code.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    if (code.startsWith('#')) {
      const cp = parseInt(code.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    return ENTITY_MAP[code] ?? match;
  });
}

function getLocalName(tag: string): string {
  const colonIdx = tag.indexOf(':');
  return colonIdx >= 0 ? tag.slice(colonIdx + 1) : tag;
}

export function parseXml(source: string): XmlNode | null {
  const input = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const len = input.length;
  let pos = 0;

  const root: XmlNode = {
    tag: '#document',
    localName: '#document',
    attrs: {},
    children: [],
    text: '',
  };
  const stack: XmlNode[] = [root];

  while (pos < len) {
    const lt = input.indexOf('<', pos);
    if (lt < 0) {
      if (pos < len && stack.length > 1) {
        stack[stack.length - 1].text += decodeXmlEntities(input.slice(pos));
      }
      break;
    }

    if (lt > pos && stack.length > 1) {
      stack[stack.length - 1].text += decodeXmlEntities(input.slice(pos, lt));
    }

    // Comment <!-- ... -->
    if (input.startsWith('<!--', lt)) {
      const end = input.indexOf('-->', lt + 4);
      pos = end < 0 ? len : end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (input.startsWith('<![CDATA[', lt)) {
      const end = input.indexOf(']]>', lt + 9);
      const cdata = end < 0 ? input.slice(lt + 9) : input.slice(lt + 9, end);
      if (stack.length > 1) {
        stack[stack.length - 1].text += cdata;
      }
      pos = end < 0 ? len : end + 3;
      continue;
    }

    // Processing instruction <? ... ?>
    if (input.startsWith('<?', lt)) {
      const end = input.indexOf('?>', lt + 2);
      pos = end < 0 ? len : end + 2;
      continue;
    }

    // DOCTYPE / declaration <! ... >
    if (input.startsWith('<!', lt)) {
      const end = input.indexOf('>', lt + 2);
      pos = end < 0 ? len : end + 1;
      continue;
    }

    // Closing tag </...>
    if (input.startsWith('</', lt)) {
      const end = input.indexOf('>', lt + 2);
      if (end < 0) break;
      const closeTag = input.slice(lt + 2, end).trim();
      // Pop until matching tag (defensive against malformed XML)
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeTag || stack[i].localName === getLocalName(closeTag)) {
          stack.length = i;
          break;
        }
      }
      pos = end + 1;
      continue;
    }

    // Opening or self-closing tag <tagName attr="val" ... /?>
    let i = lt + 1;
    while (i < len && !/[\s/>]/.test(input[i])) i++;
    const tag = input.slice(lt + 1, i);
    if (!tag) {
      pos = lt + 1;
      continue;
    }

    const attrs: Record<string, string> = {};
    let selfClosing = false;

    while (i < len) {
      while (i < len && /\s/.test(input[i])) i++;
      if (i >= len) break;
      if (input[i] === '>') {
        i++;
        break;
      }
      if (input[i] === '/' && input[i + 1] === '>') {
        selfClosing = true;
        i += 2;
        break;
      }

      // Attribute name
      const attrStart = i;
      while (i < len && !/[\s=/>]/.test(input[i])) i++;
      const attrName = input.slice(attrStart, i);
      while (i < len && /\s/.test(input[i])) i++;

      let attrVal = '';
      if (input[i] === '=') {
        i++;
        while (i < len && /\s/.test(input[i])) i++;
        const quote = input[i];
        if (quote === '"' || quote === "'") {
          i++;
          const valStart = i;
          const valEnd = input.indexOf(quote, valStart);
          if (valEnd < 0) {
            attrVal = decodeXmlEntities(input.slice(valStart));
            i = len;
          } else {
            attrVal = decodeXmlEntities(input.slice(valStart, valEnd));
            i = valEnd + 1;
          }
        } else {
          const valStart = i;
          while (i < len && !/[\s/>]/.test(input[i])) i++;
          attrVal = decodeXmlEntities(input.slice(valStart, i));
        }
      }

      if (attrName) {
        attrs[attrName] = attrVal;
      }
    }

    const node: XmlNode = {
      tag,
      localName: getLocalName(tag),
      attrs,
      children: [],
      text: '',
    };

    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
    pos = i;
  }

  return root.children[0] ?? null;
}

export function findChild(node: XmlNode | null | undefined, localName: string): XmlNode | undefined {
  if (!node) return undefined;
  return node.children.find((c) => c.localName === localName);
}

export function findChildren(node: XmlNode | null | undefined, localName: string): XmlNode[] {
  if (!node) return [];
  return node.children.filter((c) => c.localName === localName);
}

export function findAll(node: XmlNode | null | undefined, localName: string, out: XmlNode[] = []): XmlNode[] {
  if (!node) return out;
  for (const child of node.children) {
    if (child.localName === localName) {
      out.push(child);
    }
    findAll(child, localName, out);
  }
  return out;
}

export function getAttr(node: XmlNode | null | undefined, name: string): string | undefined {
  if (!node) return undefined;
  if (name in node.attrs) return node.attrs[name];
  // Match suffix `:name` for namespaced attributes (e.g. `r:id`, `r:embed`)
  const suffix = `:${name}`;
  for (const key of Object.keys(node.attrs)) {
    if (key.endsWith(suffix)) {
      return node.attrs[key];
    }
  }
  return undefined;
}

export function collectText(node: XmlNode | null | undefined): string {
  if (!node) return '';
  let result = node.text;
  for (const child of node.children) {
    result += collectText(child);
  }
  return result;
}
