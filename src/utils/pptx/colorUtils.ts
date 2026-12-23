import type { PptxTheme } from './types';
import { findChild, getAttr, type XmlNode } from './xmlParser';

export const DEFAULT_PPTX_THEME: PptxTheme = {
  colors: {
    dk1: '#111827',
    lt1: '#FFFFFF',
    dk2: '#1F2937',
    lt2: '#F3F4F6',
    tx1: '#111827',
    bg1: '#FFFFFF',
    tx2: '#374151',
    bg2: '#F3F4F6',
    accent1: '#2563EB',
    accent2: '#EA580C',
    accent3: '#6B7280',
    accent4: '#CA8A04',
    accent5: '#0284C7',
    accent6: '#16A34A',
    hlink: '#2563EB',
    folHlink: '#7C3AED',
  },
  majorFontLatin: 'Inter',
  majorFontEa: 'PingFang SC',
  minorFontLatin: 'Inter',
  minorFontEa: 'PingFang SC',
};

const PRESET_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  green: '#008000',
  blue: '#0000FF',
  yellow: '#FFFF00',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  gray: '#808080',
  grey: '#808080',
  ltGray: '#D3D3D3',
  dkGray: '#A9A9A9',
  silver: '#C0C0C0',
  orange: '#FFA500',
  purple: '#800080',
  navy: '#000080',
  teal: '#008080',
  maroon: '#800000',
  olive: '#808000',
  lime: '#00FF00',
  aqua: '#00FFFF',
  fuchsia: '#FF00FF',
  gold: '#FFD700',
  coral: '#FF7F50',
  crimson: '#DC143C',
  indigo: '#4B0082',
  ivory: '#FFFFF0',
  khaki: '#F0E68C',
  lavender: '#E6E6FA',
  pink: '#FFC0CB',
  plum: '#DDA0DD',
  salmon: '#FA8072',
  skyBlue: '#87CEEB',
  slateGray: '#708090',
  tan: '#D2B48C',
  tomato: '#FF6347',
  turquoise: '#40E0D0',
  violet: '#EE82EE',
  wheat: '#F5DEB3',
  whiteSmoke: '#F5F5F5',
};

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return [0, 0, 0];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  h /= 6;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = clampByte(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clampByte(hue2rgb(p, q, h + 1 / 3) * 255),
    clampByte(hue2rgb(p, q, h) * 255),
    clampByte(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

function parseColorModVal(node: XmlNode): number {
  const raw = parseInt(getAttr(node, 'val') ?? '0', 10);
  return Number.isFinite(raw) ? raw / 100000 : 0;
}

export interface ResolvedColor {
  css: string;
  alpha: number;
}

/**
 * Resolves an OOXML color container (e.g. `a:solidFill`, `a:gs`, `a:fillRef`) to CSS rgba/hex.
 */
export function resolveOoxmlColor(
  container: XmlNode | undefined,
  theme: PptxTheme,
  colorMap?: Record<string, string>,
  phClrOverride?: string
): ResolvedColor | null {
  if (!container) return null;

  let baseHex: string | null = null;
  let colorNode: XmlNode | undefined;

  const srgb = findChild(container, 'srgbClr');
  if (srgb) {
    const val = getAttr(srgb, 'val');
    if (val) {
      baseHex = `#${val.replace('#', '')}`;
      colorNode = srgb;
    }
  }

  if (!baseHex) {
    const scheme = findChild(container, 'schemeClr');
    if (scheme) {
      const val = getAttr(scheme, 'val') ?? '';
      if (val === 'phClr' && phClrOverride) {
        baseHex = phClrOverride;
      } else {
        const mapped = colorMap?.[val] ?? val;
        baseHex = theme.colors[mapped] ?? theme.colors[val] ?? '#111827';
      }
      colorNode = scheme;
    }
  }

  if (!baseHex) {
    const prst = findChild(container, 'prstClr');
    if (prst) {
      const val = getAttr(prst, 'val') ?? '';
      baseHex = PRESET_COLORS[val] ?? '#111827';
      colorNode = prst;
    }
  }

  if (!baseHex) {
    const sys = findChild(container, 'sysClr');
    if (sys) {
      const lastClr = getAttr(sys, 'lastClr');
      baseHex = lastClr ? `#${lastClr}` : '#111827';
      colorNode = sys;
    }
  }

  if (!baseHex) return null;

  let [r, g, b] = hexToRgb(baseHex);
  let alpha = 1;

  if (colorNode) {
    for (const mod of colorNode.children) {
      switch (mod.localName) {
        case 'alpha': {
          alpha = Math.max(0, Math.min(1, parseColorModVal(mod)));
          break;
        }
        case 'tint': {
          const factor = parseColorModVal(mod);
          r = clampByte(r + (255 - r) * (1 - factor));
          g = clampByte(g + (255 - g) * (1 - factor));
          b = clampByte(b + (255 - b) * (1 - factor));
          break;
        }
        case 'shade': {
          const factor = parseColorModVal(mod);
          r = clampByte(r * factor);
          g = clampByte(g * factor);
          b = clampByte(b * factor);
          break;
        }
        case 'lumMod': {
          const factor = parseColorModVal(mod);
          const [h, s, l] = rgbToHsl(r, g, b);
          [r, g, b] = hslToRgb(h, s, Math.max(0, Math.min(1, l * factor)));
          break;
        }
        case 'lumOff': {
          const offset = parseColorModVal(mod);
          const [h, s, l] = rgbToHsl(r, g, b);
          [r, g, b] = hslToRgb(h, s, Math.max(0, Math.min(1, l + offset)));
          break;
        }
        case 'satMod': {
          const factor = parseColorModVal(mod);
          const [h, s, l] = rgbToHsl(r, g, b);
          [r, g, b] = hslToRgb(h, Math.max(0, Math.min(1, s * factor)), l);
          break;
        }
        default:
          break;
      }
    }
  }

  if (alpha < 0.999) {
    return { css: `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`, alpha };
  }
  const hex =
    '#' +
    [r, g, b]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('');
  return { css: hex, alpha: 1 };
}
