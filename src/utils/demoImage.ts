import type { Annotation, LoadedImage } from '../types/annotation';

const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

/**
 * Generates a crisp, realistic 1440x900 product UI screenshot locally via Canvas
 * so users can immediately test annotation, dragging, prompt copying, and high-res export
 * without needing to upload a file first.
 */
export async function createDemoImage(): Promise<{
  image: LoadedImage;
  initialAnnotations: Annotation[];
}> {
  const width = 1440;
  const height = 900;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('浏览器不支持 Canvas 2D 渲染');
  }

  // App background
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, width, height);

  // Left sidebar
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 240, height);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(240.5, 0);
  ctx.lineTo(240.5, height);
  ctx.stroke();

  // Sidebar logo
  roundRect(ctx, 24, 24, 34, 34, 8);
  ctx.fillStyle = '#0F172A';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 18px ${FONT_STACK}`;
  ctx.fillText('A', 35, 47);

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 18px ${FONT_STACK}`;
  ctx.fillText('Acme Cloud', 70, 47);

  // Sidebar nav items
  const navItems = ['数据总览', '订单中心', '客户管理', '财务报表', '团队权限设置'];
  navItems.forEach((label, idx) => {
    const y = 96 + idx * 46;
    if (idx === 0) {
      roundRect(ctx, 16, y, 208, 38, 6);
      ctx.fillStyle = '#EFF6FF';
      ctx.fill();
      ctx.fillStyle = '#2563EB';
      ctx.font = `600 14px ${FONT_STACK}`;
    } else {
      ctx.fillStyle = '#475569';
      ctx.font = `500 14px ${FONT_STACK}`;
    }
    ctx.fillText(label, 36, y + 24);
  });

  // Top header inside main area
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(241, 0, width - 241, 72);
  ctx.strokeStyle = '#E2E8F0';
  ctx.beginPath();
  ctx.moveTo(241, 72.5);
  ctx.lineTo(width, 72.5);
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 20px ${FONT_STACK}`;
  ctx.fillText('季度营收分析看板', 280, 44);

  // Top-right button (intentionally pale/low-contrast so demo annotation #1 points it out!)
  roundRect(ctx, 1250, 18, 150, 36, 6);
  ctx.fillStyle = '#CBD5E1';
  ctx.fill();
  ctx.fillStyle = '#64748B';
  ctx.font = `600 14px ${FONT_STACK}`;
  ctx.fillText('导出月度报告', 1283, 41);

  // KPI Metric Cards Row
  const cards = [
    { title: '本月总营收', value: '¥ 1,284,500', sub: '+14.2% 较上月', subColor: '#16A34A' },
    { title: '新增付费企业', value: '342 家', sub: '+8.6% 较上月', subColor: '#16A34A' },
    { title: '平均客单价', value: '¥ 3,755.8492', sub: '-1.4% 较上月', subColor: '#DC2626' },
  ];

  cards.forEach((card, i) => {
    const cx = 280 + i * 380;
    const cy = 108;
    const cw = 360;
    const ch = 136;

    roundRect(ctx, cx, cy, cw, ch, 10);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.font = `500 14px ${FONT_STACK}`;
    ctx.fillText(card.title, cx + 24, cy + 36);

    ctx.fillStyle = '#0F172A';
    ctx.font = `700 30px ${FONT_STACK}`;
    ctx.fillText(card.value, cx + 24, cy + 82);

    ctx.fillStyle = card.subColor;
    ctx.font = `500 13px ${FONT_STACK}`;
    ctx.fillText(card.sub, cx + 24, cy + 114);
  });

  // Main Trend Chart Card
  const chartX = 280;
  const chartY = 274;
  const chartW = 740;
  const chartH = 576;

  roundRect(ctx, chartX, chartY, chartW, chartH, 10);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = `600 16px ${FONT_STACK}`;
  ctx.fillText('近 7 个月增长趋势', chartX + 28, chartY + 40);

  // Chart horizontal gridlines
  const months = ['6月', '7月', '8月', '9月', '10月', '11月', '12月'];
  const barValues = [0.42, 0.55, 0.49, 0.68, 0.74, 0.85, 0.94];

  for (let g = 0; g < 5; g++) {
    const gy = chartY + 100 + g * 95;
    ctx.strokeStyle = '#F1F5F9';
    ctx.beginPath();
    ctx.moveTo(chartX + 48, gy);
    ctx.lineTo(chartX + chartW - 36, gy);
    ctx.stroke();
  }

  // Chart bars
  barValues.forEach((val, idx) => {
    const bx = chartX + 76 + idx * 92;
    const maxBarH = 380;
    const bh = Math.round(val * maxBarH);
    const by = chartY + 480 - bh;

    roundRect(ctx, bx, by, 44, bh, 6);
    ctx.fillStyle = idx === 6 ? '#2563EB' : '#93C5FD';
    ctx.fill();

    ctx.fillStyle = '#64748B';
    ctx.font = `500 13px ${FONT_STACK}`;
    ctx.fillText(months[idx], bx + 8, chartY + 512);
  });

  // Right Activity Panel
  const sideX = 1040;
  const sideY = 274;
  const sideW = 360;
  const sideH = 576;

  roundRect(ctx, sideX, sideY, sideW, sideH, 10);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = `600 16px ${FONT_STACK}`;
  ctx.fillText('待处理事项', sideX + 24, sideY + 40);

  const tasks = [
    { title: '企业版续费合同审批', tag: '高优先级', time: '10 分钟前' },
    { title: '华东区渠道结算核对', tag: '财务审核', time: '1 小时前' },
    { title: '新客引导流程转化率复盘', tag: '产品迭代', time: '昨天 18:20' },
    { title: 'API 账单自动推送异常排查', tag: '技术支持', time: '2 天前' },
  ];

  tasks.forEach((task, idx) => {
    const ty = sideY + 72 + idx * 114;
    roundRect(ctx, sideX + 20, ty, sideW - 40, 96, 8);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = `600 14px ${FONT_STACK}`;
    ctx.fillText(task.title, sideX + 36, ty + 34);

    roundRect(ctx, sideX + 36, ty + 52, 72, 24, 4);
    ctx.fillStyle = '#DBEAFE';
    ctx.fill();
    ctx.fillStyle = '#1D4ED8';
    ctx.font = `500 12px ${FONT_STACK}`;
    ctx.fillText(task.tag, sideX + 46, ty + 68);

    ctx.fillStyle = '#94A3B8';
    ctx.font = `400 12px ${FONT_STACK}`;
    ctx.fillText(task.time, sideX + 250, ty + 68);
  });

  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('示例图片生成失败'));
    }, 'image/png');
  });

  const src = URL.createObjectURL(blob);
  const now = Date.now();

  return {
    image: {
      src,
      name: 'demo-dashboard-ui.png',
      width,
      height,
      isDemo: true,
      blob,
    },
    initialAnnotations: [
      {
        id: 'demo-1',
        x: 1252 / width,
        y: 36 / height,
        text: '右上角“导出月度报告”主按钮对比度太低，请改为品牌蓝色实心按钮（#2563EB）并使用白色文字',
        createdAt: now,
      },
      {
        id: 'demo-2',
        x: 1218 / width,
        y: 175 / height,
        text: '平均客单价小数位过多，请统一保留两位小数（显示为 ¥ 3,755.85）',
        createdAt: now + 1,
      },
    ],
  };
}
