export { parsePptxBuffer } from './pptxParser';
export {
  renderPptxSlide,
  PptxRenderCache,
  computePptxRenderPixelSize,
} from './pptxRenderer';
export {
  disambiguatePptDisplayLabel,
  type PptDocumentSession,
  type PptDocumentTabItem,
} from './pptDocumentSession';
export {
  PptSlideIntegrityError,
  isPptSlideIntegrityError,
  validatePptSlideIntegrity,
  detectUnmatchedPptSlides,
  formatUnmatchedPptAnnotationsText,
  type UnmatchedPptSlideRecord,
} from './slideIntegrity';
export { parseXml, findChild, findChildren, findAll, getAttr, collectText } from './xmlParser';
export { resolveOoxmlColor, DEFAULT_PPTX_THEME } from './colorUtils';
export {
  PptxParseError,
  type PptxDeck,
  type PptxErrorCode,
  type PptxLayoutData,
  type PptxMasterData,
  type PptxParseOptions,
  type PptxPlaceholderInfo,
  type PptxProgress,
  type PptxRenderOptions,
  type PptxRenderResult,
  type PptxSlideDescriptor,
  type PptxSlideWarning,
  type PptxTheme,
  type PptxTransform,
  type PptxWarningCode,
} from './types';
