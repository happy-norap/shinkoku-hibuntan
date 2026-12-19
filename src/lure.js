// ヒトガタによる誘導の経路計算。DOM 非依存の純粋なロジック。
//
// 敵は浄化済みマスに入れないので、安全地帯に置かれたヒトガタそのものには近づけない。
// そこで「敵が通れるマス（未浄化マスと結界線マス）」を4近傍でつながる領域に分け、
// 領域ごとに「ヒトガタに最も近いマス」を誘導目標にする。
// 敵はその目標まで、壁を回り込む経路（距離場）をたどって近づく。
import { CLAIMED } from './territory.js?v=0.10.0-beta';

// 壁際を避ける強さ。壁から CLEAR_PREF マス未満のマスは通りにくく扱う
// （敵には半径があるので、壁ぎりぎりの最短経路だと角で引っかかるため）。
const CLEAR_PREF = 3;
const WALL_PENALTY = 3;

/**
 * @param grid  盤面
 * @param tx,ty ヒトガタの位置（マス単位の実数。通常はマスの中心）
 * @returns {{w,h,labels:Int32Array,targets:number[],dist:Float64Array}}
 *   labels  : 敵が通れるマスの領域番号（通れないマスは -1）
 *   targets : 領域番号ごとの誘導目標マス
 *   dist    : 誘導目標までの経路コスト（通れないマスは Infinity）
 */
export function buildLureField(grid, tx, ty) {
  const { w, h, cells } = grid;
  const n = w * h;
  const open = (i) => cells[i] !== CLAIMED;

  // 1) 壁（浄化済みマス）からの距離（8近傍、CLEAR_PREF で打ち切り）
  const clear = new Uint8Array(n).fill(255);
  const q = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < n; i++) {
    if (!open(i)) { clear[i] = 0; q[qt++] = i; }
  }
  while (qh < qt) {
    const i = q[qh++];
    const c = clear[i];
    if (c >= CLEAR_PREF) continue;
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h) {
          const j = ny * w + nx;
          if (clear[j] === 255) { clear[j] = c + 1; q[qt++] = j; }
        }
      }
    }
  }

  // 2) 領域分けと、領域ごとのヒトガタに最も近いマス（同距離ならマス番号の小さい方）
  const labels = new Int32Array(n).fill(-1);
  const targets = [];
  for (let s = 0; s < n; s++) {
    if (!open(s) || labels[s] !== -1) continue;
    const label = targets.length;
    let best = -1;
    let bestD = Infinity;
    let sp = 0;
    q[sp++] = s;
    labels[s] = label;
    while (sp > 0) {
      const i = q[--sp];
      const x = i % w;
      const y = (i - x) / w;
      const d2 = (x + 0.5 - tx) ** 2 + (y + 0.5 - ty) ** 2;
      if (d2 < bestD || (d2 === bestD && i < best)) { bestD = d2; best = i; }
      if (x > 0 && open(i - 1) && labels[i - 1] === -1) { labels[i - 1] = label; q[sp++] = i - 1; }
      if (x < w - 1 && open(i + 1) && labels[i + 1] === -1) { labels[i + 1] = label; q[sp++] = i + 1; }
      if (y > 0 && open(i - w) && labels[i - w] === -1) { labels[i - w] = label; q[sp++] = i - w; }
      if (y < h - 1 && open(i + w) && labels[i + w] === -1) { labels[i + w] = label; q[sp++] = i + w; }
    }
    targets.push(best);
  }

  // 3) 各領域の誘導目標からの経路コスト（ダイクストラ法）
  const dist = new Float64Array(n).fill(Infinity);
  const heap = new MinHeap();
  for (const t of targets) { dist[t] = 0; heap.push(0, t); }
  while (heap.size > 0) {
    const [d, i] = heap.pop();
    if (d > dist[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) relax(i - 1);
    if (x < w - 1) relax(i + 1);
    if (y > 0) relax(i - w);
    if (y < h - 1) relax(i + w);

    function relax(j) {
      if (!open(j)) return;
      const nd = d + 1 + Math.max(0, CLEAR_PREF - clear[j]) * WALL_PENALTY;
      if (nd < dist[j]) { dist[j] = nd; heap.push(nd, j); }
    }
  }

  return { w, h, labels, targets, dist };
}

/**
 * 敵の位置 (x,y) から、誘導目標へ向かう単位ベクトルを返す。
 * 目標に十分近い（arriveRadius 以内）場合は目標へ直進するベクトル。
 * 敵が通れないマスにいる場合は null。
 */
export function lureDirection(field, x, y, arriveRadius = 3) {
  const { w, h, labels, targets, dist } = field;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= w || cy >= h) return null;
  const i = cy * w + cx;
  const lab = labels[i];
  if (lab < 0) return null;

  const t = targets[lab];
  const tx = (t % w) + 0.5;
  const ty = Math.floor(t / w) + 0.5;
  const ex = tx - x;
  const ey = ty - y;
  const de = Math.hypot(ex, ey);
  if (de <= arriveRadius) {
    return de < 1e-6
      ? { dx: 0, dy: 0, arrived: true, target: [tx, ty] }
      : { dx: ex / de, dy: ey / de, arrived: true, target: [tx, ty] };
  }

  // 周囲8マスのうち、同じ領域で経路コストが最も小さいマスへ進む
  // （斜めは、角をすり抜けないよう両隣のマスも通れる場合だけ）
  let best = dist[i];
  let bdx = 0;
  let bdy = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (labels[j] !== lab) continue;
      if (dx && dy && (labels[cy * w + nx] !== lab || labels[ny * w + cx] !== lab)) continue;
      if (dist[j] < best) { best = dist[j]; bdx = dx; bdy = dy; }
    }
  }
  if (!bdx && !bdy) {
    return { dx: ex / de, dy: ey / de, arrived: false, target: [tx, ty] };
  }
  const l = Math.hypot(bdx, bdy);
  return { dx: bdx / l, dy: bdy / l, arrived: false, target: [tx, ty] };
}

class MinHeap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p];
      i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v;
    const topK = k[0], topV = v[0];
    const lastK = k.pop(), lastV = v.pop();
    const n = k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && k[r] < k[l] ? r : l;
        if (k[c] >= lastK) break;
        k[i] = k[c]; v[i] = v[c];
        i = c;
      }
      k[i] = lastK; v[i] = lastV;
    }
    return [topK, topV];
  }
}
