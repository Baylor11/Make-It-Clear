import { INTRO_BRAND } from './brand.js';

/**
 * 品牌替换槽位映射（供后续视觉升级或自定义主题接入时按槽位替换）
 */
export const BRAND_SLOTS = {
  lockupName: {
    selector: '#titlebar .lock',
    currentValue: INTRO_BRAND.brandName,
    description: '左上角品牌名称与标志位',
  },
  headerBadge: {
    selector: '#head .pill',
    currentValue: INTRO_BRAND.headerBadge,
    description: 'AI 窗口右上角状态标签（已移除“功能演示”字样）',
  },
  greetingHeadline: {
    selector: '#question',
    currentValue: INTRO_BRAND.greeting,
    description: '开场中央问候语',
  },
  promptSample: {
    selector: '#rowPrompt, #speech',
    currentValue: INTRO_BRAND.promptMarkup,
    description: '演示批注指令示例文案',
  },
  sampleBeforeImage: {
    selector: '#before',
    currentValue: INTRO_BRAND.sampleImages.before,
    description: '演示原图素材（当前保留陶瓷杯）',
  },
  sampleAfterImage: {
    selector: '#after',
    currentValue: INTRO_BRAND.sampleImages.after,
    description: '演示改后效果素材（当前保留珊瑚橙色陶瓷杯）',
  },
  accentColors: {
    selector: '#annotation, #number',
    currentValue: INTRO_BRAND.colors,
    description: '圈选虚线与编号圆点主色配置',
  },
};
