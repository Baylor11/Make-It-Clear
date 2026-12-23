import { parseZipBytes } from '../zipBuilder';
import { DEFAULT_PPTX_THEME, resolveOoxmlColor } from './colorUtils';
import { SUPPORTED_PRESET_GEOMETRIES } from './presetGeometries';
import {
  PptxParseError,
  type PptxDeck,
  type PptxLayoutData,
  type PptxMasterData,
  type PptxParseOptions,
  type PptxPlaceholderInfo,
  type PptxSlideDescriptor,
  type PptxSlideWarning,
  type PptxTheme,
  type PptxTransform,
  type PptxWarningCode,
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

const EMU_PER_PX = 9525; // 914400 EMU/inch / 96 px/inch
const UNSUPPORTED_IMG_EXTS = new Set(['emf', 'wmf', 'tif', 'tiff', 'eps']);

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new PptxParseError('ABORTED', '已取消导入演示文稿');
  }
}

/**
 * Checks whether binary starts with OLE2 Compound Document signature (D0 CF 11 E0 A1 B1 1A E1).
 * Both legacy `.ppt` and password-encrypted `.pptx` use OLE2 containers.
 */
function detectOle2Kind(bytes: Uint8Array): 'encrypted_pptx' | 'legacy_ppt' | null {
  if (bytes.byteLength < 8) return null;
  if (
    bytes[0] !== 0xd0 ||
    bytes[1] !== 0xcf ||
    bytes[2] !== 0x11 ||
    bytes[3] !== 0xe0 ||
    bytes[4] !== 0xa1 ||
    bytes[5] !== 0xb1 ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0xe1
  ) {
    return null;
  }

  // Scan up to first 128 KB for UTF-16LE "EncryptedPackage" or "EncryptionInfo"
  const scanLen = Math.min(bytes.byteLength, 131072);
  let utf16Ascii = '';
  for (let i = 0; i + 1 < scanLen; i += 2) {
    const lo = bytes[i];
    const hi = bytes[i + 1];
    if (hi === 0 && lo >= 32 && lo <= 126) {
      utf16Ascii += String.fromCharCode(lo);
    } else {
      utf16Ascii += ' ';
    }
  }
  if (
    utf16Ascii.includes('EncryptedPackage') ||
    utf16Ascii.includes('EncryptionInfo')
  ) {
    return 'encrypted_pptx';
  }
  return 'legacy_ppt';
}

export function normalizeArchivePath(basePath: string, target: string): string {
  if (!target) return '';
  if (target.startsWith('/')) {
    return target.slice(1);
  }
  const baseParts = basePath.split('/');
  baseParts.pop(); // remove filename
  for (const part of target.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join('/');
}

function getRelsPath(partPath: string): string {
  const slashIdx = partPath.lastIndexOf('/');
  if (slashIdx < 0) return `_rels/${partPath}.rels`;
  const dir = partPath.slice(0, slashIdx);
  const file = partPath.slice(slashIdx + 1);
  return `${dir}/_rels/${file}.rels`;
}

function getArchiveEntry(
  entries: Map<string, Uint8Array>,
  path: string
): Uint8Array | undefined {
  const exact = entries.get(path);
  if (exact) return exact;
  const lower = path.toLowerCase();
  for (const [k, v] of entries.entries()) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function readTextEntry(entries: Map<string, Uint8Array>, path: string): string | null {
  const raw = getArchiveEntry(entries, path);
  if (!raw) return null;
  return new TextDecoder('utf-8').decode(raw);
}

function readXmlEntry(entries: Map<string, Uint8Array>, path: string): XmlNode | null {
  const txt = readTextEntry(entries, path);
  if (!txt) return null;
  return parseXml(txt);
}

interface RelEntry {
  id: string;
  type: string;
  target: string;
  targetMode?: string;
}

function parseRels(entries: Map<string, Uint8Array>, partPath: string): RelEntry[] {
  const relsXml = readXmlEntry(entries, getRelsPath(partPath));
  if (!relsXml) return [];
  const rels: RelEntry[] = [];
  for (const relNode of findChildren(relsXml, 'Relationship')) {
    const id = getAttr(relNode, 'Id') ?? '';
    const type = getAttr(relNode, 'Type') ?? '';
    const target = getAttr(relNode, 'Target') ?? '';
    const targetMode = getAttr(relNode, 'TargetMode');
    if (id && target) {
      rels.push({
        id,
        type,
        target: targetMode === 'External' ? target : normalizeArchivePath(partPath, target),
        targetMode,
      });
    }
  }
  return rels;
}

export function parseTransform(xfrmNode: XmlNode | undefined): PptxTransform | undefined {
  if (!xfrmNode) return undefined;
  const off = findChild(xfrmNode, 'off');
  const ext = findChild(xfrmNode, 'ext');
  if (!off || !ext) return undefined;

  const x = parseInt(getAttr(off, 'x') ?? '0', 10) / EMU_PER_PX;
  const y = parseInt(getAttr(off, 'y') ?? '0', 10) / EMU_PER_PX;
  const w = parseInt(getAttr(ext, 'cx') ?? '0', 10) / EMU_PER_PX;
  const h = parseInt(getAttr(ext, 'cy') ?? '0', 10) / EMU_PER_PX;
  const rotRaw = parseInt(getAttr(xfrmNode, 'rot') ?? '0', 10);
  const rotDeg = Number.isFinite(rotRaw) ? rotRaw / 60000 : 0;
  const flipH = getAttr(xfrmNode, 'flipH') === '1' || getAttr(xfrmNode, 'flipH') === 'true';
  const flipV = getAttr(xfrmNode, 'flipV') === '1' || getAttr(xfrmNode, 'flipV') === 'true';

  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
    return undefined;
  }
  return { x, y, w, h, rotDeg, flipH, flipV };
}

function parseTheme(entries: Map<string, Uint8Array>, themePath?: string): PptxTheme {
  const theme: PptxTheme = {
    colors: { ...DEFAULT_PPTX_THEME.colors },
    majorFontLatin: DEFAULT_PPTX_THEME.majorFontLatin,
    majorFontEa: DEFAULT_PPTX_THEME.majorFontEa,
    minorFontLatin: DEFAULT_PPTX_THEME.minorFontLatin,
    minorFontEa: DEFAULT_PPTX_THEME.minorFontEa,
  };

  const resolvedPath =
    themePath ??
    Array.from(entries.keys()).find((k) => /^ppt\/theme\/theme\d+\.xml$/i.test(k));
  if (!resolvedPath) return theme;

  const xml = readXmlEntry(entries, resolvedPath);
  if (!xml) return theme;

  const themeElements = findChild(xml, 'themeElements');
  const clrScheme = findChild(themeElements, 'clrScheme');
  if (clrScheme) {
    for (const child of clrScheme.children) {
      const srgb = findChild(child, 'srgbClr');
      const sys = findChild(child, 'sysClr');
      const hex = srgb
        ? getAttr(srgb, 'val')
        : sys
          ? getAttr(sys, 'lastClr')
          : undefined;
      if (hex) {
        theme.colors[child.localName] = `#${hex.replace('#', '')}`;
      }
    }
    // Standard aliases
    if (theme.colors.dk1) theme.colors.tx1 = theme.colors.dk1;
    if (theme.colors.lt1) theme.colors.bg1 = theme.colors.lt1;
    if (theme.colors.dk2) theme.colors.tx2 = theme.colors.dk2;
    if (theme.colors.lt2) theme.colors.bg2 = theme.colors.lt2;
  }

  const fontScheme = findChild(themeElements, 'fontScheme');
  if (fontScheme) {
    const major = findChild(fontScheme, 'majorFont');
    const minor = findChild(fontScheme, 'minorFont');
    const majorLatin = getAttr(findChild(major, 'latin'), 'typeface');
    const majorEa = getAttr(findChild(major, 'ea'), 'typeface');
    const minorLatin = getAttr(findChild(minor, 'latin'), 'typeface');
    const minorEa = getAttr(findChild(minor, 'ea'), 'typeface');
    if (majorLatin && !majorLatin.startsWith('+')) theme.majorFontLatin = majorLatin;
    if (majorEa && !majorEa.startsWith('+')) theme.majorFontEa = majorEa;
    if (minorLatin && !minorLatin.startsWith('+')) theme.minorFontLatin = minorLatin;
    if (minorEa && !minorEa.startsWith('+')) theme.minorFontEa = minorEa;
  }

  return theme;
}

function extractPlaceholders(
  rootXml: XmlNode,
  theme: PptxTheme,
  colorMap?: Record<string, string>
): Map<string, PptxPlaceholderInfo> {
  const map = new Map<string, PptxPlaceholderInfo>();
  const cSld = findChild(rootXml, 'cSld');
  const spTree = findChild(cSld, 'spTree');
  if (!spTree) return map;

  for (const sp of findChildren(spTree, 'sp')) {
    const nvSpPr = findChild(sp, 'nvSpPr');
    const nvPr = findChild(nvSpPr, 'nvPr');
    const ph = findChild(nvPr, 'ph');
    if (!ph) continue;

    const type = getAttr(ph, 'type') ?? 'body';
    const idx = getAttr(ph, 'idx');
    const spPr = findChild(sp, 'spPr');
    const xfrm = parseTransform(findChild(spPr, 'xfrm'));

    // Inspect default text style from lstStyle > lvl1pPr > defRPr
    const txBody = findChild(sp, 'txBody');
    const lstStyle = findChild(txBody, 'lstStyle');
    const lvl1 = findChild(lstStyle, 'lvl1pPr');
    const defRPr = findChild(lvl1, 'defRPr');
    const szRaw = parseInt(getAttr(defRPr, 'sz') ?? '', 10);
    const defaultFontSizePt = Number.isFinite(szRaw) ? szRaw / 100 : undefined;
    const bAttr = getAttr(defRPr, 'b');
    const defaultBold = bAttr === '1' || bAttr === 'true' ? true : undefined;
    const color = resolveOoxmlColor(findChild(defRPr, 'solidFill'), theme, colorMap)?.css;
    const algnAttr = getAttr(lvl1, 'algn');
    const defaultAlign =
      algnAttr === 'ctr'
        ? 'center'
        : algnAttr === 'r'
          ? 'right'
          : algnAttr === 'just'
            ? 'justify'
            : algnAttr === 'l'
              ? 'left'
              : undefined;

    const info: PptxPlaceholderInfo = {
      type,
      idx,
      xfrm,
      defaultFontSizePt,
      defaultBold,
      defaultColor: color,
      defaultAlign,
    };

    if (idx !== undefined) {
      map.set(`${type}:${idx}`, info);
      map.set(`idx:${idx}`, info);
    }
    if (!map.has(type)) {
      map.set(type, info);
    }
  }

  return map;
}

function computeAspectRatioLabel(w: number, h: number): string {
  if (h <= 0) return '自定义';
  const ratio = w / h;
  if (Math.abs(ratio - 16 / 9) < 0.04) return '16:9';
  if (Math.abs(ratio - 4 / 3) < 0.04) return '4:3';
  if (Math.abs(ratio - 16 / 10) < 0.04) return '16:10';
  return '自定义';
}

function addWarningCount(
  counts: Map<PptxWarningCode, number>,
  code: PptxWarningCode
): void {
  counts.set(code, (counts.get(code) ?? 0) + 1);
}

const WARNING_LABELS: Record<PptxWarningCode, string> = {
  chart: '含图表元素（静态预览按缓存数据绘制或展示占位，复杂样式请核对原稿）',
  smartart: '含 SmartArt 图形（静态预览可能与原版排版存在差异）',
  equation: '含数学公式（静态预览可能无法完整还原公式排版）',
  media: '含音视频媒体（静态预览不支持播放）',
  ole: '含嵌入对象（OLE 对象在静态预览中以占位框展示）',
  unsupported_image: '含 EMF/WMF/TIFF 等特殊矢量或位图格式（浏览器无法直接解码）',
  unsupported_shape: '含暂不支持的预设图形轮廓（预览仅显示虚线边界框，请核对原稿）',
  missing_media: '部分媒体资源缺失或路径无法解析',
  animation: '含动画或切换效果（静态预览不播放动画）',
};

function addWarningDetail(
  detailsMap: Map<PptxWarningCode, string[]>,
  code: PptxWarningCode,
  detail: string
): void {
  const list = detailsMap.get(code) ?? [];
  if (list.length < 12) {
    list.push(detail);
    detailsMap.set(code, list);
  }
}

function collectSpTreeVisualNodes(container: XmlNode, out: XmlNode[] = []): XmlNode[] {
  for (const child of container.children) {
    const name = child.localName;
    if (name === 'AlternateContent') {
      const fallback = findChild(child, 'Fallback');
      const choice = findChild(child, 'Choice');
      if (fallback && fallback.children.length > 0) {
        collectSpTreeVisualNodes(fallback, out);
      } else if (choice && choice.children.length > 0) {
        collectSpTreeVisualNodes(choice, out);
      }
      continue;
    }
    out.push(child);
  }
  return out;
}

function inspectSlide(
  slideXml: XmlNode,
  slideNumber: number,
  rels: Map<string, string>,
  entries: Map<string, Uint8Array>
): {
  title: string;
  isBlank: boolean;
  hasAnimations: boolean;
  warnings: PptxSlideWarning[];
} {
  const warningCounts = new Map<PptxWarningCode, number>();
  const warningDetails = new Map<PptxWarningCode, string[]>();

  const hasTiming = Boolean(findChild(slideXml, 'timing'));
  const hasTransition = Boolean(findChild(slideXml, 'transition'));
  const hasAnimations = hasTiming || hasTransition;

  // Extract title & check blankness (including elements wrapped in mc:AlternateContent)
  const cSld = findChild(slideXml, 'cSld');
  const spTree = findChild(cSld, 'spTree');
  let title = '';
  let fallbackText = '';
  let visibleElementCount = 0;

  if (spTree) {
    const visualChildren = collectSpTreeVisualNodes(spTree);
    for (const child of visualChildren) {
      const name = child.localName;
      if (name === 'nvGrpSpPr' || name === 'grpSpPr') continue;
      if (name === 'sp') {
        const nvSpPr = findChild(child, 'nvSpPr');
        const ph = findChild(findChild(nvSpPr, 'nvPr'), 'ph');
        const phType = getAttr(ph, 'type');
        const txt = collectText(findChild(child, 'txBody')).replace(/\s+/g, ' ').trim();
        if (txt) {
          visibleElementCount++;
          if (!title && (phType === 'title' || phType === 'ctrTitle')) {
            title = txt;
          } else if (!fallbackText) {
            fallbackText = txt;
          }
        } else {
          // Shape without text might still have a visible fill or stroke
          const spPr = findChild(child, 'spPr');
          const hasFill = Boolean(
            findChild(spPr, 'solidFill') ||
              findChild(spPr, 'gradFill') ||
              findChild(spPr, 'blipFill')
          );
          const hasLn = Boolean(findChild(spPr, 'ln'));
          if (hasFill || hasLn) {
            visibleElementCount++;
          }
        }
      } else if (
        name === 'pic' ||
        name === 'grpSp' ||
        name === 'graphicFrame' ||
        name === 'cxnSp'
      ) {
        visibleElementCount++;
      }
    }
  }

  // Detect charts, SmartArt, equations, media, OLE, unsupported images & unknown preset shapes
  for (const gf of findAll(slideXml, 'graphicFrame')) {
    const objName =
      getAttr(findChild(findChild(gf, 'nvGraphicFramePr'), 'cNvPr'), 'name') ||
      '图形对象';
    const gd = findChild(findChild(gf, 'graphic'), 'graphicData');
    if (!gd) continue;
    const uri = getAttr(gd, 'uri') ?? '';
    const chartRef = findChild(gd, 'chart');
    if (uri.includes('/chart') || chartRef) {
      addWarningCount(warningCounts, 'chart');
      const rId = getAttr(chartRef, 'id');
      const chartPath = rId ? rels.get(rId) : undefined;
      const chartXml = chartPath ? readXmlEntry(entries, chartPath) : null;
      const plotArea = chartXml ? findAll(chartXml, 'plotArea')[0] : undefined;
      const chartTitle =
        (chartXml
          ? collectText(findAll(chartXml, 'title')[0]).replace(/\s+/g, ' ').trim()
          : '') || objName;
      if (plotArea) {
        const supportedTag =
          findChild(plotArea, 'barChart') ||
          findChild(plotArea, 'bar3DChart') ||
          findChild(plotArea, 'lineChart') ||
          findChild(plotArea, 'line3DChart') ||
          findChild(plotArea, 'areaChart') ||
          findChild(plotArea, 'pieChart') ||
          findChild(plotArea, 'doughnutChart') ||
          findChild(plotArea, 'scatterChart');
        if (supportedTag) {
          addWarningDetail(
            warningDetails,
            'chart',
            `图表「${chartTitle}」：已按缓存数据绘制静态预览，坐标轴样式/图例请核对原稿`
          );
        } else {
          const unknownChartTag =
            plotArea.children.find((c) => c.localName.endsWith('Chart'))?.localName ??
            '未知图表';
          addWarningDetail(
            warningDetails,
            'chart',
            `图表「${chartTitle}」（${unknownChartTag}）：当前图表类型暂无法直接绘制，仅显示占位框，请核对原稿`
          );
        }
      } else {
        addWarningDetail(
          warningDetails,
          'chart',
          `图表「${chartTitle}」：缺少图表缓存数据，仅显示占位框，请核对原稿`
        );
      }
    } else if (uri.includes('/diagram') || findChild(gd, 'relIds')) {
      addWarningCount(warningCounts, 'smartart');
      addWarningDetail(
        warningDetails,
        'smartart',
        `SmartArt「${objName}」：静态预览可能与原版排版存在差异`
      );
    } else if (uri.includes('/oleObject') || findChild(gd, 'oleObj')) {
      addWarningCount(warningCounts, 'ole');
      addWarningDetail(
        warningDetails,
        'ole',
        `嵌入对象「${objName}」：请核对原稿 PPTX`
      );
    }
  }

  // Inspect all shapes for unknown preset geometries (not in SUPPORTED_PRESET_GEOMETRIES and no custGeom)
  const inspectShapesRecursive = (container: XmlNode) => {
    const visualChildren = collectSpTreeVisualNodes(container);
    for (const child of visualChildren) {
      if (child.localName === 'grpSp') {
        inspectShapesRecursive(child);
      } else if (child.localName === 'sp' || child.localName === 'cxnSp') {
        const spPr = findChild(child, 'spPr');
        if (!spPr) continue;
        if (findChild(spPr, 'custGeom')) continue;
        const prstGeom = findChild(spPr, 'prstGeom');
        const prst = getAttr(prstGeom, 'prst');
        if (prst && !SUPPORTED_PRESET_GEOMETRIES.has(prst)) {
          const shapeName =
            getAttr(
              findChild(
                findChild(child, 'nvSpPr') ?? findChild(child, 'nvCxnSpPr'),
                'cNvPr'
              ),
              'name'
            ) || prst;
          addWarningCount(warningCounts, 'unsupported_shape');
          addWarningDetail(
            warningDetails,
            'unsupported_shape',
            `形状「${shapeName}」（预设 ${prst}）：暂不支持该轮廓，预览仅显示虚线边界框`
          );
        }
      }
    }
  };
  if (spTree) {
    inspectShapesRecursive(spTree);
  }

  const oleNodes = findAll(slideXml, 'oleObj');
  if (oleNodes.length > 0 && !warningCounts.has('ole')) {
    warningCounts.set('ole', oleNodes.length);
  }

  const mathNodes = [
    ...findAll(slideXml, 'oMath'),
    ...findAll(slideXml, 'oMathPara'),
  ];
  if (mathNodes.length > 0) {
    warningCounts.set('equation', mathNodes.length);
  }

  const mediaNodes = [
    ...findAll(slideXml, 'videoFile'),
    ...findAll(slideXml, 'audioFile'),
    ...findAll(slideXml, 'wavAudioFile'),
    ...findAll(slideXml, 'quickTimeFile'),
  ];
  if (mediaNodes.length > 0) {
    warningCounts.set('media', mediaNodes.length);
  }

  for (const blip of findAll(slideXml, 'blip')) {
    const rId = getAttr(blip, 'embed');
    if (!rId) continue;
    const target = rels.get(rId);
    if (!target || !getArchiveEntry(entries, target)) {
      addWarningCount(warningCounts, 'missing_media');
      continue;
    }
    const ext = target.split('.').pop()?.toLowerCase() ?? '';
    if (UNSUPPORTED_IMG_EXTS.has(ext)) {
      // Check if an a16:svgBlip fallback is attached inside this blip
      const svgBlip = findAll(blip, 'svgBlip')[0];
      const svgRId = getAttr(svgBlip, 'embed');
      const svgTarget = svgRId ? rels.get(svgRId) : undefined;
      if (!svgTarget || !getArchiveEntry(entries, svgTarget)) {
        addWarningCount(warningCounts, 'unsupported_image');
      }
    }
  }

  const warnings: PptxSlideWarning[] = [];
  for (const [code, count] of warningCounts.entries()) {
    const details = warningDetails.get(code);
    warnings.push({
      code,
      count,
      message: WARNING_LABELS[code],
      ...(details && details.length > 0 ? { details } : {}),
    });
  }

  const resolvedTitle = (title || fallbackText || `第 ${slideNumber} 页`).slice(0, 48);

  return {
    title: resolvedTitle,
    isBlank: visibleElementCount === 0,
    hasAnimations,
    warnings,
  };
}

/**
 * Pure-frontend local OOXML `.pptx` parser.
 * Never uploads anything; validates container integrity, preserves exact slide order,
 * resolves theme/masters/layouts, and reports unsupported elements transparently.
 */
export async function parsePptxBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options?: PptxParseOptions
): Promise<PptxDeck> {
  const signal = options?.signal;
  const onProgress = options?.onProgress;
  const fileName = options?.fileName ?? '演示文稿.pptx';

  checkAborted(signal);

  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  // 1. Detect legacy .ppt or Office-encrypted .pptx (OLE2 container)
  const ole2Kind = detectOle2Kind(bytes);
  if (ole2Kind === 'encrypted_pptx') {
    throw new PptxParseError(
      'ENCRYPTED_PPTX',
      '检测到加密的 PPTX 文件，请先在 PowerPoint 或 WPS 中取消密码保护后再导入。'
    );
  }
  if (ole2Kind === 'legacy_ppt') {
    throw new PptxParseError(
      'LEGACY_PPT',
      '暂不支持旧版 .ppt 二进制格式，请在 PowerPoint 或 WPS 中另存为 .pptx 后再打开。'
    );
  }

  onProgress?.({
    stage: 'unzip',
    current: 0,
    total: 1,
    message: '正在本地解压 PPTX 文件…',
  });

  // 2. Unzip OOXML archive locally
  let entries: Map<string, Uint8Array>;
  try {
    entries = await parseZipBytes(bytes, {
      maxEntries: 5000,
      contextLabel: 'PPTX 文件',
      signal,
      onProgress: (current, total) => {
        onProgress?.({
          stage: 'unzip',
          current,
          total,
          message: `正在本地解压 PPTX 文件（${current} / ${total}）…`,
        });
      },
    });
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.message === 'ABORTED')) {
      throw new PptxParseError('ABORTED', '已取消导入演示文稿');
    }
    const msg = err instanceof Error ? err.message : '无法解压该 PPTX 文件';
    if (msg.includes('加密')) {
      throw new PptxParseError('ENCRYPTED_PPTX', msg);
    }
    throw new PptxParseError(
      'INVALID_ZIP',
      `PPTX 文件损坏或压缩结构无效：${msg}`
    );
  }

  checkAborted(signal);

  onProgress?.({
    stage: 'metadata',
    current: 0,
    total: 1,
    message: '正在读取演示文稿结构与主题…',
  });

  // 3. Parse ppt/presentation.xml
  const presXml = readXmlEntry(entries, 'ppt/presentation.xml');
  if (!presXml) {
    throw new PptxParseError(
      'NOT_A_PPTX',
      '该文件不是有效的 PowerPoint (.pptx) 演示文稿（缺少 ppt/presentation.xml）。'
    );
  }

  const sldSz = findChild(presXml, 'sldSz');
  const cxRaw = parseInt(getAttr(sldSz, 'cx') ?? '', 10);
  const cyRaw = parseInt(getAttr(sldSz, 'cy') ?? '', 10);
  const slideWidth = Number.isFinite(cxRaw) && cxRaw > 0 ? Math.round(cxRaw / EMU_PER_PX) : 1280;
  const slideHeight = Number.isFinite(cyRaw) && cyRaw > 0 ? Math.round(cyRaw / EMU_PER_PX) : 720;
  const aspectRatioLabel = computeAspectRatioLabel(slideWidth, slideHeight);

  const presRels = parseRels(entries, 'ppt/presentation.xml');
  const presRelMap = new Map(presRels.map((r) => [r.id, r.target]));

  // Extract ordered slide list from p:sldIdLst
  const sldIdLst = findChild(presXml, 'sldIdLst');
  const sldIdNodes = findChildren(sldIdLst, 'sldId');

  if (sldIdNodes.length === 0) {
    throw new PptxParseError(
      'EMPTY_DECK',
      '该演示文稿不包含任何幻灯片页面。'
    );
  }

  const themeRel = presRels.find((r) => r.type.endsWith('/theme'));
  const theme = parseTheme(entries, themeRel?.target);

  const layouts = new Map<string, PptxLayoutData>();
  const masters = new Map<string, PptxMasterData>();

  const loadMaster = (masterPath: string): PptxMasterData | undefined => {
    const existing = masters.get(masterPath);
    if (existing) return existing;
    const xml = readXmlEntry(entries, masterPath);
    if (!xml) return undefined;
    const relsArr = parseRels(entries, masterPath);
    const rels = new Map(relsArr.map((r) => [r.id, r.target]));
    const masterThemeRel = relsArr.find((r) => r.type.endsWith('/theme'));

    const clrMapNode = findChild(xml, 'clrMap');
    const colorMap: Record<string, string> = {};
    if (clrMapNode) {
      for (const [k, v] of Object.entries(clrMapNode.attrs)) {
        colorMap[k] = v;
      }
    }

    const masterTheme = masterThemeRel?.target
      ? parseTheme(entries, masterThemeRel.target)
      : theme;
    const placeholders = extractPlaceholders(xml, masterTheme, colorMap);

    const data: PptxMasterData = {
      path: masterPath,
      xml,
      rels,
      themePath: masterThemeRel?.target,
      colorMap,
      placeholders,
    };
    masters.set(masterPath, data);
    return data;
  };

  const loadLayout = (layoutPath: string): PptxLayoutData | undefined => {
    const existing = layouts.get(layoutPath);
    if (existing) return existing;
    const xml = readXmlEntry(entries, layoutPath);
    if (!xml) return undefined;
    const relsArr = parseRels(entries, layoutPath);
    const rels = new Map(relsArr.map((r) => [r.id, r.target]));
    const masterRel = relsArr.find((r) => r.type.endsWith('/slideMaster'));
    const master = masterRel?.target ? loadMaster(masterRel.target) : undefined;
    const placeholders = extractPlaceholders(xml, theme, master?.colorMap);

    const data: PptxLayoutData = {
      path: layoutPath,
      xml,
      rels,
      masterPath: master?.path,
      placeholders,
    };
    layouts.set(layoutPath, data);
    return data;
  };

  // 4. Parse slides in exact presentation order
  const slides: PptxSlideDescriptor[] = [];
  let hasAnyAnimations = false;
  const warnedSlideNumbers: number[] = [];

  for (let idx = 0; idx < sldIdNodes.length; idx++) {
    checkAborted(signal);
    const node = sldIdNodes[idx];
    const rId =
      node.attrs['r:id'] ??
      Object.entries(node.attrs).find(([k]) => k.endsWith(':id'))?.[1];
    const numericId = node.attrs['id']; // slide numeric id attribute
    const slidePath = rId ? presRelMap.get(rId) : undefined;

    if (!slidePath) {
      throw new PptxParseError(
        'PARSE_FAILED',
        `无法解析第 ${idx + 1} 页幻灯片的内部引用关系（文件可能已损坏）。`
      );
    }

    const slideXml = readXmlEntry(entries, slidePath);
    if (!slideXml) {
      throw new PptxParseError(
        'PARSE_FAILED',
        `找不到第 ${idx + 1} 页幻灯片数据（${slidePath}），文件可能不完整。`
      );
    }

    const slideRelsArr = parseRels(entries, slidePath);
    const slideRels = new Map(slideRelsArr.map((r) => [r.id, r.target]));
    const layoutRel = slideRelsArr.find((r) => r.type.endsWith('/slideLayout'));
    const layout = layoutRel?.target ? loadLayout(layoutRel.target) : undefined;

    const slideNumber = idx + 1;
    const { title, isBlank, hasAnimations, warnings } = inspectSlide(
      slideXml,
      slideNumber,
      slideRels,
      entries
    );

    if (hasAnimations) hasAnyAnimations = true;
    if (warnings.length > 0) warnedSlideNumbers.push(slideNumber);

    slides.push({
      slideId: numericId ? `slide-${numericId}` : `slide-idx-${slideNumber}`,
      slideNumber,
      slidePath,
      layoutPath: layout?.path,
      masterPath: layout?.masterPath,
      title,
      isBlank,
      hasAnimations,
      warnings,
      slideXml,
      rels: slideRels,
    });

    onProgress?.({
      stage: 'slides',
      current: slideNumber,
      total: sldIdNodes.length,
      message: `正在解析第 ${slideNumber} / ${sldIdNodes.length} 页…`,
    });
  }

  const deckNotices: string[] = [];
  if (hasAnyAnimations) {
    deckNotices.push('静态预览模式：不播放幻灯片动画与切换转场。');
  }
  if (warnedSlideNumbers.length > 0) {
    const previewNums =
      warnedSlideNumbers.length <= 6
        ? warnedSlideNumbers.map((n) => `第 ${n} 页`).join('、')
        : `${warnedSlideNumbers.slice(0, 5).map((n) => `第 ${n} 页`).join('、')}等 ${warnedSlideNumbers.length} 页`;
    deckNotices.push(
      `${previewNums}包含图表、公式、SmartArt 或特殊媒体元素，静态预览可能与原版存在差异。`
    );
  }

  return {
    fileName,
    slideWidth,
    slideHeight,
    aspectRatioLabel,
    slideCount: slides.length,
    hasAnyAnimations,
    deckNotices,
    theme,
    slides,
    layouts,
    masters,
    entries,
  };
}
