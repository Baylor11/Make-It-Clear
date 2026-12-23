import { resolveOoxmlColor } from './colorUtils';
import { normalizeArchivePath, parseTransform } from './pptxParser';
import { tracePresetGeometry } from './presetGeometries';
import {
  PptxParseError,
  type PptxDeck,
  type PptxPlaceholderInfo,
  type PptxRenderOptions,
  type PptxRenderResult,
  type PptxSlideDescriptor,
  type PptxTheme,
  type PptxTransform,
} from './types';
import {
  collectText,
  findAll,
  findChild,
  findChildren,
  getAttr,
  parseXml,
  type XmlNode,
} from './xmlParser';

const EMU_PER_PX = 9525;
const CJK_FALLBACK_FONTS =
  '"PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", "Hiragino Sans GB", "Heiti SC", sans-serif';

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

type DecodedImage = HTMLImageElement | ImageBitmap;

function getImageDimensions(img: DecodedImage): { w: number; h: number } {
  if ('naturalWidth' in img) {
    return { w: img.naturalWidth || img.width, h: img.naturalHeight || img.height };
  }
  return { w: img.width, h: img.height };
}

async function decodeMediaBytes(
  bytes: Uint8Array,
  archivePath: string
): Promise<DecodedImage | null> {
  const ext = archivePath.split('.').pop()?.toLowerCase() ?? '';
  const mime = IMAGE_MIME_BY_EXT[ext];
  if (!mime) return null;

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });

  if (typeof createImageBitmap === 'function' && ext !== 'svg') {
    try {
      return await createImageBitmap(blob);
    } catch {
      // Fallback to HTMLImageElement
    }
  }

  if (typeof Image === 'undefined' || typeof URL === 'undefined') {
    return null;
  }

  return new Promise<HTMLImageElement | null>((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

interface RenderContext {
  deck: PptxDeck;
  ctx: CanvasRenderingContext2D;
  theme: PptxTheme;
  colorMap?: Record<string, string>;
  imageCache: Map<string, DecodedImage | null>;
  signal?: AbortSignal;
}

async function getDecodedMedia(
  rc: RenderContext,
  archivePath: string
): Promise<DecodedImage | null> {
  if (rc.imageCache.has(archivePath)) {
    return rc.imageCache.get(archivePath) ?? null;
  }
  let bytes = rc.deck.entries.get(archivePath);
  if (!bytes) {
    const lower = archivePath.toLowerCase();
    for (const [k, v] of rc.deck.entries.entries()) {
      if (k.toLowerCase() === lower) {
        bytes = v;
        break;
      }
    }
  }
  if (!bytes) {
    rc.imageCache.set(archivePath, null);
    return null;
  }
  const decoded = await decodeMediaBytes(bytes, archivePath);
  rc.imageCache.set(archivePath, decoded);
  return decoded;
}

function buildFontFamily(
  latin: string | undefined,
  ea: string | undefined,
  theme: PptxTheme
): string {
  const parts: string[] = [];
  const pushFont = (f: string | undefined) => {
    if (!f) return;
    if (f === '+mj-lt') {
      parts.push(`"${theme.majorFontLatin}"`);
      return;
    }
    if (f === '+mn-lt') {
      parts.push(`"${theme.minorFontLatin}"`);
      return;
    }
    if (f === '+mj-ea') {
      parts.push(`"${theme.majorFontEa}"`);
      return;
    }
    if (f === '+mn-ea') {
      parts.push(`"${theme.minorFontEa}"`);
      return;
    }
    if (!f.startsWith('+')) {
      parts.push(`"${f}"`);
    }
  };
  pushFont(latin);
  pushFont(ea);
  parts.push(`"${theme.minorFontLatin}"`, `"${theme.minorFontEa}"`, CJK_FALLBACK_FONTS);
  return parts.join(', ');
}

function createFillStyle(
  rc: RenderContext,
  fillParent: XmlNode | undefined,
  w: number,
  h: number,
  phClrOverride?: string
): string | CanvasGradient | null {
  if (!fillParent) return null;
  if (findChild(fillParent, 'noFill')) return null;

  const solid = findChild(fillParent, 'solidFill');
  if (solid) {
    return resolveOoxmlColor(solid, rc.theme, rc.colorMap, phClrOverride)?.css ?? null;
  }

  const grad = findChild(fillParent, 'gradFill');
  if (grad) {
    const gsLst = findChild(grad, 'gsLst');
    const stops = findChildren(gsLst, 'gs');
    if (stops.length === 0) return null;

    const lin = findChild(grad, 'lin');
    const path = findChild(grad, 'path');
    let gradient: CanvasGradient;

    if (path && getAttr(path, 'path') === 'circle') {
      const r = Math.max(w, h) * 0.7;
      gradient = rc.ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, r);
    } else {
      const angRaw = parseInt(getAttr(lin, 'ang') ?? '5400000', 10);
      const rad = ((Number.isFinite(angRaw) ? angRaw / 60000 : 90) * Math.PI) / 180;
      const cx = w / 2;
      const cy = h / 2;
      const half = Math.sqrt(w * w + h * h) / 2;
      const dx = Math.cos(rad) * half;
      const dy = Math.sin(rad) * half;
      gradient = rc.ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    }

    for (const gs of stops) {
      const posRaw = parseInt(getAttr(gs, 'pos') ?? '0', 10);
      const pos = Math.max(0, Math.min(1, Number.isFinite(posRaw) ? posRaw / 100000 : 0));
      const clr = resolveOoxmlColor(gs, rc.theme, rc.colorMap, phClrOverride)?.css ?? '#FFFFFF';
      gradient.addColorStop(pos, clr);
    }
    return gradient;
  }

  return null;
}

function applyTransform(ctx: CanvasRenderingContext2D, xfrm: PptxTransform): void {
  const cx = xfrm.x + xfrm.w / 2;
  const cy = xfrm.y + xfrm.h / 2;
  ctx.translate(cx, cy);
  if (xfrm.rotDeg) {
    ctx.rotate((xfrm.rotDeg * Math.PI) / 180);
  }
  if (xfrm.flipH || xfrm.flipV) {
    ctx.scale(xfrm.flipH ? -1 : 1, xfrm.flipV ? -1 : 1);
  }
  ctx.translate(-xfrm.w / 2, -xfrm.h / 2);
}

interface TextRunSpan {
  text: string;
  fontSizePx: number;
  fontFamily: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: string;
}

interface WrappedLine {
  spans: TextRunSpan[];
  width: number;
  maxFontPx: number;
}

function measureRunText(ctx: CanvasRenderingContext2D, run: TextRunSpan, txt: string): number {
  ctx.font = `${run.italic ? 'italic ' : ''}${run.bold ? '700 ' : '400 '}${run.fontSizePx}px ${run.fontFamily}`;
  return ctx.measureText(txt).width;
}

function wrapParagraphSpans(
  ctx: CanvasRenderingContext2D,
  runs: TextRunSpan[],
  maxWidth: number
): WrappedLine[] {
  const safeMaxW = Math.max(24, maxWidth);
  const lines: WrappedLine[] = [];
  let currentSpans: TextRunSpan[] = [];
  let currentWidth = 0;
  let currentMaxFont = 16;

  const pushLine = () => {
    lines.push({
      spans: currentSpans,
      width: currentWidth,
      maxFontPx: currentMaxFont,
    });
    currentSpans = [];
    currentWidth = 0;
    currentMaxFont = 16;
  };

  for (const run of runs) {
    if (run.text === '\n') {
      currentMaxFont = Math.max(currentMaxFont, run.fontSizePx);
      pushLine();
      continue;
    }

    // Tokenize keeping CJK characters individually wrappable and Latin words grouped
    const tokens = run.text.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]|\s+|[^\s\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/g) ?? [];
    for (const token of tokens) {
      const tokenW = measureRunText(ctx, run, token);
      if (currentWidth + tokenW > safeMaxW && currentSpans.length > 0 && token.trim() !== '') {
        pushLine();
      }
      // If a single long Latin token exceeds maxWidth, break character by character
      if (tokenW > safeMaxW && token.length > 1) {
        let chunk = '';
        for (const ch of token) {
          const next = chunk + ch;
          const nextW = measureRunText(ctx, run, next);
          if (currentWidth + nextW > safeMaxW && (chunk.length > 0 || currentSpans.length > 0)) {
            if (chunk) {
              const cw = measureRunText(ctx, run, chunk);
              currentSpans.push({ ...run, text: chunk });
              currentWidth += cw;
              currentMaxFont = Math.max(currentMaxFont, run.fontSizePx);
            }
            pushLine();
            chunk = ch;
          } else {
            chunk = next;
          }
        }
        if (chunk) {
          const cw = measureRunText(ctx, run, chunk);
          currentSpans.push({ ...run, text: chunk });
          currentWidth += cw;
          currentMaxFont = Math.max(currentMaxFont, run.fontSizePx);
        }
      } else {
        currentSpans.push({ ...run, text: token });
        currentWidth += tokenW;
        currentMaxFont = Math.max(currentMaxFont, run.fontSizePx);
      }
    }
  }

  if (currentSpans.length > 0 || lines.length === 0) {
    pushLine();
  }

  return lines;
}

function renderTextBody(
  rc: RenderContext,
  txBody: XmlNode | undefined,
  boxW: number,
  boxH: number,
  phInfo?: PptxPlaceholderInfo,
  defaultColorOverride?: string
): void {
  if (!txBody || boxW <= 2 || boxH <= 2) return;
  const ctx = rc.ctx;

  const bodyPr = findChild(txBody, 'bodyPr');
  const lInsRaw = parseInt(getAttr(bodyPr, 'lIns') ?? '', 10);
  const rInsRaw = parseInt(getAttr(bodyPr, 'rIns') ?? '', 10);
  const tInsRaw = parseInt(getAttr(bodyPr, 'tIns') ?? '', 10);
  const bInsRaw = parseInt(getAttr(bodyPr, 'bIns') ?? '', 10);

  const lIns = Number.isFinite(lInsRaw) ? lInsRaw / EMU_PER_PX : 9.6;
  const rIns = Number.isFinite(rInsRaw) ? rInsRaw / EMU_PER_PX : 9.6;
  const tIns = Number.isFinite(tInsRaw) ? tInsRaw / EMU_PER_PX : 4.8;
  const bIns = Number.isFinite(bInsRaw) ? bInsRaw / EMU_PER_PX : 4.8;

  // Auto-fit font scaling (<a:normAutofit fontScale="75000"/>)
  const normAutofit = findChild(bodyPr, 'normAutofit');
  const fontScaleRaw = parseInt(getAttr(normAutofit, 'fontScale') ?? '100000', 10);
  const fontScale =
    Number.isFinite(fontScaleRaw) && fontScaleRaw > 0
      ? Math.max(0.35, Math.min(1.5, fontScaleRaw / 100000))
      : 1;

  const anchor = getAttr(bodyPr, 'anchor') ?? 't'; // t | ctr | b
  const innerW = Math.max(12, boxW - lIns - rIns);
  const innerH = Math.max(12, boxH - tIns - bIns);

  const paragraphs = findChildren(txBody, 'p');
  if (paragraphs.length === 0) return;

  const isTitlePh = phInfo?.type === 'title' || phInfo?.type === 'ctrTitle';
  const fallbackFontPt =
    phInfo?.defaultFontSizePt ?? (isTitlePh ? 36 : phInfo?.type === 'subTitle' ? 22 : 18);
  const fallbackColor =
    defaultColorOverride ??
    phInfo?.defaultColor ??
    rc.theme.colors.tx1 ??
    rc.theme.colors.dk1 ??
    '#111827';

  interface PreparedParagraph {
    align: 'left' | 'center' | 'right' | 'justify';
    lines: WrappedLine[];
    lineHeightMult: number;
    spaceBeforePx: number;
    spaceAfterPx: number;
    indentPx: number;
  }

  const prepared: PreparedParagraph[] = [];
  let autoNumCounter = 0;

  for (const pNode of paragraphs) {
    const pPr = findChild(pNode, 'pPr');
    const algnAttr = getAttr(pPr, 'algn');
    const align: 'left' | 'center' | 'right' | 'justify' =
      algnAttr === 'ctr'
        ? 'center'
        : algnAttr === 'r'
          ? 'right'
          : algnAttr === 'just'
            ? 'justify'
            : algnAttr === 'l'
              ? 'left'
              : phInfo?.defaultAlign ?? (phInfo?.type === 'ctrTitle' ? 'center' : 'left');

    const marLRaw = parseInt(getAttr(pPr, 'marL') ?? '0', 10);
    const lvlRaw = parseInt(getAttr(pPr, 'lvl') ?? '0', 10);
    const indentPx =
      Number.isFinite(marLRaw) && marLRaw > 0
        ? marLRaw / EMU_PER_PX
        : Number.isFinite(lvlRaw) && lvlRaw > 0
          ? lvlRaw * 20
          : 0;

    // Bullet / numbering
    const buNone = findChild(pPr, 'buNone');
    const buChar = findChild(pPr, 'buChar');
    const buAutoNum = findChild(pPr, 'buAutoNum');
    let bulletPrefix = '';
    if (!buNone) {
      if (buChar) {
        const ch = getAttr(buChar, 'char') ?? '•';
        bulletPrefix = `${ch} `;
      } else if (buAutoNum) {
        autoNumCounter++;
        bulletPrefix = `${autoNumCounter}. `;
      }
    }

    // Line spacing
    const lnSpc = findChild(pPr, 'lnSpc');
    const spcPct = findChild(lnSpc, 'spcPct');
    const spcPctRaw = parseInt(getAttr(spcPct, 'val') ?? '', 10);
    const lineHeightMult =
      Number.isFinite(spcPctRaw) && spcPctRaw > 0
        ? Math.max(0.9, Math.min(2.6, (spcPctRaw / 100000) * 1.18))
        : 1.24;

    const spcBefPts = parseInt(getAttr(findChild(findChild(pPr, 'spcBef'), 'spcPts'), 'val') ?? '0', 10);
    const spcAftPts = parseInt(getAttr(findChild(findChild(pPr, 'spcAft'), 'spcPts'), 'val') ?? '0', 10);
    const spaceBeforePx = Number.isFinite(spcBefPts) ? (spcBefPts / 100) * (96 / 72) : 0;
    const spaceAfterPx = Number.isFinite(spcAftPts) ? (spcAftPts / 100) * (96 / 72) : 4;

    const defRPr = findChild(pPr, 'defRPr');
    const runs: TextRunSpan[] = [];

    for (const child of pNode.children) {
      if (child.localName === 'br') {
        runs.push({
          text: '\n',
          fontSizePx: fallbackFontPt * (96 / 72),
          fontFamily: buildFontFamily(undefined, undefined, rc.theme),
          bold: Boolean(phInfo?.defaultBold),
          italic: false,
          underline: false,
          strike: false,
          color: fallbackColor,
        });
        continue;
      }

      if (child.localName !== 'r' && child.localName !== 'fld') continue;
      const tNode = findChild(child, 't');
      const txt = tNode ? collectText(tNode) : '';
      if (!txt) continue;

      const rPr = findChild(child, 'rPr');
      const szAttr = getAttr(rPr, 'sz') ?? getAttr(defRPr, 'sz');
      const szRaw = parseInt(szAttr ?? '', 10);
      const fontPt = Number.isFinite(szRaw) && szRaw > 0 ? szRaw / 100 : fallbackFontPt;
      const fontSizePx = Math.max(8, fontPt * (96 / 72) * fontScale);

      const bAttr = getAttr(rPr, 'b') ?? getAttr(defRPr, 'b');
      const bold = bAttr === '1' || bAttr === 'true' || (bAttr === undefined && Boolean(phInfo?.defaultBold));
      const iAttr = getAttr(rPr, 'i') ?? getAttr(defRPr, 'i');
      const italic = iAttr === '1' || iAttr === 'true';
      const uAttr = getAttr(rPr, 'u') ?? getAttr(defRPr, 'u');
      const underline = Boolean(uAttr && uAttr !== 'none');
      const strikeAttr = getAttr(rPr, 'strike') ?? getAttr(defRPr, 'strike');
      const strike = Boolean(strikeAttr && strikeAttr !== 'noStrike');

      const latin = getAttr(findChild(rPr, 'latin') ?? findChild(defRPr, 'latin'), 'typeface');
      const ea = getAttr(findChild(rPr, 'ea') ?? findChild(defRPr, 'ea'), 'typeface');
      const fontFamily = buildFontFamily(latin, ea, rc.theme);

      const runColor =
        resolveOoxmlColor(findChild(rPr, 'solidFill'), rc.theme, rc.colorMap)?.css ??
        resolveOoxmlColor(findChild(defRPr, 'solidFill'), rc.theme, rc.colorMap)?.css ??
        fallbackColor;

      runs.push({
        text: txt,
        fontSizePx,
        fontFamily,
        bold,
        italic,
        underline,
        strike,
        color: runColor,
      });
    }

    if (runs.length === 0) {
      // Preserve empty paragraph vertical rhythm
      prepared.push({
        align,
        lines: [{ spans: [], width: 0, maxFontPx: fallbackFontPt * (96 / 72) * 0.6 }],
        lineHeightMult: 1.1,
        spaceBeforePx,
        spaceAfterPx: 2,
        indentPx,
      });
      continue;
    }

    if (bulletPrefix) {
      runs[0] = { ...runs[0], text: bulletPrefix + runs[0].text };
    }

    const lines = wrapParagraphSpans(ctx, runs, Math.max(24, innerW - indentPx));
    prepared.push({
      align,
      lines,
      lineHeightMult,
      spaceBeforePx,
      spaceAfterPx,
      indentPx,
    });
  }

  // Compute total height for vertical alignment
  let totalTextH = 0;
  for (const para of prepared) {
    totalTextH += para.spaceBeforePx;
    for (const line of para.lines) {
      totalTextH += line.maxFontPx * para.lineHeightMult;
    }
    totalTextH += para.spaceAfterPx;
  }

  let cursorY = tIns;
  if (anchor === 'ctr') {
    cursorY = tIns + Math.max(0, (innerH - totalTextH) / 2);
  } else if (anchor === 'b') {
    cursorY = tIns + Math.max(0, innerH - totalTextH);
  }

  ctx.save();
  ctx.textBaseline = 'alphabetic';

  for (const para of prepared) {
    cursorY += para.spaceBeforePx;
    for (const line of para.lines) {
      const lineH = line.maxFontPx * para.lineHeightMult;
      const baselineY = cursorY + line.maxFontPx * 0.88;
      let cursorX = lIns + para.indentPx;
      const availW = Math.max(12, innerW - para.indentPx);
      if (para.align === 'center') {
        cursorX = lIns + para.indentPx + Math.max(0, (availW - line.width) / 2);
      } else if (para.align === 'right') {
        cursorX = lIns + para.indentPx + Math.max(0, availW - line.width);
      }

      for (const span of line.spans) {
        ctx.font = `${span.italic ? 'italic ' : ''}${span.bold ? '700 ' : '400 '}${span.fontSizePx}px ${span.fontFamily}`;
        ctx.fillStyle = span.color;
        ctx.fillText(span.text, cursorX, baselineY);
        const w = ctx.measureText(span.text).width;

        if (span.underline) {
          ctx.beginPath();
          ctx.strokeStyle = span.color;
          ctx.lineWidth = Math.max(1, span.fontSizePx * 0.06);
          ctx.moveTo(cursorX, baselineY + span.fontSizePx * 0.12);
          ctx.lineTo(cursorX + w, baselineY + span.fontSizePx * 0.12);
          ctx.stroke();
        }
        if (span.strike) {
          ctx.beginPath();
          ctx.strokeStyle = span.color;
          ctx.lineWidth = Math.max(1, span.fontSizePx * 0.06);
          ctx.moveTo(cursorX, baselineY - span.fontSizePx * 0.3);
          ctx.lineTo(cursorX + w, baselineY - span.fontSizePx * 0.3);
          ctx.stroke();
        }
        cursorX += w;
      }

      cursorY += lineH;
    }
    cursorY += para.spaceAfterPx;
  }

  ctx.restore();
}

function traceCustomGeometry(
  ctx: CanvasRenderingContext2D,
  custGeom: XmlNode,
  w: number,
  h: number
): boolean {
  const pathLst = findChild(custGeom, 'pathLst');
  const paths = findChildren(pathLst, 'path');
  if (paths.length === 0) return false;

  ctx.beginPath();
  let drewAny = false;
  for (const pathNode of paths) {
    const pw = parseInt(getAttr(pathNode, 'w') ?? '0', 10);
    const ph = parseInt(getAttr(pathNode, 'h') ?? '0', 10);
    const sx = pw > 0 ? w / pw : w / (w * EMU_PER_PX || 1);
    const sy = ph > 0 ? h / ph : h / (h * EMU_PER_PX || 1);

    for (const cmd of pathNode.children) {
      switch (cmd.localName) {
        case 'moveTo': {
          const pt = findChild(cmd, 'pt');
          if (!pt) break;
          ctx.moveTo(
            (parseInt(getAttr(pt, 'x') ?? '0', 10) || 0) * sx,
            (parseInt(getAttr(pt, 'y') ?? '0', 10) || 0) * sy
          );
          drewAny = true;
          break;
        }
        case 'lnTo': {
          const pt = findChild(cmd, 'pt');
          if (!pt) break;
          ctx.lineTo(
            (parseInt(getAttr(pt, 'x') ?? '0', 10) || 0) * sx,
            (parseInt(getAttr(pt, 'y') ?? '0', 10) || 0) * sy
          );
          drewAny = true;
          break;
        }
        case 'cubicBezTo': {
          const pts = findChildren(cmd, 'pt');
          if (pts.length < 3) break;
          ctx.bezierCurveTo(
            (parseInt(getAttr(pts[0], 'x') ?? '0', 10) || 0) * sx,
            (parseInt(getAttr(pts[0], 'y') ?? '0', 10) || 0) * sy,
            (parseInt(getAttr(pts[1], 'x') ?? '0', 10) || 0) * sx,
            (parseInt(getAttr(pts[1], 'y') ?? '0', 10) || 0) * sy,
            (parseInt(getAttr(pts[2], 'x') ?? '0', 10) || 0) * sx,
            (parseInt(getAttr(pts[2], 'y') ?? '0', 10) || 0) * sy
          );
          drewAny = true;
          break;
        }
        case 'quadBezTo': {
          const pts = findChildren(cmd, 'pt');
          if (pts.length < 2) break;
          ctx.quadraticCurveTo(
            (parseInt(getAttr(pts[0], 'x') ?? '0', 10) || 0) * sx,
            (parseInt(getAttr(pts[0], 'y') ?? '0', 10) || 0) * sy,
            (parseInt(getAttr(pts[1], 'x') ?? '0', 10) || 0) * sx,
            (parseInt(getAttr(pts[1], 'y') ?? '0', 10) || 0) * sy
          );
          drewAny = true;
          break;
        }
        case 'close': {
          ctx.closePath();
          break;
        }
        default:
          break;
      }
    }
  }
  return drewAny;
}

async function resolveBlipMedia(
  rc: RenderContext,
  blip: XmlNode | undefined,
  rels: Map<string, string>
): Promise<{ img: DecodedImage | null; targetPath?: string }> {
  if (!blip) return { img: null };

  const svgBlip = findAll(blip, 'svgBlip')[0];
  const svgRId = getAttr(svgBlip, 'embed');
  const svgPath = svgRId ? rels.get(svgRId) : undefined;

  const rId = getAttr(blip, 'embed');
  const primaryPath = rId ? rels.get(rId) : undefined;

  if (primaryPath) {
    const primaryImg = await getDecodedMedia(rc, primaryPath);
    if (primaryImg) {
      return { img: primaryImg, targetPath: primaryPath };
    }
  }
  if (svgPath) {
    const svgImg = await getDecodedMedia(rc, svgPath);
    if (svgImg) {
      return { img: svgImg, targetPath: svgPath };
    }
  }
  return { img: null, targetPath: primaryPath ?? svgPath };
}

function drawPlaceholderCard(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  badge: string,
  title: string,
  subtitle: string
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(241, 245, 249, 0.92)';
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.roundRect(1, 1, Math.max(2, w - 2), Math.max(2, h - 2), 8);
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = w / 2;
  const cy = h / 2;

  ctx.fillStyle = '#475569';
  ctx.font = `600 ${Math.max(11, Math.min(15, h * 0.14))}px ${CJK_FALLBACK_FONTS}`;
  ctx.fillText(badge, cx, cy - 16);

  ctx.fillStyle = '#0F172A';
  ctx.font = `600 ${Math.max(12, Math.min(18, h * 0.16))}px ${CJK_FALLBACK_FONTS}`;
  ctx.fillText(title.slice(0, 28), cx, cy + 4);

  if (h >= 72) {
    ctx.fillStyle = '#64748B';
    ctx.font = `400 ${Math.max(10, Math.min(13, h * 0.11))}px ${CJK_FALLBACK_FONTS}`;
    ctx.fillText(subtitle, cx, cy + 24);
  }
  ctx.restore();
}

function lookupPlaceholder(
  slide: PptxSlideDescriptor,
  deck: PptxDeck,
  phNode: XmlNode | undefined
): PptxPlaceholderInfo | undefined {
  if (!phNode) return undefined;
  const type = getAttr(phNode, 'type') ?? 'body';
  const idx = getAttr(phNode, 'idx');
  const layout = slide.layoutPath ? deck.layouts.get(slide.layoutPath) : undefined;
  const master = slide.masterPath ? deck.masters.get(slide.masterPath) : undefined;

  const tryMap = (m?: Map<string, PptxPlaceholderInfo>) => {
    if (!m) return undefined;
    if (idx !== undefined) {
      const exact = m.get(`${type}:${idx}`) ?? m.get(`idx:${idx}`);
      if (exact) return exact;
    }
    return m.get(type);
  };

  return tryMap(layout?.placeholders) ?? tryMap(master?.placeholders);
}

interface GroupCoordTransform {
  chOffX: number;
  chOffY: number;
  scaleX: number;
  scaleY: number;
  groupFillParent?: XmlNode;
}

function mapGroupXfrm(
  xfrm: PptxTransform | undefined,
  grp?: GroupCoordTransform
): PptxTransform | undefined {
  if (!xfrm || !grp) return xfrm;
  return {
    x: (xfrm.x - grp.chOffX) * grp.scaleX,
    y: (xfrm.y - grp.chOffY) * grp.scaleY,
    w: xfrm.w * grp.scaleX,
    h: xfrm.h * grp.scaleY,
    rotDeg: xfrm.rotDeg,
    flipH: xfrm.flipH,
    flipV: xfrm.flipV,
  };
}

async function renderShapeNode(
  rc: RenderContext,
  node: XmlNode,
  rels: Map<string, string>,
  slide: PptxSlideDescriptor,
  skipIfPlaceholder = false,
  grp?: GroupCoordTransform
): Promise<void> {
  const nvSpPr = findChild(node, 'nvSpPr') ?? findChild(node, 'nvCxnSpPr');
  const nvPr = findChild(nvSpPr, 'nvPr');
  const phNode = findChild(nvPr, 'ph');
  if (skipIfPlaceholder && phNode) return;

  const phInfo = lookupPlaceholder(slide, rc.deck, phNode);
  const spPr = findChild(node, 'spPr');
  const rawXfrm = parseTransform(findChild(spPr, 'xfrm')) ?? phInfo?.xfrm;
  const xfrm = mapGroupXfrm(rawXfrm, grp);
  if (!xfrm || (xfrm.w <= 0 && xfrm.h <= 0)) return;

  const ctx = rc.ctx;
  const prstGeom = findChild(spPr, 'prstGeom');
  const prst = getAttr(prstGeom, 'prst') ?? (node.localName === 'cxnSp' ? 'line' : 'rect');

  const styleNode = findChild(node, 'style');
  const fillRef = findChild(styleNode, 'fillRef');
  const lnRef = findChild(styleNode, 'lnRef');
  const fontRef = findChild(styleNode, 'fontRef');

  const hasGrpFill = Boolean(findChild(spPr, 'grpFill'));
  let fillStyle = hasGrpFill && grp?.groupFillParent
    ? createFillStyle(rc, grp.groupFillParent, xfrm.w, xfrm.h)
    : createFillStyle(rc, spPr, xfrm.w, xfrm.h);
  const explicitNoFill = Boolean(findChild(spPr, 'noFill'));
  if (!fillStyle && !explicitNoFill && fillRef && getAttr(fillRef, 'idx') !== '0') {
    fillStyle = resolveOoxmlColor(fillRef, rc.theme, rc.colorMap)?.css ?? null;
  }

  // Shape image fill (a:blipFill inside spPr)
  const spBlipFill = findChild(spPr, 'blipFill');
  const spFillResolved = await resolveBlipMedia(
    rc,
    findChild(spBlipFill, 'blip'),
    rels
  );
  const spFillImg = spFillResolved.img;

  // Stroke
  const lnNode = findChild(spPr, 'ln');
  const lnNoFill = Boolean(findChild(lnNode, 'noFill'));
  let strokeColor: string | null = null;
  let strokeWidth = 1;
  if (lnNode && !lnNoFill) {
    strokeColor =
      resolveOoxmlColor(findChild(lnNode, 'solidFill'), rc.theme, rc.colorMap)?.css ?? null;
    const wRaw = parseInt(getAttr(lnNode, 'w') ?? '12700', 10);
    strokeWidth = Math.max(0.75, (Number.isFinite(wRaw) ? wRaw : 12700) / EMU_PER_PX);
  } else if (!lnNoFill && lnRef && getAttr(lnRef, 'idx') !== '0') {
    strokeColor = resolveOoxmlColor(lnRef, rc.theme, rc.colorMap)?.css ?? null;
  }

  ctx.save();
  applyTransform(ctx, xfrm);

  const isLine =
    prst === 'line' ||
    prst === 'straightConnector1' ||
    prst === 'bentConnector2' ||
    prst === 'bentConnector3' ||
    prst === 'curvedConnector3';

  const custGeom = findChild(spPr, 'custGeom');

  if (fillStyle || spFillImg || strokeColor) {
    const drewCustom = custGeom
      ? traceCustomGeometry(ctx, custGeom, xfrm.w, xfrm.h)
      : false;
    const isSupportedPreset = drewCustom
      ? true
      : tracePresetGeometry(ctx, prst, xfrm.w, xfrm.h);

    if (!isSupportedPreset) {
      // Unknown OOXML preset shape: never impersonate a solid native rectangle.
      // Draw a subtle dashed bounding outline so users know the exact region is degraded.
      ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.fill();
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = Math.max(1.2, strokeWidth);
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      if (!isLine) {
        if (fillStyle) {
          ctx.fillStyle = fillStyle;
          ctx.fill();
        }
        if (spFillImg) {
          ctx.save();
          ctx.clip();
          ctx.drawImage(spFillImg, 0, 0, xfrm.w, xfrm.h);
          ctx.restore();
        }
      }
      if (strokeColor) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = strokeWidth;
        const prstDash = getAttr(findChild(lnNode, 'prstDash'), 'val');
        if (prstDash && prstDash !== 'solid') {
          ctx.setLineDash(prstDash.includes('dot') ? [3, 3] : [8, 5]);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  // Render text body if present
  const txBody = findChild(node, 'txBody');
  if (txBody) {
    const fontRefColor = resolveOoxmlColor(fontRef, rc.theme, rc.colorMap)?.css;
    renderTextBody(rc, txBody, xfrm.w, xfrm.h, phInfo, fontRefColor);
  }

  ctx.restore();
}

async function renderPicNode(
  rc: RenderContext,
  node: XmlNode,
  rels: Map<string, string>,
  overrideXfrm?: PptxTransform,
  grp?: GroupCoordTransform
): Promise<void> {
  const spPr = findChild(node, 'spPr');
  const xfrm = overrideXfrm ?? mapGroupXfrm(parseTransform(findChild(spPr, 'xfrm')), grp);
  if (!xfrm || xfrm.w <= 0 || xfrm.h <= 0) return;

  const blipFill = findChild(node, 'blipFill');
  const blip = findChild(blipFill, 'blip');
  const { img, targetPath } = await resolveBlipMedia(rc, blip, rels);
  const ctx = rc.ctx;

  ctx.save();
  applyTransform(ctx, xfrm);

  if (!targetPath) {
    drawPlaceholderCard(ctx, xfrm.w, xfrm.h, '图片缺失', '无法解析图片引用', '请核对原 PPTX');
    ctx.restore();
    return;
  }

  if (!img) {
    const ext = targetPath.split('.').pop()?.toUpperCase() ?? 'MEDIA';
    drawPlaceholderCard(
      ctx,
      xfrm.w,
      xfrm.h,
      `特殊图片 (${ext})`,
      targetPath.split('/').pop() ?? '图片',
      '浏览器不支持直接解码该格式'
    );
    ctx.restore();
    return;
  }

  // Optional shape clip (e.g. circular or rounded picture)
  const prst = getAttr(findChild(spPr, 'prstGeom'), 'prst');
  if (prst && prst !== 'rect') {
    tracePresetGeometry(ctx, prst, xfrm.w, xfrm.h);
    ctx.clip();
  }

  // Opacity
  const alphaMod = findChild(blip, 'alphaModFix');
  const amtRaw = parseInt(getAttr(alphaMod, 'amt') ?? '100000', 10);
  if (Number.isFinite(amtRaw) && amtRaw < 100000) {
    ctx.globalAlpha = Math.max(0, Math.min(1, amtRaw / 100000));
  }

  // Source crop (a:srcRect l/t/r/b in 1/100000; supports negative padding values)
  const srcRect = findChild(blipFill, 'srcRect');
  const { w: imgW, h: imgH } = getImageDimensions(img);
  if (srcRect && imgW > 0 && imgH > 0) {
    const l = (parseInt(getAttr(srcRect, 'l') ?? '0', 10) || 0) / 100000;
    const t = (parseInt(getAttr(srcRect, 't') ?? '0', 10) || 0) / 100000;
    const r = (parseInt(getAttr(srcRect, 'r') ?? '0', 10) || 0) / 100000;
    const b = (parseInt(getAttr(srcRect, 'b') ?? '0', 10) || 0) / 100000;
    const sx = Math.max(0, imgW * l);
    const sy = Math.max(0, imgH * t);
    const sw = Math.max(1, imgW * (1 - Math.max(0, l) - Math.max(0, r)));
    const sh = Math.max(1, imgH * (1 - Math.max(0, t) - Math.max(0, b)));
    const dx = l < 0 ? xfrm.w * (-l) : 0;
    const dy = t < 0 ? xfrm.h * (-t) : 0;
    const dw = Math.max(1, xfrm.w * (1 - Math.max(0, -l) - Math.max(0, -r)));
    const dh = Math.max(1, xfrm.h * (1 - Math.max(0, -t) - Math.max(0, -b)));
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  } else {
    ctx.drawImage(img, 0, 0, xfrm.w, xfrm.h);
  }

  ctx.restore();
}

function renderTableNode(
  rc: RenderContext,
  tbl: XmlNode,
  xfrm: PptxTransform
): void {
  const ctx = rc.ctx;
  const tblGrid = findChild(tbl, 'tblGrid');
  const gridCols = findChildren(tblGrid, 'gridCol');
  const rows = findChildren(tbl, 'tr');
  if (gridCols.length === 0 || rows.length === 0) return;

  const rawColWs = gridCols.map((c) => {
    const w = parseInt(getAttr(c, 'w') ?? '0', 10) / EMU_PER_PX;
    return Number.isFinite(w) && w > 0 ? w : xfrm.w / gridCols.length;
  });
  const totalColW = rawColWs.reduce((a, b) => a + b, 0) || xfrm.w;
  const colScale = xfrm.w / totalColW;
  const colWs = rawColWs.map((w) => w * colScale);

  const rawRowHs = rows.map((r) => {
    const h = parseInt(getAttr(r, 'h') ?? '0', 10) / EMU_PER_PX;
    return Number.isFinite(h) && h > 0 ? h : xfrm.h / rows.length;
  });
  const totalRowH = rawRowHs.reduce((a, b) => a + b, 0) || xfrm.h;
  const rowScale = totalRowH > xfrm.h ? xfrm.h / totalRowH : 1;
  const rowHs = rawRowHs.map((h) => h * rowScale);

  const tblPr = findChild(tbl, 'tblPr');
  const firstRowStyled = getAttr(tblPr, 'firstRow') === '1';
  const bandRowStyled = getAttr(tblPr, 'bandRow') === '1';

  ctx.save();
  applyTransform(ctx, xfrm);

  let y = 0;
  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const tr = rows[rIdx];
    const cells = findChildren(tr, 'tc');
    const rowH = rowHs[rIdx];
    let x = 0;

    for (let cIdx = 0; cIdx < cells.length && cIdx < colWs.length; cIdx++) {
      const tc = cells[cIdx];
      const cellWBase = colWs[cIdx];

      const isHMerge = getAttr(tc, 'hMerge') === '1';
      const isVMerge = getAttr(tc, 'vMerge') === '1';
      if (isHMerge || isVMerge) {
        x += cellWBase;
        continue;
      }

      const gridSpan = Math.max(1, parseInt(getAttr(tc, 'gridSpan') ?? '1', 10) || 1);
      const rowSpan = Math.max(1, parseInt(getAttr(tc, 'rowSpan') ?? '1', 10) || 1);

      let spanW = 0;
      for (let s = 0; s < gridSpan && cIdx + s < colWs.length; s++) {
        spanW += colWs[cIdx + s];
      }
      let spanH = 0;
      for (let s = 0; s < rowSpan && rIdx + s < rowHs.length; s++) {
        spanH += rowHs[rIdx + s];
      }

      const tcPr = findChild(tc, 'tcPr');
      const explicitFill = createFillStyle(rc, tcPr, spanW, spanH);
      let fillStyle = explicitFill;
      let defaultTextColor: string | undefined;

      if (!fillStyle && !findChild(tcPr, 'noFill')) {
        if (firstRowStyled && rIdx === 0) {
          fillStyle = rc.theme.colors.accent1 ?? '#2563EB';
          defaultTextColor = '#FFFFFF';
        } else if (bandRowStyled && rIdx % 2 === 1) {
          fillStyle = '#F1F5F9';
        } else {
          fillStyle = '#FFFFFF';
        }
      }

      ctx.save();
      ctx.translate(x, y);
      if (fillStyle) {
        ctx.fillStyle = fillStyle;
        ctx.fillRect(0, 0, spanW, spanH);
      }
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1;
      ctx.strokeRect(0, 0, spanW, spanH);

      const txBody = findChild(tc, 'txBody');
      if (txBody) {
        renderTextBody(
          rc,
          txBody,
          spanW,
          spanH,
          { type: 'body', defaultFontSizePt: 13 },
          defaultTextColor
        );
      }
      ctx.restore();

      x += cellWBase;
    }
    y += rowH;
  }

  ctx.restore();
}

function extractChartTitle(deck: PptxDeck, chartPath: string | undefined): string {
  if (!chartPath) return '数据图表';
  const raw = deck.entries.get(chartPath);
  if (!raw) return '数据图表';
  const xml = parseXml(new TextDecoder('utf-8').decode(raw));
  const titleNode = findAll(xml, 'title')[0];
  const txt = collectText(titleNode).replace(/\s+/g, ' ').trim();
  return txt || '数据图表';
}

function getDeckEntryCaseInsensitive(
  deck: PptxDeck,
  path: string
): Uint8Array | undefined {
  const exact = deck.entries.get(path);
  if (exact) return exact;
  const lower = path.toLowerCase();
  for (const [k, v] of deck.entries.entries()) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function renderChartFromXml(
  rc: RenderContext,
  chartPath: string | undefined,
  xfrm: PptxTransform
): boolean {
  if (!chartPath) return false;
  const raw = getDeckEntryCaseInsensitive(rc.deck, chartPath);
  if (!raw) return false;
  const xml = parseXml(new TextDecoder('utf-8').decode(raw));
  if (!xml) return false;

  const titleNode = findAll(xml, 'title')[0];
  const title = collectText(titleNode).replace(/\s+/g, ' ').trim();

  const plotArea = findAll(xml, 'plotArea')[0];
  if (!plotArea) return false;

  const barChart = findChild(plotArea, 'barChart') ?? findChild(plotArea, 'bar3DChart');
  const lineChart =
    findChild(plotArea, 'lineChart') ??
    findChild(plotArea, 'line3DChart') ??
    findChild(plotArea, 'areaChart');
  const pieChart = findChild(plotArea, 'pieChart') ?? findChild(plotArea, 'doughnutChart');
  const scatterChart = findChild(plotArea, 'scatterChart');
  const chartNode = barChart ?? lineChart ?? pieChart ?? scatterChart;
  if (!chartNode) return false;

  const ctx = rc.ctx;
  const w = xfrm.w;
  const h = xfrm.h;
  const palette = [
    rc.theme.colors.accent1 ?? '#2563EB',
    rc.theme.colors.accent2 ?? '#EA580C',
    rc.theme.colors.accent5 ?? '#0284C7',
    rc.theme.colors.accent6 ?? '#16A34A',
    rc.theme.colors.accent4 ?? '#CA8A04',
    rc.theme.colors.accent3 ?? '#6B7280',
  ];

  const readNumericPoints = (container: XmlNode | undefined): number[] => {
    if (!container) return [];
    const pts = findAll(container, 'pt');
    return pts
      .map((pt) => parseFloat(collectText(findChild(pt, 'v')) || 'NaN'))
      .filter((n) => Number.isFinite(n));
  };

  if (scatterChart) {
    const scatterStyle = getAttr(findChild(scatterChart, 'scatterStyle'), 'val') ?? 'lineMarker';
    const serNodes = findChildren(scatterChart, 'ser');
    const scatterSeries: Array<{
      name: string;
      points: Array<{ x: number; y: number }>;
      hasLine: boolean;
    }> = [];
    for (const ser of serNodes) {
      const serName = collectText(findChild(ser, 'tx')).replace(/\s+/g, ' ').trim();
      const xs = readNumericPoints(findChild(ser, 'xVal'));
      const ys = readNumericPoints(findChild(ser, 'yVal'));
      const count = Math.min(xs.length, ys.length);
      if (count === 0) continue;
      const points: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < count; i++) {
        points.push({ x: xs[i], y: ys[i] });
      }
      const spPr = findChild(ser, 'spPr');
      const ln = findChild(spPr, 'ln');
      const lnNoFill = Boolean(findChild(ln, 'noFill'));
      const styleHasLine = scatterStyle.includes('line') || scatterStyle.includes('smooth');
      scatterSeries.push({
        name: serName,
        points,
        hasLine: styleHasLine && !lnNoFill,
      });
    }
    if (scatterSeries.length === 0) return false;

    const allPts = scatterSeries.flatMap((s) => s.points);
    const rawMinX = Math.min(...allPts.map((p) => p.x));
    const rawMaxX = Math.max(...allPts.map((p) => p.x));
    const rawMinY = Math.min(0, ...allPts.map((p) => p.y));
    const rawMaxY = Math.max(0, ...allPts.map((p) => p.y));
    const padX = rawMaxX === rawMinX ? 1 : (rawMaxX - rawMinX) * 0.15;
    const padY = rawMaxY === rawMinY ? 1 : (rawMaxY - rawMinY) * 0.12;
    const minX = rawMinX - padX;
    const maxX = rawMaxX + padX;
    const minY = rawMinY < 0 ? rawMinY - padY : 0;
    const maxY = rawMaxY > 0 ? rawMaxY + padY : 0;
    const spanX = Math.max(1e-6, maxX - minX);
    const spanY = Math.max(1e-6, maxY - minY);

    ctx.save();
    applyTransform(ctx, xfrm);
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, 8);
    ctx.fill();
    ctx.stroke();

    const topPad = title ? 36 : 18;
    const bottomPad = 30;
    const leftPad = 44;
    const rightPad = 20;
    const plotW = Math.max(40, w - leftPad - rightPad);
    const plotH = Math.max(40, h - topPad - bottomPad);

    if (title) {
      ctx.fillStyle = '#0F172A';
      ctx.font = `600 ${Math.max(12, Math.min(16, h * 0.08))}px ${CJK_FALLBACK_FONTS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(title.slice(0, 36), w / 2, 10);
    }

    // Grid lines & Y-axis ticks
    ctx.font = `400 10px ${CJK_FALLBACK_FONTS}`;
    for (let g = 0; g <= 4; g++) {
      const frac = g / 4;
      const gy = topPad + plotH * frac;
      const tickVal = maxY - spanY * frac;
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftPad, gy);
      ctx.lineTo(leftPad + plotW, gy);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(Number(tickVal.toFixed(1)).toString(), leftPad - 6, gy);
    }

    // X-axis ticks
    for (let g = 0; g <= 4; g++) {
      const frac = g / 4;
      const gx = leftPad + plotW * frac;
      const tickVal = minX + spanX * frac;
      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(Number(tickVal.toFixed(1)).toString(), gx, topPad + plotH + 6);
    }

    // Plot scatter series
    scatterSeries.forEach((s, sIdx) => {
      const color = palette[sIdx % palette.length];
      if (s.hasLine && s.points.length > 1) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        s.points.forEach((pt, idx) => {
          const px = leftPad + ((pt.x - minX) / spanX) * plotW;
          const py = topPad + ((maxY - pt.y) / spanY) * plotH;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }
      ctx.fillStyle = color;
      const r = Math.max(4, Math.min(6, Math.min(plotW, plotH) * 0.02));
      for (const pt of s.points) {
        const px = leftPad + ((pt.x - minX) / spanX) * plotW;
        const py = topPad + ((maxY - pt.y) / spanY) * plotH;
        ctx.beginPath();
        ctx.moveTo(px, py - r);
        ctx.lineTo(px + r, py);
        ctx.lineTo(px, py + r);
        ctx.lineTo(px - r, py);
        ctx.closePath();
        ctx.fill();
      }
    });

    ctx.restore();
    return true;
  }

  const serNodes = findChildren(chartNode, 'ser');
  const series: Array<{ name: string; values: number[]; labels: string[] }> = [];
  for (const ser of serNodes) {
    const serName = collectText(findChild(ser, 'tx')).replace(/\s+/g, ' ').trim();
    const values = readNumericPoints(findChild(ser, 'val'));
    const catPts = findAll(findChild(ser, 'cat'), 'pt');
    const labels = catPts.map((pt) => collectText(findChild(pt, 'v')).trim());
    if (values.length > 0) {
      series.push({ name: serName, values, labels });
    }
  }
  if (series.length === 0) return false;

  ctx.save();
  applyTransform(ctx, xfrm);
  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, 8);
  ctx.fill();
  ctx.stroke();

  const topPad = title ? 36 : 18;
  const bottomPad = 28;
  const leftPad = 42;
  const rightPad = 16;
  const plotW = Math.max(40, w - leftPad - rightPad);
  const plotH = Math.max(40, h - topPad - bottomPad);

  if (title) {
    ctx.fillStyle = '#0F172A';
    ctx.font = `600 ${Math.max(12, Math.min(16, h * 0.08))}px ${CJK_FALLBACK_FONTS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(title.slice(0, 36), w / 2, 10);
  }

  if (pieChart) {
    const vals = series[0].values.map((v) => Math.abs(v));
    const sum = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = w / 2;
    const cy = topPad + plotH / 2;
    const radius = Math.min(plotW, plotH) * 0.42;
    let startAngle = -Math.PI / 2;
    vals.forEach((v, i) => {
      const slice = (v / sum) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, startAngle, startAngle + slice);
      ctx.closePath();
      ctx.fillStyle = palette[i % palette.length];
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      startAngle += slice;
    });
  } else {
    const allVals = series.flatMap((s) => s.values);
    const rawMin = Math.min(0, ...allVals);
    const rawMax = Math.max(0, ...allVals);
    const minVal = rawMin === rawMax ? 0 : rawMin < 0 ? rawMin * 1.12 : 0;
    const maxVal = rawMin === rawMax ? 1 : rawMax > 0 ? rawMax * 1.12 : 0;
    const span = Math.max(1e-6, maxVal - minVal);
    const valueToY = (v: number) => topPad + ((maxVal - v) / span) * plotH;
    const zeroY = valueToY(0);
    const catCount = Math.max(...series.map((s) => s.values.length));

    // Grid lines & Y-axis labels
    ctx.font = `400 10px ${CJK_FALLBACK_FONTS}`;
    for (let g = 0; g <= 4; g++) {
      const frac = g / 4;
      const gy = topPad + plotH * frac;
      const tickVal = maxVal - span * frac;
      ctx.strokeStyle = '#F1F5F9';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftPad, gy);
      ctx.lineTo(leftPad + plotW, gy);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(Number(tickVal.toFixed(1)).toString(), leftPad - 6, gy);
    }

    // Prominent zero baseline (critical when chart has negative values)
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(leftPad, zeroY);
    ctx.lineTo(leftPad + plotW, zeroY);
    ctx.stroke();

    if (barChart) {
      const groupW = plotW / Math.max(1, catCount);
      const barW = Math.max(4, (groupW * 0.72) / series.length);
      series.forEach((s, sIdx) => {
        ctx.fillStyle = palette[sIdx % palette.length];
        s.values.forEach((v, cIdx) => {
          const valY = valueToY(v);
          const bx = leftPad + cIdx * groupW + groupW * 0.14 + sIdx * barW;
          const by = Math.min(zeroY, valY);
          const bh = Math.max(1, Math.abs(valY - zeroY));
          ctx.fillRect(bx, by, Math.max(2, barW - 2), bh);
        });
      });
    } else {
      series.forEach((s, sIdx) => {
        const color = palette[sIdx % palette.length];
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        s.values.forEach((v, cIdx) => {
          const px =
            leftPad +
            (catCount > 1 ? (cIdx / (catCount - 1)) * plotW : plotW / 2);
          const py = valueToY(v);
          if (cIdx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();

        ctx.fillStyle = color;
        s.values.forEach((v, cIdx) => {
          const px =
            leftPad +
            (catCount > 1 ? (cIdx / (catCount - 1)) * plotW : plotW / 2);
          const py = valueToY(v);
          ctx.beginPath();
          ctx.arc(px, py, 3, 0, Math.PI * 2);
          ctx.fill();
        });
      });
    }

    // Category labels
    const labels = series[0].labels;
    if (labels.length > 0) {
      ctx.fillStyle = '#64748B';
      ctx.font = `400 10px ${CJK_FALLBACK_FONTS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const step = Math.max(1, Math.ceil(labels.length / 8));
      for (let i = 0; i < labels.length; i += step) {
        const lx = leftPad + ((i + 0.5) / labels.length) * plotW;
        ctx.fillText(labels[i].slice(0, 8), lx, topPad + plotH + 6);
      }
    }
  }

  ctx.restore();
  return true;
}

async function renderGraphicFrameNode(
  rc: RenderContext,
  node: XmlNode,
  rels: Map<string, string>,
  slide: PptxSlideDescriptor,
  grp?: GroupCoordTransform
): Promise<void> {
  const xfrm = mapGroupXfrm(parseTransform(findChild(node, 'xfrm')), grp);
  if (!xfrm || xfrm.w <= 0 || xfrm.h <= 0) return;

  const graphic = findChild(node, 'graphic');
  const graphicData = findChild(graphic, 'graphicData');
  if (!graphicData) return;

  const tbl = findChild(graphicData, 'tbl');
  if (tbl) {
    renderTableNode(rc, tbl, xfrm);
    return;
  }

  const ctx = rc.ctx;
  const chartNode = findChild(graphicData, 'chart');
  if (chartNode) {
    const rId = getAttr(chartNode, 'id');
    const chartPath = rId ? rels.get(rId) : undefined;
    if (renderChartFromXml(rc, chartPath, xfrm)) {
      return;
    }
    const title = extractChartTitle(rc.deck, chartPath);
    ctx.save();
    applyTransform(ctx, xfrm);
    drawPlaceholderCard(
      ctx,
      xfrm.w,
      xfrm.h,
      '图表占位',
      title,
      '静态预览仅展示占位，请核对原 PPTX'
    );
    ctx.restore();
    return;
  }

  // SmartArt: attempt to render PowerPoint/WPS pre-rendered ppt/diagrams/drawing*.xml
  const dgmNode = findChild(graphicData, 'relIds');
  if (dgmNode) {
    const drawingPath = Array.from(rels.values()).find((p) =>
      /ppt\/diagrams\/drawing\d*\.xml$/i.test(p)
    );
    if (drawingPath) {
      const rawDgm = getDeckEntryCaseInsensitive(rc.deck, drawingPath);
      if (rawDgm) {
        const dgmXml = parseXml(new TextDecoder('utf-8').decode(rawDgm));
        const dgmSpTree = findChild(dgmXml, 'spTree');
        if (dgmSpTree) {
          ctx.save();
          ctx.translate(xfrm.x, xfrm.y);
          await renderSpTreeChildren(rc, dgmSpTree, rels, slide, false);
          ctx.restore();
          return;
        }
      }
    }
    ctx.save();
    applyTransform(ctx, xfrm);
    drawPlaceholderCard(
      ctx,
      xfrm.w,
      xfrm.h,
      'SmartArt 占位',
      'SmartArt 图形',
      '静态预览可能与原版排版存在差异'
    );
    ctx.restore();
    return;
  }

  // OLE / pasted external object: render embedded preview <p:pic> if PowerPoint saved one!
  const embeddedPics = findAll(graphicData, 'pic');
  if (embeddedPics.length > 0) {
    await renderPicNode(rc, embeddedPics[0], rels, xfrm);
    return;
  }

  ctx.save();
  applyTransform(ctx, xfrm);
  drawPlaceholderCard(
    ctx,
    xfrm.w,
    xfrm.h,
    '嵌入对象',
    'OLE / 复杂图形',
    '静态预览不支持交互编辑'
  );
  ctx.restore();
}

async function renderGroupNode(
  rc: RenderContext,
  grpNode: XmlNode,
  rels: Map<string, string>,
  slide: PptxSlideDescriptor,
  skipPlaceholders = false,
  parentGrp?: GroupCoordTransform
): Promise<void> {
  const grpSpPr = findChild(grpNode, 'grpSpPr');
  const xfrmNode = findChild(grpSpPr, 'xfrm');
  const rawXfrm = parseTransform(xfrmNode);
  const mappedXfrm = mapGroupXfrm(rawXfrm, parentGrp);

  const hasOwnFill = Boolean(
    findChild(grpSpPr, 'solidFill') || findChild(grpSpPr, 'gradFill')
  );
  const groupFillParent = hasOwnFill ? grpSpPr : parentGrp?.groupFillParent;

  const ctx = rc.ctx;
  ctx.save();

  let childGrp: GroupCoordTransform | undefined = groupFillParent
    ? { chOffX: 0, chOffY: 0, scaleX: 1, scaleY: 1, groupFillParent }
    : undefined;

  if (mappedXfrm && mappedXfrm.w > 0 && mappedXfrm.h > 0) {
    applyTransform(ctx, mappedXfrm);
    const chOff = findChild(xfrmNode, 'chOff');
    const chExt = findChild(xfrmNode, 'chExt');
    if (chOff && chExt) {
      const chX = parseInt(getAttr(chOff, 'x') ?? '0', 10) / EMU_PER_PX;
      const chY = parseInt(getAttr(chOff, 'y') ?? '0', 10) / EMU_PER_PX;
      const chW = parseInt(getAttr(chExt, 'cx') ?? '0', 10) / EMU_PER_PX;
      const chH = parseInt(getAttr(chExt, 'cy') ?? '0', 10) / EMU_PER_PX;
      if (chW > 0 && chH > 0) {
        childGrp = {
          chOffX: chX,
          chOffY: chY,
          scaleX: mappedXfrm.w / chW,
          scaleY: mappedXfrm.h / chH,
          groupFillParent,
        };
      }
    }
  }

  await renderSpTreeChildren(rc, grpNode, rels, slide, skipPlaceholders, childGrp);
  ctx.restore();
}

async function renderSpTreeChildren(
  rc: RenderContext,
  container: XmlNode,
  rels: Map<string, string>,
  slide: PptxSlideDescriptor,
  skipPlaceholders = false,
  grp?: GroupCoordTransform
): Promise<void> {
  for (const child of container.children) {
    if (rc.signal?.aborted) {
      throw new PptxParseError('ABORTED', '已取消幻灯片渲染');
    }
    switch (child.localName) {
      case 'AlternateContent': {
        const fallback = findChild(child, 'Fallback');
        const choice = findChild(child, 'Choice');
        const branch =
          fallback && fallback.children.length > 0
            ? fallback
            : choice && choice.children.length > 0
              ? choice
              : null;
        if (branch) {
          await renderSpTreeChildren(rc, branch, rels, slide, skipPlaceholders, grp);
        }
        break;
      }
      case 'sp':
      case 'cxnSp':
        await renderShapeNode(rc, child, rels, slide, skipPlaceholders, grp);
        break;
      case 'pic':
        await renderPicNode(rc, child, rels, undefined, grp);
        break;
      case 'grpSp':
        await renderGroupNode(rc, child, rels, slide, skipPlaceholders, grp);
        break;
      case 'graphicFrame':
        await renderGraphicFrameNode(rc, child, rels, slide, grp);
        break;
      default:
        break;
    }
  }
}

async function renderBackground(
  rc: RenderContext,
  slide: PptxSlideDescriptor
): Promise<void> {
  const { ctx, deck } = rc;
  const w = deck.slideWidth;
  const h = deck.slideHeight;

  const layout = slide.layoutPath ? deck.layouts.get(slide.layoutPath) : undefined;
  const master = slide.masterPath ? deck.masters.get(slide.masterPath) : undefined;

  const sources: Array<{ xml?: XmlNode; rels?: Map<string, string> }> = [
    { xml: slide.slideXml, rels: slide.rels },
    { xml: layout?.xml, rels: layout?.rels },
    { xml: master?.xml, rels: master?.rels },
  ];

  // Default crisp white slide background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);

  for (const src of sources) {
    const bg = findChild(findChild(src.xml, 'cSld'), 'bg');
    if (!bg) continue;

    const bgPr = findChild(bg, 'bgPr');
    if (bgPr) {
      const blipFill = findChild(bgPr, 'blipFill');
      if (blipFill && src.rels) {
        const rId = getAttr(findChild(blipFill, 'blip'), 'embed');
        const target = rId ? src.rels.get(rId) : undefined;
        if (target) {
          const img = await getDecodedMedia(rc, target);
          if (img) {
            ctx.drawImage(img, 0, 0, w, h);
            return;
          }
        }
      }
      const fill = createFillStyle(rc, bgPr, w, h);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, w, h);
        return;
      }
    }

    const bgRef = findChild(bg, 'bgRef');
    if (bgRef) {
      const clr = resolveOoxmlColor(bgRef, rc.theme, rc.colorMap)?.css;
      if (clr) {
        ctx.fillStyle = clr;
        ctx.fillRect(0, 0, w, h);
        return;
      }
    }
  }
}

/**
 * Renders a single slide of a parsed `PptxDeck` onto an HTML5 Canvas and returns a PNG Blob + ObjectURL.
 */
const DEFAULT_PPT_STAGE_MIN_WIDTH = 1440;

/**
 * Single source of truth for converting PPTX logical slide units (96 DPI) into actual
 * rendered PNG bitmap dimensions. Separates logical page units from raster pixel space.
 */
export function computePptxRenderPixelSize(
  logicalWidth: number,
  logicalHeight: number,
  options?: { targetWidth?: number; pixelRatio?: number }
): {
  pixelWidth: number;
  pixelHeight: number;
  scale: number;
} {
  const safeLogicalW = Math.max(1, logicalWidth);
  const safeLogicalH = Math.max(1, logicalHeight);
  const requestedWidth =
    options?.targetWidth ?? Math.max(DEFAULT_PPT_STAGE_MIN_WIDTH, safeLogicalW);
  const targetWidth = Math.max(64, Math.round(requestedWidth));
  const targetHeight = Math.max(
    36,
    Math.round((targetWidth * safeLogicalH) / safeLogicalW)
  );
  const ratio = Math.max(1, options?.pixelRatio ?? 1);
  const pixelWidth = Math.max(1, Math.round(targetWidth * ratio));
  const pixelHeight = Math.max(1, Math.round(targetHeight * ratio));
  const scale = pixelWidth / safeLogicalW;
  return { pixelWidth, pixelHeight, scale };
}

export async function renderPptxSlide(
  deck: PptxDeck,
  slideIndex: number,
  options?: PptxRenderOptions,
  sharedImageCache?: Map<string, DecodedImage | null>
): Promise<PptxRenderResult> {
  if (options?.signal?.aborted) {
    throw new PptxParseError('ABORTED', '已取消幻灯片渲染');
  }
  const slide = deck.slides[slideIndex];
  if (!slide) {
    throw new PptxParseError('PARSE_FAILED', `幻灯片索引越界：${slideIndex}`);
  }
  if (typeof document === 'undefined') {
    throw new PptxParseError('PARSE_FAILED', '当前运行环境不支持 Canvas 幻灯片渲染');
  }

  const { pixelWidth, pixelHeight, scale } = computePptxRenderPixelSize(
    deck.slideWidth,
    deck.slideHeight,
    {
      targetWidth: options?.targetWidth ?? deck.slideWidth,
      pixelRatio: options?.pixelRatio,
    }
  );

  const canvas = document.createElement('canvas');
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new PptxParseError('PARSE_FAILED', '无法初始化 2D Canvas 渲染上下文');
  }

  ctx.scale(scale, scale);

  const master = slide.masterPath ? deck.masters.get(slide.masterPath) : undefined;
  const layout = slide.layoutPath ? deck.layouts.get(slide.layoutPath) : undefined;

  const rc: RenderContext = {
    deck,
    ctx,
    theme: deck.theme,
    colorMap: master?.colorMap,
    imageCache: sharedImageCache ?? new Map(),
    signal: options?.signal,
  };

  // 1. Background (slide > layout > master > white)
  await renderBackground(rc, slide);

  // 2. Master & Layout non-placeholder shapes (respecting showMasterSp="0")
  const slideShowMaster = getAttr(slide.slideXml, 'showMasterSp') !== '0';
  const layoutShowMaster = getAttr(layout?.xml, 'showMasterSp') !== '0';

  if (slideShowMaster && layoutShowMaster && master) {
    const masterTree = findChild(findChild(master.xml, 'cSld'), 'spTree');
    if (masterTree) {
      await renderSpTreeChildren(rc, masterTree, master.rels, slide, true);
    }
  }
  if (slideShowMaster && layout) {
    const layoutTree = findChild(findChild(layout.xml, 'cSld'), 'spTree');
    if (layoutTree) {
      await renderSpTreeChildren(rc, layoutTree, layout.rels, slide, true);
    }
  }

  // 3. Slide own shapes/images/tables/groups
  const slideTree = findChild(findChild(slide.slideXml, 'cSld'), 'spTree');
  if (slideTree) {
    await renderSpTreeChildren(rc, slideTree, slide.rels, slide, false);
  }

  // Convert canvas to PNG Blob
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new PptxParseError('PARSE_FAILED', '幻灯片画面导出失败'));
      },
      'image/png'
    );
  });

  const url = URL.createObjectURL(blob);

  return {
    slideId: slide.slideId,
    slideNumber: slide.slideNumber,
    blob,
    url,
    width: canvas.width,
    height: canvas.height,
    logicalWidth: deck.slideWidth,
    logicalHeight: deck.slideHeight,
    warnings: slide.warnings,
  };
}

/**
 * Priority + lazy thumbnail cache for an open PPTX deck.
 * Ensures the active slide renders immediately while other slide thumbnails
 * render lazily on demand without blocking the main thread.
 */
export class PptxRenderCache {
  readonly deck: PptxDeck;
  private stageCache = new Map<string, PptxRenderResult>();
  private thumbCache = new Map<string, PptxRenderResult>();
  private inFlight = new Map<string, Promise<PptxRenderResult>>();
  private imageCache = new Map<string, DecodedImage | null>();
  private disposed = false;

  constructor(deck: PptxDeck) {
    this.deck = deck;
  }

  getCachedStage(slideId: string): PptxRenderResult | undefined {
    return this.stageCache.get(slideId);
  }

  getCachedThumb(slideId: string): PptxRenderResult | undefined {
    return this.thumbCache.get(slideId);
  }

  async renderStage(
    slideIndex: number,
    options?: { targetWidth?: number; signal?: AbortSignal }
  ): Promise<PptxRenderResult> {
    const slide = this.deck.slides[slideIndex];
    if (!slide) {
      throw new PptxParseError('PARSE_FAILED', `幻灯片索引越界：${slideIndex}`);
    }
    const cached = this.stageCache.get(slide.slideId);
    if (cached) return cached;

    const key = `stage:${slide.slideId}`;
    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const targetWidth =
      options?.targetWidth ??
      Math.max(DEFAULT_PPT_STAGE_MIN_WIDTH, this.deck.slideWidth);
    const task = renderPptxSlide(
      this.deck,
      slideIndex,
      { targetWidth, signal: options?.signal },
      this.imageCache
    ).then((res) => {
      this.inFlight.delete(key);
      if (this.disposed) {
        URL.revokeObjectURL(res.url);
        return res;
      }
      this.stageCache.set(slide.slideId, res);
      return res;
    }).catch((err) => {
      this.inFlight.delete(key);
      throw err;
    });

    this.inFlight.set(key, task);
    return task;
  }

  async renderThumb(
    slideIndex: number,
    options?: { targetWidth?: number; signal?: AbortSignal }
  ): Promise<PptxRenderResult> {
    const slide = this.deck.slides[slideIndex];
    if (!slide) {
      throw new PptxParseError('PARSE_FAILED', `幻灯片索引越界：${slideIndex}`);
    }
    const cached = this.thumbCache.get(slide.slideId);
    if (cached) return cached;

    const key = `thumb:${slide.slideId}`;
    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const targetWidth = options?.targetWidth ?? 320;
    const task = renderPptxSlide(
      this.deck,
      slideIndex,
      { targetWidth, signal: options?.signal },
      this.imageCache
    ).then((res) => {
      this.inFlight.delete(key);
      if (this.disposed) {
        URL.revokeObjectURL(res.url);
        return res;
      }
      this.thumbCache.set(slide.slideId, res);
      return res;
    }).catch((err) => {
      this.inFlight.delete(key);
      throw err;
    });

    this.inFlight.set(key, task);
    return task;
  }

  /**
   * Evicts full-resolution stage bitmaps for inactive PPT documents to keep browser
   * memory bounded when many decks are open simultaneously. Lightweight thumbnails
   * remain cached, and evicted slides re-render transparently on next activation.
   */
  evictStageBitmaps(keepSlideIds?: Set<string>): void {
    for (const [slideId, res] of this.stageCache.entries()) {
      if (keepSlideIds?.has(slideId)) continue;
      URL.revokeObjectURL(res.url);
      this.stageCache.delete(slideId);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const r of this.stageCache.values()) {
      URL.revokeObjectURL(r.url);
    }
    for (const r of this.thumbCache.values()) {
      URL.revokeObjectURL(r.url);
    }
    this.stageCache.clear();
    this.thumbCache.clear();
    this.inFlight.clear();
    for (const img of this.imageCache.values()) {
      if (img && 'close' in img && typeof img.close === 'function') {
        img.close();
      }
    }
    this.imageCache.clear();
  }
}

export { normalizeArchivePath };
