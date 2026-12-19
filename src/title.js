// タイトル画面の背景: 実際の戦闘フィールドの上で怪異が動き、捕食・共食いをする生態系（2026-11-27）。DOM 非依存（テスト対象）。
//
// - 通常の戦闘とは別の Game を作って動かす（main.js の game・進行・記録には触れない）。設定は src/titleConfig.js。
// - 怪異の AI・捕食・共食い・群れの合流は既存のもの（Game.update → 各怪異の update）をそのまま使う。通常戦闘の AI は変えない。
// - プレイヤーはいない（描画しない）。ガマガエル・蛭はプレイヤーの方へ動く AI なので、浄化済みの場所を移る「見えない目標」を
//   game.player の位置に置く（安全地帯にいるので接触ダメージは起きず、結界線も引かない）。
// - 虫怪はタイトル画面専用の 2 か所の発生地点から出す（通常の自然発生 = プレイヤーから最も遠い地点は使わない）。
// - 捕食で減った怪異は、種類ごとの下限を下回ったら間隔を空けて補充する（上限あり・重ならない場所だけ）。
// - クリア・ゲームオーバー・記録・法具・ステージ進行はない（Game の判定は呼ばれない。万一の状態変化も戻す）。
import { Game, mulberry32 } from './game.js?v=0.10.0-beta';
import { CONFIG } from './config.js?v=0.10.0-beta';
import { CLAIMED, UNCLAIMED, claimedRatio } from './territory.js?v=0.10.0-beta';
import { fitsAt } from './enemies.js?v=0.10.0-beta';
import { isBoundaryCell } from './boundary.js?v=0.10.0-beta';
import { BugSpawner } from './bugSpawn.js?v=0.10.0-beta';
import { TITLE_CONFIG } from './titleConfig.js?v=0.10.0-beta';

/** タイトル画面用のステージ（敵は TitleScene が置く。自然発生・増援・神霊戦なし） */
export const TITLE_STAGE = Object.freeze({
  id: 'title',
  name: '',
  category: 'title',
  enemies: [],
  clear: { type: 'none' },
  background: null,
  rescuedImage: null,
  rescue: null,
  finale: false,
  bugSpawn: { ENABLED: false },
  reinforcements: null,
});

const TYPES = ['wisp', 'fish', 'bug', 'toad', 'leech'];

/** 浄化済みマスからの距離（8 近傍の歩数）。外周・浄化済み = 0 */
export function clearanceMap(grid) {
  const { w, h, cells } = grid;
  const d = new Int32Array(w * h).fill(-1);
  const q = new Int32Array(w * h);
  let head = 0, tail = 0;
  for (let i = 0; i < w * h; i++) if (cells[i] !== UNCLAIMED) { d[i] = 0; q[tail++] = i; }
  while (head < tail) {
    const i = q[head++];
    const x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (d[j] >= 0) continue;
        d[j] = d[i] + 1;
        q[tail++] = j;
      }
    }
  }
  return d;
}

/** 条件を満たすマスの 4 近傍の連結成分（大きい順の大きさと、マスごとの成分番号） */
function components(w, h, ok) {
  const lab = new Int32Array(w * h).fill(-1);
  const sizes = [];
  const q = new Int32Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (!ok(s) || lab[s] >= 0) continue;
    const id = sizes.length;
    let head = 0, tail = 0, n = 0;
    q[tail++] = s; lab[s] = id;
    while (head < tail) {
      const i = q[head++]; n++;
      const x = i % w;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const j of nb) {
        if (j < 0 || j >= w * h || lab[j] >= 0 || !ok(j)) continue;
        lab[j] = id; q[tail++] = j;
      }
    }
    sizes.push(n);
  }
  return { lab, sizes };
}

/**
 * 虫食い状の浄化領域を作る（外周の内側に CLAIM_RATIO ほど）。
 * 穴は不規則な丸（角度ごとに半径を揺らす）。外周から食い込むものも混ぜる。
 * 魚妖の群れが通れる広さ（OPEN_CLEARANCE）の場所が 1 つにつながったままになる穴だけを採用し、
 * 小さな取り残し（MIN_POCKET 未満）は浄化済みにする。
 */
export function carveField(grid, F, rng) {
  const { w, h, cells } = grid;
  const target = F.CLAIM_RATIO;
  for (let tries = 0; tries < F.MAX_TRIES && claimedRatio(grid) < target; tries++) {
    const interior = (w - 2) * (h - 2);
    const remaining = Math.max(0, target - claimedRatio(grid)) * interior;
    let R = F.BLOB_MIN_R + rng() * (F.BLOB_MAX_R - F.BLOB_MIN_R);
    R = Math.max(2.5, Math.min(R, Math.sqrt(remaining / Math.PI) + 1.5)); // 目標に近づいたら小さく
    let cx, cy;
    if (rng() < F.EDGE_BLOB_CHANCE) {
      const side = Math.floor(rng() * 4);
      const t = rng();
      cx = side === 0 ? 1 : side === 1 ? w - 2 : 1 + t * (w - 3);
      cy = side === 2 ? 1 : side === 3 ? h - 2 : 1 + t * (h - 3);
      if (side < 2) cy = 1 + t * (h - 3);
    } else {
      cx = 3 + rng() * (w - 6);
      cy = 3 + rng() * (h - 6);
    }
    const k1 = 2 + Math.floor(rng() * 3), k2 = 5 + Math.floor(rng() * 3);
    const p1 = rng() * Math.PI * 2, p2 = rng() * Math.PI * 2;
    const a1 = 0.22 + rng() * 0.12, a2 = 0.08 + rng() * 0.08;
    const changed = [];
    const ext = Math.ceil(R * (1 + a1 + a2)) + 1;
    for (let y = Math.max(1, Math.floor(cy - ext)); y <= Math.min(h - 2, Math.ceil(cy + ext)); y++) {
      for (let x = Math.max(1, Math.floor(cx - ext)); x <= Math.min(w - 2, Math.ceil(cx + ext)); x++) {
        const i = y * w + x;
        if (cells[i] !== UNCLAIMED) continue;
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        const th = Math.atan2(dy, dx);
        const rr = R * (1 + a1 * Math.sin(k1 * th + p1) + a2 * Math.sin(k2 * th + p2));
        if (dx * dx + dy * dy <= rr * rr) { cells[i] = CLAIMED; changed.push(i); }
      }
    }
    if (!changed.length) continue;
    // 広い場所（群れが通れる）が 1 つにつながっているか
    const clr = clearanceMap(grid);
    const open = components(w, h, (i) => cells[i] === UNCLAIMED && clr[i] >= F.OPEN_CLEARANCE);
    if (open.sizes.length !== 1) { for (const i of changed) cells[i] = UNCLAIMED; continue; }
    // 小さな取り残しは浄化済みに。大きな別の領域ができたら採用しない
    const un = components(w, h, (i) => cells[i] === UNCLAIMED);
    const main = un.sizes.indexOf(Math.max(...un.sizes));
    if (un.sizes.some((n, id) => id !== main && n >= F.MIN_POCKET)) { for (const i of changed) cells[i] = UNCLAIMED; continue; }
    for (let i = 0; i < w * h; i++) if (cells[i] === UNCLAIMED && un.lab[i] !== main) cells[i] = CLAIMED;
  }
  return claimedRatio(grid);
}

export class TitleScene {
  /**
   * @param {object} [o]
   * @param {object} [o.config] TITLE_CONFIG の差し替え（テスト用）
   * @param {number} [o.seed]
   */
  constructor({ config = TITLE_CONFIG, seed } = {}) {
    const C = config;
    this.cfg = C;
    this.seed = seed ?? ((Math.random() * 2 ** 32) >>> 0);
    this.rng = mulberry32(this.seed ^ 0x5f3759df);
    // 虫怪の速さだけタイトル画面用（このゲームの設定だけ。通常の戦闘の CONFIG は変えない）
    const bugAi = { ...CONFIG.BUG_AI, SPEED: CONFIG.BUG_AI.SPEED * C.BUG_SPAWN.SPEED_MULT };
    this.game = new Game({ seed: this.seed, stage: TITLE_STAGE, tools: [], config: { BUG_AI: bugAi } });
    const g = this.game;
    this.ratio = carveField(g.grid, C.FIELD, this.rng);
    g.gridVersion++;
    g.ratio = claimedRatio(g.grid);
    g.chaseCache = null;
    g.leechCache = null;
    this.clearance = clearanceMap(g.grid);
    // 見えない目標の候補: 未浄化に接する浄化済みマス（外周を含む）
    this.wanderCells = [];
    const { w, h, cells } = g.grid;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (cells[i] !== CLAIMED) continue;
        if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => cells[(y + dy) * w + x + dx] === UNCLAIMED)) this.wanderCells.push(i);
      }
    }
    this.moveWander();
    this.wanderT = 0;
    this.time = 0;
    this.scanned = 0;
    this.disposed = false;
    this.stats = {
      bugSpawned: new Array(C.BUG_SPAWN.POINTS).fill(0), bugSkipped: 0, bugCapped: 0,
      eats: { fish: 0, toad: 0, bugFeast: 0 }, refills: { wisp: 0, fish: 0, toad: 0, leech: 0 },
      maxAlive: {}, pruned: 0,
    };
    this.spawner = new BugSpawner(g, { ENABLED: false, EFFECT_TIME: C.BUG_SPAWN.EFFECT_TIME });
    this.placeInitial();
    this.points = this.pickSpawnPoints();
    this.pointTimers = this.points.map(() => 0);
    this.refillTimers = Object.fromEntries(Object.keys(C.REFILL).map((k) => [k, 0]));
    g.drainEvents(); // 準備の出来事（reset など）は演出にしない
  }

  /** 種類ごとの生きている数（魚妖は匹数） */
  count(type) {
    let n = 0;
    for (const e of this.game.enemies) if (e.alive && e.type === type) n++;
    return n;
  }

  get counts() {
    return Object.fromEntries(TYPES.map((t) => [t, this.count(t)]));
  }

  /** 体ごと未浄化の中に収まり、他の怪異から minDist 以上離れた地点（なければ null） */
  findSpot({ minDist = 8, clearance = 0, tries = 300 } = {}) {
    const g = this.game;
    const r = g.cfg.ENEMY_RADIUS + 0.5;
    const { w, h, cells } = g.grid;
    for (let k = 0; k < tries; k++) {
      const x = 1 + this.rng() * (w - 2), y = 1 + this.rng() * (h - 2);
      const i = Math.floor(y) * w + Math.floor(x);
      if (cells[i] !== UNCLAIMED || this.clearance[i] < clearance) continue;
      if (!fitsAt(g, x, y, r, true)) continue;
      if (g.enemies.some((e) => e.alive && Math.hypot(e.x - x, e.y - y) < minDist)) continue;
      return { x, y };
    }
    return null;
  }

  spawn(type, opts = {}) {
    const g = this.game;
    if (type === 'leech') {
      // 蛭は境界線の上（他の怪異から離れた所）
      const { w, h } = g.grid;
      for (let k = 0; k < 300; k++) {
        const x = Math.floor(this.rng() * w), y = Math.floor(this.rng() * h);
        if (!isBoundaryCell(g.grid, x, y)) continue;
        if (g.enemies.some((e) => e.alive && Math.hypot(e.x - x - 0.5, e.y - y - 0.5) < 8)) continue;
        return g.spawnEnemy('leech', x + 0.5, y + 0.5);
      }
      return null;
    }
    if (type === 'fish') return this.spawnSchool(opts.n || 3);
    const spot = this.findSpot();
    return spot ? g.spawnEnemy(type, spot.x, spot.y) : null;
  }

  /** 魚妖の群れ（n 匹）を広い場所に出す（既存の群れの出し方と同じ並べ方） */
  spawnSchool(n) {
    const g = this.game;
    const spot = this.findSpot({ minDist: 12, clearance: g.cfg.FISH_AI.SPAWN_SPREAD + 2 });
    if (!spot) return null;
    const leader = g.spawnEnemy('fish', spot.x, spot.y);
    const school = leader.school;
    school.angle = this.rng() * Math.PI * 2;
    leader.facing = school.angle;
    const spread = g.cfg.FISH_AI.SPAWN_SPREAD;
    for (let i = 1; i < n; i++) {
      let x = leader.x, y = leader.y;
      for (let t = 0; t < 30; t++) {
        const a = this.rng() * Math.PI * 2;
        const tx = leader.x + Math.cos(a) * spread * (0.6 + this.rng() * 0.4);
        const ty = leader.y + Math.sin(a) * spread * (0.6 + this.rng() * 0.4);
        if (leader.canStandAt(g, tx, ty)) { x = tx; y = ty; break; }
      }
      const m = g.spawnEnemy('fish', x, y, { group: school });
      m.facing = school.angle;
    }
    return leader;
  }

  placeInitial() {
    const E = this.cfg.ENEMIES;
    for (const n of E.fishSchools || []) this.spawnSchool(n);
    for (const t of ['toad', 'leech', 'wisp', 'bug']) for (let i = 0; i < (E[t] || 0); i++) this.spawn(t);
  }

  /** 虫怪の発生地点: 広い未浄化の場所のうち、互いに最も離れた地点 */
  pickSpawnPoints() {
    const g = this.game;
    const { w, h } = g.grid;
    const need = g.cfg.ENEMY_RADIUS + 3;
    const cand = [];
    for (let i = 0; i < w * h; i++) if (this.clearance[i] >= need) cand.push(i);
    if (!cand.length) for (let i = 0; i < w * h; i++) if (g.grid.cells[i] === UNCLAIMED) cand.push(i);
    const pt = (i) => ({ x: (i % w) + 0.5, y: Math.floor(i / w) + 0.5 });
    const far = (from) => cand.reduce((b, i) => {
      const p = pt(i);
      const d = Math.min(...from.map((f) => Math.hypot(p.x - f.x, p.y - f.y)));
      return d > b.d ? { i, d } : b;
    }, { i: cand[0], d: -1 }).i;
    const pts = [pt(cand[Math.floor(this.rng() * cand.length)])];
    pts[0] = pt(far(pts)); // 端の方から
    while (pts.length < this.cfg.BUG_SPAWN.POINTS) pts.push(pt(far(pts)));
    return pts;
  }

  /** 発生地点（重なっていれば周りの有効な地点）に虫怪を 1 匹。出せなければ null（ためない） */
  spawnBugAt(k) {
    const g = this.game;
    const B = this.cfg.BUG_SPAWN;
    if (this.count('bug') >= B.MAX) { this.stats.bugCapped++; return null; }
    const p = this.points[k];
    const tries = [[p.x, p.y]];
    for (let r = 1.5; r <= B.SEARCH_RADIUS; r += 1.5) {
      for (let a = 0; a < 8; a++) tries.push([p.x + Math.cos(a * Math.PI / 4) * r, p.y + Math.sin(a * Math.PI / 4) * r]);
    }
    for (const [x, y] of tries) {
      if (!BugSpawner.canPlace(g, x, y, [])) continue;
      const e = this.spawner.spawnAt(g, x, y);
      e.titleSpawn = k;
      this.stats.bugSpawned[k]++;
      return e;
    }
    this.stats.bugSkipped++;
    return null;
  }

  /** 見えない目標を別の浄化済みの場所へ（ガマガエル・蛭が向かう先） */
  moveWander() {
    const g = this.game;
    const cells = this.wanderCells;
    if (!cells.length) return;
    const i = cells[Math.floor(this.rng() * cells.length)];
    g.player.x = i % g.grid.w;
    g.player.y = Math.floor(i / g.grid.w);
    g.player.drawing = false;
    g.player.trail = [];
  }

  update(dt) {
    if (this.disposed) return;
    const g = this.game;
    const C = this.cfg;
    this.time += dt;
    // 見えない目標は当たらない（安全地帯・無敵）。結界線も引かない
    g.player.invuln = 1e9;
    this.wanderT += dt;
    if (this.wanderT >= C.WANDER.INTERVAL) { this.wanderT = 0; this.moveWander(); }
    g.update(dt, null);
    // クリア・ゲームオーバーは無い（判定は呼ばれないが、万一変わっても戻して止めない）
    if (g.state !== 'playing') g.state = 'playing';
    g.player.hp = g.cfg.PLAYER_HP;
    // 虫怪: 各地点から INTERVAL 秒ごと（出せなかった分はためない）
    for (let k = 0; k < this.points.length; k++) {
      this.pointTimers[k] += dt;
      if (this.pointTimers[k] + 1e-9 >= C.BUG_SPAWN.INTERVAL) { this.pointTimers[k] = 0; this.spawnBugAt(k); }
    }
    // 補充（下限を下回ったら間隔を空けて 1 つずつ）
    for (const [t, R] of Object.entries(C.REFILL)) {
      const n = this.count(t);
      if (n >= R.MIN) { this.refillTimers[t] = 0; continue; }
      this.refillTimers[t] += dt;
      if (this.refillTimers[t] < R.INTERVAL) continue;
      this.refillTimers[t] = 0;
      const size = t === 'fish' ? (R.SCHOOL || 3) : 1;
      if (n + size > R.MAX) continue;
      if (this.spawn(t, { n: size })) this.stats.refills[t]++;
    }
    // 退場した怪異は少し待ってから一覧から片付ける（捕食演出の途中では消さない）
    let removed = 0;
    for (const e of g.enemies) {
      if (e.alive) continue;
      e.titleDeadT = (e.titleDeadT || 0) + dt;
      if (e.titleDeadT > C.DEAD_KEEP) removed++;
    }
    if (removed) {
      g.enemies = g.enemies.filter((e) => e.alive || !(e.titleDeadT > C.DEAD_KEEP));
      this.stats.pruned += removed;
    }
    for (const t of TYPES) this.stats.maxAlive[t] = Math.max(this.stats.maxAlive[t] || 0, this.count(t));
    // 捕食・共食いの記録（テスト・開発者表示用）
    for (let i = this.scanned; i < g.events.length; i++) {
      const ev = g.events[i];
      if (ev.type === 'fishEat') this.stats.eats.fish++;
      else if (ev.type === 'toadEatStart') this.stats.eats.toad++;
      else if (ev.type === 'bugFeast') this.stats.eats.bugFeast++;
    }
    this.scanned = g.events.length;
  }

  /** 描画の演出に渡す出来事 */
  drainEvents() {
    this.scanned = 0;
    return this.game.drainEvents();
  }

  /** タイトル画面を閉じる: 背景の怪異・出来事・タイマーを捨てる（以後の update は何もしない） */
  dispose() {
    this.disposed = true;
    this.game.enemies = [];
    this.game.events = [];
    this.points = [];
  }
}

/** 演出（粒子・輪・文字）の数を上限までに抑える（古いものから捨てる） */
export function capRendererEffects(renderer, max = TITLE_CONFIG.EFFECT_MAX) {
  for (const k of ['particles', 'rings', 'texts', 'flashes', 'scars']) {
    const a = renderer[k];
    if (Array.isArray(a) && a.length > max) a.splice(0, a.length - max);
  }
}
