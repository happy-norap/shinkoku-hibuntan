// 敵の定義。新しい敵は Enemy を継承したクラスを作り、ENEMY_TYPES に追加する。
//
// 敵クラスの約束事:
//   x, y        : 中心位置（マス単位の実数）
//   radius      : 壁で跳ね返る判定の半径
//   hitRadius   : プレイヤー・結界線への当たり判定半径
//   alive       : false になると討伐済み
//   update(dt, game) : 毎フレーム呼ばれる
//
// 行動（AI）の差し替え:
//   共通の処理（ヒトガタへの誘導・壁での跳ね返り・護符の減速）は Enemy にある。
//   種類ごとの行動は think(dt, game) を上書きして書く。think は「いまの速度 vx, vy」を決めるだけで、
//   実際の移動と壁の判定は Enemy.update が行う。
//   - 停止したいときは vx = vy = 0
//   - 壁に当たったときの反応を変えたいときは onBlocked(axis) を上書きする（既定は跳ね返り）
//   - 群れなど複数体で動く敵は、静的メソッド spawnGroup(game, count) を持たせると Game が群れ単位で出現させる
//   中級・上級の敵や神霊も同じ形で追加できる（プレイヤーを追う敵は think の中で game.player を見る）。
import { isBoundaryCell, boundaryNeighbors, nearestBoundaryCell } from './boundary.js?v=0.10.0-beta';
import { getCell, TRAIL, CLAIMED, UNCLAIMED } from './territory.js?v=0.10.0-beta';
import { analyzeRegions, travelField, distanceFrom } from './regionMap.js?v=0.10.0-beta';

/** 敵の見た目の大きさの倍率（CONFIG.ENEMY_DRAW_SCALE。描画だけ。未設定なら 1） */
export function enemyDrawScale(cfg, type) {
  const s = cfg && cfg.ENEMY_DRAW_SCALE && cfg.ENEMY_DRAW_SCALE[type];
  return typeof s === 'number' && s > 0 ? s : 1;
}

export class Enemy {
  constructor({ x, y, angle = 0, speed, cfg, rng }) {
    this.type = 'enemy';
    this.x = x;
    this.y = y;
    this.speed = speed ?? cfg.ENEMY_SPEED;
    this.vx = Math.cos(angle) * this.speed;
    this.vy = Math.sin(angle) * this.speed;
    this.radius = cfg.ENEMY_RADIUS;
    this.hitRadius = cfg.ENEMY_HIT_RADIUS;
    this.rng = rng || Math.random;
    this.phase = this.rng() * Math.PI * 2;
    this.alive = true;
    this.decoyResponse = 'always'; // ヒトガタへの反応（decoy.js）
    this.lured = false;            // いまヒトガタに引き寄せられているか（描画用）
  }

  update(dt, game) {
    this.phase += dt;
    const lure = game.getLureFor ? game.getLureFor(this) : null;
    this.lured = !!lure;
    if (lure) {
      this.steerToward(lure, dt, game.cfg);
      this.wasLured = true;
    } else {
      if (this.wasLured) {
        this.wasLured = false;
        this.onLureEnd(game);
      }
      this.think(dt, game);
    }
    // 護符の減速（「基本速度 × 倍率」。種類によっては常に 1）
    const mult = game.enemySpeedMultiplier ? game.enemySpeedMultiplier(this) : 1;
    this.moveWithBounce(dt * mult, game);
  }

  /** 種類ごとの行動。vx, vy を決める（既定は何もしない = 直前の速度のまま） */
  think() {}

  /** ヒトガタの誘導が終わった瞬間（行動の状態を立て直すのに使う） */
  onLureEnd() {}

  /** 壁（浄化済み・場外）に当たった。axis は 'x' | 'y'。既定は跳ね返り */
  onBlocked(axis) {
    if (axis === 'x') this.vx = -this.vx;
    else this.vy = -this.vy;
  }

  /** ヒトガタ起動中: 誘導方向へ進路を寄せる */
  steerToward(lure, dt, cfg) {
    const s = lure.strength;
    const spd = this.speed * (1 + (cfg.DECOY_SPEED_MULT - 1) * s);
    const k = Math.min(1, cfg.DECOY_TURN_RATE * s * dt);
    let vx = this.vx + (lure.dx * spd - this.vx) * k;
    let vy = this.vy + (lure.dy * spd - this.vy) * k;
    let len = Math.hypot(vx, vy);
    if (len < 1e-6) {
      vx = lure.dx;
      vy = lure.dy;
      len = Math.hypot(vx, vy) || 1;
    }
    this.vx = (vx / len) * spd;
    this.vy = (vy / len) * spd;
  }

  /** 軸ごとに動かし、進む先の端が安全地帯・場外なら onBlocked を呼ぶ（Phase 1 の判定そのまま） */
  moveWithBounce(dt, game) {
    const r = this.radius;
    const side = r * 0.7;
    if (this.vx !== 0) {
      const nx = this.x + this.vx * dt;
      const px = nx + Math.sign(this.vx) * r;
      if (game.isBlockedForEnemy(px, this.y) || game.isBlockedForEnemy(px, this.y - side) || game.isBlockedForEnemy(px, this.y + side)) {
        this.onBlocked('x', game);
      } else {
        this.x = nx;
      }
    }
    if (this.vy !== 0) {
      const ny = this.y + this.vy * dt;
      const py = ny + Math.sign(this.vy) * r;
      if (game.isBlockedForEnemy(this.x, py) || game.isBlockedForEnemy(this.x - side, py) || game.isBlockedForEnemy(this.x + side, py)) {
        this.onBlocked('y', game);
      } else {
        this.y = ny;
      }
    }
  }

  /**
   * 向き heading を (dx, dy) の方向へ最大 turnRate*dt だけ回し、その向きに speed で進む速度にする。
   * speed が 0 のときは止まる（向きは変えない）。追跡する敵が使う。
   */
  steerHeading(dx, dy, speed, turnRate, dt) {
    if (this.heading === undefined) this.heading = Math.atan2(this.vy, this.vx) || 0;
    if (speed > 0 && (dx || dy)) {
      const diff = angleDiff(Math.atan2(dy, dx), this.heading);
      const step = turnRate * dt;
      this.heading += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
      this.vx = Math.cos(this.heading) * speed;
      this.vy = Math.sin(this.heading) * speed;
    } else {
      this.vx = 0;
      this.vy = 0;
    }
  }

  /** プレイヤーへ向かう（壁を回り込む）。たどり着ける最も近い場所に着いたら止まる */
  chaseStep(game, speed, turnRate, dt) {
    const dir = game.chaseDirection(this);
    if (!dir) { this.vx = 0; this.vy = 0; return; }
    // 出現直後は、最初から進む方向を向く（大回りしない）
    if (this.heading === undefined && (dir.dx || dir.dy)) this.heading = Math.atan2(dir.dy, dir.dx);
    let sp = speed;
    if (dir.arrived) {
      const d = Math.hypot(dir.target[0] - this.x, dir.target[1] - this.y);
      sp = d < 0.3 ? 0 : speed * Math.min(1, d / 1.5);
    }
    this.steerHeading(dir.dx, dir.dy, sp, turnRate, dt);
  }

  /** (x, y) からこの敵の大きさで進めるか（向きを選ぶときの下見に使う） */
  canStandAt(game, x, y) {
    const r = this.radius;
    return !game.isBlockedForEnemy(x - r, y) && !game.isBlockedForEnemy(x + r, y)
      && !game.isBlockedForEnemy(x, y - r) && !game.isBlockedForEnemy(x, y + r);
  }
}

// ---------------------------------------------------------------------------
// 浮遊霊: 単独でふわふわと漂う。プレイヤーは追わない（Phase 1 の挙動そのまま）
// ---------------------------------------------------------------------------
export class Wisp extends Enemy {
  constructor(opts) {
    super(opts);
    this.type = 'wisp';
    this.wander = opts.cfg.ENEMY_WANDER;
    this.turn = 0;
  }

  update(dt, game) {
    if (this.speed <= 0) {
      this.phase += dt;
      this.lured = false;
      return;
    }
    // 浮遊霊は護符で減速しない（接触ダメージ無効のみ）。従来どおりの移動にするため倍率は掛けない
    this.phase += dt;
    const lure = game.getLureFor ? game.getLureFor(this) : null;
    this.lured = !!lure;
    if (lure) {
      this.steerToward(lure, dt, game.cfg);
      this.turn = 0;
    } else {
      this.think(dt);
    }
    this.moveWithBounce(dt, game);
  }

  /** 戦闘前の会話の間（Game.updateTalkAmbient）: ヒトガタなしの通常の漂い。浮遊霊はもともとプレイヤーを追わない */
  ambientStep(dt, game) {
    this.phase += dt;
    this.lured = false;
    if (this.speed <= 0) return;
    this.think(dt);
    this.moveWithBounce(dt, game);
  }

  /** ゆらゆらと進路を変える */
  think(dt) {
    this.turn += (this.rng() - 0.5) * this.wander * dt * 2;
    this.turn = Math.max(-1.2, Math.min(1.2, this.turn * 0.985));
    const a = this.turn * dt;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const vx = this.vx * cos - this.vy * sin;
    const vy = this.vx * sin + this.vy * cos;
    const len = Math.hypot(vx, vy) || 1;
    this.vx = (vx / len) * this.speed;
    this.vy = (vy / len) * this.speed;
  }

  onBlocked(axis) {
    super.onBlocked(axis);
    this.turn = -this.turn;
  }

  /** 浮遊霊は従来の判定をそのまま使う（速度 0 の軸も判定する点だけが Enemy と違う） */
  moveWithBounce(dt, game) {
    const r = this.radius;
    const side = r * 0.7;
    const nx = this.x + this.vx * dt;
    const px = nx + Math.sign(this.vx) * r;
    if (game.isBlockedForEnemy(px, this.y) || game.isBlockedForEnemy(px, this.y - side) || game.isBlockedForEnemy(px, this.y + side)) {
      this.onBlocked('x');
    } else {
      this.x = nx;
    }
    const ny = this.y + this.vy * dt;
    const py = ny + Math.sign(this.vy) * r;
    if (game.isBlockedForEnemy(this.x, py) || game.isBlockedForEnemy(this.x - side, py) || game.isBlockedForEnemy(this.x + side, py)) {
      this.onBlocked('y');
    } else {
      this.y = ny;
    }
  }

  /** 旧名（互換用） */
  wanderStep(dt) {
    this.think(dt);
  }
}

// ---------------------------------------------------------------------------
// 魚妖: 複数体の群れで「停止 → 少し泳ぐ → 停止」を繰り返す。プレイヤーは追わない
// ---------------------------------------------------------------------------

let fishSchoolIds = 0;
let fishPreyIds = 0;

/** 魚妖の群れ。行動の段階（停止 / 泳ぐ）と泳ぐ向きを群れ全体で共有する */
export class FishSchool {
  constructor({ cfg, rng, angle = 0 }) {
    this.id = ++fishSchoolIds;
    this.ai = cfg.FISH_AI;
    this.rng = rng || Math.random;
    this.members = [];
    this.state = 'rest';           // 'rest' | 'swim'
    this.timer = this.jitter(this.ai.REST_TIME, this.ai.REST_JITTER);
    this.duration = this.timer;
    this.angle = angle;            // 泳ぐ向き
    this.lastTick = -1;            // 同じフレームで2回進めないため（game.time）
    this.flipX = false;
    this.flipY = false;
    this.swimCount = 0;
  }

  jitter(base, j) {
    return Math.max(0.05, base + (this.rng() * 2 - 1) * j);
  }

  get alive() {
    return this.members.filter((m) => m.alive);
  }

  /** 1フレームに1回だけ段階を進める（最初に呼んだ仲間のときに進む） */
  tick(dt, game) {
    if (this.lastTick === game.time) return;
    this.lastTick = game.time;
    this.advance(dt);
  }

  /** 段階を dt だけ進める（tick の中身。戦闘前の会話の間は Fish.ambientStep から 1 ステップに 1 回呼ぶ） */
  advance(dt) {
    if (this.hunt) { this.flipX = this.flipY = false; return; } // 捕食中は通常の停止・泳ぎを進めない（FishFlock.huntStep が動かす）
    // 前のフレームで誰かが壁に当たったら、群れの向きを反転
    if (this.flipX) this.angle = Math.PI - this.angle;
    if (this.flipY) this.angle = -this.angle;
    this.flipX = this.flipY = false;
    this.timer -= dt;
    if (this.timer > 0) return;
    if (this.state === 'rest') {
      this.state = 'swim';
      this.angle += (this.rng() * 2 - 1) * this.ai.TURN_RANGE;
      this.timer = this.duration = this.jitter(this.ai.SWIM_TIME, this.ai.SWIM_JITTER);
      this.swimCount++;
    } else {
      this.state = 'rest';
      this.timer = this.duration = this.jitter(this.ai.REST_TIME, this.ai.REST_JITTER);
    }
  }

  /** 泳ぐ速さ（泳ぎ始めと終わりは緩やか）。停止中は 0 */
  get currentSpeed() {
    if (this.state !== 'swim') return 0;
    const k = 1 - this.timer / this.duration; // 0→1
    return this.ai.SPEED * Math.sin(Math.PI * Math.min(1, Math.max(0, k)));
  }

  /** 生きている仲間の中心 */
  center() {
    const a = this.alive;
    let x = 0, y = 0;
    for (const m of a) { x += m.x; y += m.y; }
    return a.length ? { x: x / a.length, y: y / a.length } : null;
  }

  /** 分断で生まれる新しい群れ: 行動の段階・残り時間・向きを引き継ぐ（分かれた瞬間に動きが変わらない） */
  splitOff(cfg, rng) {
    const s = new FishSchool({ cfg, rng, angle: this.angle });
    s.state = this.state;
    s.timer = this.timer;
    s.duration = this.duration;
    if (s.state === 'hunt') { // 捕食中の群れから分かれた魚は捕食に加わらず、少し休んでから泳ぐ
      s.state = 'rest';
      s.timer = s.duration = (cfg.FISH_AI.PREDATION && cfg.FISH_AI.PREDATION.REST_AFTER) || this.ai.REST_TIME;
    }
    s.swimCount = this.swimCount;
    s.lastTick = this.lastTick;
    return s;
  }

  /** 仲間を移す（位置はそのまま。新しい群れの向きへは TURN_BLEND 秒かけてそろえる） */
  transfer(m, to) {
    const i = this.members.indexOf(m);
    if (i >= 0) this.members.splice(i, 1);
    m.blendFrom = m.swimAngle ?? this.angle;
    m.blendT = to === this ? 0 : this.ai.FLOCK.TURN_BLEND;
    m.school = to;
    to.members.push(m);
  }
}

/**
 * 魚妖の群れの合流・分断の管理（ゲームごとに 1 つ。魚妖の更新から 1 フレームに 1 回だけ進む）。
 * - 分断: 盤面が変わった（浄化・領域保全など）後、同じ群れの魚が未浄化の別々の領域に分かれたら、領域ごとの群れに分ける。
 *         未浄化の領域 = 浄化済みマスで区切られたつながり（引いている途中の結界線は区切りにしない）
 * - 合流: CHECK_INTERVAL ごとに、同じ領域にいて中心どうしが MERGE_DIST 以内の 2 つの群れを、1 回の接近につき 1 度だけ
 *         MERGE_CHANCE で合流させる。どちらも停止中のときだけ（泳いでいる途中で速さ・向きが急に変わらない）
 * - 個体の位置は動かさない（瞬間移動・増減なし）。判定の乱数は専用（ゲーム共通の乱数の並びを変えない）
 */
export class FishFlock {
  static of(game) {
    let f = game.fishFlock;
    if (!f || f.reset !== game.resetCount) f = game.fishFlock = new FishFlock(game);
    return f;
  }

  constructor(game) {
    this.reset = game.resetCount;
    this.rng = toadRng(((game.seed || 0) ^ 0x5f1a6b) + (game.resetCount || 0) * 7919);
    this.lastTime = -1;
    this.version = game.gridVersion;
    this.pendingSplit = false;
    this.checkT = 0;
    this.declined = new Set(); // 合流しなかった組（離れるまで再判定しない）
    this.map = null;
    this.mapVersion = -1;
    this.merges = 0;
    this.splits = 0;
    // 群れによる捕食（FISH_AI.PREDATION）。判定の乱数は合流とも分けた専用のもの
    this.hrng = toadRng(((game.seed || 0) ^ 0x6d2f4e) + (game.resetCount || 0) * 15485863);
    this.huntNear = new Set(); // 判定済みで、まだ近くにいる「群れ:獲物」の組（離れるまで再判定しない）
    this.huntRolls = 0;        // 判定した回数（テスト・開発用）
    this.huntStarts = 0;
    this.huntEats = 0;
    this.huntAborts = 0;
  }

  update(dt, game) {
    if (this.lastTime === game.time) return;
    this.lastTime = game.time;
    if (game.gridVersion !== this.version) { this.version = game.gridVersion; this.pendingSplit = true; }
    // 結界線を引いている間は、盤面の浄化はまだ起きていない（引いている途中の線は区切りにしない）
    if (this.pendingSplit && !game.player.drawing) { this.pendingSplit = false; this.splitPass(game); }
    this.checkT -= dt;
    if (this.checkT <= 0) {
      this.checkT = game.cfg.FISH_AI.FLOCK.CHECK_INTERVAL;
      this.mergePass(game);
    }
    this.huntPass(dt, game);
  }

  // ------------------------------------------------------------ 群れによる捕食（FISH_AI.PREDATION）
  /**
   * 群れが食べられる獲物の種類か（いまの匹数で毎回決める。合流・分断の後はその匹数）
   *   BUG_MIN 匹以上: 虫怪 / BIG_MIN 匹以上: 虫怪・ガマガエル・蛭
   */
  static canEat(P, n, type) {
    if (type === 'bug') return n >= P.BUG_MIN;
    if (type === 'toad' || type === 'leech') return n >= P.BIG_MIN;
    return false;
  }

  /** 獲物ごとの番号（遭遇の記録用） */
  static preyId(e) {
    if (!e.fishPreyId) e.fishPreyId = ++fishPreyIds;
    return e.fishPreyId;
  }

  /** 獲物が他の捕食・共食い・ヒトガタの誘導・攻撃の最中でないか */
  static preyFree(e) {
    if (!e.alive || e.lured) return false;
    if (e.fishHunt) {
      if (e.fishHunt.holds(e)) return false; // ほかの群れが捕食中（同じ獲物を重ねて襲わない）
      e.fishHunt = null;                     // 群れが消えた古い記録
    }
    if (e.type === 'bug') return !e.eatenBy && !e.feast && !(e.spawnTime > 0); // 出現演出中の虫怪は狙わない
    if (e.type === 'toad') return !e.meal && e.state !== 'windup' && e.state !== 'tongue';
    return true;
  }

  /**
   * 結界（浄化済み）を挟まずに届くか: 群れの魚と獲物が同じ未浄化の領域にいて、いちばん近い魚から獲物まで壁がない。
   * 蛭は浄化済みの境界マスの上にいるので、蛭のマスの隣の未浄化マスの領域で比べ、蛭のすぐ手前（1 マス）は壁として見ない。
   * 引いている途中の結界線は区切りにしない（まだ結界ではない）
   */
  reachable(game, school, prey) {
    const map = this.regions(game);
    const { w, h } = map;
    const px = Math.floor(prey.x), py = Math.floor(prey.y);
    const labels = new Set();
    const here = px >= 0 && py >= 0 && px < w && py < h ? map.labels[py * w + px] : -1;
    const onWall = here < 0;
    if (!onWall) labels.add(here);
    else {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = px + dx, y = py + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const l = map.labels[y * w + x];
        if (l >= 0) labels.add(l);
      }
    }
    if (!labels.size) return false;
    let best = null, bestD = Infinity;
    for (const m of school.members) {
      if (!m.alive || !labels.has(this.regionOf(game, m))) continue;
      const d = Math.hypot(m.x - prey.x, m.y - prey.y);
      if (d < bestD) { bestD = d; best = m; }
    }
    if (!best) return false;
    const n = Math.max(1, Math.ceil(bestD * 2));
    const skip = onWall ? 1.0 : 0;
    for (let k = 1; k < n; k++) {
      const t = k / n;
      if ((1 - t) * bestD <= skip) break;
      if (game.isBlockedForEnemy(best.x + (prey.x - best.x) * t, best.y + (prey.y - best.y) * t)) return false;
    }
    return true;
  }

  huntPass(dt, game) {
    const P = game.cfg.FISH_AI.PREDATION;
    if (!P) return;
    const schools = this.schools(game);
    // 進行中の捕食を進める（中断の判定を含む）
    for (const s of schools) if (s.hunt) this.huntStep(dt, game, s, P);
    // 捕食されずに消えた獲物・離れた組の記録を外す
    for (const key of this.huntNear) {
      const [sid, pid, ...rest] = key.split(':');
      void rest;
      const s = schools.find((q) => String(q.id) === sid);
      const prey = s ? game.enemies.find((e) => e.alive && String(e.fishPreyId) === pid) : null;
      if (!s || !prey || !s.members.some((m) => m.alive && Math.hypot(m.x - prey.x, m.y - prey.y) <= P.REROLL_DIST)) this.huntNear.delete(key);
    }
    if (!P.ENABLED || game.fishPredationPaused) return;
    // 新しい遭遇の判定（探さない: 通常の移動でたまたま DIST 以内に入った獲物だけ）
    for (const s of schools) {
      if (s.hunt) continue;
      const alive = s.members;
      const n = alive.length;
      if (n < Math.min(P.BUG_MIN, P.BIG_MIN)) continue;
      if (alive.some((m) => m.lured)) continue;
      for (const e of game.enemies) {
        if (!FishFlock.canEat(P, n, e.type) || !FishFlock.preyFree(e)) continue;
        let near = false;
        for (const m of alive) if (Math.hypot(m.x - e.x, m.y - e.y) <= P.DIST) { near = true; break; }
        if (!near) continue;
        const key = `${s.id}:${FishFlock.preyId(e)}`;
        if (this.huntNear.has(key)) continue;
        if (!this.reachable(game, s, e)) continue; // 結界の向こう側: 判定しない（遭遇にも数えない）
        this.huntNear.add(key);
        this.huntRolls++;
        if (this.hrng() >= P.CHANCE) continue;
        this.startHunt(game, s, e);
        break;
      }
    }
  }

  startHunt(game, s, prey) {
    const hunt = {
      school: s, prey, stage: 'rush', t: 0, feedT: 0,
      base: this.hrng() * Math.PI * 2,
      // 獲物側の整合確認（虫怪 = BugFeast、ガマガエル・蛭 = 各 update）。群れの魚が全部消えたら獲物は自分で解放される
      holds: (e) => s.hunt === hunt && hunt.prey === e && e.alive && s.members.some((m) => m.alive),
    };
    s.hunt = hunt;
    s.state = 'hunt';
    prey.fishHunt = hunt;
    prey.vx = 0; prey.vy = 0;
    if (prey.type === 'bug') { prey.eatenBy = hunt; prey.feastScale = 1; }
    else prey.fishBite = 1;
    this.huntStarts++;
    game.emit({ type: 'fishHuntStart', school: s, prey, x: prey.x, y: prey.y });
  }

  /** 捕食を終える（食べ終わり・中断）。獲物が生きていれば解放して通常の行動へ。群れは少し休んでから泳ぐ */
  endHunt(game, s, reason) {
    const hunt = s.hunt;
    if (!hunt) return;
    const prey = hunt.prey;
    s.hunt = null;
    s.state = 'rest';
    s.timer = s.duration = game.cfg.FISH_AI.PREDATION.REST_AFTER;
    s.flipX = s.flipY = false;
    if (prey && prey.fishHunt === hunt) {
      prey.fishHunt = null;
      if (prey.type === 'bug' && prey.eatenBy === hunt) {
        prey.eatenBy = null;
        prey.feastScale = 1;
        if (prey.alive) prey.stop();
      }
      if (prey.alive) prey.fishBite = 1;
    }
    for (const m of s.members) { m.vx = 0; m.vy = 0; m.blendFrom = m.facing; m.blendT = s.ai.FLOCK.TURN_BLEND; }
    if (reason !== 'eat') this.huntAborts++;
    game.emit({ type: reason === 'eat' ? 'fishHuntEnd' : 'fishHuntAbort', school: s, prey, reason });
  }

  /** 獲物の見た目の半径（マス）。取り囲む輪の大きさに使う */
  static preyVisR(game, prey) {
    return prey.radius * enemyDrawScale(game.cfg, prey.type);
  }

  huntStep(dt, game, s, P) {
    const hunt = s.hunt;
    const prey = hunt.prey;
    const n = s.members.length;
    // 中断: 獲物が先に浄化された・消えた / 匹数が足りなくなった（分断・浄化）/ 結界で分断された / ヒトガタに引き寄せられた
    if (!prey.alive) { this.endHunt(game, s, 'gone'); return; }
    if (!P.ENABLED || game.fishPredationPaused) { this.endHunt(game, s, 'paused'); return; }
    if (!FishFlock.canEat(P, n, prey.type)) { this.endHunt(game, s, 'small'); return; }
    if (!this.reachable(game, s, prey)) { this.endHunt(game, s, 'wall'); return; }
    if (s.members.some((m) => m.lured)) { this.endHunt(game, s, 'lured'); return; }
    hunt.t += dt;
    const ring = FishFlock.preyVisR(game, prey) + P.SURROUND_GAP;
    if (hunt.stage === 'rush') {
      // 半分以上の魚が輪の近くまで来たら取り囲む。間に合わなければあきらめる（長い追跡はしない）
      const close = s.members.filter((m) => Math.hypot(m.x - prey.x, m.y - prey.y) <= ring + 2).length;
      if (close * 2 >= n) { hunt.stage = 'feed'; hunt.feedT = 0; game.emit({ type: 'fishSwarm', school: s, prey, x: prey.x, y: prey.y }); }
      else if (hunt.t >= P.RUSH_MAX_TIME) { this.endHunt(game, s, 'timeout'); return; }
    } else {
      hunt.feedT += dt;
      const k = Math.max(0, 1 - hunt.feedT / P.FEED_TIME);
      if (prey.type === 'bug') prey.feastScale = k;
      else prey.fishBite = k;
      if (hunt.feedT >= P.FEED_TIME) {
        // 食べ終わり: 獲物は盤面から退場（通常の退場と同じ alive = false。討伐には数えない）
        if (prey.type === 'bug') prey.eatenBy = null;
        prey.alive = false;
        prey.eaten = true;
        prey.feastScale = 0;
        prey.fishBite = 0;
        prey.fishHunt = null;
        this.huntEats++;
        game.emit({ type: 'fishEat', school: s, prey, x: prey.x, y: prey.y, n });
        hunt.prey = null;
        this.endHunt(game, s, 'eat');
      }
    }
  }

  regions(game) {
    if (!this.map || this.mapVersion !== game.gridVersion) {
      this.map = analyzeRegions(game.grid);
      this.mapVersion = game.gridVersion;
    }
    return this.map;
  }

  /** 魚のいる未浄化の領域の番号（浄化済み・場外なら -1） */
  regionOf(game, m) {
    const map = this.regions(game);
    const x = Math.floor(m.x), y = Math.floor(m.y);
    if (x < 0 || y < 0 || x >= map.w || y >= map.h) return -1;
    return map.labels[y * map.w + x];
  }

  /** いる群れ（生きている魚がいるもの。game.enemies の順で重複なし） */
  schools(game) {
    const out = [];
    const seen = new Set();
    for (const e of game.enemies) {
      if (e.type !== 'fish' || !e.alive || !e.school || seen.has(e.school)) continue;
      seen.add(e.school);
      // 消えた魚は群れの記録から外す（所属情報を正しく保つ）
      e.school.members = e.school.members.filter((m) => m.alive);
      out.push(e.school);
    }
    return out;
  }

  splitPass(game) {
    for (const s of this.schools(game)) {
      const groups = new Map();
      for (const m of s.members) {
        const r = this.regionOf(game, m);
        if (!groups.has(r)) groups.set(r, []);
        groups.get(r).push(m);
      }
      if (groups.size < 2) continue;
      // 一番多い領域の魚が元の群れに残り、ほかの領域の魚はそれぞれ新しい群れになる（-1 の魚は元の群れに残す）
      const list = [...groups.entries()].filter(([r]) => r >= 0).sort((a, b) => b[1].length - a[1].length);
      for (const [, ms] of list.slice(1)) {
        const ns = s.splitOff(game.cfg, this.rng);
        for (const m of ms) {
          const i = s.members.indexOf(m);
          if (i >= 0) s.members.splice(i, 1);
          m.school = ns;
          ns.members.push(m);
        }
        this.splits++;
        game.emit({ type: 'fishSplit', from: s, to: ns, n: ms.length });
      }
    }
  }

  mergePass(game) {
    const F = game.cfg.FISH_AI.FLOCK;
    const info = this.schools(game).map((s) => {
      const c = s.center();
      const alive = s.members;
      let region = -1;
      for (const m of alive) { region = this.regionOf(game, m); if (region >= 0) break; }
      return { s, c, n: alive.length, region, lured: alive.some((m) => m.lured) };
    });
    const used = new Set();
    for (let i = 0; i < info.length; i++) {
      for (let j = i + 1; j < info.length; j++) {
        const a = info[i], b = info[j];
        const key = a.s.id < b.s.id ? `${a.s.id}-${b.s.id}` : `${b.s.id}-${a.s.id}`;
        const d = Math.hypot(a.c.x - b.c.x, a.c.y - b.c.y);
        if (d > F.REROLL_DIST) { this.declined.delete(key); continue; }
        if (d > F.MERGE_DIST || used.has(a.s) || used.has(b.s) || this.declined.has(key)) continue;
        // 結界（浄化済み）で隔てられていれば、見た目が近くても合流しない
        if (a.region < 0 || a.region !== b.region) continue;
        if (a.s.state !== 'rest' || b.s.state !== 'rest' || a.lured || b.lured) continue;
        if (a.n >= F.MAX_SIZE && b.n >= F.MAX_SIZE) continue;
        if (this.rng() >= F.MERGE_CHANCE) { this.declined.add(key); continue; }
        // 大きい方（同じなら先にいた方）へ移る。上限を超える分は元の群れに残る
        const [to, from] = a.n > b.n || (a.n === b.n && a.s.id < b.s.id) ? [a, b] : [b, a];
        const room = F.MAX_SIZE - to.n;
        const movers = [...from.s.members]
          .sort((p, q) => Math.hypot(p.x - to.c.x, p.y - to.c.y) - Math.hypot(q.x - to.c.x, q.y - to.c.y))
          .slice(0, Math.max(0, room));
        if (!movers.length) { this.declined.add(key); continue; }
        for (const m of movers) from.s.transfer(m, to.s);
        used.add(a.s); used.add(b.s);
        this.declined.add(key); // 残った魚がいても、離れるまでは再判定しない
        this.merges++;
        game.emit({ type: 'fishMerge', into: to.s, from: from.s, n: movers.length });
      }
    }
  }
}

export class Fish extends Enemy {
  constructor(opts) {
    super(opts);
    this.type = 'fish';
    this.school = opts.group || new FishSchool({ cfg: opts.cfg, rng: this.rng, angle: opts.angle ?? 0 });
    this.school.members.push(this);
    this.vx = 0;
    this.vy = 0;
    this.facing = this.school.angle; // 描画用の向き
    this.blendT = 0;                 // 合流直後、新しい群れの向きへそろえる残り時間
    this.blendFrom = 0;
  }

  update(dt, game) {
    FishFlock.of(game).update(dt, game); // 群れの合流・分断（1 フレームに 1 回）
    super.update(dt, game);
  }

  /** 泳ぐ向き: 群れの向き。合流直後は元の向きから滑らかにそろえる */
  get swimAngle() {
    const s = this.school;
    if (!(this.blendT > 0)) return s.angle;
    const k = 1 - this.blendT / s.ai.FLOCK.TURN_BLEND;
    return this.blendFrom + angleDiff(s.angle, this.blendFrom) * k;
  }

  /** 群れで出現させる（count 体を SCHOOL_SIZE ずつの群れに分ける） */
  static spawnGroup(game, count) {
    const cfg = game.cfg;
    const size = Math.max(1, cfg.FISH_AI.SCHOOL_SIZE);
    for (let left = count; left > 0; left -= size) {
      const n = Math.min(size, left);
      const leader = game.spawnRandomEnemy('fish');
      const school = leader.school;
      school.angle = game.rng() * Math.PI * 2;
      leader.facing = school.angle;
      for (let i = 1; i < n; i++) {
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
      }
    }
  }

  /**
   * 戦闘前の会話の間（Game.updateTalkAmbient）: 群れの「停止 → 泳ぐ」だけを進める。
   * 合流・分断・捕食（FishFlock）は進めない（会話の長さで群れの構成が変わらない）
   */
  ambientStep(dt, game, ticked) {
    const s = this.school;
    if (!ticked.has(s)) { ticked.add(s); s.advance(dt); }
    this.phase += dt;
    this.lured = false;
    if (s.hunt) { this.vx = 0; this.vy = 0; return; }
    this.swim(dt);
    this.moveWithBounce(dt, game);
  }

  think(dt, game) {
    const s = this.school;
    s.tick(dt, game);
    if (s.hunt) { this.huntThink(dt, game, s.hunt); return; }
    this.swim(dt);
  }

  /** 群れの向きに泳ぐ（中心へ寄る・仲間と離れる） */
  swim(dt) {
    const s = this.school;
    if (this.blendT > 0) this.blendT = Math.max(0, this.blendT - dt);
    const ang = this.swimAngle;
    this.facing = ang;
    const sp = s.currentSpeed;
    if (sp <= 0) {
      this.vx = 0;
      this.vy = 0;
      return;
    }
    // 群れの向き + 中心へ寄る + 仲間と離れる
    let vx = Math.cos(ang) * sp;
    let vy = Math.sin(ang) * sp;
    const c = s.center();
    if (c) {
      vx += (c.x - this.x) * s.ai.COHESION;
      vy += (c.y - this.y) * s.ai.COHESION;
    }
    for (const m of s.alive) {
      if (m === this) continue;
      const dx = this.x - m.x, dy = this.y - m.y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-6 && d < s.ai.SPACING) {
        const push = (s.ai.SPACING - d) * 3;
        vx += (dx / d) * push;
        vy += (dy / d) * push;
      }
    }
    // 速さは群れの速さを超えない
    const len = Math.hypot(vx, vy);
    const max = sp * 1.2;
    if (len > max) { vx = (vx / len) * max; vy = (vy / len) * max; }
    this.vx = vx;
    this.vy = vy;
    this.facing = ang;
  }

  /**
   * 捕食中の動き（FISH_AI.PREDATION）: 殺到 = 獲物へまっすぐ RUSH_SPEED で向かう / 取り囲む = 獲物の周りの輪の上の
   * 自分の場所へ寄り、輪ごと回る（群がる演出）。壁は通常どおり通れない。間隔は通常より詰める
   */
  huntThink(dt, game, hunt) {
    const P = this.school.ai.PREDATION;
    const prey = hunt.prey;
    if (!prey) { this.vx = 0; this.vy = 0; return; }
    const ms = this.school.members;
    const i = Math.max(0, ms.indexOf(this));
    let tx = prey.x, ty = prey.y;
    if (hunt.stage === 'feed') {
      const ring = FishFlock.preyVisR(game, prey) + P.SURROUND_GAP;
      const a = hunt.base + (i / ms.length) * Math.PI * 2 + hunt.feedT * P.SPIN;
      tx = prey.x + Math.cos(a) * ring;
      ty = prey.y + Math.sin(a) * ring;
    }
    let vx = tx - this.x, vy = ty - this.y;
    const d = Math.hypot(vx, vy);
    const sp = Math.min(P.RUSH_SPEED, d * 8);
    if (d > 1e-6) { vx = (vx / d) * sp; vy = (vy / d) * sp; } else { vx = 0; vy = 0; }
    const gap = this.school.ai.SPACING * 0.6;
    for (const m of ms) {
      if (m === this || !m.alive) continue;
      const dx = this.x - m.x, dy = this.y - m.y;
      const dd = Math.hypot(dx, dy);
      if (dd > 1e-6 && dd < gap) { vx += (dx / dd) * (gap - dd) * 3; vy += (dy / dd) * (gap - dd) * 3; }
    }
    const len = Math.hypot(vx, vy);
    if (len > P.RUSH_SPEED) { vx = (vx / len) * P.RUSH_SPEED; vy = (vy / len) * P.RUSH_SPEED; }
    this.vx = vx;
    this.vy = vy;
    // 向き: 殺到中は進む向き、取り囲んでいる間は獲物の方を向く
    this.facing = hunt.stage === 'feed' ? Math.atan2(prey.y - this.y, prey.x - this.x) : (len > 0.5 ? Math.atan2(vy, vx) : this.facing);
  }

  onBlocked(axis) {
    super.onBlocked(axis);
    if (this.school.hunt) return; // 捕食中に壁に当たっても群れの向きは変えない
    if (axis === 'x') this.school.flipX = true;
    else this.school.flipY = true;
  }

  onLureEnd() {
    this.vx = 0;
    this.vy = 0;
  }
}

// ---------------------------------------------------------------------------
// 虫怪: 単独で「停止して向きを変える → まっすぐ進む」を繰り返す。進んでいる間は曲がらない
// ---------------------------------------------------------------------------
export class Bug extends Enemy {
  constructor(opts) {
    super(opts);
    this.type = 'bug';
    this.ai = opts.cfg.BUG_AI;
    this.heading = opts.angle ?? 0;   // いま向いている方向（描画にも使う）
    this.target = this.heading;       // 停止中に向き直る先
    this.state = 'pause';             // 'pause' | 'move'
    this.timer = this.jitter(this.ai.PAUSE_TIME, this.ai.PAUSE_JITTER);
    this.needPick = true;             // 次の向きをまだ決めていない
    this.moveCount = 0;
    this.vx = 0;
    this.vy = 0;
    this.uid = ++bugIds;              // 共食いの組の記録用
    this.feast = null;                // 捕食中: { prey, t, from, to, sx, sy }（BugFeast が開始する）
    this.eatenBy = null;              // 食べられている最中なら捕食者
    this.feastScale = 1;              // 食べられている最中の大きさ（描画用。1 → 0）
    this.drawScale = enemyDrawScale(opts.cfg, 'bug'); // 見た目の倍率（獲物を引き寄せる口元を見た目に合わせるだけに使う）
    this.spawnTime = 0;               // 自然発生の出現演出の残り時間（src/bugSpawn.js）。0 より大きい間は動かず、当たり判定もない
    this.spawnDur = 0;
  }

  /** 出現演出中か（移動・捕食・共食い・接触ダメージなし。浄化は通常どおり） */
  get spawning() {
    return this.spawnTime > 0;
  }

  /** 当たり判定のない状態（game.js の接触・結界線・円陣の判定が見る）。虫怪は出現演出中だけ */
  get harmless() {
    return this.spawnTime > 0;
  }

  update(dt, game) {
    BugFeast.of(game).update(dt, game);
    if (this.spawnTime > 0) {         // 出現演出中: その場で姿を現すだけ
      this.phase += dt;
      this.spawnTime = Math.max(0, this.spawnTime - dt);
      this.vx = 0;
      this.vy = 0;
      return;
    }
    if (this.feast) {                 // 捕食中は止まって獲物を食べる（ヒトガタ・通常の行動より優先。短時間）
      this.phase += dt;
      this.vx = 0;
      this.vy = 0;
      this.feastStep(dt, game);
      return;
    }
    if (this.eatenBy) {               // 食べられている最中は捕食者が動かす。当たり判定は消えるまで有効
      this.phase += dt;
      this.vx = 0;
      this.vy = 0;
      return;
    }
    super.update(dt, game);
  }

  /**
   * 戦闘前の会話の間（Game.updateTalkAmbient）: 「止まって向きを変える → 直進」だけを進める。
   * 共食い（BugFeast）・出現演出・食べられている最中の処理は進めない
   */
  ambientStep(dt, game) {
    this.phase += dt;
    this.lured = false;
    if (this.spawnTime > 0 || this.feast || this.eatenBy) { this.vx = 0; this.vy = 0; return; }
    this.think(dt, game);
    this.moveWithBounce(dt, game);
  }

  /** prey を捕まえているか（共食いの整合確認用） */
  holds(prey) {
    return !!(this.alive && this.feast && this.feast.prey === prey);
  }

  /** 捕食の段階: 'turn'（獲物へ向き直る・口を開く）→ 'pull'（獲物を引き寄せて飲み込む）→ 'gulp'（膨らんで戻る） */
  get feastPose() {
    const f = this.feast;
    if (!f) return null;
    const C = this.ai.CANNIBAL;
    const t = f.t;
    if (t < C.TURN_TIME) return { stage: 'turn', mouth: t / C.TURN_TIME, bulge: 0 };
    if (t < C.TURN_TIME + C.PULL_TIME) {
      const k = (t - C.TURN_TIME) / C.PULL_TIME;
      return { stage: 'pull', mouth: k < 0.75 ? 1 : (1 - k) / 0.25, bulge: 0, k };
    }
    const k = Math.min(1, (t - C.TURN_TIME - C.PULL_TIME) / C.GULP_TIME);
    return { stage: 'gulp', mouth: 0, bulge: Math.sin(Math.PI * k), k };
  }

  feastStep(dt, game) {
    const C = this.ai.CANNIBAL;
    const f = this.feast;
    const prey = f.prey;
    const T1 = C.TURN_TIME, T2 = C.TURN_TIME + C.PULL_TIME, T3 = T2 + C.GULP_TIME;
    if (prey && !prey.alive) {
      // 飲み込む前に獲物が別の理由（浄化など）で消えた: 捕食をやめて通常の行動へ
      this.feast = null;
      this.stop();
      return;
    }
    f.t += dt;
    if (f.t < T1) {
      // 獲物の方へ向き直る
      const to = Math.atan2(prey.y - this.y, prey.x - this.x);
      this.heading = f.from + angleDiff(to, f.from) * (f.t / T1);
      return;
    }
    if (prey && prey.alive && f.t < T2) {
      if (f.sx === undefined) {
        this.heading = Math.atan2(prey.y - this.y, prey.x - this.x);
        f.sx = prey.x; f.sy = prey.y;
      }
      // 獲物を口元へ引き寄せ、縮める
      const k = (f.t - T1) / C.PULL_TIME;
      const e = k * k * (3 - 2 * k);
      // 口元（見た目の大きさに合わせる。判定の大きさは変えない）
      const mouth = this.radius * 0.6 * this.drawScale;
      const mx = this.x + Math.cos(this.heading) * mouth;
      const my = this.y + Math.sin(this.heading) * mouth;
      prey.x = f.sx + (mx - f.sx) * e;
      prey.y = f.sy + (my - f.sy) * e;
      prey.feastScale = 1 - k;
      return;
    }
    if (prey && prey.alive) BugFeast.consume(game, this, prey);
    f.prey = null;
    if (f.t >= T3) {
      this.feast = null;
      this.stop(); // 通常の行動へ（止まって次の向きを選ぶ）
    }
  }

  jitter(base, j) {
    return Math.max(0.05, base + (this.rng() * 2 - 1) * j);
  }

  think(dt, game) {
    const ai = this.ai;
    if (this.state === 'move') {
      // 直進中: 向きは変えない
      this.vx = Math.cos(this.heading) * ai.SPEED;
      this.vy = Math.sin(this.heading) * ai.SPEED;
      this.timer -= dt;
      if (this.timer <= 0) this.stop();
      return;
    }
    // 停止中: 次の向きを決め、その向きへ回る
    this.vx = 0;
    this.vy = 0;
    if (this.needPick) {
      this.target = this.pickDirection(game);
      this.needPick = false;
    }
    const diff = angleDiff(this.target, this.heading);
    const step = ai.TURN_SPEED * dt;
    this.heading = Math.abs(diff) <= step ? this.target : this.heading + Math.sign(diff) * step;
    this.timer -= dt;
    if (this.timer <= 0 && this.heading === this.target) {
      this.state = 'move';
      this.timer = this.jitter(ai.MOVE_TIME, ai.MOVE_JITTER);
      this.moveCount++;
    }
  }

  /** 止まって、次に向き直る準備をする */
  stop() {
    this.state = 'pause';
    this.timer = this.jitter(this.ai.PAUSE_TIME, this.ai.PAUSE_JITTER);
    this.needPick = true;
    this.vx = 0;
    this.vy = 0;
  }

  /** 次の向き: 前の向きから ±TURN_RANGE の範囲で、LOOK_AHEAD 先まで進める向きを選ぶ */
  pickDirection(game) {
    const ai = this.ai;
    let best = null;
    let bestFree = -1;
    for (let i = 0; i < 12; i++) {
      const a = this.heading + (this.rng() * 2 - 1) * ai.TURN_RANGE;
      const free = this.freeDistance(game, a, ai.LOOK_AHEAD);
      if (free >= ai.LOOK_AHEAD) return a;
      if (free > bestFree) { bestFree = free; best = a; }
    }
    // 前方がふさがっていれば反対側も探す
    for (let i = 0; i < 8; i++) {
      const a = this.heading + Math.PI + (this.rng() * 2 - 1) * 1.2;
      const free = this.freeDistance(game, a, ai.LOOK_AHEAD);
      if (free > bestFree) { bestFree = free; best = a; }
    }
    return best ?? this.heading + Math.PI;
  }

  /** 向き a へ何マス進めるか（max まで） */
  freeDistance(game, a, max) {
    const cx = Math.cos(a), cy = Math.sin(a);
    let d = 0;
    for (let k = 1; k <= max; k++) {
      if (!this.canStandAt(game, this.x + cx * k, this.y + cy * k)) break;
      d = k;
    }
    return d;
  }

  /** 直進中に壁へ当たったら、跳ね返らずにその場で止まる（止まってから向きを変える） */
  onBlocked() {
    this.stop();
  }

  /** ヒトガタの誘導が終わったら、いまの進行方向を向いて止まる */
  onLureEnd() {
    if (this.vx || this.vy) this.heading = Math.atan2(this.vy, this.vx);
    this.stop();
  }

  /** 護符に押し返された: 止まって、プレイヤーと反対の向きへ向き直る（進行中に急旋回しない） */
  onRepelled(game) {
    if (this.state === 'move') this.stop();
    const c = game.talismanCenter;
    this.target = Math.atan2(this.y - c.y, this.x - c.x);
    this.needPick = false;
  }
}
let bugIds = 0;

/**
 * 虫怪の共食い（BUG_AI.CANNIBAL）。1 フレームに 1 回だけ動く（最初に update した虫怪から呼ばれる）。
 * - 判定: 生きている虫怪 2 匹の中心が DIST 以内に入った瞬間（近接状態に入ったとき）に 1 度だけ、CHANCE で共食い。
 *         近接したままの間は再判定しない。REROLL_DIST より離れたら、次の接近で再判定できる。
 *         捕食中・食べられている最中・ヒトガタに引き寄せられている虫怪は判定しない（1 匹が同時に 2 つの共食いに入らない）。
 *         間に浄化済みのマス（壁）があるときは判定しない（壁越しに引き寄せない）。
 * - 成立: どちらが捕食者かは乱数で決める。捕食者は止まって獲物へ向き直り、獲物を口元へ引き寄せて飲み込む（Bug.feastStep）。
 *         獲物は飲み込まれるまで当たり判定が有効。飲み込まれたら alive = false（通常の退場と同じ）。
 *         プレイヤーの討伐としては数えない（kills・kill イベントなし。eaten = true、bugEat イベント）。
 * - 判定の乱数は専用（ゲーム共通の乱数の並びを変えない）。
 */
export class BugFeast {
  static of(game) {
    let f = game.bugFeast;
    if (!f || f.reset !== game.resetCount) f = game.bugFeast = new BugFeast(game);
    return f;
  }

  constructor(game) {
    this.reset = game.resetCount;
    this.rng = toadRng(((game.seed || 0) ^ 0x3b9c21) + (game.resetCount || 0) * 104729);
    this.lastTime = -1;
    this.near = new Set(); // 近接中の組（判定済み）。離れるまで再判定しない
    this.rolls = 0;
    this.feasts = 0;
  }

  static key(a, b) {
    return a.uid < b.uid ? `${a.uid}:${b.uid}` : `${b.uid}:${a.uid}`;
  }

  update(dt, game) {
    if (this.lastTime === game.time) return;
    this.lastTime = game.time;
    const C = game.cfg.BUG_AI.CANNIBAL;
    if (!C) return;
    const bugs = [];
    for (const e of game.enemies) {
      if (e.type !== 'bug') continue;
      if (e.alive) bugs.push(e);
      else if (e.feast) e.feast = null;
      // 捕食者が先に消えた（浄化など）: 食べられかけの獲物は解放されて通常の行動へ戻る
      // （捕食者 = 虫怪の共食い、またはガマガエルの捕食。holds で捕まえているかを確かめる）
      if (e.eatenBy && !e.eatenBy.holds(e)) {
        e.eatenBy = null;
        e.feastScale = 1;
        if (e.alive) e.stop();
      }
    }
    const busy = (e) => e.feast || e.eatenBy || e.lured || e.spawnTime > 0; // 出現演出中は共食いの判定に入れない
    for (let i = 0; i < bugs.length; i++) {
      for (let j = i + 1; j < bugs.length; j++) {
        const a = bugs[i], b = bugs[j];
        const key = BugFeast.key(a, b);
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.near.has(key)) {
          if (d > C.REROLL_DIST) this.near.delete(key);
          continue;
        }
        if (d > C.DIST) continue;
        if (busy(a) || busy(b) || !BugFeast.clearBetween(game, a, b)) continue;
        // 近接状態に入った: この接近では 1 度だけ判定する
        this.near.add(key);
        this.rolls++;
        if (this.rng() >= C.CHANCE) continue;
        const [pred, prey] = this.rng() < 0.5 ? [a, b] : [b, a];
        this.start(game, pred, prey);
      }
    }
    // 消えた虫怪の組は記録から外す
    if (this.near.size) {
      const alive = new Set(bugs.map((e) => e.uid));
      for (const k of this.near) {
        const [p, q] = k.split(':').map(Number);
        if (!alive.has(p) || !alive.has(q)) this.near.delete(k);
      }
    }
  }

  /** 2 匹の間に壁（浄化済み・場外）がないか */
  static clearBetween(game, a, b) {
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const n = Math.max(1, Math.ceil(d * 2));
    for (let k = 1; k < n; k++) {
      const t = k / n;
      if (game.isBlockedForEnemy(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return false;
    }
    return true;
  }

  start(game, pred, prey) {
    pred.feast = { prey, t: 0, from: pred.heading };
    pred.vx = pred.vy = 0;
    prey.eatenBy = pred;
    prey.vx = prey.vy = 0;
    this.feasts++;
    game.emit({ type: 'bugFeast', x: pred.x, y: pred.y, predator: pred, prey });
  }

  /** 獲物を盤面から退場させる（通常の退場と同じ alive = false。討伐には数えない） */
  static consume(game, pred, prey) {
    prey.alive = false;
    prey.eaten = true;
    prey.eatenBy = null;
    prey.feastScale = 0;
    game.emit({ type: 'bugEat', x: prey.x, y: prey.y, predator: pred, prey });
  }
}

// ===========================================================================
// 中級の敵
// ===========================================================================

/** 壁に当たった軸の速度だけを 0 にして、壁沿いに滑る（追跡する敵用。跳ね返らない） */
function slideOnBlocked(enemy, axis) {
  if (axis === 'x') enemy.vx = 0;
  else enemy.vy = 0;
}

function jitter(rng, base, j) {
  return Math.max(0.05, base + (rng() * 2 - 1) * j);
}

// ---------------------------------------------------------------------------
// 式鬼（小鬼）: ゆっくり、ずっとプレイヤーを追う。壁は回り込む。特殊攻撃なし
// ---------------------------------------------------------------------------
export class Shiki extends Enemy {
  constructor(opts) {
    super(opts);
    this.type = 'shiki';
    this.ai = opts.cfg.SHIKI_AI;
    this.speed = this.ai.SPEED; // ヒトガタに引き寄せられるときもこの速さ
    this.heading = undefined;   // 最初の追跡で、進む方向を向く
    this.vx = 0;
    this.vy = 0;
    this.sid = ++shikiIds;      // 重なり防止で同じ位置にいるときの向きの決め方に使う
  }

  think(dt, game) {
    this.chaseStep(game, this.ai.SPEED, this.ai.TURN_RATE, dt);
  }

  /** 移動の直前に重なり防止の補正を速度へ足す（壁・浄化済みの判定は通常の移動のまま） */
  moveWithBounce(dt, game) {
    const S = this.ai.SEPARATION;
    if (S && S.ENABLED) this.separate(game, S, dt);
    super.moveWithBounce(dt, game);
  }

  /**
   * 重なり防止（Separation）。近くの式鬼・落ち武者ごとに:
   *   - 分離距離（当たり判定の合計 + 余白）の内側なら、離れる向きへ補正（深いほど強い）
   *   - 相手へ近づく向きの速度を消す（当たり判定の合計に達したら全部）→ 横へ滑って回り込む
   *   - 真正面で止まりそうなら、決まった側へ回り込む（左右を毎フレーム変えない = 振動しない）
   * 補正の速さは MAX_SPEED まで、全体の速さは「元の速さ」と MAX_SPEED の大きい方まで（押し合いで速くならない）。
   */
  separate(game, S, dt) {
    const vx0 = this.vx, vy0 = this.vy;
    if (this.sepSideT > 0) this.sepSideT -= dt;
    const v0 = Math.hypot(vx0, vy0);
    let vx = vx0, vy = vy0, sx = 0, sy = 0, ox = 0, oy = 0;
    let blocked = 0, side = 0;
    for (const n of ShikiCrowd.of(game).near(this)) {
      if (n === this) continue;
      const ochi = n.type === 'ochimusha';
      const minD = this.hitRadius + n.hitRadius;
      const startD = minD + (ochi ? S.OCHI_MARGIN : S.MARGIN);
      let dx = this.x - n.x, dy = this.y - n.y;
      const d = Math.hypot(dx, dy);
      if (d >= startD) continue;
      if (d < 1e-6) {
        // 同じ位置: 番号で向きを決める（2 体が逆向きに離れる）
        const a = (Math.min(this.sid, n.sid || 0) * 2.399963) % (Math.PI * 2);
        const s = ochi || this.sid > (n.sid || 0) ? 1 : -1;
        dx = Math.cos(a) * s; dy = Math.sin(a) * s;
      } else {
        dx /= d; dy /= d;
      }
      const w = (startD - d) / (startD - minD); // 0（分離距離）→ 1（当たり判定の合計）→ 1 以上（重なっている）
      if (ochi) { ox += dx * w * S.OCHI_STRENGTH; oy += dy * w * S.OCHI_STRENGTH; }
      else { sx += dx * w * S.STRENGTH; sy += dy * w * S.STRENGTH; }
      // 相手へ近づく成分を消す
      const closing = -(vx * dx + vy * dy);
      if (closing > 0) {
        const cut = closing * Math.min(1, w);
        vx += dx * cut;
        vy += dy * cut;
        blocked += cut;
        const cross = vx0 * dy - vy0 * dx;
        side += Math.abs(cross) > 0.2 * v0 ? Math.sign(cross) : (this.sid % 2 ? 1 : -1);
        this.sepSideU = [dx, dy];
      }
    }
    const ochiNear = !!(ox || oy);
    if (sx || sy || ox || oy || blocked) {
      // 真正面をふさがれて進めない: 決まった側へ回り込む（選んだ側は SIDE_HOLD 秒そのまま = 左右に揺れない）
      if (blocked > 0.5 * v0 && Math.hypot(vx, vy) < 0.3 * v0) {
        if (!(this.sepSideT > 0)) { this.sepSide = side >= 0 ? 1 : -1; this.sepSideT = SEP_SIDE_HOLD; }
        const [ux, uy] = this.sepSideU;
        vx += -uy * this.sepSide * blocked * 0.6;
        vy += ux * this.sepSide * blocked * 0.6;
      }
      // 分離の補正: 式鬼どうしは MAX_SPEED まで。落ち武者からは通常の速さ（SPEED）まで（落ち武者の歩きに追いつかれない）
      const clampAdd = (ax, ay, max) => {
        let px = ax * this.ai.SPEED, py = ay * this.ai.SPEED;
        const m = Math.hypot(px, py);
        if (m > max) { px *= max / m; py *= max / m; }
        vx += px; vy += py;
      };
      if (sx || sy) clampAdd(sx, sy, S.MAX_SPEED);
      if (ochiNear) clampAdd(ox, oy, this.ai.SPEED);
    }
    // 補正は少しずつ効かせる（毎フレームの押し合いで細かく振動しない）。補正がなくなれば同じ速さで戻る
    const k = Math.min(1, dt * SEP_SMOOTH);
    const dvx = this.sepDvx || 0, dvy = this.sepDvy || 0;
    this.sepDvx = dvx + (vx - vx0 - dvx) * k;
    this.sepDvy = dvy + (vy - vy0 - dvy) * k;
    if (Math.abs(this.sepDvx) < 1e-4 && Math.abs(this.sepDvy) < 1e-4) { this.sepDvx = 0; this.sepDvy = 0; return; }
    vx = vx0 + this.sepDvx;
    vy = vy0 + this.sepDvy;
    const vmax = Math.max(v0, S.MAX_SPEED, ochiNear ? this.ai.SPEED : 0); // 追跡の速さを超えない
    const v = Math.hypot(vx, vy);
    if (v > vmax) { vx *= vmax / v; vy *= vmax / v; }
    this.vx = vx;
    this.vy = vy;
  }

  onBlocked(axis) {
    slideOnBlocked(this, axis);
  }

  onLureEnd() {
    if (this.vx || this.vy) this.heading = Math.atan2(this.vy, this.vx);
  }
}
let shikiIds = 0;
const SEP_SMOOTH = 12;     // 重なり防止の補正が効くまでの速さ（1/秒。約 0.1 秒でなじむ）
const SEP_SIDE_HOLD = 0.6; // 回り込む側を保つ時間（秒）

/**
 * 式鬼の重なり防止の近傍検索（SHIKI_AI.SEPARATION）。1 フレームに 1 回だけ、生きている式鬼と落ち武者を
 * CELL マス四方の升目に分ける。式鬼は自分の升目と周りの 8 つだけを調べる（全部の敵どうしは調べない）。
 */
export class ShikiCrowd {
  static CELL = 8; // 最大の分離距離（落ち武者: 3.0 + 1.8 + 1.5 = 6.3）より大きい

  static of(game) {
    let c = game.shikiCrowd;
    if (!c || c.reset !== game.resetCount || c.time !== game.time || c.enemies !== game.enemies) {
      c = game.shikiCrowd = new ShikiCrowd(game);
    }
    return c;
  }

  constructor(game) {
    this.reset = game.resetCount;
    this.time = game.time;
    this.enemies = game.enemies;
    this.cells = new Map();
    const C = ShikiCrowd.CELL;
    for (const e of game.enemies) {
      if (!e.alive || (e.type !== 'shiki' && e.type !== 'ochimusha')) continue;
      const key = Math.floor(e.x / C) * 1024 + Math.floor(e.y / C);
      let list = this.cells.get(key);
      if (!list) this.cells.set(key, (list = []));
      list.push(e);
    }
  }

  /** e の近くの式鬼・落ち武者（e 自身を含む。升目は作った時点の位置） */
  *near(e) {
    const C = ShikiCrowd.CELL;
    const cx = Math.floor(e.x / C), cy = Math.floor(e.y / C);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = this.cells.get((cx + dx) * 1024 + cy + dy);
        if (list) for (const n of list) if (n.alive) yield n;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 式神（黒猫）: 状態 = wander（気まま）/ rest（休む・寝転ぶ）/ interested（興味）/ chase（追跡）
// ---------------------------------------------------------------------------
export class Cat extends Enemy {
  constructor(opts) {
    super(opts);
    this.type = 'cat';
    this.ai = opts.cfg.CAT_AI;
    this.speed = this.ai.WANDER_SPEED;
    this.heading = opts.angle ?? 0;
    this.turn = 0;
    this.cooldown = 0;     // また興味を持てるまでの時間
    this.restKind = null;  // 'rest'（休憩）| 'flop'（追跡中に寝転んだ）
    this.stateLog = [];    // 状態の変化（テスト・開発用。直近だけ残す）
    this.setState('wander');
  }

  setState(state, extra = {}) {
    const ai = this.ai;
    this.state = state;
    if (state === 'wander') this.timer = jitter(this.rng, ai.WANDER_TIME, ai.WANDER_JITTER);
    else if (state === 'rest') this.timer = jitter(this.rng, ai.REST_TIME, ai.REST_JITTER);
    else if (state === 'interested') this.timer = ai.INTEREST_TIME;
    else if (state === 'chase') this.timer = jitter(this.rng, ai.CHASE_TIME, ai.CHASE_JITTER);
    this.restKind = state === 'rest' ? (extra.kind || 'rest') : null;
    if (state === 'rest' || state === 'interested') { this.vx = 0; this.vy = 0; } // その場で止まる
    if (extra.cooldown) this.cooldown = this.ai.COOLDOWN;
    this.stateLog.push(extra.kind ? `${state}:${extra.kind}` : state);
    if (this.stateLog.length > 40) this.stateLog.shift();
  }

  /** プレイヤーが近くにいて、興味を持てる状態か */
  notices(game) {
    if (this.cooldown > 0) return false;
    const r = game.player.drawing ? this.ai.NOTICE_RADIUS_DRAWING : this.ai.NOTICE_RADIUS;
    return game.distToPlayer(this) <= r;
  }

  think(dt, game) {
    const ai = this.ai;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.timer -= dt;
    switch (this.state) {
      case 'wander': {
        this.wanderMove(dt);
        if (this.notices(game)) this.setState('interested');
        else if (this.timer <= 0) this.setState('rest');
        break;
      }
      case 'rest':
        this.vx = 0;
        this.vy = 0;
        if (this.timer <= 0) this.setState('wander');
        break;
      case 'interested': {
        // その場で止まってプレイヤーを見る（溜め）
        this.vx = 0;
        this.vy = 0;
        const p = game.player;
        this.heading = Math.atan2(p.y + 0.5 - this.y, p.x + 0.5 - this.x);
        if (this.timer <= 0) this.setState('chase');
        break;
      }
      case 'chase':
        this.chaseStep(game, ai.CHASE_SPEED, ai.CHASE_TURN_RATE, dt);
        if (this.rng() < ai.FLOP_RATE * dt) this.setState('rest', { kind: 'flop', cooldown: true });
        else if (this.rng() < ai.QUIT_RATE * dt) this.setState('wander', { kind: 'quit', cooldown: true });
        else if (this.timer <= 0) this.setState('wander', { kind: 'tired', cooldown: true });
        break;
      default:
        this.setState('wander');
    }
  }

  /** ゆらゆらと向きを変えながら歩く（気まま） */
  wanderMove(dt) {
    const ai = this.ai;
    this.turn += (this.rng() - 0.5) * ai.WANDER_TURN * dt * 2;
    this.turn = Math.max(-1.5, Math.min(1.5, this.turn * 0.98));
    this.heading += this.turn * dt;
    this.vx = Math.cos(this.heading) * ai.WANDER_SPEED;
    this.vy = Math.sin(this.heading) * ai.WANDER_SPEED;
  }

  /**
   * 戦闘前の会話の間（Game.updateTalkAmbient）: 気ままな徘徊と休憩だけ。プレイヤーに興味を持たない・追わない。
   * 興味・追跡の途中だった場合も徘徊に戻す（会話はステージ開始時なので通常は起きない）
   */
  ambientStep(dt, game) {
    this.phase += dt;
    this.lured = false;
    if (this.state !== 'wander' && this.state !== 'rest') this.setState('wander');
    this.timer -= dt;
    if (this.state === 'wander') {
      this.wanderMove(dt);
      if (this.timer <= 0) this.setState('rest');
    } else {
      this.vx = 0;
      this.vy = 0;
      if (this.timer <= 0) this.setState('wander');
    }
    this.moveWithBounce(dt, game);
  }

  onBlocked(axis) {
    if (this.state === 'chase') {
      slideOnBlocked(this, axis);
    } else {
      super.onBlocked(axis);
      this.heading = Math.atan2(this.vy, this.vx);
      this.turn = -this.turn;
    }
  }

  onLureEnd() {
    if (this.vx || this.vy) this.heading = Math.atan2(this.vy, this.vx);
    this.setState('wander', { cooldown: true });
  }
}

// ---------------------------------------------------------------------------
// 式神（ガマガエル）: 状態 = observe（観察）/ windup（予備動作）/ tongue（舌）/ cooldown（待機）
// ---------------------------------------------------------------------------
export class Toad extends Enemy {
  constructor(opts) {
    super(opts);
    this.type = 'toad';
    this.ai = opts.cfg.TOAD_AI;
    this.speed = this.ai.SPEED;
    this.heading = undefined;
    this.vx = 0;
    this.vy = 0;
    this.state = 'observe';
    this.timer = 0;
    this.tongue = null;   // { ax, ay, len, out } 伸びている間だけ
    this.aim = null;      // 予備動作中の狙いの向き { ax, ay }
    this.attacks = 0;     // 舌を伸ばした回数（テスト・開発用）
    this.hopT = 0;        // 跳躍の中の経過時間（0 = 地面で止まっている）。描画はこの値から姿勢を決める
    // 移動の緩急: 連続移動の残り距離（null = まだ動き出していない）と休憩の残り時間
    this.runLeft = null;
    this.restT = 0;
    this.rests = 0;       // 休憩した回数（テスト・開発用）
    // 個体差用の乱数（ゲーム共通の乱数は使わない = 他の敵の乱数の並びを変えない）。種は出現時の位相から
    const seed = Math.floor((this.phase % 1) * 2 ** 31) ^ Math.floor(this.x * 977 + this.y * 131);
    this.trng = toadRng(seed);
    const ind = this.ai.INDIVIDUAL || 0;
    this.runScale = 1 + (this.trng() * 2 - 1) * ind;
    this.restScale = 1 + (this.trng() * 2 - 1) * ind;
    // 虫怪の捕食（EAT_BUG）。判定の乱数は専用（移動の個体差・ゲーム共通の乱数の並びを変えない）
    this.mrng = toadRng(seed ^ 0x2c1b3c6d);
    this.meal = null;          // 捕食中: { prey, stage: 'turn'|'out'|'pull'|'gulp', t, len, from }
    this.mealNear = new Set(); // 判定済みで、まだ近くにいる虫怪（離れるまで再判定しない）
    this.mealRolls = 0;        // 判定した回数（テスト・開発用）
    this.meals = 0;            // 食べた数（テスト・開発用）
    this.drawScale = enemyDrawScale(opts.cfg, 'toad'); // 見た目の倍率（口元の位置を見た目に合わせるだけに使う）
    this.belly = 0;            // お腹の膨らみ 0〜1（描画だけ）
    this.bellyRise = 0;        // 膨らんでいる途中なら > 0
  }

  update(dt, game) {
    this.stepBelly(dt);
    if (this.fishHunt) {
      // 魚妖の群れに襲われている（FISH_AI.PREDATION）: その場で止まる。当たり判定は消えるまで有効
      if (this.fishHunt.holds(this)) { this.phase += dt; this.vx = 0; this.vy = 0; return; }
      this.fishHunt = null; this.fishBite = 1;
    }
    if (this.meal) {
      // 捕食中: 止まって舌で虫怪を食べる（短時間。ヒトガタ・観察より優先）。跳びかけの跳躍は着地まで進める（位置は動かない）
      this.phase += dt;
      this.vx = 0; this.vy = 0;
      this.mealStep(dt, game);
      this.vx = 0; this.vy = 0;
      this.moveWithBounce(dt, game);
      return;
    }
    super.update(dt, game);
    this.lookForBug(game);
  }

  /** prey を捕まえているか（虫怪側の整合確認用） */
  holds(prey) {
    return !!(this.alive && this.meal && this.meal.prey === prey);
  }

  /** お腹の大きさの倍率（描画だけ。当たり判定は変えない） */
  get bellyScale() {
    const E = this.ai.EAT_BUG;
    if (!E || this.belly <= 0) return 1;
    const b = this.belly;
    return 1 + (E.BELLY_SCALE - 1) * b * b * (3 - 2 * b);
  }

  stepBelly(dt) {
    const E = this.ai.EAT_BUG;
    if (!E) return;
    if (this.bellyRise > 0) {
      this.belly = Math.min(1, this.belly + dt / E.BELLY_RISE);
      if (this.belly >= 1) this.bellyRise = 0;
    } else if (this.belly > 0) {
      this.belly = Math.max(0, this.belly - dt / E.BELLY_TIME);
    }
  }

  /**
   * 近くに入ってきた虫怪を、1 回の接近につき 1 度だけ CHANCE で食べる（追い回さない）。
   * 判定するのは通常の跳躍・休憩中（観察・待機）で、地面にいるときだけ。予備動作・舌の攻撃・ヒトガタの誘導中はしない。
   * 捕食中・共食い中の虫怪や、間に壁がある虫怪は狙わない（1 匹の虫怪が同時に 2 つの捕食に入らない）。
   */
  lookForBug(game) {
    const E = this.ai.EAT_BUG;
    if (!E || !this.alive) return;
    for (const b of this.mealNear) {
      if (!b.alive || Math.hypot(b.x - this.x, b.y - this.y) > E.REROLL_DIST) this.mealNear.delete(b);
    }
    const ph = this.hopPhase.name;
    const ready = !this.lured && (this.state === 'observe' || this.state === 'cooldown')
      && (ph === 'idle' || ph === 'land' || ph === 'rest');
    if (!ready) return;
    for (const e of game.enemies) {
      if (e.type !== 'bug' || !e.alive || this.mealNear.has(e)) continue;
      if (Math.hypot(e.x - this.x, e.y - this.y) > E.DIST) continue;
      if (e.eatenBy || e.feast || e.lured || e.spawnTime > 0 || !BugFeast.clearBetween(game, this, e)) continue;
      this.mealNear.add(e);
      this.mealRolls++;
      if (this.mrng() < E.CHANCE) { this.startMeal(game, e); return; }
    }
  }

  startMeal(game, prey) {
    this.meal = { prey, stage: 'turn', t: 0, len: 0, from: this.heading ?? Math.atan2(prey.y - this.y, prey.x - this.x) };
    this.vx = 0; this.vy = 0;
    prey.eatenBy = this;
    prey.vx = 0; prey.vy = 0;
    game.emit({ type: 'toadEatStart', x: this.x, y: this.y, predator: this, prey });
  }

  /** 口元の位置（体の中心からの距離、マス）。見た目の大きさ（ENEMY_DRAW_SCALE.toad）に合わせる。判定距離は変えない */
  get mouthDist() {
    return this.radius * 0.6 * this.drawScale;
  }

  /** 捕食の舌の先端（描画用）。伸びていなければ null */
  get mealTongueTip() {
    const m = this.meal;
    if (!m || (m.stage !== 'out' && m.stage !== 'pull')) return null;
    return { x: this.x + Math.cos(this.heading) * m.len, y: this.y + Math.sin(this.heading) * m.len };
  }

  mealStep(dt, game) {
    const E = this.ai.EAT_BUG;
    const m = this.meal;
    const prey = m.prey;
    if (m.stage !== 'gulp' && (!prey.alive || prey.eatenBy !== this)) {
      // 飲み込む前に虫怪が浄化などで消えた: 舌をしまって通常の行動へ
      this.endMeal();
      return;
    }
    m.t += dt;
    const mouth = this.mouthDist;
    if (m.stage === 'turn') {
      // 虫怪の方へ向き直る
      const to = Math.atan2(prey.y - this.y, prey.x - this.x);
      this.heading = m.from + angleDiff(to, m.from) * Math.min(1, m.t / E.TURN_TIME);
      if (m.t >= E.TURN_TIME) { m.stage = 'out'; m.len = mouth; }
      return;
    }
    if (m.stage === 'out') {
      // 口元から舌を素早く伸ばす
      const d = Math.hypot(prey.x - this.x, prey.y - this.y);
      this.heading = Math.atan2(prey.y - this.y, prey.x - this.x);
      m.len = Math.min(d, m.len + E.TONGUE_SPEED * dt);
      if (m.len >= d) m.stage = 'pull';
      return;
    }
    if (m.stage === 'pull') {
      // 舌に付いた虫怪を口元へ引き寄せる。口元に近づくと縮んで消える
      m.len = Math.max(mouth, m.len - E.PULL_SPEED * dt);
      prey.x = this.x + Math.cos(this.heading) * m.len;
      prey.y = this.y + Math.sin(this.heading) * m.len;
      prey.feastScale = Math.max(0, Math.min(1, (m.len - mouth) / (prey.radius * 1.2)));
      if (m.len <= mouth) {
        BugFeast.consume(game, this, prey);
        this.meals++;
        this.bellyRise = E.BELLY_RISE; // お腹が膨らむ（上限 BELLY_SCALE。何匹食べてもそれ以上にはならない）
        m.stage = 'gulp';
        m.t = 0;
      }
      return;
    }
    // 飲み込んで一息
    if (m.t >= E.GULP_TIME) this.endMeal();
  }

  /** 捕食を終える（中断を含む）。観察・待機・休憩の状態はそのままなので、次のフレームから通常の行動へ戻る */
  endMeal() {
    const m = this.meal;
    this.meal = null;
    const prey = m && m.prey;
    if (prey && prey.eatenBy === this) {
      prey.eatenBy = null;
      prey.feastScale = 1;
      if (prey.alive) prey.stop();
    }
  }

  /** 次の連続移動の距離（マス）: 体長 × RUN_BODY_MIN〜MAX × 個体の癖 */
  nextRunDistance() {
    const ai = this.ai;
    const body = this.radius * 2;
    return (ai.RUN_BODY_MIN + this.trng() * (ai.RUN_BODY_MAX - ai.RUN_BODY_MIN)) * body * this.runScale;
  }

  /** 次の休憩の長さ（秒）: REST_MIN〜MAX × 個体の癖 */
  nextRestTime() {
    const ai = this.ai;
    return (ai.REST_MIN + this.trng() * (ai.REST_MAX - ai.REST_MIN)) * this.restScale;
  }

  get resting() {
    return this.restT > 0;
  }

  /**
   * 跳躍のリズム: 進む距離に掛ける倍率（構え・着地・静止 = 0、空中 = 山なり）。1 回分の平均は 1。
   * 向き・速度（vx, vy）は AI が決めたまま変えず、動く量だけを跳躍に合わせる。
   */
  static hopPulse(u, phases) {
    const a0 = phases.crouch, a1 = phases.crouch + phases.air;
    if (u < a0 || u >= a1) return 0;
    return (Math.PI / (2 * phases.air)) * Math.sin(Math.PI * (u - a0) / phases.air);
  }

  /** 跳躍の段階（描画用）: 'idle' | 'crouch' | 'air' | 'land' | 'rest' と、その段階の中の進み具合 0〜1 */
  get hopPhase() {
    const ai = this.ai;
    if (this.hopT <= 0) return { name: 'idle', k: 0, u: 0 };
    const u = this.hopT / ai.HOP_TIME;
    let acc = 0;
    for (const name of ['crouch', 'air', 'land', 'rest']) {
      const f = ai.HOP_PHASES[name];
      if (u < acc + f) return { name, k: (u - acc) / f, u };
      acc += f;
    }
    return { name: 'rest', k: 1, u };
  }

  /** 壁の判定は既存のまま。動く量だけを跳躍のリズムで配分する（dt は護符の減速を掛けた後の値） */
  moveWithBounce(dt, game) {
    const ai = this.ai;
    const moving = this.vx !== 0 || this.vy !== 0;
    // 動いている間は跳躍を続ける。止まったら、跳びかけの跳躍だけ最後まで進めて地面で待つ
    if (moving || this.hopT > 0) {
      this.hopT += dt;
      if (this.hopT >= ai.HOP_TIME) {
        // 1 回の跳躍が終わった（着地して静止の後）。連続移動の距離を使い切っていたら、ここで休憩に入る
        // （跳躍の途中では止めない = 空中で止まったり、休憩中に跳ねる姿勢が続いたりしない）
        // 跳躍 1 回分の距離で区切られるので、残りが半跳躍分を切ったら止まる（目標の距離に最も近い切れ目）
        if (moving && !this.lured && this.runLeft !== null && this.runLeft <= ai.SPEED * ai.HOP_TIME * 0.5) {
          this.hopT = 0;
          this.vx = 0; this.vy = 0;
          this.restT = this.nextRestTime();
          this.runLeft = null;
          this.rests++;
          return;
        }
        this.hopT = moving ? this.hopT % ai.HOP_TIME : 0;
      }
      if (moving && this.hopT === 0) this.hopT = 1e-6;
    }
    if (!moving) return;
    const u = this.hopT / ai.HOP_TIME;
    const x0 = this.x, y0 = this.y;
    super.moveWithBounce(dt * Toad.hopPulse(u, ai.HOP_PHASES), game);
    if (this.runLeft !== null && !this.lured) this.runLeft -= Math.hypot(this.x - x0, this.y - y0);
  }

  think(dt, game) {
    const ai = this.ai;
    const p = game.player;
    const px = p.x + 0.5, py = p.y + 0.5;
    const d = Math.hypot(px - this.x, py - this.y);

    if (this.state === 'tongue') {
      this.vx = 0; this.vy = 0;
      const t = this.tongue;
      if (t.out) {
        t.len += ai.TONGUE_SPEED * dt;
        if (t.len >= ai.TONGUE_RANGE) { t.len = ai.TONGUE_RANGE; t.out = false; }
      } else {
        t.len -= ai.TONGUE_SPEED * dt;
        if (t.len <= 0) {
          this.tongue = null;
          this.state = 'cooldown';
          this.timer = ai.COOLDOWN;
        }
      }
      return;
    }
    if (this.state === 'windup') {
      this.vx = 0; this.vy = 0;
      if (!p.drawing) {          // 線を引くのをやめたら攻撃しない
        this.state = 'observe';
        this.aim = null;
        return;
      }
      this.aim = { ax: (px - this.x) / (d || 1), ay: (py - this.y) / (d || 1) };
      this.heading = Math.atan2(this.aim.ay, this.aim.ax);
      this.timer -= dt;
      if (this.timer <= 0) {
        // 舌を伸ばす（向きはこの瞬間に固定）
        this.tongue = { ax: this.aim.ax, ay: this.aim.ay, len: 0, out: true };
        this.aim = null;
        this.state = 'tongue';
        this.attacks++;
        game.emit({ type: 'tongueStart', enemy: this });
      }
      return;
    }
    if (this.state === 'cooldown') {
      this.timer -= dt;
      if (this.timer <= 0) this.state = 'observe';
    }
    // 攻撃の条件: 待機中でない・プレイヤーが結界線を引いている・射程内
    if (this.state === 'observe' && p.drawing && d <= ai.TONGUE_RANGE) {
      this.state = 'windup';
      this.timer = ai.WINDUP;
      this.vx = 0; this.vy = 0;
      this.aim = { ax: (px - this.x) / (d || 1), ay: (py - this.y) / (d || 1) };
      this.heading = Math.atan2(this.aim.ay, this.aim.ax);
      return;
    }
    // 休憩: その場で止まり（座標は動かない）、プレイヤーの方へ向き直して様子をうかがう。
    // 舌の攻撃（上）は休憩中でも従来どおり。当たり判定も変わらない
    if (this.restT > 0) {
      this.vx = 0; this.vy = 0;
      const want = Math.atan2(py - this.y, px - this.x);
      if (this.heading === undefined) this.heading = want;
      const diff = angleDiff(want, this.heading);
      const step = ai.TURN_RATE * dt;
      this.heading += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
      this.restT -= dt;
      if (this.restT <= 0) this.restT = 0; // 次のフレームから、プレイヤーの今の位置へ追跡を再開
      return;
    }
    // 観察: 距離を保つ（追跡・後退は既存の処理のまま。動き出すたびに連続移動の距離を決める）
    if (d > ai.KEEP_DIST + ai.KEEP_SLACK) {
      if (this.runLeft === null) this.runLeft = this.nextRunDistance();
      this.chaseStep(game, ai.SPEED, ai.TURN_RATE, dt);
    } else if (d < ai.KEEP_DIST - ai.KEEP_SLACK) {
      if (this.runLeft === null) this.runLeft = this.nextRunDistance();
      this.steerHeading(this.x - px, this.y - py, ai.SPEED, ai.TURN_RATE, dt);
    } else {
      this.vx = 0; this.vy = 0;
      this.heading = Math.atan2(py - this.y, px - this.x);
      this.runLeft = null; // 距離を保てたら、次に動き出すときは新しい連続移動
    }
  }

  /** 舌の先端 */
  get tongueTip() {
    const t = this.tongue;
    return t ? { x: this.x + t.ax * t.len, y: this.y + t.ay * t.len } : null;
  }

  /** 舌がプレイヤーに触れているか（Game.checkCollisions から、結界線を引いている最中だけ呼ばれる） */
  attackHits(game, px, py, pr) {
    const t = this.tongue;
    if (!t || t.len <= 0) return null;
    // 線分（口 → 舌先）とプレイヤーの中心の距離
    const k = Math.max(0, Math.min(t.len, (px - this.x) * t.ax + (py - this.y) * t.ay));
    const qx = this.x + t.ax * k, qy = this.y + t.ay * k;
    return Math.hypot(px - qx, py - qy) <= this.ai.TONGUE_WIDTH + pr ? 'tongue' : null;
  }

  /** ヒトガタに引き寄せられたら攻撃をやめる */
  steerToward(lure, dt, cfg) {
    this.tongue = null;
    this.aim = null;
    if (this.state === 'windup' || this.state === 'tongue') this.state = 'observe';
    super.steerToward(lure, dt, cfg);
  }

  onLureEnd() {
    if (this.vx || this.vy) this.heading = Math.atan2(this.vy, this.vx);
    // ヒトガタの誘導の後は、休憩を挟まず新しい連続移動から
    this.restT = 0;
    this.runLeft = null;
  }

  onBlocked(axis) {
    slideOnBlocked(this, axis);
  }
}

/** ガマガエルの個体差用の小さな乱数（mulberry32） */
function toadRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// 式神（蛭）: 浄化済みと未浄化の境界線（境界マス）の上だけを、ゆっくりプレイヤーへ近づく
// ---------------------------------------------------------------------------
export class Leech extends Enemy {
  constructor(opts) {
    super(opts);
    this.type = 'leech';
    this.ai = opts.cfg.LEECH_AI;
    this.speed = this.ai.SPEED;
    this.decoyResponse = 'none'; // 境界線から離れられないので、ヒトガタには反応しない（仮）
    this.noBodyContact = true;   // プレイヤーに触れてもダメージなし（結界線への接触だけ）
    this.cell = -1;              // いる境界マス
    this.next = -1;              // 向かっている隣の境界マス
    this.vx = 0;
    this.vy = 0;
    this.heading = 0;
    this.shifts = 0;             // 地形の変化で別の境界線へ移った回数
  }

  /** 群れではないが、出現位置を境界線の上にするために使う */
  static spawnGroup(game, count) {
    const { w, h } = game.grid;
    const p = game.player;
    const ai = game.cfg.LEECH_AI;
    const cands = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!isBoundaryCell(game.grid, x, y)) continue;
        if (Math.hypot(x - p.x, y - p.y) < ai.SPAWN_MIN_DIST) continue;
        cands.push(y * w + x);
      }
    }
    for (let k = 0; k < count && cands.length; k++) {
      const i = cands.splice(Math.floor(game.rng() * cands.length), 1)[0];
      game.spawnEnemy('leech', (i % w) + 0.5, Math.floor(i / w) + 0.5);
    }
  }

  isOn(game, i) {
    const w = game.grid.w;
    return i >= 0 && isBoundaryCell(game.grid, i % w, Math.floor(i / w));
  }

  /** 最も近い境界マスへ移る。境界線がどこにもなければ false */
  relocate(game) {
    const c = nearestBoundaryCell(game.grid, this.x, this.y);
    if (c < 0) return false;
    const w = game.grid.w;
    if (c !== this.cell) {
      const from = { x: this.x, y: this.y };
      this.cell = c;
      this.x = (c % w) + 0.5;
      this.y = Math.floor(c / w) + 0.5;
      this.shifts++;
      game.emit({ type: 'leechShift', enemy: this, from, to: { x: this.x, y: this.y } });
    }
    this.next = -1;
    return true;
  }

  /** 浄化で地形が変わったとき。true なら生き残る（Game.afterPurify から呼ばれる） */
  survivesPurify(game) {
    if (this.cell < 0) this.cell = Math.floor(this.y) * game.grid.w + Math.floor(this.x);
    if (this.isOn(game, this.cell)) {
      if (!this.isOn(game, this.next)) this.next = -1;
      return true;
    }
    if (this.ai.ON_PURIFY === 'kill') return false;
    return this.relocate(game);
  }

  update(dt, game) {
    this.phase += dt;
    this.lured = false;
    if (this.fishHunt) {
      // 魚妖の群れに襲われている（FISH_AI.PREDATION）: その場で止まる。結界線への接触の判定は消えるまで有効
      if (this.fishHunt.holds(this)) { this.vx = 0; this.vy = 0; return; }
      this.fishHunt = null; this.fishBite = 1;
    }
    const w = game.grid.w;
    if (this.cell < 0) this.cell = Math.floor(this.y) * w + Math.floor(this.x);
    // 地形が変わっていたら新しい境界線へ（浄化の直後は survivesPurify で処理済み）
    if (!this.isOn(game, this.cell) && !this.relocate(game)) { this.vx = 0; this.vy = 0; return; }
    if (this.next >= 0 && !this.isOn(game, this.next)) this.next = -1;

    // 次に進む隣の境界マス（プレイヤーに近い境界マスまでの、境界線をたどった歩数が減る方）
    if (this.next < 0) {
      const field = game.getLeechField();
      const here = field.dist[this.cell];
      let best = -1;
      let bestD = here;
      if (here > 0) {
        for (const j of boundaryNeighbors(game.grid, this.cell)) {
          const dj = field.dist[j];
          if (dj >= 0 && dj < bestD) { bestD = dj; best = j; }
        }
      }
      this.next = best;
    }

    // 目標のマスの中心へ進む（着いたら次のマスへ）
    const target = this.next >= 0 ? this.next : this.cell;
    const tx = (target % w) + 0.5, ty = Math.floor(target / w) + 0.5;
    const dx = tx - this.x, dy = ty - this.y;
    const d = Math.hypot(dx, dy);
    const mult = game.enemySpeedMultiplier ? game.enemySpeedMultiplier(this) : 1;
    const step = this.ai.SPEED * mult * dt;
    if (d <= step || d < 1e-9) {
      this.x = tx;
      this.y = ty;
      this.vx = 0;
      this.vy = 0;
      if (this.next >= 0) { this.cell = this.next; this.next = -1; }
    } else {
      this.vx = (dx / d) * this.ai.SPEED * mult;
      this.vy = (dy / d) * this.ai.SPEED * mult;
      this.x += (dx / d) * step;
      this.y += (dy / d) * step;
      this.heading = Math.atan2(dy, dx);
    }
  }
}

// ---------------------------------------------------------------------------
// 怨霊（落ち武者）: 上級の敵。大柄で、どすどすとプレイヤーを追う。
//   状態 = chase（追跡）/ slashWindup・slash・slashRecover（振り下ろし）
//        / sweepCharge・sweep・sweepRecover（薙ぎ払い）/ roar（雄たけび・式鬼の召集）/ squeeze（狭い通路）
//        / chargeWindup・charge・chargeRecover（怨霊突進: 溜め → 直線の高速突進 → 硬直）
//   攻撃・雄たけび・突進は始めたら最後まで続ける（割り込みなし）。
//   追跡中に次の行動を選ぶ優先順: 薙ぎ払い → 雄たけび → 振り下ろし → 突進。
//   突進は追跡中（通常の大きさ）からだけ始める。狭い通路の通過中（縮んだ状態）は突進しない。
// ---------------------------------------------------------------------------
export const OCHI_STATES = ['chase', 'slashWindup', 'slash', 'slashRecover', 'sweepCharge', 'sweep', 'sweepRecover', 'roar', 'squeeze', 'chargeWindup', 'charge', 'chargeRecover'];
const CAMP_SAMPLE = 0.25; // 待機の判定に使うプレイヤーの位置を記録する間隔（秒）

export class Ochimusha extends Enemy {
  constructor(opts) {
    super(opts);
    this.type = 'ochimusha';
    this.talismanClass = 'onryo';  // 護符・円陣は既存の「怨霊」の設定（上級）を使う
    this.decoyResponse = 'weak';   // ヒトガタには弱く引き寄せられる
    this.ai = opts.cfg.OCHI_AI;
    this.speed = this.ai.SPEED;
    this.radius = this.ai.RADIUS;
    this.hitRadius = this.ai.HIT_RADIUS;
    this.heading = undefined;
    this.facing = opts.angle ?? -Math.PI / 2; // 体の向き（描画・攻撃の向き）
    this.vx = 0;
    this.vy = 0;
    this.stepT = 0;              // 一歩の中の経過時間
    this.state = 'chase';
    this.timer = 0;
    this.stateTime = 0;          // いまの状態になってからの時間
    this.stateLog = ['chase'];   // 状態の変化（テスト・開発用。直近だけ残す）
    this.harmless = false;       // true の間は当たり判定・攻撃判定なし（狭い通路を通るとき）
    this.squeezeCooldown = 0;
    this.squeezeFree = 0;        // 縮んでいる間、元の大きさに戻れる広さが続いている時間
    this.aim = this.facing;      // 攻撃の向き
    this.blade = null;           // 攻撃中の刃 { a（角度）, prev（前のフレームの角度）, len, kind }
    this.swingHit = false;       // この一振りですでに当てたか（多段ヒットしない）
    this.sweepTimer = this.ai.SWEEP_FIRST_DELAY; // 解放されている間だけ減る
    this.sweepUnlocked = false;
    this.roarTimer = this.ai.ROAR_FIRST_DELAY;
    this.summoned = false;       // この雄たけびで式鬼を呼んだか
    this.summons = [];           // 呼んだ式鬼
    this.chargeTimer = this.ai.CHARGE_FIRST_DELAY ?? Infinity; // 0 になったら突進できる
    this.chargeDir = null;       // 突進の向き（溜めの終わりに固定）{ x, y }
    this.chargeLeft = 0;         // 残りの突進距離
    this.chargeDug = 0;          // この突進で浄化済み領域にめり込んだ距離
    this.chargeBroken = 0;       // この突進で壊したマスの数
    this.chargeCamp = false;     // 待機しているプレイヤーへの突進か
    this.chargeEnd = null;       // 突進が終わった理由 'distance' | 'blocked'
    this.playerTrack = [];       // 待機の判定用: プレイヤーの位置の記録
    this.trackT = 0;
    this.sweepCombo = false;     // 突進の直後の連携の薙ぎ払いか（溜めの間プレイヤーへ向き直る）
    this.sweepBroken = 0;        // この薙ぎ払いで壊したマスの数
    this.counts = { slash: 0, sweep: 0, roar: 0, summon: 0, squeeze: 0, charge: 0, broken: 0, sweepBroken: 0, combo: 0 }; // テスト・開発用
  }

  /** 出現位置を、通常の大きさで壁に重ならない場所にする */
  static spawnGroup(game, count) {
    const c = game.cfg;
    const r = c.OCHI_AI.RADIUS + 0.5;
    for (let k = 0; k < count; k++) {
      let x = c.GRID_W / 2, y = c.GRID_H / 3;
      for (let tries = 0; tries < 300; tries++) {
        const tx = r + 1 + game.rng() * (c.GRID_W - 2 * r - 2);
        const ty = r + 1 + game.rng() * (c.GRID_H * 0.7 - r - 1); // 開始位置（下端）から離す
        if (!fitsAt(game, tx, ty, r)) continue;
        if (game.enemies.some((e) => e.alive && Math.hypot(e.x - tx, e.y - ty) < 12)) continue;
        x = tx; y = ty;
        break;
      }
      game.spawnEnemy('ochimusha', x, y, { angle: Math.PI / 2 });
    }
  }

  /** ヒトガタへの引き寄せの強さ（追跡中だけ。攻撃・雄たけび・通路の通過中は反応しない） */
  get decoyStrength() {
    return this.state === 'chase' ? this.ai.DECOY_STRENGTH : 0;
  }

  get squeezing() {
    return this.state === 'squeeze';
  }

  setState(state, game) {
    this.state = state;
    this.stateTime = 0;
    this.stateLog.push(state);
    if (this.stateLog.length > 60) this.stateLog.shift();
    const ai = this.ai;
    if (state !== 'chase' && state !== 'squeeze') { this.vx = 0; this.vy = 0; } // その場で止まる
    switch (state) {
      case 'slashWindup': this.timer = ai.SLASH_WINDUP; break;
      case 'slash':
        this.timer = ai.SLASH_TIME;
        this.swingHit = false;
        this.blade = { a: this.aim - ai.SLASH_ARC / 2, prev: this.aim - ai.SLASH_ARC / 2, len: ai.SWORD_LENGTH, kind: 'slash' };
        this.counts.slash++;
        game.emit({ type: 'ochiSlash', enemy: this });
        break;
      case 'slashRecover': this.timer = ai.SLASH_RECOVER; this.blade = null; break;
      case 'sweepCharge':
        this.timer = ai.SWEEP_CHARGE;
        game.emit({ type: 'ochiSweepCharge', enemy: this, combo: this.sweepCombo });
        break;
      case 'sweep':
        this.timer = ai.SWEEP_TIME;
        this.swingHit = false;
        this.sweepBroken = 0;
        this.blade = { a: this.facing, prev: this.facing, start: this.facing, len: ai.SWEEP_RADIUS, kind: 'sweep' };
        this.counts.sweep++;
        game.emit({ type: 'ochiSweep', enemy: this });
        break;
      case 'sweepRecover':
        this.timer = ai.SWEEP_RECOVER;
        this.blade = null;
        break;
      case 'roar':
        this.timer = ai.ROAR_TIME;
        this.summoned = false;
        this.counts.roar++;
        game.emit({ type: 'ochiRoar', enemy: this });
        break;
      case 'squeeze':
        this.radius = ai.SQUEEZE_RADIUS;
        this.hitRadius = ai.SQUEEZE_RADIUS;
        this.harmless = true;
        this.squeezeFree = 0;
        // 行き止まりで動けなくなったときに引き返すための記録（縮んだ位置 = 元の大きさで立てた位置から、通った道）
        this.squeezePath = [{ x: this.x, y: this.y }];
        this.squeezeStall = 0;
        this.squeezeRetreat = false;
        this.squeezeBacked = false;
        this.squeezePrev = { x: this.x, y: this.y };
        this.counts.squeeze++;
        game.emit({ type: 'ochiSqueeze', enemy: this, on: true });
        break;
      case 'chargeWindup':
        this.timer = ai.CHARGE_WINDUP;
        game.emit({ type: 'ochiChargeWindup', enemy: this, camp: this.chargeCamp });
        break;
      case 'charge':
        this.chargeLeft = ai.CHARGE_MAX_DIST;
        this.chargeDug = 0;
        this.chargeBroken = 0;
        this.chargeEnd = null;
        this.counts.charge++;
        game.emit({ type: 'ochiCharge', enemy: this, dir: { ...this.chargeDir } });
        break;
      case 'chargeRecover':
        this.timer = ai.CHARGE_RECOVER;
        this.chargeFinished(game, false);
        break;
      case 'chase':
        this.blade = null;
        break;
      default:
        break;
    }
  }

  /**
   * プレイヤーが安全地帯で待機しているか（完全な停止だけでなく、狭い範囲の往復も含む）。
   * 直近 CAMP_WINDOW 秒、線を引かずに、位置の中心から CAMP_RADIUS 以内にいた。
   */
  playerCamping(game) {
    const ai = this.ai;
    const n = Math.ceil(ai.CAMP_WINDOW / CAMP_SAMPLE);
    const t = this.playerTrack;
    if (game.player.drawing || t.length < n) return false;
    const list = t.slice(-n);
    if (list.some((s) => s.drawing)) return false;
    let cx = 0, cy = 0;
    for (const s of list) { cx += s.x; cy += s.y; }
    cx /= list.length; cy /= list.length;
    return list.every((s) => Math.hypot(s.x - cx, s.y - cy) <= ai.CAMP_RADIUS);
  }

  /** 壊さないマス（引いている線の始点のまわり）。プレイヤーの足元は守らない（安全地帯にいても突進は届く） */
  chargeGuard(game) {
    const g = game.grid;
    const p = game.player;
    const r = this.ai.CHARGE_PLAYER_GUARD;
    const set = new Set();
    const add = (px, py) => {
      for (let y = Math.floor(py - r); y <= Math.floor(py + r); y++) {
        for (let x = Math.floor(px - r); x <= Math.floor(px + r); x++) {
          if (x < 0 || y < 0 || x >= g.w || y >= g.h) continue;
          if (Math.hypot(x + 0.5 - px, y + 0.5 - py) <= r + 0.71) set.add(y * g.w + x);
        }
      }
    };
    if (p.drawing) add(p.startX + 0.5, p.startY + 0.5);
    return set;
  }

  /**
   * 突進の移動（落ち武者専用の特殊移動）。決めた向きへまっすぐ進み、体（CHARGE_DIG_RADIUS）に入った
   * 浄化済みマスを未浄化に戻す。めり込める距離（CHARGE_DIG_DEPTH）を使い切った後や、外周・プレイヤーの足元など
   * 壊せないマスに新しく体が触れる手前で止まる。高速でもすり抜けないよう 0.4 マスずつ進めて判定する。
   */
  chargeMove(dt, game) {
    const ai = this.ai;
    const g = game.grid;
    const { w, h, cells } = g;
    const dir = this.chargeDir;
    const R = this.radius, DR = Math.max(R, ai.CHARGE_DIG_RADIUS);
    const guard = this.chargeGuard(game);
    const maxBreak = Math.max(1, Math.floor(ai.CHARGE_MAX_BREAK * (w - 2) * (h - 2)));
    const broken = [];
    let total = ai.CHARGE_SPEED * dt;
    this.vx = dir.x * ai.CHARGE_SPEED;
    this.vy = dir.y * ai.CHARGE_SPEED;
    this.facing = Math.atan2(dir.y, dir.x);
    let end = null;
    const d2 = (px, py, cx, cy) => {
      const qx = Math.max(cx, Math.min(px, cx + 1));
      const qy = Math.max(cy, Math.min(py, cy + 1));
      return (qx - px) ** 2 + (qy - py) ** 2;
    };
    while (total > 1e-9) {
      const s = Math.min(0.4, total, this.chargeLeft);
      if (s <= 1e-9) { end = 'distance'; break; }
      const nx = this.x + dir.x * s, ny = this.y + dir.y * s;
      const canDig = this.chargeDug < ai.CHARGE_DIG_DEPTH && this.chargeBroken + broken.length < maxBreak;
      const dig = [];
      let block = false;
      for (let cy = Math.floor(ny - DR); cy <= Math.floor(ny + DR) && !block; cy++) {
        for (let cx = Math.floor(nx - DR); cx <= Math.floor(nx + DR); cx++) {
          const v = getCell(g, cx, cy);
          if (v !== CLAIMED && v !== -1) continue;
          const dn = d2(nx, ny, cx, cy);
          if (dn >= DR * DR) continue;
          const border = v === -1 || cx <= 0 || cy <= 0 || cx >= w - 1 || cy >= h - 1;
          const i = cy * w + cx;
          if (border || guard.has(i) || !canDig) {
            // 壊せないマス: 体（R）に新しく触れるなら、その手前で止まる（もともと触れていたマスは問わない）
            if (dn < R * R && d2(this.x, this.y, cx, cy) >= R * R - 1e-9) { block = true; break; }
            continue;
          }
          dig.push(i);
        }
      }
      if (block) { end = 'blocked'; break; }
      for (const i of dig) { cells[i] = UNCLAIMED; broken.push(i); }
      if (dig.length) this.chargeDug += s;
      this.x = nx; this.y = ny;
      this.chargeLeft -= s;
      total -= s;
      // 1 歩ごとに結界線・プレイヤーとの接触を調べる（高速でもすり抜けない。既存の被弾ルール・無敵時間のまま）
      this.chargeContact(game);
      if (game.state !== 'playing') break;
    }
    if (broken.length) {
      this.chargeBroken += broken.length;
      this.counts.broken += broken.length;
      game.breakClaimed(broken, this);
    }
    if (end || this.chargeLeft <= 1e-9) {
      this.chargeEnd = end || 'distance';
      this.endCharge(game);
    }
  }

  /** 突進の後始末（巻き込んだプレイヤーを降ろし、突進の終わりを知らせる）。硬直・連携のどちらでも通る */
  chargeFinished(game, combo) {
    if (game.player && game.player.knock && game.player.knock.enemy === this) game.finishChargeKnock();
    game.emit({ type: 'ochiChargeEnd', enemy: this, reason: this.chargeEnd, broken: this.chargeBroken, x: this.x, y: this.y, combo });
  }

  /**
   * 突進が終わった直後: プレイヤーが SWEEP_COMBO_RANGE 以内（背後も含む・浄化率による解放の前でも）なら、
   * 硬直を挟まずすぐ薙ぎ払い（SWEEP_COMBO_CHARGE が 0 なら溜めなし。既存の薙ぎ払い → 硬直をそのまま使う）。遠ければ従来どおり硬直。
   * 連携は突進からだけ起きる（薙ぎ払いの後は追跡に戻り、突進の再使用間隔もここから数える）ので連鎖しない。
   */
  endCharge(game) {
    const ai = this.ai;
    const range = ai.SWEEP_COMBO_RANGE;
    if (range > 0 && game.state === 'playing' && !this.harmless) {
      // 巻き込んだプレイヤーを先に降ろしてから距離を測る
      if (game.player.knock && game.player.knock.enemy === this) game.finishChargeKnock();
      const p = game.player;
      const d = Math.hypot(p.x + 0.5 - this.x, p.y + 0.5 - this.y);
      if (game.state === 'playing' && d <= range) {
        this.chargeFinished(game, true);
        this.chargeTimer = ai.CHARGE_COOLDOWN; // 硬直の代わり: 突進の間隔はここから数える
        this.sweepCombo = true;
        this.counts.combo++;
        // 刀はプレイヤーの方向から振り始める（背後へ回り込んでいても）
        this.aim = Math.atan2(p.y + 0.5 - this.y, p.x + 0.5 - this.x);
        this.facing = this.aim;
        if (ai.SWEEP_COMBO_CHARGE > 0) {
          this.setState('sweepCharge', game);
          this.timer = ai.SWEEP_COMBO_CHARGE;
        } else {
          this.setState('sweep', game); // 溜めなし（2026-11-22 指定）
        }
        return;
      }
    }
    this.setState('chargeRecover', game);
  }

  /** 連携の薙ぎ払いの間（溜め・振り抜き・硬直）なら、結界線を断ち切る距離を返す（それ以外は 0）。Game.checkComboTrailCut から */
  comboCutActive() {
    if (!this.sweepCombo || this.harmless) return 0;
    if (this.state !== 'sweepCharge' && this.state !== 'sweep' && this.state !== 'sweepRecover') return 0;
    return this.ai.SWEEP_COMBO_CUT_RANGE || 0;
  }

  /**
   * 薙ぎ払いの領域破壊: 刃先の軌跡に沿った輪（中心から SWEEP_RADIUS - SWEEP_BREAK_WIDTH 〜 SWEEP_RADIUS + SWORD_WIDTH）のうち、
   * 前のフレームから今のフレームまでに刃が通った角度の範囲にある浄化済みマスを未浄化に戻す。
   * マスの中心の角度で調べ、両端にマス半分の余裕を持たせるので、刀が速く回っても隙間はできない。外周は壊さない。
   */
  sweepBreak(game) {
    const b = this.blade;
    if (!b || b.kind !== 'sweep') return;
    const ai = this.ai;
    // 連携の薙ぎ払いは SWEEP_COMBO_BREAK_WIDTH（既定は刀が通った所すべて）、通常の薙ぎ払いは SWEEP_BREAK_WIDTH
    const width = this.sweepCombo ? (ai.SWEEP_COMBO_BREAK_WIDTH ?? ai.SWEEP_BREAK_WIDTH) : ai.SWEEP_BREAK_WIDTH;
    if (!(width > 0)) return; // 0 なら壊さない（従来の薙ぎ払い）
    const span = b.a - b.prev;
    if (span <= 1e-9) return;
    const g = game.grid;
    const { w, h, cells } = g;
    const r1 = Math.max(0, ai.SWEEP_RADIUS - width);
    // 連携（刀が通った所すべて）では、プレイヤーの足元（線を引いているときは線の始点）の 1 マスは壊さない。
    // 壊すと最も近い浄化済みマス＝まだ刀が来ていない所へ移され、刀に押されて円をぐるりと運ばれてしまうため
    let keep = -1;
    if (this.sweepCombo) {
      const p = game.player;
      keep = p.drawing ? p.startY * w + p.startX : p.y * w + p.x;
    }
    const r2 = ai.SWEEP_RADIUS + ai.SWORD_WIDTH;
    const TAU = Math.PI * 2;
    const broken = [];
    for (let cy = Math.max(1, Math.floor(this.y - r2 - 1)); cy <= Math.min(h - 2, Math.floor(this.y + r2 + 1)); cy++) {
      for (let cx = Math.max(1, Math.floor(this.x - r2 - 1)); cx <= Math.min(w - 2, Math.floor(this.x + r2 + 1)); cx++) {
        const i = cy * w + cx;
        if (cells[i] !== CLAIMED || i === keep) continue;
        const dx = cx + 0.5 - this.x, dy = cy + 0.5 - this.y;
        const d = Math.hypot(dx, dy);
        if (d < r1 || d > r2) continue;
        const m = 0.71 / Math.max(d, 1); // マス半分（対角）ぶんの角度の余裕
        let t = Math.atan2(dy, dx) - b.prev;
        t = ((t % TAU) + TAU) % TAU;     // 前の角度から回った向きに測る（0..2π）
        if (t <= span + m || t >= TAU - m) broken.push(i);
      }
    }
    if (!broken.length) return;
    for (const i of broken) cells[i] = UNCLAIMED;
    this.sweepBroken += broken.length;
    this.counts.sweepBroken += broken.length;
    game.breakClaimed(broken, this, 'sweep');
  }

  /**
   * 突進中の接触。体の接触は安全地帯にいても当たる（突進は防げない）。結界線への接触は線を引いている最中だけ。
   * 無敵時間・護符・ライフ・ゲームオーバーは既存の規則（game.hurt）のまま。
   * 安全地帯で当たったプレイヤーは巻き込んで突進の向きへ運ぶ（game.startChargeKnock / carryChargeKnock）。
   */
  chargeContact(game) {
    const p = game.player;
    if (game.state !== 'playing') return;
    if (p.knock) {
      if (p.knock.enemy === this) game.carryChargeKnock(this);
      return;
    }
    if (p.invuln > 0 || this.harmless) return;
    const pr = game.cfg.PLAYER_RADIUS;
    const rr = this.hitRadius + pr;
    // 壊す範囲（CHARGE_DIG_RADIUS）は体の接触より少し広いので、安全地帯にいるプレイヤーの足元を
    // 壊した時点で「突進が届いた」とみなす（そうしないと、足元の補正で横へ逃がされて当たらない）
    const footBroken = !p.drawing && getCell(game.grid, p.x, p.y) === UNCLAIMED;
    if (footBroken || (this.x - p.x - 0.5) ** 2 + (this.y - p.y - 0.5) ** 2 < rr * rr) {
      if (game.talismanBlocksContact && game.talismanBlocksContact(this)) return;
      const wasSafe = !p.drawing; // 線を引いていたら既存どおり線を取り消して始点へ戻る（押し出さない）
      game.hurt('player');
      if (wasSafe && game.state === 'playing') game.startChargeKnock(this);
    } else if (p.drawing && game.enemyTouchesTrail(this)) {
      game.hurt('trail');
    }
  }

  /** 縮んだ状態から元の大きさに戻る（引き返した後は、しばらく縮まない） */
  unsqueeze(game) {
    const retreated = !!this.squeezeBacked; // この縮みの間に一度でも引き返したか
    this.radius = this.ai.RADIUS;
    this.hitRadius = this.ai.HIT_RADIUS;
    this.harmless = false;
    this.squeezeCooldown = retreated ? (this.ai.SQUEEZE_RETREAT_COOLDOWN ?? this.ai.SQUEEZE_COOLDOWN) : this.ai.SQUEEZE_COOLDOWN;
    this.squeezeRetreat = false;
    this.squeezeBacked = false;
    game.emit({ type: 'ochiSqueeze', enemy: this, on: false, retreated });
    this.setState('chase', game);
  }

  /**
   * 縮んでいる間の行き止まり対策（2026-11-22）: ほとんど進めない時間が SQUEEZE_STALL_TIME 続いたら、
   * 通ってきた道（squeezePath）を逆にたどって引き返す。元の大きさに戻れる広さに出たら既存の条件で戻る。
   * 引き返しても動けないときは記録を一つ飛ばし、記録がなくなったら引き返しをやめる（止まったままにはしない）。
   */
  squeezeStep(dt, game) {
    const ai = this.ai;
    const moved = Math.hypot(this.x - this.squeezePrev.x, this.y - this.squeezePrev.y);
    this.squeezePrev = { x: this.x, y: this.y };
    // 前のフレームの移動量が歩きの 2 割未満なら「進めていない」
    if (moved < ai.SPEED * dt * 0.2) this.squeezeStall += dt;
    else this.squeezeStall = Math.max(0, this.squeezeStall - dt);
    if (!this.squeezeRetreat) {
      const last = this.squeezePath[this.squeezePath.length - 1];
      if (Math.hypot(this.x - last.x, this.y - last.y) >= 0.5) this.squeezePath.push({ x: this.x, y: this.y });
      if (ai.SQUEEZE_STALL_TIME > 0 && this.squeezeStall >= ai.SQUEEZE_STALL_TIME && this.stateTime >= ai.SQUEEZE_MIN_TIME) {
        this.squeezeRetreat = true;
        this.squeezeBacked = true;
        this.squeezeStall = 0;
        game.emit({ type: 'ochiSqueezeRetreat', enemy: this });
      } else {
        this.walk(dt, game, null);
        return;
      }
    }
    // 引き返す: 記録した位置を新しい方から順にたどる
    this.narrow = false;
    if (this.squeezeStall >= ai.SQUEEZE_STALL_TIME && this.squeezePath.length) { this.squeezePath.pop(); this.squeezeStall = 0; }
    while (this.squeezePath.length) {
      const t = this.squeezePath[this.squeezePath.length - 1];
      if (Math.hypot(t.x - this.x, t.y - this.y) > 0.3) break;
      this.squeezePath.pop();
    }
    const t = this.squeezePath[this.squeezePath.length - 1];
    if (!t) {
      // 縮んだ位置まで戻った（そこでも戻れないほど地形が変わっていたら、引き返しをやめて追跡を続ける）
      this.vx = 0; this.vy = 0;
      if (fitsAt(game, this.x, this.y, ai.RADIUS)) { this.unsqueeze(game); return; }
      this.squeezeRetreat = false;
      this.squeezeStall = 0;
      this.squeezePath = [{ x: this.x, y: this.y }];
      return;
    }
    const dx = t.x - this.x, dy = t.y - this.y, l = Math.hypot(dx, dy) || 1;
    this.vx = dx / l * ai.SPEED;
    this.vy = dy / l * ai.SPEED;
    this.heading = Math.atan2(dy, dx);
    this.facing = this.heading;
  }

  update(dt, game) {
    this.phase += dt;
    // ヒトガタ: 追跡中だけ、追跡の向きに誘導の向きを弱く混ぜる（攻撃・雄たけびは止めない）
    const lure = this.state === 'chase' && game.getLureFor ? game.getLureFor(this) : null;
    this.lured = !!lure;
    this.think(dt, game, lure);
    const mult = game.enemySpeedMultiplier ? game.enemySpeedMultiplier(this) : 1;
    // 突進中は専用の移動（護符の減速は通常の移動と同じく掛かる）
    if (this.state === 'charge') { this.chargeMove(dt * mult, game); return; }
    this.moveWithBounce(dt * mult, game);
  }

  think(dt, game, lure = null) {
    const ai = this.ai;
    const p = game.player;
    const px = p.x + 0.5, py = p.y + 0.5;
    this.stateTime += dt;
    this.squeezeCooldown = Math.max(0, this.squeezeCooldown - dt);
    // 薙ぎ払い: 浄化率が SWEEP_UNLOCK_RATIO 以上で解放（解放後は浄化率が戻っても使う）
    if (!this.sweepUnlocked && game.ratio >= ai.SWEEP_UNLOCK_RATIO - 1e-9) {
      this.sweepUnlocked = true;
      game.emit({ type: 'ochiSweepUnlock', enemy: this });
    }
    if (this.sweepUnlocked) this.sweepTimer = Math.max(0, this.sweepTimer - dt);
    this.roarTimer = Math.max(0, this.roarTimer - dt);
    // 突進の間隔は、突進していない間だけ減る
    if (!this.state.startsWith('charge')) this.chargeTimer = Math.max(0, this.chargeTimer - dt);
    // 待機の判定用にプレイヤーの位置を記録する
    this.trackT += dt;
    if (this.trackT >= CAMP_SAMPLE) {
      this.trackT -= CAMP_SAMPLE;
      this.playerTrack.push({ x: px, y: py, drawing: p.drawing });
      const keep = Math.ceil((ai.CAMP_WINDOW ?? 0) / CAMP_SAMPLE) + 1;
      if (this.playerTrack.length > keep) this.playerTrack.splice(0, this.playerTrack.length - keep);
    }
    if (this.blade) this.blade.prev = this.blade.a;

    switch (this.state) {
      case 'chase': {
        // 次の行動（優先順: 薙ぎ払い → 雄たけび → 振り下ろし → 突進）
        if (this.sweepUnlocked && this.sweepTimer <= 0) { this.setState('sweepCharge', game); return; }
        if (this.roarTimer <= 0) { this.setState('roar', game); return; }
        const d = Math.hypot(px - this.x, py - this.y);
        if (p.drawing && d <= ai.SLASH_TRIGGER) {
          this.aim = Math.atan2(py - this.y, px - this.x);
          this.setState('slashWindup', game);
          return;
        }
        // 突進: 射程内、または安全地帯で待機しているプレイヤー（優先。少し遠くても狙う）
        if (this.chargeTimer <= 0 && this.stateTime >= ai.CHARGE_CHASE_MIN && d >= ai.CHARGE_MIN_RANGE) {
          const camp = this.playerCamping(game);
          if (d <= ai.CHARGE_RANGE || (camp && d <= ai.CHARGE_CAMP_RANGE)) {
            this.aim = Math.atan2(py - this.y, px - this.x);
            this.chargeCamp = camp;
            this.setState('chargeWindup', game);
            return;
          }
        }
        this.walk(dt, game, lure);
        return;
      }
      case 'chargeWindup':
        // 止まって刀を構え、霊気を溜める。終わり際（CHARGE_AIM_LOCK）までプレイヤーへ向き直り、そこで向きを固定
        this.vx = 0; this.vy = 0;
        if (this.timer > ai.CHARGE_AIM_LOCK) this.aim = Math.atan2(py - this.y, px - this.x);
        this.facing = this.aim;
        this.timer -= dt;
        if (this.timer <= 0) {
          this.chargeDir = { x: Math.cos(this.aim), y: Math.sin(this.aim) };
          this.setState('charge', game);
        }
        return;
      case 'charge':
        // 移動は update → chargeMove（向きは固定。プレイヤーを追わない）
        return;
      case 'chargeRecover':
        this.vx = 0; this.vy = 0;
        this.timer -= dt;
        if (this.timer <= 0) {
          this.chargeTimer = ai.CHARGE_COOLDOWN; // 間隔は硬直が終わってから数える
          this.setState('chase', game);
        }
        return;
      case 'squeeze': {
        this.squeezeStep(dt, game); // 歩く（行き止まりで進めなければ引き返す）
        if (this.state !== 'squeeze') return;
        // 元の大きさ + 余裕 が入る広さが SQUEEZE_EXIT_TIME 続いたら戻る（最低 SQUEEZE_MIN_TIME は縮んだまま）
        // （この先がまだ狭いときは戻らない）
        if (!this.narrow && fitsAt(game, this.x, this.y, ai.RADIUS + ai.SQUEEZE_EXIT_MARGIN)) this.squeezeFree += dt;
        else this.squeezeFree = 0;
        if (this.stateTime >= ai.SQUEEZE_MIN_TIME && this.squeezeFree >= ai.SQUEEZE_EXIT_TIME) this.unsqueeze(game);
        return;
      }
      case 'slashWindup':
        // 向き直って刀を振り上げる（狙いは振り下ろす瞬間に固定）
        this.vx = 0; this.vy = 0;
        this.aim = Math.atan2(py - this.y, px - this.x);
        this.facing = this.aim;
        this.timer -= dt;
        if (this.timer <= 0) this.setState('slash', game);
        return;
      case 'slash': {
        this.vx = 0; this.vy = 0;
        this.timer -= dt;
        const k = Math.min(1, 1 - this.timer / ai.SLASH_TIME);
        this.blade.a = this.aim - ai.SLASH_ARC / 2 + ai.SLASH_ARC * k;
        if (this.timer <= 0) this.setState('slashRecover', game);
        return;
      }
      case 'slashRecover':
        this.vx = 0; this.vy = 0;
        this.timer -= dt;
        if (this.timer <= 0) this.setState('chase', game);
        return;
      case 'sweepCharge':
        this.vx = 0; this.vy = 0;
        // 連携の薙ぎ払いは、溜めの間プレイヤーへ向き直る（刀はプレイヤーの方向から振り始める。背後へ回り込んでも追う）
        if (this.sweepCombo) { this.aim = Math.atan2(py - this.y, px - this.x); this.facing = this.aim; }
        this.timer -= dt;
        if (this.timer <= 0) this.setState('sweep', game);
        return;
      case 'sweep': {
        this.vx = 0; this.vy = 0;
        this.timer -= dt;
        const k = Math.min(1, 1 - this.timer / ai.SWEEP_TIME);
        this.blade.a = this.blade.start + Math.PI * 2 * k;
        this.sweepBreak(game); // 刃先が通った輪の部分の浄化済み領域を壊す（判定・速さは変えない）
        if (this.timer <= 0) this.setState('sweepRecover', game);
        return;
      }
      case 'sweepRecover':
        this.vx = 0; this.vy = 0;
        this.timer -= dt;
        if (this.timer <= 0) {
          this.sweepTimer = ai.SWEEP_INTERVAL; // 間隔は硬直が終わってから数える（連携の薙ぎ払いの後も同じ: 続けて出さない）
          this.sweepCombo = false;
          this.setState('chase', game);
        }
        return;
      case 'roar':
        this.vx = 0; this.vy = 0;
        this.timer -= dt;
        if (!this.summoned && this.stateTime >= ai.ROAR_SPAWN_AT) {
          this.summoned = true;
          this.summon(game);
        }
        if (this.timer <= 0) {
          this.roarTimer = ai.ROAR_INTERVAL;
          this.setState('chase', game);
        }
        return;
      default:
        this.setState('chase', game);
    }
  }

  /** どすどすと歩いてプレイヤーを追う（狭い通路の手前では縮む） */
  walk(dt, game, lure) {
    const ai = this.ai;
    // 専用の経路の記録を使う: 他の怪異（式鬼など）の問い合わせで作り直しの時刻がずれ、向き・縮む判定が変わらないように
    const dir = game.chaseDirection(this, ai.OWN_CHASE_FIELD !== false);
    if (!dir) { this.vx = 0; this.vy = 0; return; }
    let dx = dir.dx, dy = dir.dy;
    if (lure) {
      // ヒトガタ: 追跡の向きと誘導の向きを強さで混ぜる（下級の敵より弱い）
      const s = lure.strength;
      dx = dx * (1 - s) + lure.dx * s;
      dy = dy * (1 - s) + lure.dy * s;
      const l = Math.hypot(dx, dy) || 1;
      dx /= l; dy /= l;
    }
    // 一歩ごとに速さが波打つ（重い足取り）
    this.stepT += dt;
    if (this.stepT >= ai.STEP_TIME) {
      this.stepT -= ai.STEP_TIME;
      if (this.vx || this.vy) game.emit({ type: 'ochiStomp', enemy: this, x: this.x, y: this.y });
    }
    const pulse = 0.55 + 0.45 * Math.sin(Math.PI * this.stepT / ai.STEP_TIME);
    if (this.heading === undefined && (dx || dy)) this.heading = Math.atan2(dy, dx);
    let sp = ai.SPEED * pulse;
    if (dir.arrived && !lure) {
      const d = Math.hypot(dir.target[0] - this.x, dir.target[1] - this.y);
      sp = d < 0.3 ? 0 : sp * Math.min(1, d / 1.5);
    }
    this.steerHeading(dx, dy, sp, ai.TURN_RATE, dt);
    if (this.vx || this.vy) this.facing = this.heading;
    this.narrow = !dir.arrived && sp > 0 && this.narrowAhead(game, dx, dy);
    // 狭い通路: この先が通常の大きさでは通れない幅（縮めば通れる）なら縮む
    if (this.state === 'chase' && this.narrow && this.squeezeCooldown <= 0) this.setState('squeeze', game);
  }

  /** 進む先（通常の大きさの体の先端 + SQUEEZE_LOOK）が、通常の大きさでは通れず、縮めば通れる幅か */
  narrowAhead(game, dx, dy) {
    const ai = this.ai;
    const look = ai.RADIUS + ai.SQUEEZE_LOOK;
    const width = passageWidth(game, this.x + dx * look, this.y + dy * look, dx, dy, ai.RADIUS * 2 + 1);
    return width < ai.RADIUS * 2 && width >= ai.SQUEEZE_RADIUS * 2;
  }

  /** 雄たけびで式鬼を呼ぶ（壁・結界線を避け、プレイヤーから離れた、落ち武者がいる領域の場所） */
  summon(game) {
    const ai = this.ai;
    this.summons = this.summons.filter((e) => e.alive);
    const n = Math.min(ai.SUMMON_COUNT, ai.SUMMON_MAX - this.summons.length);
    if (n <= 0) {
      game.emit({ type: 'ochiSummonCapped', enemy: this });
      return;
    }
    const field = game.getPlayerField();
    const w = game.grid.w;
    const myLabel = field.labels[Math.floor(this.y) * w + Math.floor(this.x)];
    const sr = game.cfg.ENEMY_RADIUS + 0.5;
    const p = game.player;
    for (let k = 0; k < n; k++) {
      let spot = null;
      for (let tries = 0; tries < 60 && !spot; tries++) {
        const a = game.rng() * Math.PI * 2;
        const d = ai.SUMMON_DIST_MIN + game.rng() * (ai.SUMMON_DIST_MAX - ai.SUMMON_DIST_MIN);
        const x = this.x + Math.cos(a) * d, y = this.y + Math.sin(a) * d;
        const cx = Math.floor(x), cy = Math.floor(y);
        if (cx < 1 || cy < 1 || cx >= w - 1 || cy >= game.grid.h - 1) continue;
        if (field.labels[cy * w + cx] !== myLabel) continue;          // 同じ領域（壁の向こうに出さない）
        if (!fitsAt(game, x, y, sr, true)) continue;                  // 壁・結界線に重ならない
        if (Math.hypot(p.x + 0.5 - x, p.y + 0.5 - y) < ai.SUMMON_PLAYER_MIN) continue;
        if (game.enemies.some((e) => e.alive && Math.hypot(e.x - x, e.y - y) < e.radius + sr)) continue;
        spot = { x, y, a };
      }
      if (!spot) {
        game.emit({ type: 'ochiSummonFail', enemy: this });
        continue;
      }
      const s = game.spawnEnemy('shiki', spot.x, spot.y, { angle: spot.a });
      s.summonedBy = this;
      this.summons.push(s);
      this.counts.summon++;
      game.emit({ type: 'ochiSummon', enemy: this, x: spot.x, y: spot.y, shiki: s });
    }
  }

  /** 刃の線分（体の中心から手元 → 刃先）の角度 a での位置 */
  bladeSegment(a, len) {
    const h = this.ai.HILT ?? 1;
    const c = Math.cos(a), s = Math.sin(a);
    return { x0: this.x + c * h, y0: this.y + s * h, x1: this.x + c * len, y1: this.y + s * len };
  }

  /**
   * 刃が前のフレームから今のフレームまでに通った範囲が、点 (x, y)（半径 r）に触れたか。
   * フレーム間で刃が大きく動いても、間の角度を細かく調べるのですり抜けない。
   */
  bladeSweptHits(x, y, r) {
    const b = this.blade;
    if (!b) return false;
    const span = b.a - b.prev;
    const n = Math.max(1, Math.ceil(Math.abs(span) / 0.06));
    for (let i = 0; i <= n; i++) {
      const s = this.bladeSegment(b.prev + span * (i / n), b.len);
      if (segPointDist(s.x0, s.y0, s.x1, s.y1, x, y) <= this.ai.SWORD_WIDTH + r) return true;
    }
    return false;
  }

  /** 刃が結界線（引いている途中の線）のマスに触れたか */
  bladeHitsTrail(game) {
    const w = game.grid.w;
    for (const i of game.player.trail) {
      const cx = i % w + 0.5, cy = Math.floor(i / w) + 0.5;
      if (Math.hypot(cx - this.x, cy - this.y) > this.blade.len + 1.5) continue;
      if (this.bladeSweptHits(cx, cy, 0.5)) return true;
    }
    return false;
  }

  /**
   * 振り下ろしの判定（Game.checkCollisions から、結界線を引いている最中だけ呼ばれる）。
   * 安全地帯にいるプレイヤーには当たらない（既存の被弾ルールと同じ）。一振りで一度だけ。
   */
  attackHits(game, px, py, pr) {
    if (this.harmless || this.state !== 'slash' || this.swingHit) return null;
    let cause = null;
    if (this.bladeSweptHits(px, py, pr)) cause = 'sword';
    else if (this.bladeHitsTrail(game)) cause = 'swordTrail';
    if (cause) this.swingHit = true;
    return cause;
  }

  /**
   * 薙ぎ払いの判定（Game.checkAreaAttacks から、結界線を引いていなくても呼ばれる）。
   * 浄化済み領域（安全地帯）にいるプレイヤーにも当たる例外の攻撃。一回の薙ぎ払いで一度だけ。
   */
  areaAttackHits(game, px, py, pr) {
    if (this.harmless || this.state !== 'sweep' || this.swingHit) return null;
    let cause = null;
    if (this.bladeSweptHits(px, py, pr)) cause = 'sweep';
    else if (game.player.drawing && this.bladeHitsTrail(game)) cause = 'sweepTrail';
    if (cause) this.swingHit = true;
    return cause;
  }

  onBlocked(axis) {
    slideOnBlocked(this, axis);
  }

  /**
   * 大きな体でも壁の角にめり込まないよう、体（円）と壁のマスの距離で判定する。
   * 浄化で体の下に壁ができた場合も抜け出せるよう、「壁からの距離が今より縮まない移動」は許す。
   */
  moveWithBounce(dt, game) {
    const sx = this.vx * dt, sy = this.vy * dt;
    if (!sx && !sy) return;
    const r = this.radius;
    const need = Math.min(r, wallClearance(game, this.x, this.y, r)) - 1e-9;
    const ok = (dx, dy) => wallClearance(game, this.x + dx, this.y + dy, r) >= need;
    if (ok(sx, sy)) { this.x += sx; this.y += sy; return; }
    // 壁・角に当たった: 壁に向かう成分を除き、壁に沿って滑る（角は回り込む）
    const step = Math.hypot(sx, sy);
    const q = nearestWall(game, this.x + sx, this.y + sy, r + step + 0.01);
    if (q) {
      let nx = this.x - q.x, ny = this.y - q.y;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl; ny /= nl;
      const into = sx * nx + sy * ny;
      if (into < 0) {
        const tx = sx - into * nx, ty = sy - into * ny;
        if ((tx || ty) && ok(tx, ty)) { this.x += tx; this.y += ty; return; }
      }
    }
    // 軸ごとに試す
    if (sx && ok(sx, 0)) { this.x += sx; this.onBlocked('y', game); return; }
    if (sy && ok(0, sy)) { this.y += sy; this.onBlocked('x', game); return; }
    this.onBlocked('x', game);
    this.onBlocked('y', game);
  }
}

// ---------------------------------------------------------------------------
// 怨霊（陰陽師）: 上級の敵。プレイヤーとは戦わず、広く安全な未浄化領域へ移って待つ。
//   状態 = search（安全地点の探索）/ move（移動）/ idle（待機）
//        / summonPrep・summon・summonRecover（召喚の詠唱・実行・硬直）
//        / curseWindup・curseFire・curseRecover（呪詛攻撃の予備動作・発射・硬直）
//   召喚と呪詛攻撃は同時に行わず、始めたら最後まで続ける（移動は割り込まない）。
//   移動先は盤面を読むだけで選ぶ（浄化の判定・結果には関わらない）。
// ---------------------------------------------------------------------------
export const ONMYO_STATES = ['search', 'move', 'idle', 'summonPrep', 'summon', 'summonRecover', 'curseWindup', 'curseFire', 'curseRecover'];
const ONMYO_ACTION_STATES = ['summonPrep', 'summon', 'summonRecover', 'curseWindup', 'curseFire', 'curseRecover'];

export class Onmyoji extends Enemy {
  constructor(opts) {
    super(opts);
    this.type = 'onmyoji';
    this.talismanClass = 'onryo';  // 護符・円陣は既存の「怨霊」の設定（上級）を使う
    this.decoyResponse = 'weak';   // ヒトガタには弱く引き寄せられる（移動・待機中だけ）
    this.ai = opts.cfg.ONMYO_AI;
    this.speed = this.ai.SPEED;
    this.radius = this.ai.RADIUS;
    this.hitRadius = this.ai.HIT_RADIUS;
    this.minClear = Math.ceil(this.ai.RADIUS); // 通り道に選ぶマスの、壁からの最低歩数
    this.vx = 0;
    this.vy = 0;
    this.facing = Math.PI / 2;
    this.stateLog = [];
    this.setState('search');
    this.timer = 0.3;
    // 移動先
    this.target = null;          // { i, x, y, score }
    this.pending = null;         // 探索の後に向かう候補
    this.commit = 0;             // 移動先を変えない残り時間
    this.reevalTimer = 0;
    this.blacklist = [];         // { i, until } 到達できなかった場所
    this.lastEval = null;        // 直近の評価（テスト・開発用）
    this.map = null;             // 領域の読み取り結果（盤面が変わったら作り直す）
    this.mapVersion = -1; this.mapRatio = -1; this.mapTime = -Infinity; this.mapReset = -1;
    this.steer = null;           // 移動先からの歩数（移動の向きを決める）
    this.steerKey = '';
    this.progress = { best: Infinity, t: 0 }; // 進めていないか（行き詰まりの判定）
    // 脅威
    this.threatened = false;     // 移動経路の先にプレイヤーがいる
    this.holding = false;        // 進路上のプレイヤーの手前で止まって待っている
    this.blockedTime = 0;
    this.threatTimer = 0;
    // 召喚・呪詛
    this.summonTimer = this.ai.SUMMON_FIRST_DELAY;
    this.curseTimer = this.ai.CURSE_FIRST_DELAY;
    this.actionGap = 0;
    this.plan = null;            // 召喚の予定 { cat, type, points, circle }
    this.units = [];             // 呼んだ敵 { cat: 'shikigami' | 'lower', type, members }
    this.forceSummon = null;     // 開発・テスト用: 'cat' | 'toad' | 'leech' | 'wisp' | 'fish' | 'bug' | 'shikigami' | 'lower'
    this.bullets = [];           // 呪詛弾 { x, y, px, py, vx, vy, life }
    this.aim = 0;
    this.counts = { summon: 0, summonSkip: 0, curse: 0, bullets: 0, retarget: 0, reroute: 0, stuck: 0 };
  }

  /** 出現位置を、壁に重ならない場所にする */
  static spawnGroup(game, count) {
    const c = game.cfg;
    const r = c.ONMYO_AI.RADIUS + 0.5;
    for (let k = 0; k < count; k++) {
      let x = c.GRID_W / 2, y = c.GRID_H / 3;
      for (let tries = 0; tries < 300; tries++) {
        const tx = r + 1 + game.rng() * (c.GRID_W - 2 * r - 2);
        const ty = r + 1 + game.rng() * (c.GRID_H * 0.7 - r - 1);
        if (!fitsAt(game, tx, ty, r)) continue;
        if (game.enemies.some((e) => e.alive && Math.hypot(e.x - tx, e.y - ty) < 12)) continue;
        x = tx; y = ty;
        break;
      }
      game.spawnEnemy('onmyoji', x, y);
    }
  }

  /** ヒトガタへの引き寄せの強さ（移動・待機・探索中だけ） */
  get decoyStrength() {
    return ONMYO_ACTION_STATES.includes(this.state) ? 0 : this.ai.DECOY_STRENGTH;
  }

  get acting() {
    return ONMYO_ACTION_STATES.includes(this.state);
  }

  setState(state) {
    this.state = state;
    this.stateTime = 0;
    this.stateLog.push(state);
    if (this.stateLog.length > 80) this.stateLog.shift();
    if (state !== 'move') this.holding = false;
    if (state !== 'move' && state !== 'idle' && state !== 'search') { this.vx = 0; this.vy = 0; }
  }

  // ------------------------------------------------------------ 領域の読み取り
  /** 領域の読み取り結果。浄化済みが変わったらすぐ、線が伸びただけなら 0.5 秒ごとに作り直す */
  getMap(game) {
    const changed = game.gridVersion !== this.mapVersion || game.resetCount !== this.mapReset;
    if (this.map && (!changed || (game.ratio === this.mapRatio && game.time - this.mapTime < 0.5))) return this.map;
    this.map = analyzeRegions(game.grid);
    this.mapVersion = game.gridVersion; this.mapRatio = game.ratio; this.mapTime = game.time; this.mapReset = game.resetCount;
    this.steerKey = '';
    return this.map;
  }

  isBlacklisted(i, game) {
    const w = game.grid.w;
    this.blacklist = this.blacklist.filter((b) => b.until > game.time);
    const x = i % w, y = Math.floor(i / w);
    return this.blacklist.some((b) => Math.hypot((b.i % w) - x, Math.floor(b.i / w) - y) < 6);
  }

  /**
   * 行ける場所の安全さを評価する（盤面を読むだけ）。
   * 点 = 壁からの距離 + プレイヤーからの距離 − 未完成の結界線への近さ − 移動距離
   */
  evaluate(game) {
    const ai = this.ai;
    const map = this.getMap(game);
    const { w, clear, labels, areas, totalOpen } = map;
    const cx = Math.floor(this.x), cy = Math.floor(this.y);
    const here = cy * w + cx;
    const travel = travelField(map, cx, cy, this.minClear);
    const p = game.player;
    const px = p.x + 0.5, py = p.y + 0.5;
    const tdist = p.drawing && p.trail.length ? distanceFrom(map, p.trail, ai.TRAIL_CAP) : null;
    const score = (i, t) => {
      const x = i % w + 0.5, y = Math.floor(i / w) + 0.5;
      let s = ai.W_CLEAR * Math.min(clear[i], ai.CLEAR_CAP)
        + ai.W_PLAYER * Math.min(Math.hypot(x - px, y - py), ai.PLAYER_CAP)
        - ai.W_TRAVEL * t;
      if (tdist) s -= ai.W_TRAIL * Math.max(0, ai.TRAIL_CAP - tdist[i]);
      return s;
    };
    let best = -1, bestS = -Infinity;
    for (let i = 0; i < travel.length; i++) {
      if (travel[i] < 0) continue;
      const s = score(i, travel[i]);
      if (s > bestS && !this.isBlacklisted(i, game)) { bestS = s; best = i; }
    }
    const hereS = score(here, 0);
    const lab = labels[here];
    const ev = {
      best, bestS, hereS, travel, score,
      regionArea: lab >= 0 ? areas[lab] : 0, totalOpen,
      smallRegion: lab >= 0 && areas[lab] < totalOpen * ai.SMALL_REGION_RATIO,
    };
    this.lastEval = { best, bestS, hereS, regionArea: ev.regionArea, totalOpen, smallRegion: ev.smallRegion, time: game.time };
    return ev;
  }

  setTarget(i, game, score) {
    const w = game.grid.w;
    this.target = { i, x: (i % w) + 0.5, y: Math.floor(i / w) + 0.5, score };
    this.commit = this.ai.COMMIT_TIME;
    this.progress = { best: Infinity, t: 0 };
    this.blockedTime = 0;
    this.steerKey = '';
    this.counts.retarget++;
    game.emit({ type: 'onmyoTarget', enemy: this, x: this.target.x, y: this.target.y });
  }

  /** 安全地点を選び直す（待機中: 安全なら待つ / 移動中: 決めた場所は短時間では変えない） */
  decide(game) {
    const ai = this.ai;
    this.reevalTimer = ai.REEVAL_INTERVAL;
    const ev = this.evaluate(game);
    const safeHere = ev.best < 0 || ev.hereS >= ev.bestS - ai.SAFE_MARGIN;
    if (this.state === 'move' && this.target) {
      const t = this.target.i;
      const reachable = ev.travel[t] >= 0;
      if (!reachable) {
        this.target = null;
      } else {
        this.target.score = ev.score(t, ev.travel[t]);
        const far = ev.best >= 0 && Math.hypot((ev.best % game.grid.w) + 0.5 - this.target.x, Math.floor(ev.best / game.grid.w) + 0.5 - this.target.y) > 4;
        if (this.commit > 0 || !far || ev.bestS < this.target.score + ai.SWITCH_MARGIN) return; // いまの移動先を続ける
      }
      if (safeHere) { this.target = null; this.setState('idle'); return; }
      this.setTarget(ev.best, game, ev.bestS);
      return;
    }
    if (safeHere) {
      if (this.state !== 'idle') this.setState('idle');
      return;
    }
    if (this.state === 'idle') {
      // 少し様子を見てから動き出す（探索）
      this.pending = ev.best;
      this.setState('search');
      this.timer = 0.3;
      return;
    }
    this.setTarget(ev.best, game, ev.bestS);
    this.setState('move');
  }

  // ------------------------------------------------------------ 毎フレーム
  update(dt, game) {
    this.phase += dt;
    this.updateBullets(dt, game);
    const lure = this.decoyStrength > 0 && game.getLureFor ? game.getLureFor(this) : null;
    this.lured = !!lure;
    this.think(dt, game, lure);
    const mult = game.enemySpeedMultiplier ? game.enemySpeedMultiplier(this) : 1;
    this.moveWithBounce(dt * mult, game);
  }

  think(dt, game, lure = null) {
    const ai = this.ai;
    this.stateTime += dt;
    this.commit = Math.max(0, this.commit - dt);
    this.actionGap = Math.max(0, this.actionGap - dt);
    if (!this.acting) {
      // 進路を妨害されている間だけ、召喚のタイマーが少し速く進む（14 秒 → 10 秒）
      const rate = this.threatened ? ai.SUMMON_INTERVAL / ai.SUMMON_INTERVAL_THREAT : 1;
      this.summonTimer = Math.max(0, this.summonTimer - dt * rate);
      this.curseTimer = Math.max(0, this.curseTimer - dt);
    }
    // 浄化済みが変わったら（領域の変化）、すぐに選び直す
    if (!this.acting && this.map && game.ratio !== this.mapRatio) this.reevalTimer = 0;

    switch (this.state) {
      case 'search':
        this.applyLure(lure, 0, 0);
        this.timer -= dt;
        if (this.timer <= 0) {
          if (this.pending !== null && this.pending >= 0) {
            const ev = this.evaluate(game);
            if (ev.travel[this.pending] >= 0 && !this.isBlacklisted(this.pending, game)) {
              this.setTarget(this.pending, game, ev.score(this.pending, ev.travel[this.pending]));
              this.pending = null;
              this.setState('move');
              this.reevalTimer = ai.REEVAL_INTERVAL;
              break;
            }
          }
          this.pending = null;
          this.decide(game); // 探索中のまま選ぶ → 移動 か 待機
        }
        break;
      case 'idle':
        this.threatened = false;
        this.applyLure(lure, 0, 0);
        this.reevalTimer -= dt;
        if (this.reevalTimer <= 0) this.decide(game);
        if (this.state === 'idle' || this.state === 'search') this.tryAction(game);
        break;
      case 'move':
        this.moveStep(dt, game, lure);
        if (this.state === 'move') {
          this.reevalTimer -= dt;
          if (this.reevalTimer <= 0) this.decide(game);
        }
        if (this.state === 'move' || this.state === 'idle') this.tryAction(game);
        break;
      case 'summonPrep':
        this.timer -= dt;
        if (this.timer <= 0) {
          this.setState('summon');
          this.timer = ai.SUMMON_CAST;
          this.castSummon(game);
        }
        break;
      case 'summon':
        this.timer -= dt;
        if (this.timer <= 0) { this.plan = null; this.setState('summonRecover'); this.timer = ai.SUMMON_RECOVER; }
        break;
      case 'curseWindup': {
        const p = game.player;
        this.facing = Math.atan2(p.y + 0.5 - this.y, p.x + 0.5 - this.x);
        this.timer -= dt;
        if (this.timer <= 0) {
          this.setState('curseFire');
          this.timer = ai.CURSE_FIRE;
          this.fireCurse(game);
        }
        break;
      }
      case 'curseFire':
        this.timer -= dt;
        if (this.timer <= 0) { this.setState('curseRecover'); this.timer = ai.CURSE_RECOVER; }
        break;
      case 'summonRecover':
      case 'curseRecover':
        this.timer -= dt;
        if (this.timer <= 0) {
          this.actionGap = ai.ACTION_GAP;
          this.setState(this.target ? 'move' : 'idle');
          this.reevalTimer = Math.min(this.reevalTimer, 0.5);
        }
        break;
      default:
        this.setState('idle');
    }
  }

  /** 待機・探索中もヒトガタには弱く引き寄せられる */
  applyLure(lure, dx, dy) {
    const sp = this.ai.SPEED;
    if (!lure) {
      this.vx = dx * sp; this.vy = dy * sp;
      return;
    }
    // 移動中: 移動の向きと誘導の向きを強さで混ぜる / 止まっているとき: 強さに応じた遅い速さで寄っていく
    const s = lure.strength;
    const vx = dx * (1 - s) + lure.dx * s, vy = dy * (1 - s) + lure.dy * s;
    const l = Math.hypot(vx, vy);
    if (l < 1e-9) { this.vx = 0; this.vy = 0; return; }
    const speed = dx || dy ? sp : sp * s;
    this.vx = (vx / l) * speed;
    this.vy = (vy / l) * speed;
  }

  /** 移動先までの歩数（移動先から数える。盤面か移動先が変わったら作り直す） */
  getSteer(game) {
    const map = this.getMap(game);
    const key = `${this.target.i}:${this.mapVersion}:${this.mapReset}`;
    if (this.steerKey !== key) {
      this.steer = travelField(map, Math.floor(this.target.x), Math.floor(this.target.y), this.minClear);
      this.steerKey = key;
    }
    return this.steer;
  }

  /** いるマスから、移動先へ近づく隣のマス（なければ -1） */
  nextCell(game, i) {
    const steer = this.getSteer(game);
    const { w, h } = game.grid;
    const map = this.map;
    const x = i % w, y = Math.floor(i / w);
    let best = -1, bestD = steer[i] >= 0 ? steer[i] : Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (steer[j] < 0 || steer[j] >= bestD) continue;
        if (dx && dy && (map.clear[y * w + nx] < this.minClear || map.clear[ny * w + x] < this.minClear)) continue;
        bestD = steer[j]; best = j;
      }
    }
    return best;
  }

  /** 経路の先（THREAT_LOOK マス分）のマスの中心 */
  pathAhead(game) {
    const w = game.grid.w;
    const pts = [];
    let i = Math.floor(this.y) * w + Math.floor(this.x);
    for (let k = 0; k < this.ai.THREAT_LOOK; k++) {
      const j = this.nextCell(game, i);
      if (j < 0) break;
      pts.push({ x: (j % w) + 0.5, y: Math.floor(j / w) + 0.5 });
      i = j;
    }
    pts.push({ x: this.target.x, y: this.target.y });
    return pts;
  }

  moveStep(dt, game, lure) {
    const ai = this.ai;
    const t = this.target;
    if (!t) { this.setState('idle'); return; }
    const dT = Math.hypot(t.x - this.x, t.y - this.y);
    if (dT <= ai.ARRIVE_DIST) {
      this.target = null;
      this.threatened = false;
      this.setState('idle');
      this.reevalTimer = ai.REEVAL_INTERVAL;
      game.emit({ type: 'onmyoArrive', enemy: this });
      return;
    }
    // 脅威の判定（経路の先にプレイヤーがいるか）は 0.25 秒ごと
    const p = game.player;
    const px = p.x + 0.5, py = p.y + 0.5;
    this.threatTimer -= dt;
    if (this.threatTimer <= 0) {
      this.threatTimer = 0.25;
      const was = this.threatened;
      this.threatened = this.pathAhead(game).some((q) => Math.hypot(q.x - px, q.y - py) <= ai.THREAT_RADIUS);
      if (this.threatened && !was) game.emit({ type: 'onmyoThreat', enemy: this });
    }
    const dP = Math.hypot(px - this.x, py - this.y);
    this.holding = this.threatened && dP <= ai.HOLD_DIST;
    if (this.holding) {
      // 進路上のプレイヤーの手前で止まって待つ（接触しに行かない）。長くふさがれたら別の場所を探す
      this.blockedTime += dt;
      this.applyLure(lure, 0, 0);
      this.facing = Math.atan2(py - this.y, px - this.x);
      if (this.blockedTime >= ai.REROUTE_TIME) {
        this.blacklist.push({ i: t.i, until: game.time + ai.BLACKLIST_TIME });
        this.counts.reroute++;
        this.blockedTime = 0;
        this.commit = 0;
        this.reevalTimer = 0;
        this.decide(game);
      }
      return;
    }
    this.blockedTime = Math.max(0, this.blockedTime - dt);
    // 行き詰まり: しばらく移動先に近づけなければ、その場所を候補から外す
    this.progress.t += dt;
    if (dT < this.progress.best - 0.3) this.progress = { best: dT, t: 0 };
    if (this.progress.t >= ai.STUCK_TIME) {
      this.blacklist.push({ i: t.i, until: game.time + ai.BLACKLIST_TIME });
      this.counts.stuck++;
      this.target = null;
      this.setState('idle');
      this.reevalTimer = 0;
      this.decide(game);
      return;
    }
    // 移動の向き: 移動先からの歩数が減る隣のマスの中心へ
    const w = game.grid.w;
    const i = Math.floor(this.y) * w + Math.floor(this.x);
    const steer = this.getSteer(game);
    let gx = t.x, gy = t.y;
    if (steer[i] > 0) {
      const j = this.nextCell(game, i);
      if (j >= 0) { gx = (j % w) + 0.5; gy = Math.floor(j / w) + 0.5; }
    }
    let dx = gx - this.x, dy = gy - this.y;
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    this.applyLure(lure, dx, dy);
    if (this.vx || this.vy) this.facing = Math.atan2(this.vy, this.vx);
  }

  // ------------------------------------------------------------ 召喚・呪詛の開始
  tryAction(game) {
    if (this.actionGap > 0) return;
    const ai = this.ai;
    if (this.summonTimer <= 0) {
      const plan = this.planSummon(game);
      if (plan) {
        this.plan = plan;
        this.setState('summonPrep');
        this.timer = ai.SUMMON_CHANT;
        this.summonTimer = ai.SUMMON_INTERVAL;
        game.emit({ type: 'onmyoChant', enemy: this, plan });
        return;
      }
      // 上限・場所がなければ見送る（タイマーは再試行の時間に戻す）
      this.summonTimer = ai.SUMMON_RETRY;
      this.counts.summonSkip++;
      game.emit({ type: 'onmyoSummonSkip', enemy: this });
    }
    if (this.curseTimer <= 0) {
      if (game.distToPlayer(this) > ai.CURSE_RANGE) { this.curseTimer = 1; return; }
      this.setState('curseWindup');
      this.timer = ai.CURSE_WINDUP;
      this.curseTimer = ai.CURSE_INTERVAL;
      game.emit({ type: 'onmyoRoar', enemy: this });
    }
  }

  // ------------------------------------------------------------ 召喚
  /** 呼んだ敵の数（生きているもの） */
  summonCounts() {
    let shikigami = 0, lowerUnits = 0, lowerBodies = 0;
    this.units = this.units.filter((u) => u.members.some((m) => m.alive));
    for (const u of this.units) {
      if (u.cat === 'shikigami') shikigami++;
      else { lowerUnits++; lowerBodies += u.members.filter((m) => m.alive).length; }
    }
    return { shikigami, lowerUnits, lowerBodies };
  }

  /** 召喚の予定を立てる（種類と場所）。上限・場所がなければ null */
  planSummon(game) {
    const ai = this.ai;
    if (game.aliveEnemies.length >= ai.MAX_FIELD_ENEMIES) return null;
    const c = this.summonCounts();
    const fishSize = Math.max(1, game.cfg.FISH_AI.SCHOOL_SIZE);
    const canShiki = c.shikigami < ai.MAX_SHIKIGAMI;
    const lowerRoom = (type) => {
      const per = type === 'fish' ? fishSize : 1;
      return Math.min(ai.LOWER_UNITS, ai.MAX_LOWER_UNITS - c.lowerUnits, Math.floor((ai.MAX_LOWER_BODIES - c.lowerBodies) / per));
    };
    const f = this.forceSummon;
    let cats;
    if (f === 'shikigami' || ai.SHIKIGAMI_TYPES.includes(f)) cats = ['shikigami'];
    else if (f === 'lower' || ai.LOWER_TYPES.includes(f)) cats = ['lower'];
    else cats = game.rng() < ai.SHIKIGAMI_RATE ? ['shikigami', 'lower'] : ['lower', 'shikigami'];
    for (const cat of cats) {
      if (cat === 'shikigami') {
        if (!canShiki) continue;
        const pick = ai.SHIKIGAMI_TYPES.includes(f) ? f : ai.SHIKIGAMI_TYPES[Math.floor(game.rng() * ai.SHIKIGAMI_TYPES.length)];
        // 蛭は境界線の上。境界線が見つからなければ、黒猫・ガマガエルに切り替える
        const order = pick === 'leech' ? ['leech', ...ai.SHIKIGAMI_TYPES.filter((t) => t !== 'leech')] : [pick];
        for (const type of order) {
          const spot = type === 'leech' ? this.findBoundarySpot(game) : this.findSpot(game, []);
          if (spot) return { cat, type, points: [spot], circle: { x: spot.x, y: spot.y } };
        }
      } else {
        const type = ai.LOWER_TYPES.includes(f) ? f : ai.LOWER_TYPES[Math.floor(game.rng() * ai.LOWER_TYPES.length)];
        const n = lowerRoom(type);
        if (n <= 0) continue;
        const points = [];
        const base = game.rng() * Math.PI * 2;
        for (let k = 0; k < n; k++) {
          const spot = this.findSpot(game, points, base + (k * Math.PI * 2) / n);
          if (spot) points.push(spot);
        }
        if (points.length) return { cat, type, points, circle: { x: this.x, y: this.y } };
      }
    }
    return null;
  }

  /** 呼んだ敵を置ける場所か（壁・結界線に重ならない・同じ領域・プレイヤーから離れている・他の敵と重ならない） */
  spotOk(game, x, y, others) {
    const ai = this.ai;
    const { w, h } = game.grid;
    const r = game.cfg.ENEMY_RADIUS + 0.5;
    if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) return false;
    const map = this.getMap(game);
    const myLabel = map.labels[Math.floor(this.y) * w + Math.floor(this.x)];
    if (map.labels[Math.floor(y) * w + Math.floor(x)] !== myLabel) return false;
    if (!fitsAt(game, x, y, r, true)) return false;
    if (Math.hypot(game.player.x + 0.5 - x, game.player.y + 0.5 - y) < ai.SUMMON_PLAYER_MIN) return false;
    if (game.enemies.some((e) => e.alive && e !== this && Math.hypot(e.x - x, e.y - y) < e.radius + r)) return false;
    if (Math.hypot(this.x - x, this.y - y) < this.radius + r) return false;
    return !others.some((o) => Math.hypot(o.x - x, o.y - y) < 4.5);
  }

  /** 陰陽師の周りの、呼べる場所（angle を指定すると、その向きの近くを優先して周囲に散らす） */
  findSpot(game, others, angle = null) {
    const ai = this.ai;
    for (let tries = 0; tries < 60; tries++) {
      const a = angle !== null && tries < 30 ? angle + (game.rng() * 2 - 1) * 0.8 : game.rng() * Math.PI * 2;
      const d = ai.SUMMON_DIST_MIN + game.rng() * (ai.SUMMON_DIST_MAX - ai.SUMMON_DIST_MIN);
      const x = this.x + Math.cos(a) * d, y = this.y + Math.sin(a) * d;
      if (this.spotOk(game, x, y, others)) return { x, y, a };
    }
    return null;
  }

  /** 蛭の召喚円陣を置く境界マス（近くの境界線 → なければ全体）。結界線・プレイヤー・他の敵の近くは避ける */
  findBoundarySpot(game) {
    const ai = this.ai;
    const { w, h } = game.grid;
    const p = game.player;
    const minP = Math.max(ai.SUMMON_PLAYER_MIN, game.cfg.LEECH_AI.SPAWN_MIN_DIST);
    const trail = p.drawing ? p.trail : [];
    const near = [], far = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!isBoundaryCell(game.grid, x, y)) continue;
        const cx = x + 0.5, cy = y + 0.5;
        if (Math.hypot(p.x + 0.5 - cx, p.y + 0.5 - cy) < minP) continue;
        if (trail.some((i) => Math.hypot((i % w) + 0.5 - cx, Math.floor(i / w) + 0.5 - cy) < 4)) continue;
        if (game.enemies.some((e) => e.alive && Math.hypot(e.x - cx, e.y - cy) < e.radius + 1.5)) continue;
        (Math.hypot(this.x - cx, this.y - cy) <= ai.LEECH_SEARCH ? near : far).push({ x: cx, y: cy, a: 0, boundary: true });
      }
    }
    const list = near.length ? near : far;
    return list.length ? list[Math.floor(game.rng() * list.length)] : null;
  }

  /** 召喚の実行: 予定した場所を確かめ直して（盤面が変わっていれば探し直して）出す */
  castSummon(game) {
    const plan = this.plan;
    if (!plan) return;
    const members = [];
    const placed = [];
    for (const pt of plan.points) {
      let spot = pt;
      if (pt.boundary) {
        const ok = isBoundaryCell(game.grid, Math.floor(pt.x), Math.floor(pt.y))
          && Math.hypot(game.player.x + 0.5 - pt.x, game.player.y + 0.5 - pt.y) >= Math.max(this.ai.SUMMON_PLAYER_MIN, game.cfg.LEECH_AI.SPAWN_MIN_DIST);
        if (!ok) spot = this.findBoundarySpot(game);
      } else if (!this.spotOk(game, pt.x, pt.y, placed)) {
        spot = this.findSpot(game, placed);
      }
      if (!spot) continue;
      placed.push(spot);
      // 1 単位 = 式神 1 体・浮遊霊 1 体・虫怪 1 体・魚妖 1 群れ
      const unit = plan.type === 'fish'
        ? this.spawnSchool(game, spot.x, spot.y)
        : [game.spawnEnemy(plan.type, spot.x, spot.y, { angle: spot.a ?? game.rng() * Math.PI * 2 })];
      members.push(...unit);
      this.units.push({ cat: plan.cat, type: plan.type, members: unit });
      game.emit({ type: 'onmyoSummon', enemy: this, x: spot.x, y: spot.y, kind: plan.type, cat: plan.cat });
    }
    for (const m of members) m.summonedBy = this;
    if (members.length) this.counts.summon++;
    else game.emit({ type: 'onmyoSummonFail', enemy: this });
    plan.spawned = placed;
  }

  /** 魚妖の群れを (x, y) に出す（既存の群れの作り方と同じ） */
  spawnSchool(game, x, y) {
    const cfg = game.cfg;
    const size = Math.max(1, cfg.FISH_AI.SCHOOL_SIZE);
    const leader = game.spawnEnemy('fish', x, y);
    const school = leader.school;
    school.angle = game.rng() * Math.PI * 2;
    leader.facing = school.angle;
    const out = [leader];
    for (let i = 1; i < size; i++) {
      let mx = x, my = y;
      for (let tries = 0; tries < 30; tries++) {
        const a = game.rng() * Math.PI * 2;
        const tx = x + Math.cos(a) * cfg.FISH_AI.SPAWN_SPREAD * (0.6 + game.rng() * 0.4);
        const ty = y + Math.sin(a) * cfg.FISH_AI.SPAWN_SPREAD * (0.6 + game.rng() * 0.4);
        if (fitsAt(game, tx, ty, cfg.ENEMY_RADIUS, true)) { mx = tx; my = ty; break; }
      }
      const m = game.spawnEnemy('fish', mx, my, { group: school });
      m.facing = school.angle;
      out.push(m);
    }
    return out;
  }

  // ------------------------------------------------------------ 呪詛弾
  /** プレイヤーのおおよその方向へ、5〜6 発を扇状に撃つ（弾道は発射時に決まり、追尾しない） */
  fireCurse(game) {
    const ai = this.ai;
    const p = game.player;
    const n = ai.BULLET_MIN + Math.floor(game.rng() * (ai.BULLET_MAX - ai.BULLET_MIN + 1));
    const center = Math.atan2(p.y + 0.5 - this.y, p.x + 0.5 - this.x) + (game.rng() * 2 - 1) * ai.AIM_JITTER;
    const spread = (ai.BULLET_SPREAD * Math.PI) / 180;
    this.aim = center;
    this.facing = center;
    const angles = [];
    for (let k = 0; k < n; k++) {
      const a = n > 1 ? center - spread / 2 + (spread * k) / (n - 1) : center;
      angles.push(a);
      const sx = this.x + Math.cos(a) * this.radius, sy = this.y + Math.sin(a) * this.radius;
      this.bullets.push({ x: sx, y: sy, px: sx, py: sy, vx: Math.cos(a) * ai.BULLET_SPEED, vy: Math.sin(a) * ai.BULLET_SPEED, life: ai.BULLET_LIFE });
    }
    this.counts.curse++;
    this.counts.bullets += n;
    game.emit({ type: 'onmyoCurse', enemy: this, n, angles });
  }

  /** 呪詛弾を進める（浄化済み領域も貫通する。盤面の外に出るか寿命で消える） */
  updateBullets(dt, game) {
    if (!this.bullets.length) return;
    const { w, h } = game.grid;
    for (const b of this.bullets) {
      b.px = b.x; b.py = b.y;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
    }
    this.bullets = this.bullets.filter((b) => b.life > 0 && b.x > -2 && b.y > -2 && b.x < w + 2 && b.y < h + 2);
  }

  /**
   * 呪詛弾がプレイヤーに触れたか（Game.checkCurses から呼ばれる。安全地帯にいても弾が触れれば当たる）。
   * 当たった弾は消える。1 フレームに 1 発まで。
   */
  curseHits(game, px, py, pr) {
    const r = this.ai.BULLET_RADIUS + pr;
    for (let k = 0; k < this.bullets.length; k++) {
      const b = this.bullets[k];
      if (segPointDist(b.px, b.py, b.x, b.y, px, py) <= r) {
        this.bullets.splice(k, 1);
        return true;
      }
    }
    return false;
  }

  /** 範囲内の呪詛弾を消す（護符が呪詛弾を防ぐ設定のとき） */
  blockBullets(cx, cy, r) {
    const before = this.bullets.length;
    this.bullets = this.bullets.filter((b) => Math.hypot(b.x - cx, b.y - cy) > r);
    return before - this.bullets.length;
  }

  onBlocked(axis) {
    slideOnBlocked(this, axis);
  }

  /** 体（円）と壁の距離で判定して動く（落ち武者と同じ） */
  moveWithBounce(dt, game) {
    Ochimusha.prototype.moveWithBounce.call(this, dt, game);
  }
}

// ---------------------------------------------------------------------------
// 神霊（女神）: 第6ステージのボス。討伐対象ではなく、浄化率 80% で鎮静する（進行の判定は src/deityBattle.js）。
//   状態 = appear（登場）/ idle（待機）/ walk（間合いを直す）/ cast（落雷・落とし穴の予兆〜終了）
//        / mistOut・mist・mistIn（霧化 → 移動 → 実体化）
//   - 追い回さず逃げ続けず、プレイヤーから KEEP_DIST 前後の未浄化マスへゆっくり歩く（歩いて行ける所だけ）
//   - いる領域が狭い・足元が浄化された・歩いても進めないときだけ霧化して移る（接近されたときの緊急回避ではない）
//   - 霧化中と登場中は harmless（接触判定なし・攻撃しない・円陣を破らない・封印されない）
//   - 結界による封印は「実体化している神霊のマスが浄化された」とき（isSealed）。浄化では消えない（survivesPurify）
//   - 落雷・落とし穴は 1 つの枠（this.attack）で管理し、予兆から終了まで次の攻撃を始めない。
//     幽世狭霧（this.fog）は別のタイマーで管理する（攻撃と同時に出てよい）
// ---------------------------------------------------------------------------
export const GODDESS_STATES = ['appear', 'idle', 'walk', 'cast', 'mistOut', 'mist', 'mistIn'];
const GODDESS_SOLID = ['idle', 'walk', 'cast'];

/** 重み { key: weight } から 1 つ選ぶ（r は 0 以上 1 未満） */
function weightedPick(weights, r) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let x = r * total;
  for (const [k, w] of entries) {
    if (x < w) return k;
    x -= w;
  }
  return entries[entries.length - 1][0];
}

/** 神霊の移動先選びに使う領域の情報（盤面が変わったときだけ作り直す） */
function goddessMap(game) {
  const c = game.goddessMapCache;
  if (c && c.version === game.gridVersion && c.reset === game.resetCount) return c.map;
  const map = analyzeRegions(game.grid);
  let largest = -1;
  for (let i = 0; i < map.areas.length; i++) if (largest < 0 || map.areas[i] > map.areas[largest]) largest = i;
  map.largest = largest;
  map.version = game.gridVersion;
  game.goddessMapCache = { version: game.gridVersion, reset: game.resetCount, map };
  return map;
}

export class Goddess extends Enemy {
  constructor(opts) {
    super(opts);
    const ai = opts.cfg.GODDESS_AI;
    this.type = 'goddess';
    this.ai = ai;
    this.isDeity = true;          // 護符・円陣の分類は 'deity'
    this.decoyResponse = 'none';  // ヒトガタには反応しない
    this.radius = ai.RADIUS;
    this.hitRadius = ai.HIT_RADIUS;
    this.speed = ai.SPEED;
    this.vx = 0;
    this.vy = 0;
    this.state = 'appear';
    this.stateTime = 0;
    this.timer = ai.APPEAR_TIME;
    this.target = null;           // 歩く・霧で移る目的地 { x, y }
    this.repick = 0;              // 位置を見直すまでの秒数
    this.mapVersion = -1;
    this.stuck = 0;
    this.px = this.x;
    this.py = this.y;
    this.holdPosition = false;    // 開発・テスト用: 位置を直さない（その場に留まる）
    this.attack = null;           // { kind: 'thunder' | 'pitfall', phase, t, x, y, r, hit, locked }
    this.attackTimer = ai.ATTACK_FIRST_DELAY;
    this.forceAttack = null;      // 開発・テスト用: 次に選ぶ攻撃を固定する
    this.fog = null;              // 幽世狭霧 { t, life }
    this.fogTimer = ai.FOG_FIRST_DELAY;
    this.preserveTimer = 0;       // 領域保全の演出中（次の攻撃を始めない）
    this.pacified = false;
    this.counts = { thunder: 0, pitfall: 0, fog: 0, mist: 0, preserve: 0 };
  }

  /** 霧化中・登場中は当たり判定がない（接触・結界線・円陣の妨害・攻撃の判定もしない） */
  get harmless() {
    return !GODDESS_SOLID.includes(this.state);
  }

  /** 実体化している（結界で囲まれる対象になる） */
  get materialized() {
    return GODDESS_SOLID.includes(this.state);
  }

  /** 浄化では消えない（封印・鎮静の判定は deityBattle が行う） */
  survivesPurify() {
    return true;
  }

  /** 結界で封印された: 実体化していて、いるマスが浄化済みになった */
  isSealed(game) {
    return this.alive && this.materialized && getCell(game.grid, Math.floor(this.x), Math.floor(this.y)) === CLAIMED;
  }

  setState(state, game) {
    const ai = this.ai;
    this.state = state;
    this.stateTime = 0;
    if (state !== 'walk' && state !== 'mist') { this.vx = 0; this.vy = 0; }
    if (state === 'mistOut') {
      this.timer = ai.MIST_OUT;
      this.counts.mist++;
      game.emit({ type: 'goddessMistOut', enemy: this, to: this.target });
    } else if (state === 'mistIn') {
      this.timer = ai.MIST_IN;
      game.emit({ type: 'goddessMistIn', enemy: this });
    } else if (state === 'walk') {
      this.stuck = 0;
    }
  }

  update(dt, game) {
    this.phase += dt;
    this.stateTime += dt;
    this.lured = false;
    this.preserveTimer = Math.max(0, this.preserveTimer - dt);
    // 護符の減速（基本速度 × 倍率）。霧の移動にも同じ倍率を掛ける
    const mult = game.enemySpeedMultiplier ? game.enemySpeedMultiplier(this) : 1;
    this.think(dt, game);
    this.px = this.x;
    this.py = this.y;
    if (this.state === 'mist') {
      this.x += this.vx * dt * mult;
      this.y += this.vy * dt * mult;
    } else if (this.state === 'walk') {
      this.moveWithBounce(dt * mult, game);
    }
    this.updateAttack(dt, game);
    this.updateFog(dt, game);
  }

  think(dt, game) {
    const ai = this.ai;
    switch (this.state) {
      case 'appear':
        this.timer -= dt;
        if (this.timer <= 0) { this.setState('idle', game); this.repick = 0; }
        return;
      case 'cast':
        if (!this.attack) this.setState('idle', game);
        return;
      case 'mistOut':
        this.timer -= dt;
        if (this.timer <= 0) this.setState('mist', game);
        return;
      case 'mist': {
        // 目的地が浄化された・狭くなったら選び直す
        if (!this.target || !this.spotOk(game, this.target.x, this.target.y)) {
          const t = this.pickSpot(game, true);
          if (t) this.target = t;
        }
        const t = this.target;
        if (!t) { this.vx = 0; this.vy = 0; return; }
        const dx = t.x - this.x, dy = t.y - this.y;
        const d = Math.hypot(dx, dy);
        if (d <= Math.max(ai.MIST_SPEED * dt, 0.05)) {
          this.x = t.x;
          this.y = t.y;
          this.setState('mistIn', game);
          return;
        }
        this.vx = (dx / d) * ai.MIST_SPEED;
        this.vy = (dy / d) * ai.MIST_SPEED;
        return;
      }
      case 'mistIn':
        this.timer -= dt;
        if (this.timer <= 0) { this.setState('idle', game); this.repick = 0; this.target = null; }
        return;
      default:
        break;
    }
    // --- 実体化している（idle / walk） ---
    // 足元が浄化された（封印は領域保全で解かれるので、ここに来るのは念のため）→ 霧化して移る
    if (!this.footOk(game)) { this.startMist(game); return; }
    if (this.holdPosition) { if (this.state === 'walk') this.setState('idle', game); return; }
    const map = goddessMap(game);
    this.repick -= dt;
    if (this.repick <= 0 || this.mapVersion !== map.version) {
      this.repick = ai.REPOSITION_INTERVAL;
      this.mapVersion = map.version;
      if (this.shouldRelocate(game, map)) { this.startMist(game); return; }
      this.planWalk(game, map);
    }
    if (this.state !== 'walk') return;
    const t = this.target;
    const dx = t.x - this.x, dy = t.y - this.y;
    const d = Math.hypot(dx, dy);
    if (d <= ai.ARRIVE_DIST) { this.setState('idle', game); this.target = null; return; }
    // 進めていない時間を数える（壁に引っかかったら霧化して移る）
    const moved = Math.hypot(this.x - this.px, this.y - this.py);
    if (this.stateTime > 0.3 && moved < ai.SPEED * dt * 0.2) this.stuck += dt;
    else this.stuck = Math.max(0, this.stuck - dt);
    if (this.stuck > ai.STUCK_TIME) { this.startMist(game, t); return; }
    this.steerHeading(dx / d, dy / d, Math.min(ai.SPEED, d * 2), ai.TURN_RATE * 3, dt);
  }

  /** 壁に当たったときは跳ね返らない（止まって、進めない時間を数える） */
  onBlocked() {}

  /** 体（円）と壁の距離で判定して動く（落ち武者と同じ） */
  moveWithBounce(dt, game) {
    Ochimusha.prototype.moveWithBounce.call(this, dt, game);
  }

  /** 実体化して立っていられるか: 中心のマスが未浄化（線を含む） */
  footOk(game) {
    const v = getCell(game.grid, Math.floor(this.x), Math.floor(this.y));
    return v === UNCLAIMED || v === TRAIL;
  }

  /** 移動先にできるか: 未浄化のマスで、体が壁と結界線に重ならない */
  spotOk(game, x, y) {
    return getCell(game.grid, Math.floor(x), Math.floor(y)) === UNCLAIMED && fitsAt(game, x, y, this.radius, true);
  }

  /** いる領域が狭く、もっと大きい領域があるか（霧化して移る理由） */
  shouldRelocate(game, map) {
    const ai = this.ai;
    const i = Math.floor(this.y) * map.w + Math.floor(this.x);
    const label = map.labels[i];
    if (label < 0) return true;
    if (label === map.largest || map.largest < 0) return false;
    const mine = map.areas[label], big = map.areas[map.largest];
    return mine < ai.MIST_SMALL_REGION || big >= mine * ai.MIST_FAR_FACTOR;
  }

  /** 位置の評価点: プレイヤーとの距離が KEEP_DIST に近いほど高い。壁から離れている所を少し好み、遠くへは行きたがらない */
  spotScore(game, x, y, clear) {
    const ai = this.ai;
    const p = game.player;
    const dp = Math.hypot(p.x + 0.5 - x, p.y + 0.5 - y);
    return -Math.abs(dp - ai.KEEP_DIST) + Math.min(clear, 10) * 0.25 - Math.hypot(x - this.x, y - this.y) * 0.03;
  }

  /** いまの位置で間合いが足りているか */
  inRange(game) {
    const ai = this.ai;
    return Math.abs(game.distToPlayer(this) - ai.KEEP_DIST) <= ai.KEEP_SLACK;
  }

  /** 間合いを直す: 同じ領域の、まっすぐ歩いて行ける場所で、今より良い所があれば歩く */
  planWalk(game, map) {
    if (this.inRange(game)) {
      if (this.state === 'walk' && this.target && this.inRangeAt(game, this.target)) return; // 歩いている途中ならそのまま
      if (this.state === 'walk') this.setState('idle', game);
      this.target = null;
      return;
    }
    const i = Math.floor(this.y) * map.w + Math.floor(this.x);
    const here = this.spotScore(game, this.x, this.y, map.clear[i]);
    const best = this.pickSpot(game, false, map);
    if (best && best.score > here + 1) {
      this.target = { x: best.x, y: best.y };
      if (this.state !== 'walk') this.setState('walk', game);
    } else if (this.state === 'walk') {
      this.setState('idle', game);
      this.target = null;
    }
  }

  inRangeAt(game, t) {
    const p = game.player;
    return Math.abs(Math.hypot(p.x + 0.5 - t.x, p.y + 0.5 - t.y) - this.ai.KEEP_DIST) <= this.ai.KEEP_SLACK;
  }

  /**
   * 移動先を選ぶ。anyRegion = false なら今いる領域で、まっすぐ歩いて行ける場所だけ。
   * true なら最大の未浄化領域の中から（霧で移るので経路は問わない）。
   * @returns {{x:number, y:number, score:number}|null}
   */
  pickSpot(game, anyRegion, map = goddessMap(game)) {
    const ai = this.ai;
    const { w, h } = map;
    const here = Math.floor(this.y) * w + Math.floor(this.x);
    const region = anyRegion ? map.largest : map.labels[here];
    if (region < 0) return null;
    const need = Math.ceil(this.radius) + 1;
    let best = null;
    let found = 0;
    for (let tries = 0; tries < ai.CANDIDATES * 8 && found < ai.CANDIDATES; tries++) {
      const cx = 1 + Math.floor(this.rng() * (w - 2));
      const cy = 1 + Math.floor(this.rng() * (h - 2));
      const i = cy * w + cx;
      if (map.labels[i] !== region || map.clear[i] < need) continue;
      if (game.grid.cells[i] !== UNCLAIMED) continue;
      const x = cx + 0.5, y = cy + 0.5;
      if (!anyRegion && !this.lineWalkable(game, x, y)) continue;
      found++;
      const score = this.spotScore(game, x, y, map.clear[i]);
      if (!best || score > best.score) best = { x, y, score };
    }
    return best;
  }

  /** (x, y) までまっすぐ歩いて行けるか（体が壁と結界線に重ならない） */
  lineWalkable(game, x, y) {
    const d = Math.hypot(x - this.x, y - this.y);
    const n = Math.max(1, Math.ceil(d));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      if (!fitsAt(game, this.x + (x - this.x) * t, this.y + (y - this.y) * t, this.radius, true)) return false;
    }
    return true;
  }

  /** 霧化して移る（攻撃中は移らない。行き先がなければその場に留まる） */
  startMist(game, target = null) {
    if (this.attack) return;
    const t = target && this.spotOk(game, target.x, target.y) ? target : this.pickSpot(game, true);
    if (!t) { if (this.state === 'walk') this.setState('idle', game); return; }
    this.target = { x: t.x, y: t.y };
    this.setState('mistOut', game);
  }

  // ------------------------------------------------------------ 攻撃（落雷・落とし穴。共通の 1 枠）
  updateAttack(dt, game) {
    const ai = this.ai;
    const a = this.attack;
    if (a) {
      a.t += dt;
      if (a.kind === 'thunder') {
        if (a.phase === 'warn') {
          if (a.t < ai.THUNDER_WARN - ai.THUNDER_AIM_LOCK) {
            // 予兆の前半はプレイヤーを追う
            a.x = game.player.x + 0.5;
            a.y = game.player.y + 0.5;
          } else if (!a.locked) {
            a.locked = true;
            game.emit({ type: 'goddessThunderLock', enemy: this, x: a.x, y: a.y });
          }
          if (a.t >= ai.THUNDER_WARN) {
            a.phase = 'strike';
            a.t = 0;
            game.emit({ type: 'goddessThunderStrike', enemy: this, x: a.x, y: a.y, r: a.r });
            this.thunderBreak(game, a);
          }
        } else if (a.phase === 'strike') {
          if (a.t >= ai.THUNDER_STRIKE) { a.phase = 'end'; a.t = 0; }
        } else if (a.t >= ai.THUNDER_END) {
          this.endAttack(game);
        }
      } else {
        // 落とし穴: 位置は攻撃開始時に固定（追尾しない）
        if (a.phase === 'warn') {
          if (a.t >= ai.PIT_WARN) {
            a.phase = 'open';
            a.t = 0;
            game.emit({ type: 'goddessPitOpen', enemy: this, x: a.x, y: a.y, r: a.r });
          }
        } else if (a.phase === 'open') {
          if (a.t >= ai.PIT_OPEN) { a.phase = 'end'; a.t = 0; }
        } else if (a.t >= ai.PIT_END) {
          this.endAttack(game);
        }
      }
      return;
    }
    if (this.attackTimer > 0) this.attackTimer -= dt;
    // 霧化中・登場中は攻撃しない。領域保全の演出中も次の攻撃を始めない
    if (this.attackTimer > 0 || !this.materialized || this.preserveTimer > 0 || game.state !== 'playing') return;
    this.startAttack(game);
  }

  /** 攻撃を始める（落雷か落とし穴をランダムに選ぶ。同じ攻撃が続いてもよい） */
  startAttack(game, kind = null) {
    if (this.attack) return null;
    const ai = this.ai;
    const k = kind || this.forceAttack || weightedPick(ai.ATTACK_WEIGHTS, this.rng());
    const p = game.player;
    this.attack = {
      kind: k, phase: 'warn', t: 0,
      x: p.x + 0.5, y: p.y + 0.5, // 攻撃開始時のプレイヤーの位置（落とし穴はここに固定）
      r: k === 'thunder' ? ai.THUNDER_RADIUS : ai.PIT_RADIUS,
      hit: false, locked: k === 'pitfall',
    };
    this.counts[k]++;
    this.setState('cast', game);
    game.emit({ type: k === 'thunder' ? 'goddessThunder' : 'goddessPitfall', enemy: this, x: this.attack.x, y: this.attack.y, r: this.attack.r });
    return this.attack;
  }

  /**
   * 落雷の領域破壊: 落ちた瞬間に、落ちた点から THUNDER_BREAK_RADIUS 以内の浄化済みマスを未浄化へ戻す。
   * 外周と、プレイヤーの足元（線を引いている間は始点も）から THUNDER_BREAK_PLAYER_GUARD 以内は壊さない。
   * 未浄化領域とつながる部分だけを壊す（範囲が浄化済み領域に収まっていれば壊さない。孤立した未浄化領域を作らない）。
   * 後処理は Game.breakClaimed（kind: 'thunder'）。当たり判定（安全地帯では当たらない）は従来のまま
   */
  thunderBreak(game, a) {
    const ai = this.ai;
    const R = ai.THUNDER_BREAK_RADIUS || 0;
    if (!(R > 0)) return [];
    const { w, h, cells } = game.grid;
    const p = game.player;
    const pts = [[p.x + 0.5, p.y + 0.5]];
    if (p.drawing) pts.push([p.startX + 0.5, p.startY + 0.5]);
    const gr = (ai.THUNDER_BREAK_PLAYER_GUARD ?? 0) + 0.71;
    const guarded = (x, y) => pts.some(([px, py]) => (x + 0.5 - px) ** 2 + (y + 0.5 - py) ** 2 <= gr * gr);
    // 1. 候補: 範囲内の浄化済みマス（外周・足元の周りを除く）
    const cand = new Set();
    const x0 = Math.max(1, Math.floor(a.x - R)), x1 = Math.min(w - 2, Math.ceil(a.x + R));
    const y0 = Math.max(1, Math.floor(a.y - R)), y1 = Math.min(h - 2, Math.ceil(a.y + R));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        if (cells[i] !== CLAIMED) continue;
        if (Math.hypot(x + 0.5 - a.x, y + 0.5 - a.y) > R) continue;
        if (guarded(x, y)) continue;
        cand.add(i);
      }
    }
    // 2. 未浄化領域（線のマスを含む）と上下左右で接する候補から、候補の中をたどって届くマスだけを壊す。
    //    範囲がまるごと浄化済み領域の中なら何も壊さない。閉じた浄化済み領域の中に孤立した未浄化領域は作らない
    const open = (j) => cells[j] === UNCLAIMED || cells[j] === TRAIL;
    const q = [];
    for (const i of cand) {
      const x = i % w;
      if ((x > 0 && open(i - 1)) || (x < w - 1 && open(i + 1)) || open(i - w) || open(i + w)) q.push(i);
    }
    const reach = new Set(q);
    for (let k = 0; k < q.length; k++) {
      const i = q[k];
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && cand.has(j) && !reach.has(j)) { reach.add(j); q.push(j); }
      }
    }
    const broken = [...reach].sort((p, q2) => p - q2);
    for (const i of broken) cells[i] = UNCLAIMED;
    game.breakClaimed(broken, this, 'thunder');
    return broken;
  }

  endAttack(game) {
    const ai = this.ai;
    const kind = this.attack && this.attack.kind;
    this.attack = null;
    this.attackTimer = ai.ATTACK_REST_MIN + this.rng() * (ai.ATTACK_REST_MAX - ai.ATTACK_REST_MIN);
    game.emit({ type: 'goddessAttackEnd', enemy: this, kind });
  }

  /**
   * 落雷: 広範囲。Game.checkCollisions から呼ばれるので、安全地帯（浄化済み領域）にいるプレイヤーには当たらず、
   * 未浄化領域で結界線を引いている最中に範囲内にいると当たる（既存の安全地帯判定をそのまま使う）
   */
  attackHits(game, px, py, pr) {
    const a = this.attack;
    if (!a || a.kind !== 'thunder' || a.phase !== 'strike' || a.hit || !this.ai.THUNDER_SPARES_SAFE_ZONE) return null;
    if (Math.hypot(px - a.x, py - a.y) >= a.r + pr) return null;
    a.hit = true;
    return 'thunder';
  }

  /** 落とし穴: 浄化済み・未浄化のどちらでも、穴が開いている間に中心が入ったら落ちる（Game.checkAreaAttacks から） */
  areaAttackHits(game, px, py, pr) {
    const a = this.attack;
    if (!a) return null;
    if (a.kind === 'pitfall' && a.phase === 'open' && Math.hypot(px - a.x, py - a.y) < a.r) return 'pitfall';
    // 設定で「安全地帯でも当たる落雷」に切り替えた場合（比較用。既定では使わない）
    if (a.kind === 'thunder' && !this.ai.THUNDER_SPARES_SAFE_ZONE && a.phase === 'strike' && !a.hit
      && Math.hypot(px - a.x, py - a.y) < a.r + pr) {
      a.hit = true;
      return 'thunder';
    }
    return null;
  }

  // ------------------------------------------------------------ 幽世狭霧（攻撃とは別に管理）
  updateFog(dt, game) {
    const ai = this.ai;
    if (this.fog) {
      this.fog.t += dt;
      if (this.fog.t >= this.fog.life) {
        this.fog = null;
        this.fogTimer = ai.FOG_INTERVAL;
        game.emit({ type: 'goddessFogEnd', enemy: this });
      }
      return;
    }
    this.fogTimer -= dt;
    if (this.fogTimer > 0 || !this.materialized || game.state !== 'playing') return;
    this.startFog(game);
  }

  startFog(game) {
    this.fog = { t: 0, life: this.ai.FOG_DURATION };
    this.counts.fog++;
    game.emit({ type: 'goddessFog', enemy: this });
  }

  /** 領域保全を行った（deityBattle から）。演出の間は次の攻撃を始めず、位置もすぐ見直す */
  onPreserve() {
    this.preserveTimer = this.ai.PRESERVE_TIME;
    this.counts.preserve++;
    this.repick = 0;
  }
}

/** 点 (px, py) と線分の距離 */
function segPointDist(x0, y0, x1, y1, px, py) {
  const dx = x1 - x0, dy = y1 - y0;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l2)) : 0;
  return Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t));
}

/** (x, y) に半径 r の円が、壁（浄化済み・場外）に重ならずに入るか。avoidTrail なら結界線のマスも避ける */
export function fitsAt(game, x, y, r, avoidTrail = false) {
  const x0 = Math.floor(x - r), x1 = Math.floor(x + r);
  const y0 = Math.floor(y - r), y1 = Math.floor(y + r);
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const blocked = game.isBlockedForEnemy(cx + 0.5, cy + 0.5)
        || (avoidTrail && getCell(game.grid, cx, cy) === TRAIL);
      if (!blocked) continue;
      const qx = Math.max(cx, Math.min(x, cx + 1));
      const qy = Math.max(cy, Math.min(y, cy + 1));
      if ((qx - x) ** 2 + (qy - y) ** 2 < r * r) return false;
    }
  }
  return true;
}

/** (x, y) から max 以内で最も近い壁のマスの上の点 {x, y}（なければ null） */
function nearestWall(game, x, y, max) {
  let best = max * max, q = null;
  const x0 = Math.floor(x - max), x1 = Math.floor(x + max);
  const y0 = Math.floor(y - max), y1 = Math.floor(y + max);
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (!game.isBlockedForEnemy(cx + 0.5, cy + 0.5)) continue;
      const qx = Math.max(cx, Math.min(x, cx + 1));
      const qy = Math.max(cy, Math.min(y, cy + 1));
      const d2 = (qx - x) ** 2 + (qy - y) ** 2;
      if (d2 < best) { best = d2; q = { x: qx, y: qy }; }
    }
  }
  return q;
}

/** (x, y) から最も近い壁（浄化済み・場外）のマスまでの距離。max より遠ければ max */
export function wallClearance(game, x, y, max) {
  let best = max * max;
  const x0 = Math.floor(x - max), x1 = Math.floor(x + max);
  const y0 = Math.floor(y - max), y1 = Math.floor(y + max);
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      if (!game.isBlockedForEnemy(cx + 0.5, cy + 0.5)) continue;
      const qx = Math.max(cx, Math.min(x, cx + 1));
      const qy = Math.max(cy, Math.min(y, cy + 1));
      const d2 = (qx - x) ** 2 + (qy - y) ** 2;
      if (d2 < best) best = d2;
    }
  }
  return Math.sqrt(best);
}

/** (x, y) を通り、向き (dx, dy) に直交する方向の、壁から壁までの幅（各側 max まで） */
export function passageWidth(game, x, y, dx, dy, max) {
  if (game.isBlockedForEnemy(x, y)) return 0;
  const nx = -dy, ny = dx;
  let total = 0;
  for (const sgn of [1, -1]) {
    let s = 0;
    while (s < max && !game.isBlockedForEnemy(x + nx * sgn * (s + 0.25), y + ny * sgn * (s + 0.25))) s += 0.25;
    total += s;
  }
  return total;
}

/** a - b を -π〜π に収める */
export function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** 敵の種類。名前は画面表示・開発者用 */
export const ENEMY_TYPES = {
  wisp: Wisp,
  fish: Fish,
  bug: Bug,
  shiki: Shiki,
  cat: Cat,
  toad: Toad,
  leech: Leech,
  ochimusha: Ochimusha,
  onmyoji: Onmyoji,
  goddess: Goddess,
};

export const ENEMY_NAMES = {
  wisp: '浮遊霊',
  fish: '魚妖',
  bug: '虫怪',
  shiki: '式鬼',
  cat: '黒猫',
  toad: 'ガマガエル',
  leech: '蛭',
  ochimusha: '落ち武者の怨霊',
  onmyoji: '陰陽師の怨霊',
  goddess: '神霊',
};

export function createEnemy(type, opts) {
  const Cls = ENEMY_TYPES[type];
  if (!Cls) throw new Error(`unknown enemy type: ${type}`);
  return new Cls(opts);
}
