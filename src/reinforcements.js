// 増援イベントの共通システム。DOM 非依存（テスト対象）。
// ステージごとの内容は src/reinforcementConfig.js のデータで決め、ここには個別のステージの処理を書かない。
//
// 判定の順序（Game.checkWin から呼ぶ）:
//   討伐処理・浄化率の更新 → 浄化率のクリア（優先。増援は出さない）→ 増援の判定 → 出現・復活
//   → 生存数を数え直す → 全滅クリアの判定
// 発動の履歴は Game.reset（やり直し・ステージ切り替え）で作り直すので、必ず初期状態から始まる。
import { CONFIG } from './config.js?v=0.10.0-beta';
import { REINFORCE_CONFIG } from './reinforcementConfig.js?v=0.10.0-beta';
import { getCell, UNCLAIMED, TRAIL } from './territory.js?v=0.10.0-beta';
import { fitsAt } from './enemies.js?v=0.10.0-beta';
import { isBoundaryCell } from './boundary.js?v=0.10.0-beta';

export const SIDES = ['top', 'right', 'bottom', 'left'];
export const REASON_LABELS = {
  purify: '浄化率',
  alive: '生存数',
  defeated: '早期撃破',
  dev: '開発者操作',
};

const cmp = (op, a, b) => (op === '>' ? a > b : op === '>=' ? a >= b : op === '<' ? a < b : op === '<=' ? a <= b : a === b);

/** 発動条件の説明（開発者表示・ログ用） */
export function describeTrigger(t) {
  if (!t) return '';
  if (t.type === 'purify') return `浄化率${t.op}${Math.round(t.ratio * 100)}%`;
  if (t.type === 'alive') return `${t.scope === 'initial' ? '初期' : ''}${t.types ? t.types.join('/') : '敵'}生存≤${t.count}`;
  if (t.type === 'defeated') return `${t.enemy}を${Math.round(t.beforeRatio * 100)}%前に撃破${t.revive ? '→復活' : ''}`;
  if (t.type === 'dev') return '強制発動';
  return t.type;
}

/** spawns の設定を [{ type, count }] に展開する（typesFrom を種類の一覧に置き換える） */
export function expandSpawns(spawns, cfg = CONFIG) {
  const out = [];
  for (const s of spawns || []) {
    if (s.typesFrom) {
      const list = s.typesFrom === 'shikigami' ? cfg.ONMYO_AI.SHIKIGAMI_TYPES : s.typesFrom === 'lower' ? cfg.ONMYO_AI.LOWER_TYPES : [];
      for (const type of list) if (!(s.exclude || []).includes(type)) out.push({ type, count: s.count });
    } else if (s.type && s.count > 0) out.push({ type: s.type, count: s.count });
  }
  return out;
}

/** 出現の単位に分ける（魚妖は SCHOOL_SIZE ずつの群れ = 1 単位。ほかは 1 体 = 1 単位） */
export function spawnUnits(list, cfg = CONFIG) {
  const size = Math.max(1, cfg.FISH_AI.SCHOOL_SIZE);
  const units = [];
  for (const { type, count } of list) {
    if (type === 'fish') for (let left = count; left > 0; left -= size) units.push({ type, n: Math.min(size, left) });
    else for (let i = 0; i < count; i++) units.push({ type, n: 1 });
  }
  return units;
}

/** 種類ごとの壁との判定の半径 */
function radiusFor(type, cfg) {
  if (type === 'ochimusha') return cfg.OCHI_AI.RADIUS;
  if (type === 'onmyoji') return cfg.ONMYO_AI.RADIUS;
  return cfg.ENEMY_RADIUS;
}

/** 'sides' の帯（盤面サイズから計算）。side が null なら盤面全体 */
export function sideBand(side, w, h, rc = REINFORCE_CONFIG) {
  const d = Math.max(4, Math.round(Math.min(w, h) * rc.SIDE_BAND_RATIO));
  switch (side) {
    case 'top': return { x0: 1, x1: w - 1, y0: 1, y1: 1 + d };
    case 'bottom': return { x0: 1, x1: w - 1, y0: h - 1 - d, y1: h - 1 };
    case 'left': return { x0: 1, x1: 1 + d, y0: 1, y1: h - 1 };
    case 'right': return { x0: w - 1 - d, x1: w - 1, y0: 1, y1: h - 1 };
    default: return { x0: 1, x1: w - 1, y0: 1, y1: h - 1 };
  }
}

export class Reinforcements {
  /**
   * @param {object} plan  { events: [...] }（stage.reinforcements）
   * @param {string} stageId
   * @param {object} [rc]  REINFORCE_CONFIG の上書き
   */
  constructor(plan, stageId, rc = {}) {
    this.rc = { ...REINFORCE_CONFIG, ...rc };
    this.events = (plan && plan.events) || [];
    this.stageId = stageId || null;
    this.fired = new Map();   // id -> { count, reason, trigger, time, ratio, alive }
    this.revives = 0;
    this.pending = [];        // 上限で出せなかった単位 { eventId, unit, side, wait, retry }
    this.log = [];            // 見送り・代替位置などの記録（開発者表示・テスト用）
    this.history = [];        // 発動の記録
  }

  fieldCap(game) {
    return this.rc.MAX_FIELD_ENEMIES ?? game.cfg.ONMYO_AI.MAX_FIELD_ENEMIES;
  }

  firedCount(id) {
    return this.fired.get(id)?.count ?? 0;
  }

  canFire(ev) {
    return this.firedCount(ev.id) < (ev.maxFires ?? 1);
  }

  get hasPending() {
    return this.pending.length > 0;
  }

  /** 未発動のイベントがあるか */
  get hasUnfired() {
    return this.events.some((ev) => this.canFire(ev));
  }

  /** 討伐された敵に「討伐時の浄化率」を記録する（afterPurify で付けたものがなければ現在の値） */
  noteDeaths(game) {
    for (const e of game.enemies) if (!e.alive && e.deathRatio === undefined) e.deathRatio = game.ratio;
  }

  /** 発動条件を満たすもののうち、最初の条件（理由）を返す。なければ null */
  matchTrigger(game, ev) {
    for (const t of ev.triggers || []) {
      if (t.type === 'purify') {
        if (cmp(t.op || '>=', game.ratio, t.ratio)) return t;
      } else if (t.type === 'alive') {
        const n = game.enemies.filter((e) => e.alive
          && (t.scope !== 'initial' || e.initial)
          && (!t.types || t.types.includes(e.type))).length;
        if (cmp(t.op || '<=', n, t.count)) return t;
      } else if (t.type === 'defeated') {
        // 「浄化率 beforeRatio を超える前に討伐された」= 討伐時の浄化率が beforeRatio 以下
        const hit = game.enemies.some((e) => !e.alive && !e.pacified && e.type === t.enemy && e.deathRatio !== undefined && e.deathRatio <= t.beforeRatio);
        if (hit) return t;
      }
    }
    return null;
  }

  /** 発動できる（未発動かつ条件を満たす）イベントがあるか。全滅クリアの前に確認する */
  triggerable(game) {
    this.noteDeaths(game);
    return this.events.some((ev) => this.canFire(ev) && this.matchTrigger(game, ev));
  }

  /**
   * 増援の判定と発動。同じ判定で複数の条件を満たしても、1 つのイベントは 1 回だけ発動する。
   * @returns {object[]} 発動したイベントの記録
   */
  evaluate(game) {
    this.noteDeaths(game);
    const out = [];
    for (const ev of this.events) {
      if (!this.canFire(ev)) continue;
      const t = this.matchTrigger(game, ev);
      if (t) out.push(this.fire(game, ev, t));
    }
    if (this.pending.length && game.aliveEnemies.length === 0) this.flushPending(game);
    return out;
  }

  /** 開発者用: 条件を無視して発動（発動済みなら何もしない） */
  force(game, id = null) {
    const ev = id ? this.events.find((x) => x.id === id) : this.events.find((x) => this.canFire(x));
    if (!ev) return null;
    if (!this.canFire(ev)) return null;
    return this.fire(game, ev, { type: 'dev' });
  }

  /** 発動: 復活 → 増援の出現。出現位置の予兆と会話用のイベントを出す */
  fire(game, ev, trigger) {
    const rec = this.fired.get(ev.id) || { count: 0 };
    rec.count++;
    rec.reason = trigger.type;
    rec.trigger = describeTrigger(trigger);
    rec.time = game.time;
    rec.ratio = game.ratio;
    rec.aliveBefore = game.aliveEnemies.length;
    this.fired.set(ev.id, rec);

    const spawned = [];
    let revived = null;
    if (trigger.revive && this.revives < this.rc.REVIVE_MAX) {
      const e = this.spawnUnit(game, { type: trigger.enemy, n: 1 }, null, true);
      if (e && e.length) {
        revived = e[0];
        revived.revived = true;
        this.revives++;
        spawned.push(...e);
      } else this.addLog(game, ev.id, 'reviveNoSpot', trigger.enemy);
    }

    const units = spawnUnits(expandSpawns(ev.spawns, game.cfg), game.cfg);
    const sideMode = ev.spawnRule === 'sides';
    const start = sideMode ? Math.floor(game.rng() * SIDES.length) : 0;
    const usedSides = new Set();
    units.forEach((unit, k) => {
      const side = sideMode ? SIDES[(start + k) % SIDES.length] : null;
      if (game.aliveEnemies.length + unit.n > this.fieldCap(game)) {
        // 上限: 出せる余裕ができるまで少し待ってから出す（無条件に上限を上げない）
        this.pending.push({ eventId: ev.id, unit, side, wait: 0, retry: this.rc.PENDING_RETRY });
        this.addLog(game, ev.id, 'capDeferred', unit.type);
        return;
      }
      const list = this.spawnUnit(game, unit, side);
      if (!list) { this.addLog(game, ev.id, 'noSpot', unit.type); return; }
      for (const e of list) e.reinforceId = ev.id;
      spawned.push(...list);
      if (side) usedSides.add(side);
    });
    rec.aliveAfter = game.aliveEnemies.length;
    rec.spawned = spawned.length;

    const info = {
      type: 'reinforcement',
      id: ev.id,
      stage: this.stageId,
      reason: trigger.type,
      trigger: rec.trigger,
      revived: revived ? { type: revived.type, x: revived.x, y: revived.y } : null,
      spawned: spawned.map((e) => ({ type: e.type, x: e.x, y: e.y })),
      sides: [...usedSides],
      deferred: this.pending.filter((p) => p.eventId === ev.id).length,
      dialogueId: ev.dialogueId ?? null,
      priority: ev.priority ?? null,
    };
    this.history.push({ id: ev.id, reason: trigger.type, trigger: rec.trigger, time: game.time, spawned: spawned.length, revived: !!revived });
    game.emit(info);
    return info;
  }

  addLog(game, eventId, kind, type) {
    const entry = { eventId, kind, type, time: game.time };
    this.log.push(entry);
    if (this.log.length > 100) this.log.shift();
    if (typeof console !== 'undefined' && kind !== 'fallback') console.info(`[reinforce] ${eventId}: ${kind} (${type})`);
  }

  /** 上限で待っている単位を出し直す（毎フレーム Game.update から呼ぶ） */
  update(dt, game) {
    if (!this.pending.length) return;
    for (const p of this.pending) { p.wait += dt; p.retry -= dt; }
    const keep = [];
    for (const p of this.pending) {
      if (p.wait >= this.rc.PENDING_MAX_WAIT) { this.addLog(game, p.eventId, 'capSkipped', p.unit.type); continue; }
      if (p.retry > 0 || game.aliveEnemies.length + p.unit.n > this.fieldCap(game)) {
        if (p.retry <= 0) p.retry = this.rc.PENDING_RETRY;
        keep.push(p);
        continue;
      }
      const list = this.spawnUnit(game, p.unit, p.side);
      if (!list) { this.addLog(game, p.eventId, 'noSpot', p.unit.type); continue; }
      for (const e of list) e.reinforceId = p.eventId;
      game.emit({ type: 'reinforcementLate', id: p.eventId, spawned: list.map((e) => ({ type: e.type, x: e.x, y: e.y })), sides: p.side ? [p.side] : [] });
    }
    this.pending = keep;
  }

  /** 盤面に敵がいなくなったとき、待っている単位をすぐ出す（上限の余裕はある） */
  flushPending(game) {
    const list = this.pending;
    this.pending = [];
    for (const p of list) {
      if (game.aliveEnemies.length + p.unit.n > this.fieldCap(game)) { this.pending.push(p); continue; }
      const es = this.spawnUnit(game, p.unit, p.side);
      if (!es) { this.addLog(game, p.eventId, 'noSpot', p.unit.type); continue; }
      for (const e of es) e.reinforceId = p.eventId;
      game.emit({ type: 'reinforcementLate', id: p.eventId, spawned: es.map((e) => ({ type: e.type, x: e.x, y: e.y })), sides: p.side ? [p.side] : [] });
    }
  }

  /** 1 単位を出す。出せなければ null */
  spawnUnit(game, unit, side, boss = false) {
    const cfg = game.cfg;
    const spot = this.findSpot(game, unit.type, side);
    if (!spot) return null;
    if (unit.type === 'fish') {
      const leader = game.spawnEnemy('fish', spot.x, spot.y);
      const school = leader.school;
      school.angle = game.rng() * Math.PI * 2;
      leader.facing = school.angle;
      const list = [leader];
      for (let i = 1; i < unit.n; i++) {
        const spread = cfg.FISH_AI.SPAWN_SPREAD;
        let x = leader.x, y = leader.y;
        for (let tries = 0; tries < 30; tries++) {
          const a = game.rng() * Math.PI * 2;
          const tx = leader.x + Math.cos(a) * spread * (0.6 + game.rng() * 0.4);
          const ty = leader.y + Math.sin(a) * spread * (0.6 + game.rng() * 0.4);
          if (leader.canStandAt(game, tx, ty)) { x = tx; y = ty; break; }
        }
        const m = game.spawnEnemy('fish', x, y, { group: school });
        m.facing = school.angle;
        list.push(m);
      }
      return list;
    }
    const opts = unit.type === 'ochimusha' ? { angle: Math.PI / 2 } : {};
    const e = game.spawnEnemy(unit.type, spot.x, spot.y, opts);
    if (boss) e.revivedFrom = unit.type;
    return [e];
  }

  /**
   * 出現位置を探す。条件を段階的に緩める:
   *   0: 帯の中・プレイヤーから PLAYER_MIN_DIST・他の敵から ENEMY_MIN_DIST
   *   1: 他の敵との距離を問わない  2: 帯を問わない  3: プレイヤーとの距離を半分まで緩める
   *   4: 盤面全体を走査し、置ける場所のうちプレイヤーから最も遠い所（最終手段）
   * どの段階でも、壁・結界線に重ならない（fitsAt）こと、結界線から TRAIL_MIN_DIST 離れることは守る。
   */
  findSpot(game, type, side) {
    const rc = this.rc;
    const { w, h } = game.grid;
    // 魚妖は群れの仲間が先頭の周りに広がるので、その分も離す
    const pd = rc.PLAYER_MIN_DIST + (type === 'fish' ? game.cfg.FISH_AI.SPAWN_SPREAD : 0);
    const levels = [
      { band: side, pd, ed: rc.ENEMY_MIN_DIST },
      { band: side, pd, ed: 0 },
      { band: null, pd, ed: 0 },
      { band: null, pd: pd / 2, ed: 0 },
    ];
    const trail = this.trailPoints(game);
    for (let li = 0; li < levels.length; li++) {
      const L = levels[li];
      const b = sideBand(L.band, w, h, rc);
      const spot = type === 'leech'
        ? this.leechSpot(game, b, L, trail)
        : this.randomSpot(game, type, b, L, trail);
      if (spot) {
        if (li > 0) this.addLog(game, '-', 'fallback', `${type}@L${li}`);
        return spot;
      }
    }
    const spot = type === 'leech' ? this.leechSpot(game, sideBand(null, w, h, rc), { pd: 0, ed: 0 }, trail, true) : this.scanSpot(game, type, trail);
    if (spot) this.addLog(game, '-', 'fallback', `${type}@scan`);
    return spot;
  }

  trailPoints(game) {
    const p = game.player;
    if (!p.drawing || !p.trail.length) return [];
    const w = game.grid.w;
    return p.trail.map((i) => ({ x: (i % w) + 0.5, y: Math.floor(i / w) + 0.5 }));
  }

  okDist(game, x, y, L, trail) {
    const p = game.player;
    if (Math.hypot(p.x + 0.5 - x, p.y + 0.5 - y) < L.pd) return false;
    const tm = this.rc.TRAIL_MIN_DIST;
    if (trail.some((t) => Math.hypot(t.x - x, t.y - y) < tm)) return false;
    if (L.ed > 0 && game.enemies.some((e) => e.alive && Math.hypot(e.x - x, e.y - y) < L.ed)) return false;
    return true;
  }

  randomSpot(game, type, b, L, trail) {
    const r = radiusFor(type, game.cfg) + 0.5;
    const x0 = Math.max(b.x0, r + 1), x1 = Math.min(b.x1, game.grid.w - r - 1);
    const y0 = Math.max(b.y0, r + 1), y1 = Math.min(b.y1, game.grid.h - r - 1);
    if (x1 <= x0 || y1 <= y0) return null;
    for (let tries = 0; tries < 160; tries++) {
      const x = x0 + game.rng() * (x1 - x0);
      const y = y0 + game.rng() * (y1 - y0);
      if (getCell(game.grid, Math.floor(x), Math.floor(y)) !== UNCLAIMED) continue;
      if (!fitsAt(game, x, y, r, true)) continue;
      if (!this.okDist(game, x, y, L, trail)) continue;
      return { x, y };
    }
    return null;
  }

  /** 最終手段: 盤面全体を 2 マスおきに走査して、置ける場所のうちプレイヤーから最も遠い所 */
  scanSpot(game, type, trail) {
    const r = radiusFor(type, game.cfg) + 0.5;
    const { w, h } = game.grid;
    const p = game.player;
    let best = null, bestD = -1;
    for (let y = Math.ceil(r + 1); y < h - r - 1; y += 2) {
      for (let x = Math.ceil(r + 1); x < w - r - 1; x += 2) {
        const cx = x + 0.5, cy = y + 0.5;
        if (getCell(game.grid, x, y) !== UNCLAIMED) continue;
        if (!fitsAt(game, cx, cy, r, true)) continue;
        if (trail.some((t) => Math.hypot(t.x - cx, t.y - cy) < this.rc.TRAIL_MIN_DIST)) continue;
        const d = Math.hypot(p.x + 0.5 - cx, p.y + 0.5 - cy);
        if (d > bestD) { bestD = d; best = { x: cx, y: cy }; }
      }
    }
    return best;
  }

  /** 蛭: 境界マスの上（プレイヤーから LEECH_AI.SPAWN_MIN_DIST 以上、結界線・他の敵の近くは避ける） */
  leechSpot(game, b, L, trail, any = false) {
    const { w } = game.grid;
    const p = game.player;
    const minP = Math.max(L.pd, any ? 0 : game.cfg.LEECH_AI.SPAWN_MIN_DIST);
    const cands = [];
    for (let y = Math.max(0, Math.floor(b.y0) - 1); y <= Math.min(game.grid.h - 1, Math.ceil(b.y1)); y++) {
      for (let x = Math.max(0, Math.floor(b.x0) - 1); x <= Math.min(w - 1, Math.ceil(b.x1)); x++) {
        if (!isBoundaryCell(game.grid, x, y)) continue;
        if (getCell(game.grid, x, y) === TRAIL) continue;
        const cx = x + 0.5, cy = y + 0.5;
        if (Math.hypot(p.x + 0.5 - cx, p.y + 0.5 - cy) < minP) continue;
        if (trail.some((t) => Math.hypot(t.x - cx, t.y - cy) < this.rc.TRAIL_MIN_DIST)) continue;
        if (game.enemies.some((e) => e.alive && Math.hypot(e.x - cx, e.y - cy) < Math.max(e.radius + 1.5, L.ed || 0))) continue;
        cands.push({ x: cx, y: cy });
      }
    }
    if (!cands.length) return null;
    if (any) {
      // 最終手段: プレイヤーから最も遠い境界マス
      let best = cands[0], bd = -1;
      for (const c of cands) {
        const d = Math.hypot(p.x + 0.5 - c.x, p.y + 0.5 - c.y);
        if (d > bd) { bd = d; best = c; }
      }
      return best;
    }
    return cands[Math.floor(game.rng() * cands.length)];
  }

  /** 開発者表示・テスト用の状態 */
  state(game) {
    return {
      stage: this.stageId,
      events: this.events.map((ev) => {
        const f = this.fired.get(ev.id);
        return { id: ev.id, fired: !!f, count: f?.count ?? 0, reason: f?.reason ?? null, trigger: f?.trigger ?? null, triggers: (ev.triggers || []).map(describeTrigger) };
      }),
      revives: this.revives,
      pending: this.pending.length,
      alive: game ? game.aliveEnemies.length : null,
      log: this.log.slice(-10),
    };
  }
}

/**
 * 開発者用: 発動条件を模擬する。
 *   'purify' : 浄化率を条件の値の少し上にしてクリア判定を通す（盤面は変えない。次の浄化で実際の値に戻る）
 *   'alive'  : 対象の敵を、生存数の条件を満たすまで退場させる
 *   'boss'   : 指定の敵（落ち武者・陰陽師）を、現在の浄化率で討伐したことにする
 * @returns {string|null} 模擬した条件の説明。対象の条件がなければ null
 */
export function simulateTrigger(game, kind) {
  const R = game.reinforcements;
  if (!R || game.state !== 'playing') return null;
  const ev = R.events.find((x) => R.canFire(x) && (x.triggers || []).some((t) => (kind === 'boss' ? t.type === 'defeated' : t.type === kind)));
  if (!ev) return null;
  const t = ev.triggers.find((x) => (kind === 'boss' ? x.type === 'defeated' : x.type === kind));
  const kill = (e) => {
    e.alive = false;
    e.deathRatio = game.ratio;
    game.kills++;
    game.emit({ type: 'kill', x: e.x, y: e.y, enemy: e });
  };
  if (t.type === 'purify') {
    game.ratio = Math.min(game.clearRatio - 0.001, t.ratio + 0.001);
  } else if (t.type === 'alive') {
    const targets = game.enemies.filter((e) => e.alive && (t.scope !== 'initial' || e.initial) && (!t.types || t.types.includes(e.type)));
    for (let i = 0; i < targets.length - t.count; i++) kill(targets[i]);
  } else if (t.type === 'defeated') {
    const boss = game.enemies.find((e) => e.alive && e.type === t.enemy);
    if (!boss) return null;
    if (game.ratio > t.beforeRatio) return null;
    kill(boss);
  }
  game.checkWin();
  return describeTrigger(t);
}
