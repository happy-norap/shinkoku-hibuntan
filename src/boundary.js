// 浄化済み領域と未浄化領域の「境界線」の計算（蛭の移動用）。DOM 非依存の純粋なロジック。
//
// 既存の盤面はマス単位なので、境界線も「マス」で表す:
//   境界マス = 浄化済みマスのうち、周囲8マス（盤面内）に未浄化マスか結界線マスがあるマス
// 蛭は境界マスの中心から、隣（8近傍）の境界マスの中心へだけ移動する。
// - 浄化済み領域の内部（周りがすべて浄化済みのマス）には入らない
// - 未浄化領域・結界線のマスには入らない
// - 結界線を引いている間も境界マスの集合は変わらない（結界線マスは未浄化扱い）。
//   変わるのは浄化（線の完成・円陣）で浄化済みマスが増えたときだけ。
import { CLAIMED } from './territory.js?v=0.10.0-beta';

const N8 = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

export function isBoundaryCell(grid, x, y) {
  const { w, h, cells } = grid;
  if (x < 0 || y < 0 || x >= w || y >= h) return false;
  if (cells[y * w + x] !== CLAIMED) return false;
  for (const [dx, dy] of N8) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
    if (cells[ny * w + nx] !== CLAIMED) return true;
  }
  return false;
}

/** 隣り合う境界マス（8近傍）のマス番号 */
export function boundaryNeighbors(grid, i) {
  const { w } = grid;
  const x = i % w, y = (i - x) / w;
  const out = [];
  for (const [dx, dy] of N8) {
    if (isBoundaryCell(grid, x + dx, y + dy)) out.push((y + dy) * w + x + dx);
  }
  return out;
}

/**
 * (x, y) に最も近い境界マス（なければ -1）。同じ距離ならマス番号の小さい方。
 */
export function nearestBoundaryCell(grid, x, y) {
  const { w, h } = grid;
  let best = -1;
  let bestD = Infinity;
  for (let cy = 0; cy < h; cy++) {
    for (let cx = 0; cx < w; cx++) {
      const d = (cx + 0.5 - x) ** 2 + (cy + 0.5 - y) ** 2;
      if (d >= bestD) continue;
      if (!isBoundaryCell(grid, cx, cy)) continue;
      bestD = d;
      best = cy * w + cx;
    }
  }
  return best;
}

/**
 * 境界マスだけをたどった、目標の境界マスからの歩数（たどり着けないマス・境界でないマスは -1）。
 */
export function boundaryDistances(grid, target) {
  const { w, h } = grid;
  const dist = new Int32Array(w * h).fill(-1);
  if (target < 0 || !isBoundaryCell(grid, target % w, Math.floor(target / w))) return dist;
  const q = [target];
  dist[target] = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const i = q[qi];
    for (const j of boundaryNeighbors(grid, i)) {
      if (dist[j] !== -1) continue;
      dist[j] = dist[i] + 1;
      q.push(j);
    }
  }
  return dist;
}
