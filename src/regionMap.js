// 未浄化領域の読み取り専用の補助計算（陰陽師の移動先選びに使う）。DOM 非依存。
// 盤面は読むだけで、浄化の判定や結果には一切関わらない。
import { CLAIMED } from './territory.js?v=0.10.0-beta';

const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * 盤面を読み取って、敵が動ける未浄化マス（未浄化と引いている途中の線）の情報を返す。
 * @returns {{w:number, h:number, clear:Uint16Array, labels:Int32Array, areas:number[], totalOpen:number}}
 *   clear  : 最も近い浄化済みマス（壁）までの歩数（8 近傍）。壁は 0
 *   labels : 4 近傍でつながる領域の番号（壁は -1）
 *   areas  : 領域ごとのマス数
 */
export function analyzeRegions(grid) {
  const { w, h, cells } = grid;
  const n = w * h;
  const clear = new Uint16Array(n).fill(65535);
  const q = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) {
    const x = i % w, y = (i - x) / w;
    if (cells[i] === CLAIMED) { clear[i] = 0; q[qt++] = i; }
    else if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { clear[i] = 1; q[qt++] = i; } // 盤面の外も壁
  }
  while (qh < qt) {
    const i = q[qh++];
    const x = i % w, y = (i - x) / w;
    const c = clear[i] + 1;
    for (const [dx, dy] of N8) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (clear[j] > c) { clear[j] = c; q[qt++] = j; }
    }
  }
  const labels = new Int32Array(n).fill(-1);
  const areas = [];
  let totalOpen = 0;
  for (let s = 0; s < n; s++) {
    if (cells[s] === CLAIMED || labels[s] !== -1) continue;
    const label = areas.length;
    let area = 0, sp = 0;
    q[sp++] = s;
    labels[s] = label;
    while (sp > 0) {
      const i = q[--sp];
      area++;
      const x = i % w, y = (i - x) / w;
      if (x > 0 && cells[i - 1] !== CLAIMED && labels[i - 1] === -1) { labels[i - 1] = label; q[sp++] = i - 1; }
      if (x < w - 1 && cells[i + 1] !== CLAIMED && labels[i + 1] === -1) { labels[i + 1] = label; q[sp++] = i + 1; }
      if (y > 0 && cells[i - w] !== CLAIMED && labels[i - w] === -1) { labels[i - w] = label; q[sp++] = i - w; }
      if (y < h - 1 && cells[i + w] !== CLAIMED && labels[i + w] === -1) { labels[i + w] = label; q[sp++] = i + w; }
    }
    areas.push(area);
    totalOpen += area;
  }
  return { w, h, clear, labels, areas, totalOpen };
}

/**
 * (sx, sy) のマスから、clear >= minClear のマスだけを通って行ける歩数（8 近傍。斜めは両隣も通れるときだけ）。
 * 出発マスは clear が足りなくても出発できる。行けないマスは -1。
 */
export function travelField(map, sx, sy, minClear) {
  const { w, h, clear } = map;
  const n = w * h;
  const dist = new Int32Array(n).fill(-1);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return dist;
  const ok = (j) => clear[j] >= minClear;
  const q = new Int32Array(n);
  let qh = 0, qt = 0;
  const s = sy * w + sx;
  dist[s] = 0;
  q[qt++] = s;
  while (qh < qt) {
    const i = q[qh++];
    const x = i % w, y = (i - x) / w;
    for (const [dx, dy] of N8) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (dist[j] !== -1 || !ok(j)) continue;
      if (dx && dy && (!ok(y * w + nx) || !ok(ny * w + x))) continue;
      dist[j] = dist[i] + 1;
      q[qt++] = j;
    }
  }
  return dist;
}

/** 指定したマス（引いている途中の線など）からの歩数（8 近傍、cap で打ち切り。遠いマスは cap） */
export function distanceFrom(map, sources, cap) {
  const { w, h } = map;
  const n = w * h;
  const dist = new Uint16Array(n).fill(cap);
  const q = new Int32Array(n);
  let qh = 0, qt = 0;
  for (const i of sources) { if (dist[i] !== 0) { dist[i] = 0; q[qt++] = i; } }
  while (qh < qt) {
    const i = q[qh++];
    const c = dist[i] + 1;
    if (c >= cap) continue;
    const x = i % w, y = (i - x) / w;
    for (const [dx, dy] of N8) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (dist[j] > c) { dist[j] = c; q[qt++] = j; }
    }
  }
  return dist;
}
