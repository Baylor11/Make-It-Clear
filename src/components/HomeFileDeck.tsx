import React, { useCallback, useEffect, useRef } from 'react';

export type HomeFormatId = 'word' | 'pdf' | 'image' | 'ppt' | 'excel';

export interface HomeFormatMeta {
  id: HomeFormatId;
  index: number;
  name: string;
  subtitle: string;
  ext: string[];
  accept: string;
  multiple: boolean;
  dark: string;
  light: string;
  hint: string;
  mobileHint: string;
  supportedNow: 'image' | 'pptx_pending' | 'coming_soon';
}

export const HOME_FORMATS: readonly HomeFormatMeta[] = [
  {
    id: 'word',
    index: 0,
    name: 'Word',
    subtitle: 'DOC / DOCX',
    ext: ['docx', 'doc'],
    accept: '.docx,.doc',
    multiple: false,
    dark: '#2155BE',
    light: '#ebf4ff',
    hint: '拖入 DOC 或 DOCX 文档（暂未开放标注）',
    mobileHint: 'Word（暂未开放）',
    supportedNow: 'coming_soon',
  },
  {
    id: 'pdf',
    index: 1,
    name: 'PDF',
    subtitle: '便携文档',
    ext: ['pdf'],
    accept: '.pdf',
    multiple: false,
    dark: '#D53954',
    light: '#fff1f4',
    hint: '拖入 PDF 文件，或点击右侧添加（暂未开放标注）',
    mobileHint: 'PDF（暂未开放）',
    supportedNow: 'coming_soon',
  },
  {
    id: 'image',
    index: 2,
    name: '图片',
    subtitle: 'PNG / JPG / WebP',
    ext: ['png', 'jpg', 'jpeg', 'webp'],
    accept: 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp,.micr',
    multiple: true,
    dark: '#2544C4',
    light: '#f0efff',
    hint: '拖入 PNG、JPG 或 WebP 图片，也可直接粘贴或导入 .micr',
    mobileHint: '点击添加图片或 .micr',
    supportedNow: 'image',
  },
  {
    id: 'ppt',
    index: 3,
    name: 'PPT',
    subtitle: 'PPT / PPTX',
    ext: ['pptx', 'ppt'],
    accept: '.pptx,.ppt',
    multiple: false,
    dark: '#d65a16',
    light: '#fff3df',
    hint: '拖入 PPTX 演示文稿，或点击右侧添加（旧 .ppt 请另存为 .pptx）',
    mobileHint: '点击添加 PPTX 文件',
    supportedNow: 'pptx_pending',
  },
  {
    id: 'excel',
    index: 4,
    name: 'Excel',
    subtitle: 'XLS / XLSX',
    ext: ['xlsx', 'xls'],
    accept: '.xlsx,.xls',
    multiple: false,
    dark: '#0b855b',
    light: '#e5fff7',
    hint: '拖入 XLS 或 XLSX 表格（暂未开放标注）',
    mobileHint: 'Excel（暂未开放）',
    supportedNow: 'coming_soon',
  },
] as const;

const FONT_FAMILY =
  "Inter, 'PingFang SC', 'Noto Sans CJK SC', 'Microsoft YaHei', sans-serif";

interface HomeFileDeckProps {
  selectedIndex: number;
  spread: boolean;
  onSelect: (index: number) => void;
}

const SelectedIndicator: React.FC = () => (
  <g className="mic-deck-indicator">
    <rect
      x="-3.1"
      y="-3.1"
      width="192.2"
      height="252.2"
      rx="25"
      fill="none"
      stroke="#315cef"
      strokeWidth="2.4"
    />
    <circle cx="160" cy="27" r="11.7" fill="#315cef" />
    <g transform="translate(151 18) scale(0.75)">
      <path
        d="M5 12l4.6 4.6L19 7"
        fill="none"
        stroke="#fff"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  </g>
);

const CardShell: React.FC<{ idx: number; title: string; subtitle: string; color: string }> = ({
  idx,
  title,
  subtitle,
  color,
}) => (
  <>
    <g filter="url(#mic-cardshadow)">
      <g filter="url(#mic-cardnear)">
        <rect x="0" y="0" width="186" height="246" rx="22" fill="white" />
        <rect x="0" y="0" width="186" height="246" rx="22" fill={`url(#mic-layer${idx})`} />
        <rect
          x="0"
          y="0"
          width="186"
          height="246"
          rx="22"
          fill="none"
          stroke="#fff"
          strokeWidth="1.6"
          strokeOpacity=".95"
        />
        <g clipPath={`url(#mic-edge${idx})`}>
          <ellipse cx="21" cy="8" rx="172" ry="196" fill={`url(#mic-aura${idx})`} />
          <path
            d="M-3 186Q59 152 116 171T196 163V270H-3Z"
            fill={`url(#mic-gloss${idx})`}
          />
          <path d="M-6 200C76 247 111 152 195 157V264H-6Z" fill="#fff" opacity=".16" />
        </g>
        <rect
          x="4"
          y="4"
          width="178"
          height="238"
          rx="19"
          fill="none"
          stroke="#fff"
          strokeWidth=".8"
          opacity=".8"
        />
      </g>
    </g>
    <text
      x="93"
      y="49"
      fontSize="24"
      fill={color}
      textAnchor="middle"
      fontWeight="700"
      fontFamily={FONT_FAMILY}
      letterSpacing="-.65px"
    >
      {title}
    </text>
    <text
      x="93"
      y="70"
      fontSize="12"
      fill={color}
      textAnchor="middle"
      fontWeight="500"
      fontFamily={FONT_FAMILY}
      opacity=".84"
    >
      {subtitle}
    </text>
  </>
);

const CardArt: React.FC<{ idx: number }> = ({ idx }) => {
  if (idx === 0) {
    // Word
    return (
      <g transform="translate(93 155)">
        <g filter="url(#mic-obj0)">
          <g transform="rotate(-7)">
            <path
              d="M-41-43Q-41-55-29-55H15L43-27V44Q43 56 31 56H-29Q-41 56-41 44Z"
              fill="url(#mic-f0)"
              stroke="#fff"
              strokeWidth="1.6"
              strokeOpacity=".95"
            />
            <path d="M15-54V-37Q15-27 25-27H42Z" fill="#b9d7ff" />
            <path
              d="M-23-15H25M-23-3H25M-23 9H12M-23 21H25M-23 33H21"
              fill="none"
              stroke="#87b7fc"
              strokeWidth="4.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M-23-29h18"
              fill="none"
              stroke="#3d80f0"
              strokeWidth="5.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
          <g filter="url(#mic-obj20)">
            <rect
              x="-54"
              y="0"
              width="55"
              height="53"
              rx="10"
              fill="url(#mic-docblue)"
              stroke="#fff"
              strokeWidth="1"
              strokeOpacity=".48"
            />
            <text
              x="-26.5"
              y="37"
              fontSize="30"
              fill="white"
              textAnchor="middle"
              fontWeight="700"
              fontFamily={FONT_FAMILY}
            >
              W
            </text>
          </g>
        </g>
      </g>
    );
  }
  if (idx === 1) {
    // PDF
    return (
      <g transform="translate(93 155)">
        <g filter="url(#mic-obj1)">
          <g transform="rotate(-7)">
            <path
              d="M-41-43Q-41-55-29-55H15L43-27V44Q43 56 31 56H-29Q-41 56-41 44Z"
              fill="url(#mic-f1)"
              stroke="#fff"
              strokeWidth="1.6"
              strokeOpacity=".95"
            />
            <path d="M15-54V-37Q15-27 25-27H42Z" fill="#ffbcc9" />
            <path
              d="M-25 23C-32 31-20 33-14 23C-2 3 8-29-5-27C-16-24-1 3 9 11C24 23 31 10 20 8C8 6-14 13-25 23"
              fill="none"
              stroke="#f24f67"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M-22 41H21"
              fill="none"
              stroke="#f4b1bc"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </g>
      </g>
    );
  }
  if (idx === 2) {
    // Image
    return (
      <g transform="translate(93 155)">
        <g filter="url(#mic-obj2)">
          <g transform="rotate(13)">
            <rect
              x="-54"
              y="-33"
              width="108"
              height="84"
              rx="11"
              fill="url(#mic-f2)"
              stroke="#fff"
              strokeWidth="1.6"
              strokeOpacity=".95"
            />
            <rect x="-49" y="-28" width="98" height="72" rx="8" fill="#a69bfc" />
          </g>
          <g transform="rotate(-8) translate(-3 -2)">
            <g filter="url(#mic-obj22)">
              <rect x="-59" y="-43" width="118" height="92" rx="12" fill="white" />
              <g clipPath="url(#mic-photo)">
                <rect x="-54" y="-38" width="108" height="82" rx="9" fill="url(#mic-mtn)" />
                <circle cx="21" cy="-15" r="11" fill="#ffb96a" />
                <path
                  d="M-54-12 Q-49-16-42-15 C-41-25-28-27-23-20 Q-12-22-9-13H-54Z"
                  fill="url(#mic-cl)"
                />
                <path
                  d="M-60 12 -46 8 -20 16 11 6Q16 3 23 6L58 21V48H-60Z"
                  fill="#c6bdff"
                />
                <path
                  d="M-55 16Q-35 15-9 22L20 13Q26 10 34 8L57 0V50H-55Z"
                  fill="url(#mic-hl2)"
                />
                <path
                  d="M-56 4 C-34-1-11 13 5 21S38 34 59 25V50H-58Z"
                  fill="url(#mic-hl)"
                />
                <path
                  d="M-56 31Q-20 37 18 26T58 14V54H-56Z"
                  fill="#4038c9"
                  opacity=".43"
                />
              </g>
            </g>
          </g>
        </g>
      </g>
    );
  }
  if (idx === 3) {
    // PPT
    return (
      <g transform="translate(93 155)">
        <g filter="url(#mic-obj3)">
          <g transform="rotate(6)">
            <path
              d="M0 26v28M-19 57h38"
              fill="none"
              stroke="#e76a25"
              strokeWidth="7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <rect
              x="-54"
              y="-38"
              width="108"
              height="78"
              rx="9"
              fill="url(#mic-screenface)"
              stroke="#fff"
              strokeWidth="1.6"
              strokeOpacity=".95"
            />
            <rect x="-60" y="-45" width="120" height="12" rx="5" fill="url(#mic-deckorange)" />
            <path d="M-17-20A22 22 0 1 0 5 2H-17Z" fill="url(#mic-deckorange)" />
            <path d="M-13-24V-2H9A22 22 0 0 0-13-24Z" fill="#ffd08d" />
            <path
              d="M21-11h19M21 0h19M21 11h12"
              fill="none"
              stroke="#fbaf69"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </g>
      </g>
    );
  }
  // Excel
  return (
    <g transform="translate(93 155)">
      <g filter="url(#mic-obj4)">
        <g transform="rotate(8)">
          <rect
            x="-47"
            y="-47"
            width="94"
            height="100"
            rx="10"
            fill="url(#mic-f4)"
            stroke="#fff"
            strokeWidth="1.6"
            strokeOpacity=".95"
          />
          <path
            d="M-47-21V-37Q-47-47-37-47H37Q47-47 47-37V-21Z"
            fill="#28ae81"
          />
          <path
            d="M-29-34h22M3-34h8M22-34h7"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M-46-1H46M-46 19H46M-46 38H46M-17-21V52M16-21V52"
            fill="none"
            stroke="#9bdbc5"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
        <g filter="url(#mic-obj24)">
          <rect
            x="-54"
            y="29"
            width="16"
            height="24"
            rx="4"
            fill="url(#mic-bar0)"
            stroke="#ffffff"
            strokeWidth=".8"
          />
          <rect
            x="-32"
            y="15"
            width="16"
            height="38"
            rx="4"
            fill="url(#mic-bar1)"
            stroke="#ffffff"
            strokeWidth=".8"
          />
          <rect
            x="-10"
            y="1"
            width="16"
            height="52"
            rx="4"
            fill="url(#mic-bar2)"
            stroke="#ffffff"
            strokeWidth=".8"
          />
        </g>
      </g>
    </g>
  );
};

export const HomeFileDeck: React.FC<HomeFileDeckProps> = ({
  selectedIndex,
  spread,
  onSelect,
}) => {
  const deckRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([null, null, null, null, null]);

  const applyFit = useCallback(() => {
    if (document.documentElement.hasAttribute('data-mic-entering-home')) {
      return;
    }
    const deck = deckRef.current;
    if (!deck) return;
    const region = deck.clientWidth || window.innerWidth;
    const vh = window.innerHeight || 900;

    let size = Math.min((region - 44) / 1015, Math.min(vh / 852, 1.15));
    if (vh < 600) size = Math.min(size, (vh - 208) / 360);
    if (region <= 700) size = Math.min((region - 38) / 620, Math.min(vh / 775, 0.97));
    if (region <= 700 && vh < 560) size = Math.min(size, Math.max(0.26, (vh - 202) / 430));
    size = Math.max(0.24, size);

    deck.style.setProperty('--sc', size.toFixed(5));
    deck.style.setProperty('--dh', `${(region <= 700 ? 440 : 346) * size}px`);

    for (let i = 0; i < 5; i += 1) {
      const el = cardRefs.current[i];
      if (!el) continue;
      const d = i - 2;
      const sel = i === selectedIndex;
      const dist = Math.abs(d);
      let x = d * (spread ? 204 : 146);
      let y = spread ? 0 : 13 * d * d - (sel ? 20 : 0);
      let angle = spread ? 0 : d * 10;

      if (region <= 700) {
        if (spread) {
          x = i < 3 ? (i - 1) * 204 : (i - 3.5) * 204;
          y = i < 3 ? -103 : 158;
        } else {
          x = d * 100;
          y = 13 * d * d - (sel ? 32 : 0);
          angle = d * 10.5;
        }
      }

      el.style.setProperty('--x', `${x}px`);
      el.style.setProperty('--y', `${y}px`);
      el.style.setProperty('--angle', `${angle}deg`);
      el.style.setProperty('--z', String(sel ? 6 : 4 - dist));
    }
  }, [selectedIndex, spread]);

  useEffect(() => {
    applyFit();
    const deck = deckRef.current;
    const onResize = () => applyFit();
    window.addEventListener('resize', onResize);
    let ro: ResizeObserver | null = null;
    if (deck && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => applyFit());
      ro.observe(deck);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [applyFit]);

  return (
    <>
      {/* Shared SVG filters & gradients for the 5 file-type cards */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        viewBox="0 0 1440 900"
        style={{ position: 'absolute', pointerEvents: 'none', width: 0, height: 0 }}
      >
        <defs>
          <filter
            id="mic-cardshadow"
            x="-80%"
            y="-80%"
            width="260%"
            height="290%"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur stdDeviation="11" in="SourceAlpha" result="blur" />
            <feOffset dx="0" dy="11" in="blur" result="offset" />
            <feFlood floodColor="#172459" floodOpacity="0.12" result="f" />
            <feComposite in="f" in2="offset" operator="in" result="s" />
            <feMerge>
              <feMergeNode in="s" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter
            id="mic-cardnear"
            x="-80%"
            y="-80%"
            width="260%"
            height="290%"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur stdDeviation="2" in="SourceAlpha" result="blur" />
            <feOffset dx="0" dy="3" in="blur" result="offset" />
            <feFlood floodColor="#19244B" floodOpacity="0.075" result="f" />
            <feComposite in="f" in2="offset" operator="in" result="s" />
            <feMerge>
              <feMergeNode in="s" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          {/* Card 0: Word */}
          <linearGradient id="mic-layer0" x1="0.47" y1="0.05" x2="0.6" y2="1">
            <stop offset="0" stopColor="#ebf4ff" stopOpacity="1" />
            <stop offset=".17" stopColor="#ebf4ff" stopOpacity=".94" />
            <stop offset="1" stopColor="#99befe" stopOpacity=".88" />
          </linearGradient>
          <radialGradient id="mic-aura0" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.59" />
            <stop offset="0.53" stopColor="#ffffff" stopOpacity="0.2714" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="mic-gloss0" x1="0.2" y1="0" x2="0.4" y2="0.88">
            <stop offset="0" stopColor="#fff" stopOpacity=".4" />
            <stop offset="1" stopColor="#fff" stopOpacity=".01" />
          </linearGradient>
          <clipPath id="mic-edge0">
            <rect x="0" y="0" width="186" height="246" rx="22" fill="white" />
          </clipPath>
          <filter id="mic-obj0" x="-80%" y="-80%" width="260%" height="290%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="5" in="SourceAlpha" result="blur" />
            <feOffset dx="0" dy="7" in="blur" result="offset" />
            <feFlood floodColor="#2d6fe8" floodOpacity="0.25" result="f" />
            <feComposite in="f" in2="offset" operator="in" result="s" />
            <feMerge>
              <feMergeNode in="s" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="mic-obj20" x="-80%" y="-80%" width="260%" height="290%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="2" in="SourceAlpha" result="blur" />
            <feOffset dx="0" dy="3" in="blur" result="offset" />
            <feFlood floodColor="#2d6fe8" floodOpacity="0.26" result="f" />
            <feComposite in="f" in2="offset" operator="in" result="s" />
            <feMerge>
              <feMergeNode in="s" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient id="mic-f0" x1="0" y1="0.05" x2="0.4" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="0.5" stopColor="#ffffff" stopOpacity=".87" />
            <stop offset="1" stopColor="#fff" stopOpacity=".46" />
          </linearGradient>
          <linearGradient id="mic-docblue" x1="0" y1="0" x2="0.9" y2="1">
            <stop offset="0" stopColor="#3f95ff" stopOpacity="1" />
            <stop offset="0.5" stopColor="#2661ee" stopOpacity="1" />
            <stop offset="1" stopColor="#184fc6" stopOpacity="1" />
          </linearGradient>

          {/* Card 1: PDF */}
          <linearGradient id="mic-layer1" x1="0.47" y1="0.05" x2="0.6" y2="1">
            <stop offset="0" stopColor="#fff1f4" stopOpacity="1" />
            <stop offset=".17" stopColor="#fff1f4" stopOpacity=".94" />
            <stop offset="1" stopColor="#ffabb8" stopOpacity=".88" />
          </linearGradient>
          <radialGradient id="mic-aura1" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.59" />
            <stop offset="0.53" stopColor="#ffffff" stopOpacity="0.2714" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="mic-gloss1" x1="0.2" y1="0" x2="0.4" y2="0.88">
            <stop offset="0" stopColor="#fff" stopOpacity=".4" />
            <stop offset="1" stopColor="#fff" stopOpacity=".01" />
          </linearGradient>
          <clipPath id="mic-edge1">
            <rect x="0" y="0" width="186" height="246" rx="22" fill="white" />
          </clipPath>
          <filter id="mic-obj1" x="-80%" y="-80%" width="260%" height="290%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="5" in="SourceAlpha" result="blur" />
            <feOffset dx="0" dy="7" in="blur" result="offset" />
            <feFlood floodColor="#ed465f" floodOpacity="0.25" result="f" />
            <feComposite in="f" in2="offset" operator="in" result="s" />
            <feMerge>
              <feMergeNode in="s" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient id="mic-f1" x1="0" y1="0.05" x2="0.4" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="0.5" stopColor="#ffffff" stopOpacity=".87" />
            <stop offset="1" stopColor="#fff" stopOpacity=".46" />
          </linearGradient>

          {/* Card 2: Image */}
          <linearGradient id="mic-layer2" x1="0.47" y1="0.05" x2="0.6" y2="1">
            <stop offset="0" stopColor="#f0efff" stopOpacity="1" />
            <stop offset=".17" stopColor="#f0efff" stopOpacity=".94" />
            <stop offset="1" stopColor="#b6baff" stopOpacity=".88" />
          </linearGradient>
          <radialGradient id="mic-aura2" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.59" />
            <stop offset="0.53" stopColor="#ffffff" stopOpacity="0.2714" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="mic-gloss2" x1="0.2" y1="0" x2="0.4" y2="0.88">
            <stop offset="0" stopColor="#fff" stopOpacity=".4" />
            <stop offset="1" stopColor="#fff" stopOpacity=".01" />
          </linearGradient>
          <clipPath id="mic-edge2">
            <rect x="0" y="0" width="186" height="246" rx="22" fill="white" />
          </clipPath>
          <filter id="mic-obj2" x="-80%" y="-80%" width="260%" height="290%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="5" in="SourceAlpha" result="blur" />
            <feOffset dx="0" dy="7" in="blur" result="offset" />
            <feFlood floodColor="#6552e8" floodOpacity="0.25" result="f" />
            <feComposite in="f" in2="offset" operator="in" result="s" />
            <feMerge>
              <feMergeNode in="s" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="mic-obj22" x="-80%" y="-80%" width="260%" height="290%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="2" in="SourceAlpha" result="blur" />
            <feOffset dx="0" dy="3" in="blur" result="offset" />
            <feFlood floodColor="#6552e8" floodOpacity="0.26" result="f" />
            <feComposite in="f" in2="offset" operator="in" result="s" />
            <feMerge>
              <feMergeNode in="s" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient id="mic-f2" x1="0" y1="0.05" x2="0.4" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="0.5" stopColor="#ffffff" stopOpacity=".87" />
            <stop offset="1" stopColor="#fff" stopOpacity=".46" />
          </linearGradient>
          <linearGradient id="mic-mtn" x1="0" y1="0" x2="0.2" y2="1">
            <stop offset="0" stopColor="#8ad6ff" stopOpacity="1" />
            <stop offset="0.5" stopColor="#bfd6ff" stopOpacity="1" />
            <stop offset="1" stopColor="#f4e3ff" stopOpacity="1" />
          </linearGradient>
          <linearGradient id="mic-hl" x1="0.15" y1="0.2" x2="0.3" y2="1">
            <stop offset="0" stopColor="#7f83ff" stopOpacity="1" />
            <stop offset="0.5" stopColor="#534cdf" stopOpacity="1" />
            <stop offset="1" stopColor="#4036c0" stopOpacity="1" />
          </linearGradient>
          <linearGradient id="mic-hl2" x1="0" y1="0.3" x2="1" y2="0.4">
            <stop offset="0" stopColor="#9ba9ff" stopOpacity="1" />
            <stop offset="1" stopColor="#7480f3" stopOpacity="1" />
          </linearGradient>
          <linearGradient id="mic-cl" x1="0" y1="0.3" x2="0.2" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="1" stopColor="#fff" stopOpacity=".27" />
          </linearGradient>
          <clipPath id="mic-photo">
            <rect x="-54" y="-38" width="108" height="82" rx="9" fill="white" />
          </clipPath>

          {/* Card 3: PPT */}
          <linearGradient id="mic-layer3" x1="0.47" y1="0.05" x2="0.6" y2="1">
            <stop offset="0" stopColor="#fff3df" stopOpacity="1" />
            <stop offset=".17" stopColor="#fff3df" stopOpacity=".94" />
            <stop offset="1" stopColor="#ffbe87" stopOpacity=".88" />
          </linearGradient>
          <radialGradient id="mic-aura3" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.59" />
            <stop offset="0.53" stopColor="#ffffff" stopOpacity="0.2714" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="mic-gloss3" x1="0.2" y1="0" x2="0.4" y2="0.88">
            <stop offset="0" stopColor="#fff" stopOpacity=".4" />
            <stop offset="1" stopColor="#fff" stopOpacity=".01" />
          </linearGradient>
          <clipPath id="mic-edge3">
            <rect x="0" y="0" width="186" height="246" rx="22" fill="white" />
          </clipPath>
          <filter id="mic-obj3" x="-80%" y="-80%" width="260%" height="290%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="5" in="SourceAlpha" result="blur" />
            <feOffset dx="0" dy="7" in="blur" result="offset" />
            <feFlood floodColor="#fa7723" floodOpacity="0.25" result="f" />
            <feComposite in="f" in2="offset" operator="in" result="s" />
            <feMerge>
              <feMergeNode in="s" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient id="mic-screenface" x1="0" y1="0" x2="0.2" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="0.5" stopColor="#fff8f1" stopOpacity="1" />
            <stop offset="1" stopColor="#ffe9d6" stopOpacity="1" />
          </linearGradient>
          <linearGradient id="mic-deckorange" x1="0" y1="0.2" x2="0.7" y2="1">
            <stop offset="0" stopColor="#ffab50" stopOpacity="1" />
            <stop offset="0.5" stopColor="#f77320" stopOpacity="1" />
            <stop offset="1" stopColor="#e24e0c" stopOpacity="1" />
          </linearGradient>

          {/* Card 4: Excel */}
          <linearGradient id="mic-layer4" x1="0.47" y1="0.05" x2="0.6" y2="1">
            <stop offset="0" stopColor="#e5fff7" stopOpacity="1" />
            <stop offset=".17" stopColor="#e5fff7" stopOpacity=".94" />
            <stop offset="1" stopColor="#7edabc" stopOpacity=".88" />
          </linearGradient>
          <radialGradient id="mic-aura4" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.59" />
            <stop offset="0.53" stopColor="#ffffff" stopOpacity="0.2714" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="mic-gloss4" x1="0.2" y1="0" x2="0.4" y2="0.88">
            <stop offset="0" stopColor="#fff" stopOpacity=".4" />
            <stop offset="1" stopColor="#fff" stopOpacity=".01" />
          </linearGradient>
          <clipPath id="mic-edge4">
            <rect x="0" y="0" width="186" height="246" rx="22" fill="white" />
          </clipPath>
          <filter id="mic-obj4" x="-80%" y="-80%" width="260%" height="290%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="5" in="SourceAlpha" result="blur" />
            <feOffset dx="0" dy="7" in="blur" result="offset" />
            <feFlood floodColor="#0bb27a" floodOpacity="0.25" result="f" />
            <feComposite in="f" in2="offset" operator="in" result="s" />
            <feMerge>
              <feMergeNode in="s" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="mic-obj24" x="-80%" y="-80%" width="260%" height="290%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="2" in="SourceAlpha" result="blur" />
            <feOffset dx="0" dy="3" in="blur" result="offset" />
            <feFlood floodColor="#0bb27a" floodOpacity="0.26" result="f" />
            <feComposite in="f" in2="offset" operator="in" result="s" />
            <feMerge>
              <feMergeNode in="s" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient id="mic-f4" x1="0" y1="0.05" x2="0.4" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="1" />
            <stop offset="0.5" stopColor="#ffffff" stopOpacity=".87" />
            <stop offset="1" stopColor="#fff" stopOpacity=".46" />
          </linearGradient>
          <linearGradient id="mic-bar0" x1="0" y1="0.1" x2="0.4" y2="1">
            <stop offset="0" stopColor="#50dfb9" stopOpacity="1" />
            <stop offset="1" stopColor="#0aae7b" stopOpacity="1" />
          </linearGradient>
          <linearGradient id="mic-bar1" x1="0" y1="0.1" x2="0.4" y2="1">
            <stop offset="0" stopColor="#30d8a2" stopOpacity="1" />
            <stop offset="1" stopColor="#009767" stopOpacity="1" />
          </linearGradient>
          <linearGradient id="mic-bar2" x1="0" y1="0.1" x2="0.4" y2="1">
            <stop offset="0" stopColor="#20bf92" stopOpacity="1" />
            <stop offset="1" stopColor="#00785d" stopOpacity="1" />
          </linearGradient>
        </defs>
      </svg>

      <div
        ref={deckRef}
        className="mic-deck-wrap"
        role="group"
        aria-label="文件类型"
        data-mic-deck-wrap=""
      >
        <div className="mic-deck-camera" data-mic-deck-camera="">
          <div className="mic-deck-stage" data-mic-deck-stage="">
            {HOME_FORMATS.map((fmt) => {
              const isSelected = fmt.index === selectedIndex;
              return (
                <button
                  key={fmt.id}
                  ref={(el) => {
                    cardRefs.current[fmt.index] = el;
                  }}
                  type="button"
                  className="mic-deck-card"
                  data-mic-deck-card={fmt.index}
                  data-testid={`home-card-${fmt.id}`}
                  aria-pressed={isSelected}
                  aria-label={fmt.name}
                  onClick={() => onSelect(fmt.index)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                      e.preventDefault();
                      const nextIdx =
                        (fmt.index + (e.key === 'ArrowRight' ? 1 : 4)) % 5;
                      onSelect(nextIdx);
                      cardRefs.current[nextIdx]?.focus();
                    }
                  }}
                >
                  <span>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      aria-hidden="true"
                      viewBox="0 0 186 246"
                      className="mic-deck-face"
                    >
                      <CardShell
                        idx={fmt.index}
                        title={fmt.name}
                        subtitle={fmt.subtitle}
                        color={fmt.dark}
                      />
                      <CardArt idx={fmt.index} />
                      <SelectedIndicator />
                    </svg>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
};
