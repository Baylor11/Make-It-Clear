import { clamp01 } from './coordinates';

export interface MarkerPointInput {
  id: string;
  /** Normalized [0, 1] target X */
  x: number;
  /** Normalized [0, 1] target Y */
  y: number;
}

export interface MarkerPlacement {
  id: string;
  /** Exact target pixel X on stage/image */
  targetX: number;
  /** Exact target pixel Y on stage/image */
  targetY: number;
  /** Clamped, non-occluding numbered badge center pixel X */
  badgeX: number;
  /** Clamped, non-occluding numbered badge center pixel Y */
  badgeY: number;
  /** Whether a visible leader line & target dot should be drawn */
  hasLeader: boolean;
}

const SQRT1_2 = Math.SQRT1_2;

interface CandidateDir {
  ux: number;
  uy: number;
  bias: number;
}

// 8 compass directions; diagonal directions get a slight preference so horizontal UI text isn't covered
const CANDIDATE_DIRS: CandidateDir[] = [
  { ux: SQRT1_2, uy: -SQRT1_2, bias: 0 }, // Upper-Right
  { ux: -SQRT1_2, uy: -SQRT1_2, bias: 1 }, // Upper-Left
  { ux: SQRT1_2, uy: SQRT1_2, bias: 2 }, // Lower-Right
  { ux: -SQRT1_2, uy: SQRT1_2, bias: 3 }, // Lower-Left
  { ux: 0, uy: -1, bias: 4 }, // Up
  { ux: 0, uy: 1, bias: 5 }, // Down
  { ux: 1, uy: 0, bias: 7 }, // Right
  { ux: -1, uy: 0, bias: 8 }, // Left
];

function clamp(val: number, min: number, max: number): number {
  if (min > max) return (min + max) / 2;
  return Math.min(max, Math.max(min, val));
}

/**
 * Computes deterministic, edge-safe, non-occluding badge positions for all markers.
 * Keeps every marker's true target point intact while offsetting the numbered circle
 * aside with a short leader line, avoiding both the four image borders and adjacent markers.
 */
export function computeMarkerPlacements(
  points: MarkerPointInput[],
  stageWidth: number,
  stageHeight: number,
  badgeRadius: number,
  strokeWidth: number
): MarkerPlacement[] {
  if (points.length === 0 || stageWidth <= 0 || stageHeight <= 0) {
    return [];
  }

  const outerRadius = badgeRadius + strokeWidth;
  const edgePad = outerRadius + Math.max(1.5, strokeWidth * 0.6);

  const minX = Math.min(edgePad, stageWidth / 2);
  const maxX = Math.max(stageWidth - edgePad, stageWidth / 2);
  const minY = Math.min(edgePad, stageHeight / 2);
  const maxY = Math.max(stageHeight - edgePad, stageHeight / 2);

  const baseDist = outerRadius + Math.max(7, Math.round(badgeRadius * 0.72));
  const distanceRings = [baseDist, Math.round(baseDist * 1.48)];

  const targets = points.map((p) => ({
    id: p.id,
    tx: clamp01(p.x) * stageWidth,
    ty: clamp01(p.y) * stageHeight,
  }));

  const placements: MarkerPlacement[] = [];

  for (let i = 0; i < targets.length; i++) {
    const { id, tx, ty } = targets[i];

    let bestCx = clamp(tx, minX, maxX);
    let bestCy = clamp(ty, minY, maxY);
    let bestCost = Number.POSITIVE_INFINITY;

    for (let ringIdx = 0; ringIdx < distanceRings.length; ringIdx++) {
      const dist = distanceRings[ringIdx];
      const ringPenalty = ringIdx * 24;

      for (const dir of CANDIDATE_DIRS) {
        const rawX = tx + dir.ux * dist;
        const rawY = ty + dir.uy * dist;

        const cx = clamp(rawX, minX, maxX);
        const cy = clamp(rawY, minY, maxY);

        let cost = dir.bias + ringPenalty;

        // 1. Penalty if clamped against image borders (encourages pointing inward from edges/corners)
        const clampShift = Math.hypot(cx - rawX, cy - rawY);
        cost += clampShift * 2.6;

        // 2. Penalty if badge still covers its own target point
        const distToSelf = Math.hypot(cx - tx, cy - ty);
        const minSelfClearance = outerRadius + 3;
        if (distToSelf < minSelfClearance) {
          cost += (minSelfClearance - distToSelf) * 90;
        }

        // 3. Penalty if badge covers another marker's target point
        for (let j = 0; j < targets.length; j++) {
          if (j === i) continue;
          const dOtherTarget = Math.hypot(cx - targets[j].tx, cy - targets[j].ty);
          if (dOtherTarget < outerRadius + 5) {
            cost += 650 + (outerRadius + 5 - dOtherTarget) * 40;
          }
        }

        // 4. Penalty if badge collides with an already-placed numbered badge
        const minBadgeSep = outerRadius * 2 + 3;
        for (let k = 0; k < placements.length; k++) {
          const dBadge = Math.hypot(cx - placements[k].badgeX, cy - placements[k].badgeY);
          if (dBadge < minBadgeSep) {
            cost += 900 + (minBadgeSep - dBadge) * 120;
          }
        }

        if (cost < bestCost) {
          bestCost = cost;
          bestCx = cx;
          bestCy = cy;
        }
      }
    }

    const finalDist = Math.hypot(bestCx - tx, bestCy - ty);
    placements.push({
      id,
      targetX: tx,
      targetY: ty,
      badgeX: bestCx,
      badgeY: bestCy,
      hasLeader: finalDist > outerRadius * 0.55,
    });
  }

  return placements;
}
