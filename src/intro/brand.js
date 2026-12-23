import before from './cups-before.webp';
import after from './cups-after.webp';

/**
 * Make It Clear 开场动画品牌配置（集中管理可替换品牌元素）
 * 后续替换品牌名称、角标、问候语、示例图或主色时，只需修改此文件。
 */
export const INTRO_BRAND = {
  brandName: 'Make It Clear',
  assistantLabel: 'AI 助手',
  headerBadge: '智能批注',
  greeting: '今天想修改什么？',
  skipLabel: '跳过动画',
  dialogAriaLabel: 'Make It Clear 开场导览。按 Esc 跳过。',
  promptMarkup:
    '<span class="chip">1</span><span>将圈中的两个杯子改为<span class="swatch"></span>珊瑚橙色。</span>',
  colors: {
    primary: '#1660f7',
    badgeBg: '#145ffc',
    accentFill: '#4388ff',
  },
  sampleImages: {
    before,
    after,
  },
};
