// 第6ステージ（神霊戦）の進行。Game から呼ばれる（DOM 非依存。テストから直接動かせる）。
//
//   phase 'pre'   : 神霊の登場前。ステージ設定の敵（落ち武者・陰陽師）と戦う。浄化率・全滅ではクリアしない
//   phase 'deity' : 神霊戦。浄化率 80%（CLEAR_RATIO）で神霊が鎮静してクリア（エンディングへ）
//   phase 'done'  : 鎮静した
//
// 登場（appear）: 落ち武者・陰陽師の両方の討伐か、浄化率 APPEAR_RATIO 以上の早い方。
//   他の敵を一掃（討伐数には数えない）→ 浄化率を RESET_RATIO まで戻す（登場位置に近い浄化済み領域から削る）
//   → 神霊が現れる → 最下級の敵（浮遊霊・魚妖・虫怪）だけを補充する
//
// 結界を閉じたとき（Game.afterPurify から afterPurify(game, sealed)）の判定の順番:
//   1. 結界を閉じる（浄化済みの領域が確定している） 2. 浄化率を計算する
//   3. 80% 以上 かつ 神霊の封印が成立 → 圧勝（overwhelming）
//   4. 80% 以上 → 通常勝利（normal）
//   5. 勝利条件に届かず、神霊が封印された（孤立した）→ 領域保全（神域顕現）
//   勝利が成立したときは領域保全を行わない（圧勝を取り消さない）。
import { claimedRatio, CLAIMED, UNCLAIMED, TRAIL } from './territory.js?v=0.10.0-beta';
import { analyzeRegions } from './regionMap.js?v=0.10.0-beta';
import { Reinforcements } from './reinforcements.js?v=0.10.0-beta';
import { fitsAt } from './enemies.js?v=0.10.0-beta';

const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** 小さい順に取り出す二分ヒープ（[key, value]） */
class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(k, v) {
    const a = this.a;
    a.push([k, v]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

export class DeityBattle {
  constructor(game) {
    this.cfg = game.cfg.DEITY_BATTLE;
    this.phase = 'pre';
    this.goddess = null;
    this.appearReason = null;  // 'bosses' | 'ratio' | 'dev'
    this.victory = null;       // { type: 'normal' | 'overwhelming' | 'dev', ratio, sealed, time }
    this.minionTimer = Infinity;
    this.spawner = new Reinforcements({ events: [] }, game.stage ? game.stage.id : null); // 出現位置の探し方を共用
    this.preserves = [];       // 領域保全の記録（テスト・開発者表示用）
    // 領域保全の連続発動（GODDESS_AI.PRESERVE_STACK）: { count 連続回数, x, y 前回の発動地点, mult 半径の倍率 } または null（通常）
    this.preserveStack = null;
  }

  /** 連続発動の強化を解除する（神霊が離れた・新しい神霊・鎮静） */
  resetPreserveStack() {
    this.preserveStack = null;
  }

  /** 強化の解除距離（マス） */
  preserveResetDist(game) {
    const ai = game.cfg.GODDESS_AI;
    const S = ai.PRESERVE_STACK || {};
    return ai.PRESERVE_RADIUS * (S.RESET_DIST ?? 1);
  }

  /**
   * いまの神霊の位置で領域保全をしたときの連続回数・倍率・半径・上限（盤面は変えない）。
   * 前回の発動地点から解除距離未満なら連続発動。無効なら毎回 1 回目と同じ
   */
  preservePlan(game) {
    const ai = game.cfg.GODDESS_AI;
    const S = ai.PRESERVE_STACK;
    const { w, h } = game.grid;
    const interior = (w - 2) * (h - 2);
    const base = ai.PRESERVE_RADIUS;
    const fixedCap = Math.round(ai.PRESERVE_MAX_RATIO * interior);
    const g = this.goddess;
    const on = !!(S && S.ENABLED !== false && g);
    let count = 1;
    const st = this.preserveStack;
    if (on && st && Math.hypot(g.x - st.x, g.y - st.y) < this.preserveResetDist(game)) count = st.count + 1;
    if (!on) return { count: 1, mult: 1, radius: base, cap: fixedCap, stacked: false };
    // 倍率は累乗。盤面の対角線を超える半径は意味がないので、そこで打ち切る（オーバーフロー・無駄な走査を防ぐ）
    const maxR = Math.hypot(w, h);
    const m = S.MULT > 0 ? S.MULT : 1;
    const mult = Math.min(m ** (count - 1), maxR / Math.max(base, 1e-9));
    const radius = Math.min(base * mult, maxR);
    const k = base > 0 ? radius / base : 1;
    const cap = S.SCALE_CAP === false ? fixedCap : Math.min(interior, Math.round(ai.PRESERVE_MAX_RATIO * interior * k * k));
    return { count, mult: Number.isFinite(mult) ? mult : maxR / base, radius, cap, stacked: count > 1 };
  }

  get active() {
    return this.phase === 'deity';
  }

  // ------------------------------------------------------------ 登場
  /** 登場の条件（Game.checkWin から。登場前だけ） */
  checkAppear(game) {
    if (this.phase !== 'pre' || game.state !== 'playing') return false;
    const c = this.cfg;
    const bossesDown = !game.enemies.some((e) => e.alive && c.APPEAR_BOSSES.includes(e.type));
    const byRatio = game.ratio >= c.APPEAR_RATIO;
    if (!bossesDown && !byRatio) return false;
    this.appear(game, bossesDown ? 'bosses' : 'ratio');
    return true;
  }

  /**
   * 神霊の登場: 他の敵の一掃 → 浄化率を戻す → 神霊が現れる。
   * この処理ではクリア・勝利の判定はしない（一掃や浄化率の変化で誤ってクリアしない）。
   */
  appear(game, reason) {
    if (this.phase !== 'pre') return null;
    this.phase = 'deity';
    this.appearReason = reason;
    const before = game.ratio;
    // 1. 他の敵を一掃（討伐数・討伐イベントには数えない）
    const swept = [];
    for (const e of game.enemies) {
      if (!e.alive) continue;
      e.alive = false;
      e.swept = true;
      swept.push({ type: e.type, x: e.x, y: e.y });
    }
    game.emit({ type: 'deitySweep', enemies: swept });
    if (game.player.drawing) game.cancelTrail(); // 引いている途中の線は取り消す（ダメージなし）
    if (game.circle) game.circle = null;
    // 2. 浄化率を戻す（登場位置に近い浄化済み領域から削る）
    const want = this.desiredSpawn(game);
    const shaved = this.shaveTo(game, want, this.cfg.RESET_RATIO);
    // 3. 神霊
    const spot = this.findSpawn(game, want);
    const g = game.spawnEnemy('goddess', spot.x, spot.y, { angle: Math.PI / 2 });
    this.goddess = g;
    this.resetPreserveStack(); // 新しい神霊: 連続発動の記録を初期化
    game.chaseCache = null;
    this.minionTimer = this.cfg.MINION_FIRST_DELAY;
    game.emit({ type: 'deityAppear', reason, enemy: g, x: g.x, y: g.y, before, after: game.ratio, shaved });
    return g;
  }

  /** 登場したい位置: プレイヤーと反対側の、盤面の上下どちらか寄りの中央 */
  desiredSpawn(game) {
    const { w, h } = game.grid;
    const p = game.player;
    return { x: w / 2, y: p.y > h / 2 ? h * 0.28 : h * 0.72 };
  }

  /**
   * 浄化率を ratio まで戻す: いまの未浄化領域の縁から、登場位置 want に近い浄化済みマスの順に未浄化へ戻す
   * （縁から広げるので、未浄化領域はつながったまま）。外周・プレイヤーの足元は戻さない。
   * @returns {number[]} 未浄化に戻したマス
   */
  shaveTo(game, want, ratio) {
    const { w, h, cells } = game.grid;
    const interior = (w - 2) * (h - 2);
    let claimed = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (cells[y * w + x] === CLAIMED) claimed++;
    let need = claimed - Math.round(ratio * interior);
    if (need <= 0) return [];
    const guard = this.guardFn(game, this.cfg.RESET_PLAYER_GUARD);
    const inner = (x, y) => x > 0 && y > 0 && x < w - 1 && y < h - 1;
    const d2 = (i) => ((i % w) + 0.5 - want.x) ** 2 + (Math.floor(i / w) + 0.5 - want.y) ** 2;
    const heap = new MinHeap();
    const seen = new Uint8Array(w * h);
    const pushClaimed = (x, y) => {
      if (!inner(x, y)) return;
      const j = y * w + x;
      if (seen[j] || cells[j] !== CLAIMED || guard(x, y)) return;
      seen[j] = 1;
      heap.push(d2(j), j);
    };
    let anyOpen = false;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (cells[i] === CLAIMED) continue;
        anyOpen = true;
        for (const [dx, dy] of N4) pushClaimed(x + dx, y + dy);
      }
    }
    if (!anyOpen) pushClaimed(Math.floor(want.x), Math.floor(want.y)); // 未浄化が無い（念のため）
    const out = [];
    while (need > 0 && heap.size) {
      const [, i] = heap.pop();
      if (cells[i] !== CLAIMED) continue;
      cells[i] = UNCLAIMED;
      out.push(i);
      need--;
      const x = i % w, y = (i - x) / w;
      for (const [dx, dy] of N4) pushClaimed(x + dx, y + dy);
    }
    if (out.length) {
      game.gridVersion++;
      game.ratio = claimedRatio(game.grid);
      game.ensurePlayerFooting();
    }
    return out;
  }

  /** 登場位置: want に最も近い、体が収まる未浄化の場所（プレイヤーからは離す） */
  findSpawn(game, want) {
    const ai = game.cfg.GODDESS_AI;
    const { w, h, cells } = game.grid;
    const p = game.player;
    const r = ai.RADIUS + 0.5;
    let best = null, bestD = Infinity, any = null, anyD = Infinity;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (cells[y * w + x] !== UNCLAIMED) continue;
        const cx = x + 0.5, cy = y + 0.5;
        const d = Math.hypot(cx - want.x, cy - want.y);
        if (d >= bestD && d >= anyD) continue;
        if (!fitsAt(game, cx, cy, r, true)) continue;
        if (d < anyD) { anyD = d; any = { x: cx, y: cy }; }
        if (Math.hypot(p.x + 0.5 - cx, p.y + 0.5 - cy) >= 15 && d < bestD) { bestD = d; best = { x: cx, y: cy }; }
      }
    }
    return best || any || { x: want.x, y: want.y };
  }

  /**
   * 開発・テスト用: 盤面を変えずに神霊戦にする（他の敵は退場。神霊を (x, y) に実体化した状態で置く）。
   */
  forceDeityPhase(game, x, y, { state = 'idle', minions = false } = {}) {
    this.phase = 'deity';
    this.appearReason = 'dev';
    for (const e of game.enemies) e.alive = false;
    game.enemies = [];
    const g = game.spawnEnemy('goddess', x, y, { angle: Math.PI / 2 });
    g.state = state;
    this.goddess = g;
    this.resetPreserveStack();
    this.minionTimer = minions ? this.cfg.MINION_FIRST_DELAY : Infinity;
    game.chaseCache = null;
    return g;
  }

  // ------------------------------------------------------------ 結界を閉じた後の判定
  /** 神霊が封印されたか（浄化の直後に Game.afterPurify が呼ぶ） */
  sealedGoddess(game) {
    return !!(this.active && this.goddess && this.goddess.isSealed(game));
  }

  /**
   * 結界を閉じた後（浄化率は計算済み）。神霊戦中は通常のクリア判定（敵全滅など）を使わない。
   * @param {boolean} sealed 浄化の直後に神霊が封印されていたか
   * @param {boolean} [canWinBySeal] この浄化の方法で圧勝になれるか（円陣は神霊を浄化できないので圧勝にならない）
   * @returns {boolean} 処理した（true なら Game は checkWin を呼ばない）
   */
  afterPurify(game, sealed, canWinBySeal = true) {
    if (!this.active) return false;
    if (game.ratio >= game.clearRatio) {
      this.win(game, sealed && canWinBySeal ? 'overwhelming' : 'normal', sealed);
      return true;
    }
    if (sealed) this.preserve(game);
    return true;
  }

  /** 鎮静（勝利）。通常勝利と圧勝は victory.type で区別して残す（演出は後の工程で作る） */
  win(game, type, sealed = false) {
    if (game.state !== 'playing') return;
    this.phase = 'done';
    this.resetPreserveStack(); // 鎮静: 連続発動の状態を捨てる
    const g = this.goddess;
    this.victory = { type, ratio: game.ratio, sealed: !!sealed, time: game.time };
    game.victory = this.victory;
    if (g) g.pacified = true;
    game.emit({ type: 'pacify', deity: true, victory: type, ratio: game.ratio, enemy: g, x: g ? g.x : 0, y: g ? g.y : 0 });
    game.enterPacified();
  }

  // ------------------------------------------------------------ 領域保全（神域顕現）
  /**
   * 神霊の周りを円形に未浄化へ戻し、神霊のいる未浄化領域を最大の未浄化領域へ通路でつなぎ直す。
   * - 外周とプレイヤーの足元（PRESERVE_PLAYER_GUARD）は戻さない
   * - 量は PRESERVE_MAX_RATIO まで（つなぐ通路の中心線だけは上限を超えても戻す: 必ずつながる）
   * - 盤面の処理は一瞬で終わる（プレイヤーの操作は止めない）
   */
  preserve(game) {
    const g = this.goddess;
    if (!g) return null;
    const ai = game.cfg.GODDESS_AI;
    const grid = game.grid;
    const { w, h, cells } = grid;
    const before = game.ratio;
    // 連続発動なら半径（と 1 回の上限）を広げる。初回・無効・十分に離れた後は従来と同じ
    const plan = this.preservePlan(game);
    const cap = plan.cap;
    const guard = this.guardFn(game, ai.PRESERVE_PLAYER_GUARD);
    const inner = (x, y) => x > 0 && y > 0 && x < w - 1 && y < h - 1;
    const restored = [];
    const restore = (x, y, force = false) => {
      if (!inner(x, y) || guard(x, y)) return;
      const i = y * w + x;
      if (cells[i] !== CLAIMED) return;
      if (!force && restored.length >= cap) return;
      cells[i] = UNCLAIMED;
      restored.push(i);
    };
    const gx = Math.floor(g.x), gy = Math.floor(g.y);
    restore(gx, gy, true); // 神霊の足元は必ず戻す
    // 1. 通路: 神霊のマスから、最大の未浄化領域へ（外周・足元を避けた最短の道）
    const map = analyzeRegions(grid);
    let largest = -1;
    for (let i = 0; i < map.areas.length; i++) if (largest < 0 || map.areas[i] > map.areas[largest]) largest = i;
    const mine = map.labels[gy * w + gx];
    const path = [];
    if (largest >= 0 && mine !== largest) {
      const prev = new Int32Array(w * h).fill(-1);
      const start = gy * w + gx;
      prev[start] = start;
      const q = [start];
      let goal = -1;
      for (let k = 0; k < q.length && goal < 0; k++) {
        const i = q[k];
        const x = i % w, y = (i - x) / w;
        for (const [dx, dy] of N4) {
          const nx = x + dx, ny = y + dy;
          if (!inner(nx, ny)) continue;
          const j = ny * w + nx;
          if (prev[j] !== -1) continue;
          if (map.labels[j] === largest) { prev[j] = i; goal = j; break; }
          if (cells[j] === CLAIMED && guard(nx, ny)) continue;
          prev[j] = i;
          q.push(j);
        }
      }
      for (let i = goal; i >= 0 && i !== start; i = prev[i]) path.push(i);
      path.reverse();
    }
    for (const i of path) restore(i % w, Math.floor(i / w), true); // 中心線（必ずつなぐ）
    const rc = ai.PRESERVE_CORRIDOR;
    for (const i of path) {
      const px = i % w, py = Math.floor(i / w);
      for (let dy = -rc; dy <= rc; dy++) for (let dx = -rc; dx <= rc; dx++) if (dx * dx + dy * dy <= rc * rc + 0.5) restore(px + dx, py + dy);
    }
    // 2. 神霊の周りの円（保護）
    const R = plan.radius;
    const ring = [];
    // 走査は盤面の内側だけ（外周・盤面の外には触れない。広がった半径でも盤面より大きく調べない）
    const y0 = Math.max(1, Math.floor(g.y - R)), y1 = Math.min(h - 2, Math.ceil(g.y + R));
    const x0 = Math.max(1, Math.floor(g.x - R)), x1 = Math.min(w - 2, Math.ceil(g.x + R));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x + 0.5 - g.x, y + 0.5 - g.y);
        if (d <= R) ring.push([d, x, y]);
      }
    }
    ring.sort((a, b) => a[0] - b[0]); // 上限に届いたら、神霊に近い所を優先して残す
    for (const [, x, y] of ring) restore(x, y);
    game.gridVersion++;
    game.ratio = claimedRatio(grid);
    game.ensurePlayerFooting();
    // 連続発動の記録: 成立した領域保全 1 回につき 1 回だけ。基準の地点は処理の後の神霊の位置（領域保全は神霊を動かさない）
    if (ai.PRESERVE_STACK && ai.PRESERVE_STACK.ENABLED !== false) {
      this.preserveStack = { count: plan.count, x: g.x, y: g.y, mult: plan.mult };
    }
    g.preserveR = R; // 足元の神域の輪（描画）を実際の半径に合わせる
    g.onPreserve(game);
    const rec = { cells: restored, path: path.length, before, after: game.ratio, time: game.time, count: plan.count, mult: plan.mult, radius: R, cap };
    this.preserves.push(rec);
    game.emit({ type: 'goddessPreserve', enemy: g, x: g.x, y: g.y, r: R, count: plan.count, mult: plan.mult, cells: restored.slice(), before, after: game.ratio, connected: mine === largest || path.length > 0 });
    return rec;
  }

  /** プレイヤーの足元（と線の始点）から dist 以内のマスか */
  guardFn(game, dist) {
    const p = game.player;
    const pts = [[p.x + 0.5, p.y + 0.5]];
    if (p.drawing) pts.push([p.startX + 0.5, p.startY + 0.5]);
    const r = dist + 0.71;
    return (x, y) => pts.some(([px, py]) => (x + 0.5 - px) ** 2 + (y + 0.5 - py) ** 2 <= r * r);
  }

  // ------------------------------------------------------------ 最下級の敵の補充
  update(dt, game) {
    if (!this.active) return;
    // 連続発動の強化: 神霊が前回の発動地点から解除距離以上（直線）移動したら解除（時間の経過では解除しない）
    const st = this.preserveStack;
    const g = this.goddess;
    if (st && (!g || !g.alive || Math.hypot(g.x - st.x, g.y - st.y) >= this.preserveResetDist(game))) this.resetPreserveStack();
    this.minionTimer -= dt;
    if (this.minionTimer > 0) return;
    this.minionTimer = this.cfg.MINION_INTERVAL;
    if (!this.minionsPlaced) {
      // 最初は上限まで出す
      this.minionsPlaced = true;
      for (let k = 0; k < 12; k++) if (!this.spawnMinion(game)) break;
    } else {
      this.spawnMinion(game);
    }
  }

  /** 足りない種類を 1 単位出す（浮遊霊 1・虫怪 1・魚妖 1 群れ）。足りていなければ何もしない */
  spawnMinion(game) {
    const want = this.cfg.MINIONS;
    let pick = null, worst = 0;
    for (const [type, max] of Object.entries(want)) {
      if (!(max > 0)) continue;
      const alive = game.enemies.filter((e) => e.alive && e.type === type).length;
      const lack = (max - alive) / max;
      if (alive < max && lack > worst) { worst = lack; pick = { type, n: type === 'fish' ? Math.min(game.cfg.FISH_AI.SCHOOL_SIZE, max - alive) : 1 }; }
    }
    if (!pick) return null;
    const es = this.spawner.spawnUnit(game, pick, null);
    if (!es) return null;
    for (const e of es) e.deityMinion = true;
    game.emit({ type: 'deityMinions', spawned: es.map((e) => ({ type: e.type, x: e.x, y: e.y })) });
    return es;
  }

  /** 開発者表示用 */
  state(game) {
    const g = this.goddess;
    return {
      phase: this.phase,
      reason: this.appearReason,
      victory: this.victory && this.victory.type,
      goddess: g ? { state: g.state, attack: g.attack ? `${g.attack.kind}:${g.attack.phase}` : null, fog: !!g.fog, counts: g.counts } : null,
      preserves: this.preserves.length,
      ratio: +(game.ratio * 100).toFixed(1),
    };
  }
}
