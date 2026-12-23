import type { CropRect, ScopeShape } from '../types/annotation';
import { clampScopeShapeToBounds, type PixelPoint } from './coordinates';

export type ShapeRecognitionResult =
  | {
      ok: true;
      shape: Extract<ScopeShape, { kind: 'circle' | 'ellipse' }>;
    }
  | {
      ok: false;
      reason: string;
    };

function resampleByArcLength(points: PixelPoint[], targetCount: number): {
  resampled: PixelPoint[];
  totalLength: number;
} {
  if (points.length < 2) {
    return { resampled: points.slice(), totalLength: 0 };
  }

  const cumDist: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(
      points[i].x - points[i - 1].x,
      points[i].y - points[i - 1].y
    );
    total += d;
    cumDist.push(total);
  }

  if (total < 1e-3) {
    return { resampled: [points[0]], totalLength: 0 };
  }

  const resampled: PixelPoint[] = [];
  const step = total / (targetCount - 1);
  let segIdx = 0;

  for (let k = 0; k < targetCount; k++) {
    const targetDist = k === targetCount - 1 ? total : k * step;
    while (segIdx < cumDist.length - 2 && cumDist[segIdx + 1] < targetDist) {
      segIdx++;
    }
    const segStart = cumDist[segIdx];
    const segLen = cumDist[segIdx + 1] - segStart;
    const t = segLen > 1e-6 ? (targetDist - segStart) / segLen : 0;
    const p0 = points[segIdx];
    const p1 = points[segIdx + 1];
    resampled.push({
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
    });
  }

  return { resampled, totalLength: total };
}

function solve5x5(A: number[][], b: number[]): number[] | null {
  const n = 5;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivot = row;
      }
    }
    if (maxAbs < 1e-10) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }

    const diag = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= diag;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

function normalizeAngleRad(theta: number): number {
  let t = theta % Math.PI;
  if (t > Math.PI / 2) t -= Math.PI;
  if (t <= -Math.PI / 2) t += Math.PI;
  return t;
}

/**
 * Fits and validates a hand-drawn circle or tilted ellipse in ORIGINAL IMAGE PIXEL SPACE
 * so non-square image aspect ratios never distort circles into ovals.
 * Rejects straight lines, short ticks, open arcs, figure-8s, and random scribbles.
 */
export function recognizeCircleOrEllipse(
  rawPixelPoints: PixelPoint[],
  origWidth: number,
  origHeight: number,
  cropRect?: CropRect
): ShapeRecognitionResult {
  if (rawPixelPoints.length < 8 || origWidth <= 0 || origHeight <= 0) {
    return { ok: false, reason: '画线轨迹过短，请完整画一个圆圈或椭圆' };
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const p of rawPixelPoints) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const boxW = maxX - minX;
  const boxH = maxY - minY;
  const diag = Math.hypot(boxW, boxH);

  if (diag < 16 || boxW < 8 || boxH < 8) {
    return { ok: false, reason: '圈选范围过小或接近直线，请重新画线圈出目标范围' };
  }

  const SAMPLE_COUNT = 96;
  const { resampled: rawResampled, totalLength } = resampleByArcLength(
    rawPixelPoints,
    SAMPLE_COUNT
  );

  // Light 3-point smoothing dampens micro hand-tremor without collapsing corners or lines
  const resampled: PixelPoint[] = rawResampled.map((pt, idx) => {
    if (idx === 0 || idx === rawResampled.length - 1) return pt;
    const prev = rawResampled[idx - 1];
    const next = rawResampled[idx + 1];
    return {
      x: prev.x * 0.25 + pt.x * 0.5 + next.x * 0.25,
      y: prev.y * 0.25 + pt.y * 0.5 + next.y * 0.25,
    };
  });

  // A straight line has totalLength ≈ diag; an elongated 4:1 closed loop with a small gap is ~1.55*diag..5.6*diag
  if (totalLength < diag * 1.52) {
    return { ok: false, reason: '轨迹未闭合，请画一个近似闭合的圆或椭圆' };
  }
  if (totalLength > diag * 5.8) {
    return { ok: false, reason: '涂鸦圈数过多，请单圈画出圆或椭圆范围' };
  }

  // Check closure: allow either a small start-end gap OR a slight tail overlap (first 22% vs last 22%)
  const headLimit = Math.max(3, Math.floor(SAMPLE_COUNT * 0.22));
  const tailStart = Math.min(SAMPLE_COUNT - 3, Math.floor(SAMPLE_COUNT * 0.78));
  let minClosureGap = Math.hypot(
    resampled[SAMPLE_COUNT - 1].x - resampled[0].x,
    resampled[SAMPLE_COUNT - 1].y - resampled[0].y
  );
  for (let i = 0; i < headLimit; i++) {
    for (let j = tailStart; j < SAMPLE_COUNT; j++) {
      const d = Math.hypot(
        resampled[j].x - resampled[i].x,
        resampled[j].y - resampled[i].y
      );
      if (d < minClosureGap) {
        minClosureGap = d;
      }
    }
  }

  if (minClosureGap > Math.max(22, diag * 0.48)) {
    return { ok: false, reason: '画线缺口过大，请尽量闭合圆圈或椭圆后松手' };
  }

  // Initial PCA around bounding-box midpoint
  let cx = (minX + maxX) / 2;
  let cy = (minY + maxY) / 2;

  let cxx = 0;
  let cyy = 0;
  let cxy = 0;
  for (const p of resampled) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    cxx += dx * dx;
    cyy += dy * dy;
    cxy += dx * dy;
  }
  cxx /= SAMPLE_COUNT;
  cyy /= SAMPLE_COUNT;
  cxy /= SAMPLE_COUNT;

  const trace = cxx + cyy;
  const det = cxx * cyy - cxy * cxy;
  const disc = Math.sqrt(Math.max(0, (trace * trace) / 4 - det));
  const lambda1 = trace / 2 + disc;
  const lambda2 = Math.max(0, trace / 2 - disc);

  if (lambda1 < 4 || Math.sqrt(lambda2 / lambda1) < 0.14) {
    return { ok: false, reason: '识别到直线或狭长划痕，请画出圆或椭圆以框定范围' };
  }

  let theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  let rx = Math.max(6, Math.sqrt(2 * lambda1));
  let ry = Math.max(4, Math.sqrt(2 * lambda2));

  // Damped Gauss-Newton (Levenberg-Marquardt) geometric refinement minimizing sum((rho_i - 1)^2)
  const evalObjective = (
    pcx: number,
    pcy: number,
    prx: number,
    pry: number,
    ptheta: number
  ) => {
    const cos = Math.cos(ptheta);
    const sin = Math.sin(ptheta);
    let sumSq = 0;
    for (const p of resampled) {
      const dx = p.x - pcx;
      const dy = p.y - pcy;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      const rho = Math.hypot(u / prx, v / pry);
      const err = rho - 1;
      sumSq += err * err;
    }
    return sumSq / SAMPLE_COUNT;
  };

  let currentLoss = evalObjective(cx, cy, rx, ry, theta);
  let damping = 1e-2;

  for (let iter = 0; iter < 24; iter++) {
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const JtJ = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
    const Jtr = [0, 0, 0, 0, 0];

    for (const p of resampled) {
      const dx = p.x - cx;
      const dy = p.y - cy;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      const ua = u / rx;
      const vb = v / ry;
      const rho = Math.max(1e-5, Math.hypot(ua, vb));
      const res = rho - 1;

      const dRhoDu = ua / (rx * rho);
      const dRhoDv = vb / (ry * rho);

      const gCx = -(dRhoDu * cos - dRhoDv * sin);
      const gCy = -(dRhoDu * sin + dRhoDv * cos);
      const gRx = -(ua * ua) / (rx * rho);
      const gRy = -(vb * vb) / (ry * rho);
      // du/dtheta = v, dv/dtheta = -u
      const gTheta = dRhoDu * v - dRhoDv * u;

      const g = [gCx, gCy, gRx, gRy, gTheta];
      for (let r = 0; r < 5; r++) {
        Jtr[r] += g[r] * res;
        for (let c = 0; c < 5; c++) {
          JtJ[r][c] += g[r] * g[c];
        }
      }
    }

    for (let d = 0; d < 5; d++) {
      JtJ[d][d] += damping * (JtJ[d][d] + 1);
    }

    const delta = solve5x5(
      JtJ,
      Jtr.map((v) => -v)
    );
    if (!delta) break;

    const candCx = cx + delta[0];
    const candCy = cy + delta[1];
    const candRx = Math.max(5, rx + delta[2]);
    const candRy = Math.max(4, ry + delta[3]);
    const candTheta = theta + delta[4];

    const candLoss = evalObjective(candCx, candCy, candRx, candRy, candTheta);
    if (candLoss < currentLoss) {
      const improvement = currentLoss - candLoss;
      cx = candCx;
      cy = candCy;
      rx = candRx;
      ry = candRy;
      theta = candTheta;
      currentLoss = candLoss;
      damping = Math.max(1e-4, damping * 0.5);
      if (improvement < 1e-6) break;
    } else {
      damping = Math.min(1e3, damping * 4);
    }
  }

  // Canonicalize major/minor axes so rx >= ry and theta in (-pi/2, pi/2]
  if (ry > rx) {
    const tmp = rx;
    rx = ry;
    ry = tmp;
    theta += Math.PI / 2;
  }
  theta = normalizeAngleRad(theta);

  if (ry / rx < 0.15) {
    return { ok: false, reason: '图形过于扁平接近直线，请重新画线圈出目标范围' };
  }

  // Validate radial error, angular sector coverage, and single-loop winding consistency
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const SECTORS = 16;
  const visitedSectors = new Array<boolean>(SECTORS).fill(false);
  const phis: number[] = [];
  let sumSqErr = 0;
  let largeOutliers = 0;

  for (const p of resampled) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const u = (dx * cos + dy * sin) / rx;
    const v = (-dx * sin + dy * cos) / ry;
    const rho = Math.hypot(u, v);
    const absErr = Math.abs(rho - 1);
    sumSqErr += absErr * absErr;
    if (absErr > 0.34) {
      largeOutliers++;
    }

    const phi = Math.atan2(v, u);
    phis.push(phi);
    const sec = Math.min(
      SECTORS - 1,
      Math.max(0, Math.floor(((phi + Math.PI) / (2 * Math.PI)) * SECTORS))
    );
    visitedSectors[sec] = true;
  }

  const rmse = Math.sqrt(sumSqErr / SAMPLE_COUNT);
  const outlierRatio = largeOutliers / SAMPLE_COUNT;
  const coveredSectors = visitedSectors.filter(Boolean).length;

  let netSweep = 0;
  let absSweep = 0;
  for (let i = 1; i < phis.length; i++) {
    let dPhi = phis[i] - phis[i - 1];
    while (dPhi <= -Math.PI) dPhi += 2 * Math.PI;
    while (dPhi > Math.PI) dPhi -= 2 * Math.PI;
    netSweep += dPhi;
    absSweep += Math.abs(dPhi);
  }

  const windingConsistency = absSweep > 1e-4 ? Math.abs(netSweep) / absSweep : 0;

  if (
    coveredSectors < 11 ||
    Math.abs(netSweep) < Math.PI * 1.38 ||
    Math.abs(netSweep) > Math.PI * 2.95 ||
    windingConsistency < 0.62
  ) {
    return {
      ok: false,
      reason: '未能识别为完整闭合圈，请重新画出一个圆或椭圆范围',
    };
  }

  if (rmse > 0.22 || outlierRatio > 0.16) {
    return {
      ok: false,
      reason: '手绘形状不规则（非圆或椭圆），请重新画线圈出范围',
    };
  }

  // Snap near-circular shapes (minor/major >= 0.84) to an exact Circle!
  if (ry / rx >= 0.84) {
    const rMean = (rx + ry) / 2;
    let circleSqErr = 0;
    for (const p of resampled) {
      const rhoC = Math.hypot(p.x - cx, p.y - cy) / rMean;
      circleSqErr += (rhoC - 1) * (rhoC - 1);
    }
    const circleRmse = Math.sqrt(circleSqErr / SAMPLE_COUNT);
    if (circleRmse <= 0.22) {
      const clamped = clampScopeShapeToBounds(
        {
          kind: 'circle',
          cx: cx / origWidth,
          cy: cy / origHeight,
          radiusPx: Math.round(rMean * 10) / 10,
        },
        origWidth,
        origHeight,
        cropRect
      );
      return {
        ok: true,
        shape: clamped as Extract<ScopeShape, { kind: 'circle' }>,
      };
    }
  }

  const rotationDeg = Math.round(((theta * 180) / Math.PI) * 10) / 10;
  const clampedEllipse = clampScopeShapeToBounds(
    {
      kind: 'ellipse',
      cx: cx / origWidth,
      cy: cy / origHeight,
      rxPx: Math.round(rx * 10) / 10,
      ryPx: Math.round(ry * 10) / 10,
      rotationDeg,
    },
    origWidth,
    origHeight,
    cropRect
  );

  return {
    ok: true,
    shape: clampedEllipse as Extract<ScopeShape, { kind: 'ellipse' }>,
  };
}
