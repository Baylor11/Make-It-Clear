import { describe, expect, it } from 'vitest';
import { buildZipBytes, computeCrc32, parseZipBytes } from '../utils/zipBuilder';
import {
  DEFAULT_PPTX_THEME,
  PptSlideIntegrityError,
  PptxParseError,
  computePptxRenderPixelSize,
  detectUnmatchedPptSlides,
  disambiguatePptDisplayLabel,
  formatUnmatchedPptAnnotationsText,
  parsePptxBuffer,
  parseXml,
  resolveOoxmlColor,
  validatePptSlideIntegrity,
} from '../utils/pptx';
import {
  addAnnotation,
  undoAnnotation,
  updateAnnotationText,
} from '../utils/annotationState';
import { computeExportCanvasPlan } from '../utils/coordinates';
import { formatAiPrompt } from '../utils/promptFormatter';
import { buildStructuredExportPayload } from '../utils/structuredExport';
import {
  buildMicrBlobFromActiveWorkspace,
  parseMicrProjectFile,
} from '../utils/projectFile';
import { createImageTabSession } from '../hooks/useMarkHereStore';

const encoder = new TextEncoder();

interface SyntheticSlideInput {
  id: number;
  xml: string;
  relsXml?: string;
}

function buildSyntheticPptx(opts: {
  cx?: number;
  cy?: number;
  slides: SyntheticSlideInput[];
  themeXml?: string;
  extraFiles?: Array<{ name: string; data: Uint8Array | string }>;
}): Uint8Array {
  const cx = opts.cx ?? 12192000; // 1280px (16:9)
  const cy = opts.cy ?? 6858000; // 720px

  const sldIdLst = opts.slides
    .map((s, idx) => `<p:sldId id="${s.id}" r:id="rId${idx + 1}"/>`)
    .join('');

  const presXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>${sldIdLst}</p:sldIdLst>
  <p:sldSz cx="${cx}" cy="${cy}"/>
</p:presentation>`;

  const presRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${opts.slides
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${idx + 1}.xml"/>`
    )
    .join('\n  ')}
  ${
    opts.themeXml
      ? `<Relationship Id="rIdTheme" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>`
      : ''
  }
</Relationships>`;

  const entries: Array<{ name: string; data: Uint8Array }> = [
    { name: 'ppt/presentation.xml', data: encoder.encode(presXml) },
    { name: 'ppt/_rels/presentation.xml.rels', data: encoder.encode(presRels) },
  ];

  if (opts.themeXml) {
    entries.push({ name: 'ppt/theme/theme1.xml', data: encoder.encode(opts.themeXml) });
  }

  opts.slides.forEach((s, idx) => {
    entries.push({
      name: `ppt/slides/slide${idx + 1}.xml`,
      data: encoder.encode(s.xml),
    });
    if (s.relsXml) {
      entries.push({
        name: `ppt/slides/_rels/slide${idx + 1}.xml.rels`,
        data: encoder.encode(s.relsXml),
      });
    }
  });

  for (const extra of opts.extraFiles ?? []) {
    entries.push({
      name: extra.name,
      data: typeof extra.data === 'string' ? encoder.encode(extra.data) : extra.data,
    });
  }

  return buildZipBytes(entries);
}

function makeSimpleTextSlide(title: string, body = ''): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="457200"/><a:ext cx="9144000" cy="1143000"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody>
      </p:sp>
      ${
        body
          ? `<p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="1828800"/><a:ext cx="9144000" cy="3657600"/></a:xfrm></p:spPr>
        <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${body}</a:t></a:r></a:p></p:txBody>
      </p:sp>`
          : ''
      }
    </p:spTree>
  </p:cSld>
</p:sld>`;
}

describe('PPTX Local Parser (v0.4 Phase 3)', () => {
  it('parses a 12-slide 16:9 CJK PPTX in exact presentation order without alphabetic sorting bugs', async () => {
    const slides: SyntheticSlideInput[] = Array.from({ length: 12 }, (_, idx) => ({
      id: 256 + idx,
      xml: makeSimpleTextSlide(`第${idx + 1}页：中文标题 &amp; 方案`, `正文内容 ${idx + 1}`),
    }));

    const themeXml = `<?xml version="1.0" encoding="UTF-8"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <a:themeElements>
    <a:clrScheme name="Custom">
      <a:dk1><a:srgbClr val="112233"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:accent1><a:srgbClr val="3B82F6"/></a:accent1>
    </a:clrScheme>
    <a:fontScheme name="CustomFonts">
      <a:majorFont><a:latin typeface="Inter"/><a:ea typeface="PingFang SC"/></a:majorFont>
      <a:minorFont><a:latin typeface="Inter"/><a:ea typeface="Noto Sans CJK SC"/></a:minorFont>
    </a:fontScheme>
  </a:themeElements>
</a:theme>`;

    const progressStages: string[] = [];
    const bytes = buildSyntheticPptx({ slides, themeXml });
    const deck = await parsePptxBuffer(bytes, {
      fileName: '季度汇报-中文文件名.pptx',
      onProgress: (p) => progressStages.push(p.stage),
    });

    expect(deck.fileName).toBe('季度汇报-中文文件名.pptx');
    expect(deck.slideWidth).toBe(1280);
    expect(deck.slideHeight).toBe(720);
    expect(deck.aspectRatioLabel).toBe('16:9');
    expect(deck.slideCount).toBe(12);
    expect(deck.theme.colors.accent1).toBe('#3B82F6');
    expect(deck.theme.majorFontEa).toBe('PingFang SC');

    // Verify exact order (slide 10 must be index 9, NOT before slide 2)
    expect(deck.slides[0].slideNumber).toBe(1);
    expect(deck.slides[0].title).toBe('第1页：中文标题 & 方案');
    expect(deck.slides[1].title).toBe('第2页：中文标题 & 方案');
    expect(deck.slides[9].slideNumber).toBe(10);
    expect(deck.slides[9].title).toBe('第10页：中文标题 & 方案');
    expect(deck.slides[11].slideNumber).toBe(12);
    expect(deck.slides[11].slideId).toBe('slide-267');

    expect(progressStages).toContain('unzip');
    expect(progressStages).toContain('metadata');
    expect(progressStages).toContain('slides');
  });

  it('parses 4:3 slides and correctly flags blank slides', async () => {
    const blankSlideXml = `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/></p:spTree></p:cSld>
</p:sld>`;

    const bytes = buildSyntheticPptx({
      cx: 9144000, // 960px (4:3)
      cy: 6858000, // 720px
      slides: [
        { id: 300, xml: makeSimpleTextSlide('封面页') },
        { id: 301, xml: blankSlideXml },
      ],
    });

    const deck = await parsePptxBuffer(bytes, { fileName: '4比3演示.pptx' });
    expect(deck.slideWidth).toBe(960);
    expect(deck.slideHeight).toBe(720);
    expect(deck.aspectRatioLabel).toBe('4:3');
    expect(deck.slides[0].isBlank).toBe(false);
    expect(deck.slides[1].isBlank).toBe(true);
    expect(deck.slides[1].title).toBe('第 2 页');
  });

  it('detects charts, SmartArt, equations, media, unsupported EMF images, and animations', async () => {
    const complexSlideXml = `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
       xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
       xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"
       xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr/><p:grpSpPr/>
      <p:graphicFrame>
        <p:xfrm><a:off x="0" y="0"/><a:ext cx="4000000" cy="3000000"/></p:xfrm>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">
            <c:chart r:id="rIdChart1"/>
          </a:graphicData>
        </a:graphic>
      </p:graphicFrame>
      <p:graphicFrame>
        <p:xfrm><a:off x="0" y="0"/><a:ext cx="4000000" cy="3000000"/></p:xfrm>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram">
            <dgm:relIds r:dm="rIdDgm"/>
          </a:graphicData>
        </a:graphic>
      </p:graphicFrame>
      <p:sp>
        <p:txBody><a:p><m:oMath><m:r><m:t>E=mc^2</m:t></m:r></m:oMath></a:p></p:txBody>
      </p:sp>
      <p:pic>
        <p:nvPicPr><p:cNvPr id="8" name="v"/><p:cNvPicPr/><p:nvPr><a:videoFile r:link="rIdVid"/></p:nvPr></p:nvPicPr>
        <p:blipFill><a:blip r:embed="rIdEmf"/></p:blipFill>
        <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/></a:xfrm></p:spPr>
      </p:pic>
    </p:spTree>
  </p:cSld>
  <p:timing><p:tnLst/></p:timing>
</p:sld>`;

    const slideRels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdEmf" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/vector.emf"/>
</Relationships>`;

    const bytes = buildSyntheticPptx({
      slides: [{ id: 400, xml: complexSlideXml, relsXml: slideRels }],
      extraFiles: [{ name: 'ppt/media/vector.emf', data: new Uint8Array([1, 2, 3, 4]) }],
    });

    const deck = await parsePptxBuffer(bytes);
    expect(deck.hasAnyAnimations).toBe(true);
    expect(deck.slides[0].hasAnimations).toBe(true);

    const codes = deck.slides[0].warnings.map((w) => w.code);
    expect(codes).toContain('chart');
    expect(codes).toContain('smartart');
    expect(codes).toContain('equation');
    expect(codes).toContain('media');
    expect(codes).toContain('unsupported_image');
    expect(deck.deckNotices.some((n) => n.includes('不播放幻灯片动画'))).toBe(true);
  });

  it('rejects legacy .ppt, encrypted .pptx, corrupted bytes, non-PPTX ZIPs, empty decks, and aborted loads', async () => {
    // 1. Legacy .ppt (OLE2 without EncryptedPackage)
    const legacyPpt = new Uint8Array(64);
    legacyPpt.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    await expect(parsePptxBuffer(legacyPpt)).rejects.toMatchObject({
      name: 'PptxParseError',
      code: 'LEGACY_PPT',
    });

    // 2. Office-encrypted .pptx (OLE2 containing UTF-16LE "EncryptedPackage")
    const encPptx = new Uint8Array(128);
    encPptx.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    const marker = 'EncryptedPackage';
    for (let i = 0; i < marker.length; i++) {
      encPptx[32 + i * 2] = marker.charCodeAt(i);
      encPptx[32 + i * 2 + 1] = 0;
    }
    await expect(parsePptxBuffer(encPptx)).rejects.toMatchObject({
      code: 'ENCRYPTED_PPTX',
    });

    // 3. Corrupted bytes
    await expect(parsePptxBuffer(new Uint8Array([1, 2, 3, 4, 5]))).rejects.toMatchObject({
      code: 'INVALID_ZIP',
    });

    // 4. Valid ZIP without ppt/presentation.xml
    const randomZip = buildZipBytes([{ name: 'hello.txt', data: encoder.encode('hi') }]);
    await expect(parsePptxBuffer(randomZip)).rejects.toMatchObject({
      code: 'NOT_A_PPTX',
    });

    // 5. Empty PPTX (0 slides)
    const emptyDeck = buildSyntheticPptx({ slides: [] });
    await expect(parsePptxBuffer(emptyDeck)).rejects.toMatchObject({
      code: 'EMPTY_DECK',
    });

    // 6. Aborted signal
    const ac = new AbortController();
    ac.abort();
    const valid = buildSyntheticPptx({ slides: [{ id: 1, xml: makeSimpleTextSlide('A') }] });
    await expect(parsePptxBuffer(valid, { signal: ac.signal })).rejects.toBeInstanceOf(
      PptxParseError
    );
  });

  it('resolves OOXML theme colors and alpha/tint modifiers accurately', () => {
    const xml = parseXml(
      `<a:solidFill><a:schemeClr val="accent1"><a:alpha val="50000"/></a:schemeClr></a:solidFill>`
    );
    const res = resolveOoxmlColor(xml ?? undefined, DEFAULT_PPTX_THEME);
    expect(res).not.toBeNull();
    expect(res?.alpha).toBeCloseTo(0.5, 2);
    expect(res?.css).toContain('rgba(');
  });

  it('round-trips a 60-slide PPT project through .micr without hitting the 50-image limit and preserves original PPTX + per-slide annotations', async () => {
    const slides: SyntheticSlideInput[] = Array.from({ length: 60 }, (_, idx) => ({
      id: 500 + idx,
      xml: makeSimpleTextSlide(`第${idx + 1}页标题`),
    }));
    const rawPptxBytes = buildSyntheticPptx({ slides });
    const sourceBlob = new Blob([rawPptxBytes.buffer as ArrayBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });

    const deck = await parsePptxBuffer(rawPptxBytes, {
      fileName: '年度产品规划-60页.pptx',
    });

    const tabs = deck.slides.map((s, idx) => {
      const anns =
        idx === 0
          ? [
              {
                id: 'a-1',
                x: 0.25,
                y: 0.35,
                text: '首页标题放大两号',
                scopeShape: { kind: 'rect' as const, x: 0.1, y: 0.1, width: 0.5, height: 0.2 },
                scopeTargetMode: 'whole_object' as const,
                createdAt: 1000,
              },
            ]
          : idx === 1
            ? [
                {
                  id: 'a-2',
                  x: 0.6,
                  y: 0.4,
                  text: '第二页配色调柔和',
                  createdAt: 2000,
                },
              ]
            : idx === 59
              ? [
                  {
                    id: 'a-60',
                    x: 0.8,
                    y: 0.85,
                    text: '末页补上联系方式',
                    scopeShape: { kind: 'circle' as const, cx: 0.8, cy: 0.85, radiusPx: 48 },
                    scopeTargetMode: 'region_only' as const,
                    createdAt: 3000,
                  },
                ]
              : [];
      return createImageTabSession(
        {
          src: '',
          name: s.title,
          width: deck.slideWidth,
          height: deck.slideHeight,
        },
        anns,
        s.slideId,
        undefined,
        idx === 1
          ? { zoomMode: 'custom', customScale: 1.5, scrollLeft: 40, scrollTop: 20 }
          : undefined,
        anns[0]?.id ?? null,
        `第 ${s.slideNumber} 页 · ${s.title}`
      );
    });

    const built = await buildMicrBlobFromActiveWorkspace({
      projectId: 'proj-ppt-60',
      projectName: '年度产品规划-60页',
      projectType: 'ppt',
      tabs,
      activeTabId: deck.slides[1].slideId,
      aiExportMode: 'pure',
      pptSource: {
        originalFileName: '年度产品规划-60页.pptx',
        sourceBlob,
        slideWidth: deck.slideWidth,
        slideHeight: deck.slideHeight,
        aspectRatioLabel: deck.aspectRatioLabel,
      },
    });

    expect(built.filename).toBe('年度产品规划-60页.micr');

    const micrFile = new File([built.blob], built.filename, {
      type: 'application/octet-stream',
    });
    const parsed = await parseMicrProjectFile(micrFile);

    expect(parsed.projectType).toBe('ppt');
    expect(parsed.projectName).toBe('年度产品规划-60页');
    expect(parsed.aiExportMode).toBe('pure');
    expect(parsed.activeImageId).toBe(deck.slides[1].slideId);
    expect(parsed.images).toHaveLength(60);
    expect(parsed.pptMeta?.originalFileName).toBe('年度产品规划-60页.pptx');
    expect(parsed.pptMeta?.aspectRatioLabel).toBe('16:9');
    expect(parsed.pptSourceBlob?.size).toBe(rawPptxBytes.byteLength);

    // Verify per-slide isolation across slide 1, slide 2, and slide 60
    expect(parsed.images[0].annotations).toHaveLength(1);
    expect(parsed.images[0].annotations[0].text).toBe('首页标题放大两号');
    expect(parsed.images[0].annotations[0].scopeShape?.kind).toBe('rect');
    expect(parsed.images[1].annotations[0].text).toBe('第二页配色调柔和');
    expect(parsed.images[1].viewState.customScale).toBe(1.5);
    expect(parsed.images[2].annotations).toHaveLength(0);
    expect(parsed.images[59].annotations[0].text).toBe('末页补上联系方式');
    expect(parsed.images[59].annotations[0].scopeTargetMode).toBe('region_only');
  });

  it('decompresses large (>512 KB) DEFLATE entries in real PPTX archives without stream backpressure deadlock', async () => {
    // Build a 512 KB payload (far larger than DecompressionStream internal 64 KB buffer)
    const largePayload = new Uint8Array(512 * 1024);
    for (let i = 0; i < largePayload.length; i++) {
      largePayload[i] = (i * 31 + (i >> 8)) & 0xff;
    }

    // Compress using raw deflate (method 8, exactly like PowerPoint / WPS .pptx files)
    const cs = new CompressionStream('deflate-raw');
    const compressedBuf = await new Response(
      new Blob([largePayload]).stream().pipeThrough(cs)
    ).arrayBuffer();
    const compressed = new Uint8Array(compressedBuf);

    // Construct a minimal valid PKZIP containing this DEFLATE entry
    const nameBytes = encoder.encode('ppt/media/image1.png');
    const crc = computeCrc32(largePayload);
    const localHeader = new Uint8Array(30 + nameBytes.length + compressed.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 8, true); // DEFLATE
    lv.setUint32(14, crc, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, largePayload.length, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);
    localHeader.set(compressed, 30 + nameBytes.length);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true); // DEFLATE
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, largePayload.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, 0, true);
    centralHeader.set(nameBytes, 46);

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, centralHeader.length, true);
    ev.setUint32(16, localHeader.length, true);

    const archive = new Uint8Array(localHeader.length + centralHeader.length + eocd.length);
    archive.set(localHeader, 0);
    archive.set(centralHeader, localHeader.length);
    archive.set(eocd, localHeader.length + centralHeader.length);

    const entries = await parseZipBytes(archive, { maxEntries: 5000, contextLabel: 'PPTX 文件' });
    const extracted = entries.get('ppt/media/image1.png');
    expect(extracted).toBeDefined();
    expect(extracted!.byteLength).toBe(largePayload.length);
    expect(computeCrc32(extracted!)).toBe(crc);
  });

  it('rejects mismatched/foreign slideIds before packing .micr and extracts readable text from damaged legacy PPT projects', async () => {
    const rawPptxBytes = buildSyntheticPptx({
      slides: [
        { id: 256, xml: makeSimpleTextSlide('第1页') },
        { id: 257, xml: makeSimpleTextSlide('第2页') },
      ],
    });
    const sourceBlob = new Blob([rawPptxBytes.buffer as ArrayBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
    const deck = await parsePptxBuffer(rawPptxBytes, { fileName: 'deck.pptx' });
    const expectedIds = deck.slides.map((s) => s.slideId);

    // Exact match passes
    expect(() => validatePptSlideIntegrity(expectedIds, [...expectedIds])).not.toThrow();

    // Foreign image tab injected (like mix2.micr bug) throws PptSlideIntegrityError
    const foreignTab = createImageTabSession(
      { src: '', name: 'injected.png', width: 800, height: 600 },
      [{ id: 'ann-extra', x: 0.45, y: 0.5, text: '第六页新增批注', createdAt: 100 }],
      'tab-foreign-png'
    );
    const validTabs = deck.slides.map((s) =>
      createImageTabSession(
        { src: '', name: s.title, width: deck.slideWidth, height: deck.slideHeight },
        [],
        s.slideId
      )
    );

    await expect(
      buildMicrBlobFromActiveWorkspace({
        projectId: 'proj-corrupt-guard',
        projectName: 'deck',
        projectType: 'ppt',
        tabs: [...validTabs, foreignTab],
        activeTabId: validTabs[0].tabId,
        aiExportMode: 'standard',
        pptSource: {
          originalFileName: 'deck.pptx',
          sourceBlob,
          slideWidth: deck.slideWidth,
          slideHeight: deck.slideHeight,
          aspectRatioLabel: deck.aspectRatioLabel,
          expectedSlideIds: expectedIds,
        },
      })
    ).rejects.toBeInstanceOf(PptSlideIntegrityError);

    // Missing slide also rejected (no silent truncation)
    expect(() => validatePptSlideIntegrity(expectedIds, [expectedIds[0]])).toThrow(
      PptSlideIntegrityError
    );

    // Damaged legacy project recovery detects unmatched entry & formats readable text
    const unmatched = detectUnmatchedPptSlides(expectedIds, [
      ...validTabs.map((t) => ({
        tabId: t.tabId,
        displayName: t.displayName,
        annotations: t.history.present,
      })),
      {
        tabId: foreignTab.tabId,
        displayName: foreignTab.displayName,
        annotations: foreignTab.history.present,
      },
    ]);
    expect(unmatched).toHaveLength(1);
    expect(unmatched[0].tabId).toBe('tab-foreign-png');
    expect(unmatched[0].annotations[0].text).toBe('第六页新增批注');

    const report = formatUnmatchedPptAnnotationsText('check', unmatched);
    expect(report).toContain('第六页新增批注');
    expect(report).toContain('tab-foreign-png');
  });

  it('unifies PPT rendered bitmap pixel space with export plan & prompt coordinates across 16:9, 4:3, crop, and edge points', () => {
    // 16:9 (1280x720 logical -> 1440x810 rendered bitmap)
    const wide = computePptxRenderPixelSize(1280, 720);
    expect(wide.pixelWidth).toBe(1440);
    expect(wide.pixelHeight).toBe(810);

    const wideAnn = [
      {
        id: 'p1',
        x: 0.51907,
        y: 0.62833,
        text: '修改此处柱图',
        scopeShape: { kind: 'rect' as const, x: 0.25, y: 0.2, width: 0.5, height: 0.4 },
        createdAt: 1,
      },
      {
        id: 'edge',
        x: 1,
        y: 1,
        text: '右下角边缘点',
        createdAt: 2,
      },
    ];
    const widePayload = buildStructuredExportPayload(
      { name: 'slide-2.png', width: wide.pixelWidth, height: wide.pixelHeight },
      wideAnn
    );
    expect(widePayload.width).toBe(1440);
    expect(widePayload.height).toBe(810);
    expect(Math.abs(widePayload.items[0].anchor.px - 747)).toBeLessThanOrEqual(1);
    expect(Math.abs(widePayload.items[0].anchor.py - 509)).toBeLessThanOrEqual(1);
    expect(widePayload.items[1].anchor.px).toBe(1439);
    expect(widePayload.items[1].anchor.py).toBe(809);

    const widePrompt = formatAiPrompt(
      wideAnn,
      { name: 'slide-2.png', width: wide.pixelWidth, height: wide.pixelHeight },
      { mode: 'pure' }
    );
    expect(widePrompt).toContain('1440 × 810 px');
    expect(widePrompt).not.toContain('1280 × 720 px');

    // 4:3 (960x720 logical -> 1440x1080 rendered bitmap)
    const fourThree = computePptxRenderPixelSize(960, 720);
    expect(fourThree.pixelWidth).toBe(1440);
    expect(fourThree.pixelHeight).toBe(1080);
    const fourThreePrompt = formatAiPrompt(
      [wideAnn[0]],
      { name: 'slide-1.png', width: fourThree.pixelWidth, height: fourThree.pixelHeight },
      { mode: 'standard' }
    );
    expect(fourThreePrompt).toContain('1440 × 1080 px');
    expect(fourThreePrompt).not.toContain('960 × 720 px');

    // Cropped 16:9 slide: single crop application on source bitmap pixels
    const crop = { x: 0.14, y: 0.115, width: 0.71944, height: 0.76914 };
    const cropPlan = computeExportCanvasPlan(wide.pixelWidth, wide.pixelHeight, crop);
    const cropPayload = buildStructuredExportPayload(
      { name: 'slide-2.png', width: wide.pixelWidth, height: wide.pixelHeight },
      [wideAnn[0]],
      crop
    );
    expect(cropPayload.width).toBe(cropPlan.outWidth);
    expect(cropPayload.height).toBe(cropPlan.outHeight);
    expect(cropPayload.isCropped).toBe(true);
    const expectedCropX = Math.round(0.51907 * 1440 - cropPlan.cropBox.x);
    const expectedCropY = Math.round(0.62833 * 810 - cropPlan.cropBox.y);
    expect(Math.abs(cropPayload.items[0].anchor.px - expectedCropX)).toBeLessThanOrEqual(1);
    expect(Math.abs(cropPayload.items[0].anchor.py - expectedCropY)).toBeLessThanOrEqual(1);
  });

  it('supports heart/cloud/chevron/star5 without false shape warnings and flags unknown presets & unsupported charts at object level', async () => {
    const knownShapesSlide = `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="Heart 1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:prstGeom prst="heart"/></p:spPr></p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="3" name="Cloud 2"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:prstGeom prst="cloud"/></p:spPr></p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="4" name="Chevron 3"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:prstGeom prst="chevron"/></p:spPr></p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="5" name="Star 4"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:prstGeom prst="star5"/></p:spPr></p:sp>
  </p:spTree></p:cSld>
</p:sld>`;

    const unknownShapeSlide = `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="WeirdGear 9"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:prstGeom prst="gear6"/></p:spPr></p:sp>
  </p:spTree></p:cSld>
</p:sld>`;

    const raw = buildSyntheticPptx({
      slides: [
        { id: 10, xml: knownShapesSlide },
        { id: 11, xml: unknownShapeSlide },
      ],
    });
    const deck = await parsePptxBuffer(raw, { fileName: 'shapes-check.pptx' });
    expect(deck.slides[0].warnings).toHaveLength(0);
    expect(deck.slides[1].warnings).toHaveLength(1);
    expect(deck.slides[1].warnings[0].code).toBe('unsupported_shape');
    expect(deck.slides[1].warnings[0].details?.[0]).toContain('WeirdGear 9');
    expect(deck.slides[1].warnings[0].details?.[0]).toContain('gear6');
  });

  it('isolates multiple PPT documents sharing identical slide IDs (256/257/258), disambiguates identical filenames, and keeps undo & .micr export independent', async () => {
    // 1. Disambiguate identical filenames
    const labels: string[] = [];
    const l1 = disambiguatePptDisplayLabel('check.pptx', labels);
    labels.push(l1);
    const l2 = disambiguatePptDisplayLabel('check.pptx', labels);
    labels.push(l2);
    const l3 = disambiguatePptDisplayLabel('check.pptx', labels);
    expect([l1, l2, l3]).toEqual(['check.pptx', 'check (2).pptx', 'check (3).pptx']);

    // 2. Two independent PPTX decks sharing identical slide IDs 256, 257, 258
    const rawA = buildSyntheticPptx({
      slides: [
        { id: 256, xml: makeSimpleTextSlide('A-第一页') },
        { id: 257, xml: makeSimpleTextSlide('A-第二页') },
        { id: 258, xml: makeSimpleTextSlide('A-第三页') },
      ],
    });
    const rawB = buildSyntheticPptx({
      cx: 9144000,
      cy: 6858000, // 4:3
      slides: [
        { id: 256, xml: makeSimpleTextSlide('B-第一页') },
        { id: 257, xml: makeSimpleTextSlide('B-第二页') },
        { id: 258, xml: makeSimpleTextSlide('B-第三页') },
      ],
    });
    const deckA = await parsePptxBuffer(rawA, { fileName: 'A.pptx' });
    const deckB = await parsePptxBuffer(rawB, { fileName: 'B.pptx' });

    // Confirm both decks share bare slideId 'slide-257'
    expect(deckA.slides[1].slideId).toBe('slide-257');
    expect(deckB.slides[1].slideId).toBe('slide-257');

    const tabsA = deckA.slides.map((s) =>
      createImageTabSession(
        { src: '', name: s.title, width: 1440, height: 810 },
        [],
        s.slideId
      )
    );
    const tabsB = deckB.slides.map((s) =>
      createImageTabSession(
        { src: '', name: s.title, width: 1440, height: 1080 },
        [],
        s.slideId
      )
    );

    // Add "甲" on A slide 2, "乙" on B slide 2
    tabsA[1].history = addAnnotation(tabsA[1].history, 0.4, 0.5, 'a-note', 100);
    tabsA[1].history = updateAnnotationText(tabsA[1].history, 'a-note', '甲');
    tabsB[1].history = addAnnotation(tabsB[1].history, 0.6, 0.5, 'b-note', 200);
    tabsB[1].history = updateAnnotationText(tabsB[1].history, 'b-note', '乙');

    // Undo on A slide 2 (undo text + undo add) MUST NOT affect B slide 2
    tabsA[1].history = undoAnnotation(tabsA[1].history);
    tabsA[1].history = undoAnnotation(tabsA[1].history);
    expect(tabsA[1].history.present).toHaveLength(0);
    expect(tabsB[1].history.present).toHaveLength(1);
    expect(tabsB[1].history.present[0].text).toBe('乙');

    // Re-add "甲" on A slide 2 and export both independent .micr files
    tabsA[1].history = addAnnotation(tabsA[1].history, 0.4, 0.5, 'a-note-2', 300);
    tabsA[1].history = updateAnnotationText(tabsA[1].history, 'a-note-2', '甲');

    const micrA = await buildMicrBlobFromActiveWorkspace({
      projectId: 'proj-doc-A',
      projectName: 'A',
      projectType: 'ppt',
      tabs: tabsA,
      activeTabId: 'slide-257',
      aiExportMode: 'standard',
      pptSource: {
        originalFileName: 'A.pptx',
        sourceBlob: new Blob([rawA.buffer as ArrayBuffer]),
        slideWidth: deckA.slideWidth,
        slideHeight: deckA.slideHeight,
        aspectRatioLabel: deckA.aspectRatioLabel,
        expectedSlideIds: deckA.slides.map((s) => s.slideId),
      },
    });
    const micrB = await buildMicrBlobFromActiveWorkspace({
      projectId: 'proj-doc-B',
      projectName: 'B',
      projectType: 'ppt',
      tabs: tabsB,
      activeTabId: 'slide-257',
      aiExportMode: 'pure',
      pptSource: {
        originalFileName: 'B.pptx',
        sourceBlob: new Blob([rawB.buffer as ArrayBuffer]),
        slideWidth: deckB.slideWidth,
        slideHeight: deckB.slideHeight,
        aspectRatioLabel: deckB.aspectRatioLabel,
        expectedSlideIds: deckB.slides.map((s) => s.slideId),
      },
    });

    const parsedA = await parseMicrProjectFile(new File([micrA.blob], micrA.filename));
    const parsedB = await parseMicrProjectFile(new File([micrB.blob], micrB.filename));

    expect(parsedA.images[1].annotations[0].text).toBe('甲');
    expect(parsedB.images[1].annotations[0].text).toBe('乙');
    expect(parsedA.pptSourceBlob?.size).toBe(rawA.byteLength);
    expect(parsedB.pptSourceBlob?.size).toBe(rawB.byteLength);
    expect(parsedA.pptMeta?.aspectRatioLabel).toBe('16:9');
    expect(parsedB.pptMeta?.aspectRatioLabel).toBe('4:3');
  });
});
