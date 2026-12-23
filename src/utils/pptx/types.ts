import type { XmlNode } from './xmlParser';

export type PptxErrorCode =
  | 'LEGACY_PPT'
  | 'ENCRYPTED_PPTX'
  | 'INVALID_ZIP'
  | 'NOT_A_PPTX'
  | 'EMPTY_DECK'
  | 'ABORTED'
  | 'PARSE_FAILED';

export class PptxParseError extends Error {
  readonly code: PptxErrorCode;

  constructor(code: PptxErrorCode, message: string) {
    super(message);
    this.name = 'PptxParseError';
    this.code = code;
  }
}

export type PptxWarningCode =
  | 'chart'
  | 'smartart'
  | 'equation'
  | 'media'
  | 'ole'
  | 'unsupported_image'
  | 'unsupported_shape'
  | 'animation'
  | 'missing_media';

export interface PptxSlideWarning {
  code: PptxWarningCode;
  message: string;
  count?: number;
  /** Object-level risk descriptions for this slide */
  details?: string[];
}

export interface PptxTheme {
  colors: Record<string, string>; // key -> #RRGGBB
  majorFontLatin: string;
  majorFontEa: string;
  minorFontLatin: string;
  minorFontEa: string;
}

export interface PptxTransform {
  x: number; // logical slide px (96 DPI)
  y: number;
  w: number;
  h: number;
  rotDeg: number;
  flipH: boolean;
  flipV: boolean;
}

export interface PptxPlaceholderInfo {
  type: string;
  idx?: string;
  xfrm?: PptxTransform;
  defaultFontSizePt?: number;
  defaultBold?: boolean;
  defaultColor?: string;
  defaultAlign?: 'left' | 'center' | 'right' | 'justify';
}

export interface PptxSlideDescriptor {
  /** Stable identifier within the deck (e.g. "slide-256" or "slide-1") */
  slideId: string;
  /** 1-based slide number in presentation order */
  slideNumber: number;
  /** Archive path, e.g. "ppt/slides/slide1.xml" */
  slidePath: string;
  /** Resolved layout path if available */
  layoutPath?: string;
  /** Resolved master path if available */
  masterPath?: string;
  /** Extracted slide title or first text snippet (fallback: "第 N 页") */
  title: string;
  /** True when the slide has no visible content shapes/media */
  isBlank: boolean;
  /** True when slide contains OOXML timing/transition nodes */
  hasAnimations: boolean;
  /** Warnings for elements that cannot be 100% faithfully rendered in static preview */
  warnings: PptxSlideWarning[];
  /** Parsed XML root for fast on-demand rendering */
  slideXml: XmlNode;
  /** Resolved relationships for this slide (rId -> archive path) */
  rels: Map<string, string>;
}

export interface PptxLayoutData {
  path: string;
  xml: XmlNode;
  rels: Map<string, string>;
  masterPath?: string;
  placeholders: Map<string, PptxPlaceholderInfo>;
}

export interface PptxMasterData {
  path: string;
  xml: XmlNode;
  rels: Map<string, string>;
  themePath?: string;
  colorMap: Record<string, string>;
  placeholders: Map<string, PptxPlaceholderInfo>;
}

export interface PptxDeck {
  fileName: string;
  /** Logical slide width in px at 96 DPI (e.g. 1280 for 16:9, 960 for 4:3) */
  slideWidth: number;
  /** Logical slide height in px at 96 DPI (e.g. 720) */
  slideHeight: number;
  /** Aspect ratio label, e.g. "16:9", "4:3", or "自定义" */
  aspectRatioLabel: string;
  /** Total slide count */
  slideCount: number;
  /** True if any slide in the deck contains animations or transitions */
  hasAnyAnimations: boolean;
  /** Summary of unsupported/degraded elements across the whole deck */
  deckNotices: string[];
  theme: PptxTheme;
  slides: PptxSlideDescriptor[];
  layouts: Map<string, PptxLayoutData>;
  masters: Map<string, PptxMasterData>;
  /** Raw unzipped entries (kept in memory for lazy image/slide decoding) */
  entries: Map<string, Uint8Array>;
}

export interface PptxProgress {
  stage: 'unzip' | 'metadata' | 'slides' | 'render';
  current: number;
  total: number;
  message: string;
}

export interface PptxParseOptions {
  fileName?: string;
  signal?: AbortSignal;
  onProgress?: (progress: PptxProgress) => void;
}

export interface PptxRenderOptions {
  /** Target output width in pixels (height is computed strictly from slideWidth/slideHeight) */
  targetWidth?: number;
  /** Maximum pixel ratio multiplier (defaults to 1) */
  pixelRatio?: number;
  signal?: AbortSignal;
}

export interface PptxRenderResult {
  slideId: string;
  slideNumber: number;
  blob: Blob;
  url: string;
  /** Actual rendered PNG bitmap pixel width (matches decoded img.naturalWidth) */
  width: number;
  /** Actual rendered PNG bitmap pixel height (matches decoded img.naturalHeight) */
  height: number;
  /** Original PPTX logical slide width at 96 DPI (e.g. 1280 or 960) */
  logicalWidth: number;
  /** Original PPTX logical slide height at 96 DPI (e.g. 720) */
  logicalHeight: number;
  warnings: PptxSlideWarning[];
}
