// 陣取り（領域判定）モジュール。
// DOM や描画に依存しない純粋なロジックなので、単体でテストできる。
//
// 盤面はマス目（グリッド）で表す。
//   UNCLAIMED : 未浄化（霊障に覆われている）
//   CLAIMED   : 浄化済み（安全地帯）
//   TRAIL     : 引いている途中の結界線

export const UNCLAIMED = 0;
export const CLAIMED = 1;
export const TRAIL = 2;

/** 外周1マスだけが浄化済みの盤面を作る */
export function createGrid(w, h) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 3 || h < 3) {
    throw new Error(`invalid grid size ${w}x${h}`);
  }
  const cells = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    cells[x] = CLAIMED;
    cells[(h - 1) * w + x] = CLAIMED;
  }
  for (let y = 0; y < h; y++) {
    cells[y * w] = CLAIMED;
    cells[y * w + w - 1] = CLAIMED;
  }
  return { w, h, cells };
}

export function inBounds(grid, x, y) {
  return x >= 0 && y >= 0 && x < grid.w && y < grid.h;
}

export function indexOf(grid, x, y) {
  return y * grid.w + x;
}

/** 範囲外は -1 を返す */
export function getCell(grid, x, y) {
  return inBounds(grid, x, y) ? grid.cells[y * grid.w + x] : -1;
}

/**
 * 未浄化マスを4近傍でつながる領域ごとにラベル付けする。
 * ラベル番号は左上から行優先で走査して最初に見つかった順（= 固定の順序）。
 */
export function labelRegions(grid) {
  const { w, h, cells } = grid;
  const n = w * h;
  const labels = new Int32Array(n).fill(-1);
  const sizes = [];
  const stack = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (cells[start] !== UNCLAIMED || labels[start] !== -1) continue;
    const label = sizes.length;
    let size = 0;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = label;
    while (sp > 0) {
      const i = stack[--sp];
      size++;
      const x = i % w;
      const y = (i - x) / w;
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (y > 0) visit(i - w);
      if (y < h - 1) visit(i + w);
    }
    sizes.push(size);

    function visit(j) {
      if (cells[j] === UNCLAIMED && labels[j] === -1) {
        labels[j] = label;
        stack[sp++] = j;
      }
    }
  }
  return { labels, sizes };
}

/**
 * 結界線を確定させ、分割された未浄化領域を浄化する。
 *
 * - 結界線のマスは浄化済みになる。
 * - 結界線に接している未浄化領域が2つ以上 = 線が領域を分割した、と判定する。
 *   接している領域が1つ以下なら、線のマス以外は何も浄化しない。
 * - 結界線に接していない既存の未浄化領域には触らない。
 * - どの領域を浄化するかは面積だけで決める（敵の位置は見ない）。
 *   rule='allButLargest'（既定）: 最大の1領域だけを残し、他をすべて浄化する。
 *     最大が同面積で複数あるときは、ラベル番号が最も大きい領域
 *     （走査順で最後に見つかった領域）を残す。2分割で同面積なら左上側が浄化される。
 *   rule='smallest'（旧ルール）: 最小の1領域だけを浄化する。同面積ならラベル番号の小さい方。
 * - 途中で例外が起きた場合、盤面を呼び出し前の状態に戻して ok:false を返す。
 *
 * @param grid  盤面
 * @param trail 結界線のマス番号の配列
 * @param options.rule 'allButLargest'（既定） | 'smallest'
 * @returns {{ok:boolean, split:boolean, regionCount:number, filled:number[], error?:string}}
 */
export function completeTrail(grid, trail, options = {}) {
  const rule = options.rule || 'allButLargest';
  const snapshot = grid.cells.slice();
  try {
    const { w, h, cells } = grid;
    if (!trail || typeof trail.length !== 'number' || trail.length === 0) {
      throw new Error('trail is empty');
    }
    for (const i of trail) {
      if (!Number.isInteger(i) || i < 0 || i >= cells.length) {
        throw new Error(`trail index out of range: ${i}`);
      }
      if (cells[i] === CLAIMED) {
        throw new Error(`trail overlaps claimed cell: ${i}`);
      }
    }
    if (rule !== 'smallest' && rule !== 'allButLargest') {
      throw new Error(`unknown fill rule: ${rule}`);
    }

    for (const i of trail) cells[i] = CLAIMED;
    // 念のため、盤面に残っている結界線マスも確定扱いにする
    for (let i = 0; i < cells.length; i++) if (cells[i] === TRAIL) cells[i] = CLAIMED;

    const { labels, sizes } = labelRegions(grid);

    const touched = new Set();
    for (const i of trail) {
      const x = i % w;
      const y = (i - x) / w;
      if (x > 0 && labels[i - 1] >= 0) touched.add(labels[i - 1]);
      if (x < w - 1 && labels[i + 1] >= 0) touched.add(labels[i + 1]);
      if (y > 0 && labels[i - w] >= 0) touched.add(labels[i - w]);
      if (y < h - 1 && labels[i + w] >= 0) touched.add(labels[i + w]);
    }

    const split = touched.size >= 2;
    let toFill = [];
    if (split) {
      // 面積の昇順、同面積ならラベル番号の昇順。末尾 = 残す領域（最大・同面積なら走査順で最後）
      const ordered = [...touched].sort((a, b) => sizes[a] - sizes[b] || a - b);
      toFill = rule === 'smallest' ? [ordered[0]] : ordered.slice(0, -1);
    }

    const filled = [];
    if (toFill.length > 0) {
      const fillSet = new Set(toFill);
      for (let i = 0; i < cells.length; i++) {
        if (labels[i] >= 0 && fillSet.has(labels[i])) {
          cells[i] = CLAIMED;
          filled.push(i);
        }
      }
    }
    return { ok: true, split, regionCount: touched.size, filled };
  } catch (e) {
    grid.cells.set(snapshot);
    return { ok: false, split: false, regionCount: 0, filled: [], error: String(e && e.message || e) };
  }
}

/** 外周を除いた内側のうち、浄化済みマスの割合（0〜1） */
export function claimedRatio(grid) {
  const { w, h, cells } = grid;
  let claimed = 0;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      if (cells[row + x] === CLAIMED) claimed++;
    }
  }
  return claimed / ((w - 2) * (h - 2));
}
