// ゲームの状態と進行。描画や入力機器には依存しない（テストから直接動かせる）。
import { CONFIG } from './config.js?v=0.10.0-beta';
import { tr } from './i18n.js?v=0.10.0-beta';
import {
  createGrid, completeTrail, claimedRatio, getCell,
  UNCLAIMED, CLAIMED, TRAIL,
} from './territory.js?v=0.10.0-beta';
import { createEnemy, ENEMY_TYPES } from './enemies.js?v=0.10.0-beta';
import { getDecoyResponse } from './decoy.js?v=0.10.0-beta';
import { buildLureField, lureDirection } from './lure.js?v=0.10.0-beta';
import { nearestBoundaryCell, boundaryDistances } from './boundary.js?v=0.10.0-beta';
import { Reinforcements } from './reinforcements.js?v=0.10.0-beta';
import { DeityBattle } from './deityBattle.js?v=0.10.0-beta';
import { BugSpawner } from './bugSpawn.js?v=0.10.0-beta';

export const DIRS = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

/** 呪詛（陰陽師の呪詛弾）の状態異常 */
export const CURSE_KINDS = ['slow', 'flipV', 'flipH', 'flipAll', 'seal'];
export const CURSE_NAMES = {
  slow: tr('curse.slow'),
  flipV: tr('curse.flipV'),
  flipH: tr('curse.flipH'),
  flipAll: tr('curse.flipAll'),
  seal: tr('curse.seal'),
};
/** 操作混乱: 入力された方向 → 実際に動く方向 */
const CURSE_FLIPS = {
  flipV: { up: 'down', down: 'up' },
  flipH: { left: 'right', right: 'left' },
  flipAll: { up: 'down', down: 'up', left: 'right', right: 'left' },
};

/** 重み { key: weight } から 1 つ選ぶ（r は 0 以上 1 未満） */
function pickWeighted(weights, r) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let x = r * total;
  for (const [k, w] of entries) {
    if (x < w) return k;
    x -= w;
  }
  return entries[entries.length - 1][0];
}

/**
 * 呪詛の状態異常を抽選する: 鈍足 / 操作混乱 / 封技 → 操作混乱なら 上下 / 左右 / 全方向。
 * @param {() => number} rng 乱数（テストでは固定値を返す関数を渡せる）
 */
export function rollCurseKind(rng, ai = CONFIG.ONMYO_AI) {
  const group = pickWeighted(ai.CURSE_EFFECT_WEIGHTS, rng());
  return group === 'confuse' ? pickWeighted(ai.CURSE_CONFUSE_WEIGHTS, rng()) : group;
}

/** 状態異常の持続時間（秒） */
export function curseDuration(kind, ai = CONFIG.ONMYO_AI) {
  if (kind === 'seal') return ai.SEAL_DURATION;
  if (CURSE_FLIPS[kind]) return ai.CONFUSE_DURATION;
  return ai.CURSE_DURATION;
}

/** 再現性のある乱数（テスト用にシード指定できる） */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Game {
  /**
   * @param {object} [opts]
   * @param {object} [opts.config] CONFIG の一部を上書き
   * @param {number} [opts.seed]   乱数シード
   * @param {object} [opts.stage]  ステージ設定（src/stages.js）。省略時は CONFIG の敵数・クリア率で遊ぶ
   */
  constructor(opts = {}) {
    this.cfg = { ...CONFIG, ...(opts.config || {}) };
    this.seed = opts.seed ?? ((Math.random() * 2 ** 32) >>> 0);
    this.stage = opts.stage || null;
    // 解放済みの法具の ID 一覧。null = すべて使用可能（ステージ進行を使わないテスト等の従来動作）
    this.unlockedTools = opts.tools ? [...opts.tools] : null;
    this.events = [];
    this.gridVersion = 0;
    this.forceCurse = null; // 開発・テスト用: 呪詛の状態異常を固定する（CURSE_KINDS のどれか）
    this.curseRng = null;   // 開発・テスト用: 呪詛の抽選に使う乱数（null ならゲームの乱数）
    this.enemyPauseFilter = null; // (enemy) => true なら、その敵の AI を止める（イベント口上用）
    this.reset();
  }

  /** ステージを切り替えて最初から始める */
  setStage(stage) {
    this.stage = stage;
    this.reset();
  }

  /** 解放済みの法具を設定する（進行状態から渡す）。null = すべて使用可能 */
  setUnlockedTools(list) {
    this.unlockedTools = list ? [...list] : null;
  }

  isToolUnlocked(id) {
    return this.unlockedTools === null || this.unlockedTools.includes(id);
  }

  /**
   * 法具を使う。未解放なら何も起きない。
   * 円陣は詠唱開始（離したときの確定は releaseCircle）。未知の ID は 'locked' | 'notImplemented'。
   * @returns {string} useDecoy() / useTalisman() / startCircle() の結果
   */
  useTool(id) {
    if (id === 'decoy') return this.useDecoy();
    if (id === 'talisman') return this.useTalisman();
    if (id === 'circle') return this.startCircle();
    if (!this.isToolUnlocked(id)) return 'locked';
    return 'notImplemented';
  }

  /** クリア条件（ステージ設定がなければ従来どおり） */
  get clearRule() {
    return (this.stage && this.stage.clear) || { type: 'purify', ratio: this.cfg.CLEAR_RATIO, allEnemies: true };
  }

  get clearRatio() {
    return this.clearRule.ratio ?? this.cfg.CLEAR_RATIO;
  }

  // ------------------------------------------------------------------
  // 初期化
  // ------------------------------------------------------------------
  reset() {
    const c = this.cfg;
    this.resetCount = (this.resetCount || 0) + 1; // 経路のキャッシュを作り直すため
    this.chaseCache = null;
    this.leechCache = null;
    this.rng = mulberry32(this.seed);
    this.seed = (this.seed + 0x9e3779b9) >>> 0; // 次のリスタートでは別配置
    this.grid = createGrid(c.GRID_W, c.GRID_H);
    this.gridVersion++;
    const sx = Math.floor(c.GRID_W / 2);
    const sy = c.GRID_H - 1;
    this.player = {
      x: sx, y: sy,
      drawing: false,
      trail: [],          // 結界線のマス番号
      startX: sx, startY: sy, // 線を引き始めた安全マス（被弾時の復帰位置）
      moveAcc: 0,
      lastDir: null,
      facing: 'up',
      invuln: 0,
      hp: c.PLAYER_HP,
      curseKind: null,    // 呪詛（陰陽師の呪詛弾）の状態異常: null | CURSE_KINDS のどれか（同時に 1 つだけ）
      curseTime: 0,       // その残り時間
      curseGuard: 0,      // 呪詛弾に当たった直後、次の弾に当たらない時間
      knock: null,        // 落ち武者の突進に巻き込まれている間 { enemy, from }（その間は操作できない）
      knockTrail: null,   // 巻き込まれて降ろされたときにできた線のマス（Set）。連携の断ち切りの対象外
    };
    this.enemies = [];
    const spawns = this.stage ? this.stage.enemies : [{ type: 'wisp', count: c.ENEMY_COUNT }];
    for (const { type, count } of spawns) {
      const Cls = ENEMY_TYPES[type];
      if (Cls && Cls.spawnGroup) Cls.spawnGroup(this, count); // 群れで出現する敵（魚妖）
      else for (let i = 0; i < count; i++) this.spawnRandomEnemy(type);
    }
    for (const e of this.enemies) e.initial = true; // ステージ開始時の配置（増援の「初期の敵の生存数」の判定用）
    // 増援イベント（src/reinforcementConfig.js）。発動の履歴はやり直し・ステージ切り替えのたびに作り直す。
    // 敵の配置を差し替えたステージ（開発者の個別確認・テスト）では、配置と組の増援は使わない
    const R = this.stage && this.stage.reinforcements;
    this.reinforcements = R && R.enemies === this.stage.enemies && R.events && R.events.length
      ? new Reinforcements(R, this.stage.id)
      : null;
    // 神霊戦（女神ステージ。src/deityBattle.js）。やり直すと登場前から
    this.deity = this.clearRule.type === 'pacifyDeity' ? new DeityBattle(this) : null;
    this.victory = null; // 神霊の鎮静の結果 { type: 'normal' | 'overwhelming' | 'dev', ... }
    // 虫怪の自然発生（src/bugSpawn.js）。やり直し・ステージ切り替えで時間と記録が戻る
    this.bugSpawn = new BugSpawner(this);
    // 身代わりのヒトガタ
    this.decoys = [];             // { id, x, y, state: 'placed' | 'active', timer }
    this.decoyUses = c.DECOY_MAX_USES;
    this.decoyNextId = 1;
    this.lureCache = new Map();   // ヒトガタごとの誘導経路（盤面が変わったら作り直す）
    // 護符（ステージ開始・やり直しで回数が戻る。解放状態は unlockedTools 側で維持）
    this.talismanUses = c.TALISMAN_USES;
    this.talisman = null;         // 発動中なら { elapsed }
    this.repelCooldown = new Map(); // 敵ごとの反発演出の間隔
    // 円陣（ステージ開始・やり直しで回数と移動速度が戻る）
    this.circleUses = c.CIRCLE_USES;
    this.circleUsedCount = 0;     // このステージで詠唱した回数（移動速度の倍率を決める）
    this.circle = null;           // 詠唱中なら { cx, cy, r }
    this.ratio = claimedRatio(this.grid);
    this.kills = 0;
    this.state = 'playing'; // 'playing' | 'clear' | 'gameover' | 'pacified'
    this.awaitingDeity = false; // 女神ステージで通常の敵を全滅させた（女神戦は未実装）
    this.time = 0;
    this.events.length = 0;
    this.emit({ type: 'reset' });
  }

  emit(ev) {
    this.events.push(ev);
  }

  /** 描画側が演出用に取り出す */
  drainEvents() {
    const ev = this.events;
    this.events = [];
    return ev;
  }

  // ------------------------------------------------------------------
  // 敵
  // ------------------------------------------------------------------
  spawnEnemy(type, x, y, { angle, speed, group } = {}) {
    const e = createEnemy(type, {
      x, y,
      angle: angle ?? this.rng() * Math.PI * 2,
      speed,
      group, // 群れ（魚妖）
      cfg: this.cfg,
      rng: this.rng,
    });
    this.enemies.push(e);
    return e;
  }

  spawnRandomEnemy(type) {
    const c = this.cfg;
    const m = c.ENEMY_SPAWN_MARGIN;
    let x = c.GRID_W / 2;
    let y = c.GRID_H / 2;
    for (let tries = 0; tries < 200; tries++) {
      const tx = m + this.rng() * (c.GRID_W - m * 2);
      const ty = m + this.rng() * (c.GRID_H - m * 2.6); // 開始位置（下端）から少し離す
      if (getCell(this.grid, Math.floor(tx), Math.floor(ty)) !== UNCLAIMED) continue;
      if (this.enemies.some((e) => Math.hypot(e.x - tx, e.y - ty) < 10)) continue;
      x = tx;
      y = ty;
      break;
    }
    return this.spawnEnemy(type, x, y);
  }

  get aliveEnemies() {
    return this.enemies.filter((e) => e.alive);
  }

  isBlockedForEnemy(x, y) {
    const v = getCell(this.grid, Math.floor(x), Math.floor(y));
    return v === -1 || v === CLAIMED;
  }

  // ------------------------------------------------------------------
  // 毎フレームの更新
  // ------------------------------------------------------------------
  /**
   * @param {number} dt 経過秒
   * @param {{dir: string|null, barrier: boolean}} input
   */
  update(dt, input) {
    if (this.state !== 'playing') return;
    this.time += dt;
    const p = this.player;
    p.invuln = Math.max(0, p.invuln - dt);
    if (p.curseTime > 0) {
      p.curseTime = Math.max(0, p.curseTime - dt);
      if (p.curseTime === 0) this.endCurse();
    }
    p.curseGuard = Math.max(0, p.curseGuard - dt);

    this.updateDecoys(dt);
    this.updateTalisman(dt);
    if (this.circle) this.growCircle(dt);

    // --- プレイヤー移動（1マスずつ。円陣の詠唱中は動けない） ---
    // 方向入力（キーボード・方向パッド共通）は、操作混乱のときここで反転して解釈する
    // 落ち武者の突進に巻き込まれている間（最長でも突進 1 回分）も動けない
    const dir = !this.circle && !p.knock && input && DIRS[input.dir] ? this.mapInputDir(input.dir) : null;
    if (dir) {
      p.facing = dir;
      if (dir !== p.lastDir) p.moveAcc = 1; // 押した瞬間に1マス動かして反応を良くする
      p.moveAcc += dt * (p.drawing ? this.cfg.PLAYER_SPEED_DRAW : this.cfg.PLAYER_SPEED_SAFE) * this.playerMoveMult;
      while (p.moveAcc >= 1) {
        p.moveAcc -= 1;
        if (!this.tryStep(dir, !!input.barrier)) {
          p.moveAcc = 0;
          break;
        }
        if (this.state !== 'playing') return;
      }
    } else {
      p.moveAcc = 0;
    }
    p.lastDir = dir;

    // --- 敵 ---
    for (const e of this.enemies) {
      // 口上の間などに AI を止める敵（会話システムが enemyPauseFilter を設定する。未設定ならすべて動く）
      if (e.alive && !(this.enemyPauseFilter && this.enemyPauseFilter(e))) e.update(dt, this);
    }
    // 巻き込んだ落ち武者が突進以外の理由で消えた・止まった（神霊の登場など）ときも、必ず降ろす
    if (p.knock && (!p.knock.enemy.alive || p.knock.enemy.state !== 'charge')) this.finishChargeKnock();

    if (this.reinforcements) this.reinforcements.update(dt, this); // 上限で待っている増援の出し直し
    if (this.deity) this.deity.update(dt, this); // 神霊戦: 最下級の敵の補充
    if (this.bugSpawn) this.bugSpawn.update(dt, this); // 虫怪の自然発生（INTERVAL 秒ごとに 1 回だけ判定）

    this.checkAreaAttacks();
    if (this.state !== 'playing') return;
    this.checkComboTrailCut(); // 被弾の判定の後（当たるはずの攻撃は先に当たる）
    this.checkCurses();
    if (this.state !== 'playing') return;
    if (this.circle) this.checkCircleDisruption();
    this.checkCollisions();
  }

  /**
   * 戦闘前の会話の間（src/dialogue/talk.js）の 1 ステップ。通常の update の代わりに呼ぶ。
   * CONFIG.TALK.AMBIENT_TYPES の怪異（浮遊霊・虫怪・魚妖・黒猫）だけが通常の移動（徘徊）を続ける。
   * それ以外はすべて止める: プレイヤー・結界線・法具・経過時間（time）・接触ダメージ・怪異の追跡と攻撃・
   * 攻撃・召喚・召集のタイマー・虫怪の自然発生と共食い・ガマガエルと魚妖の群れの捕食・群れの合流と分断・小鬼の分離。
   * 待機する怪異は初期位置のまま動かない（会話を読む時間で戦闘開始時の敵の数・能力は変わらない）
   */
  updateTalkAmbient(dt) {
    if (this.state !== 'playing') return;
    const types = (this.cfg.TALK && this.cfg.TALK.AMBIENT_TYPES) || [];
    const ticked = new Set(); // 1 ステップに 1 回だけ進めるもの（魚妖の群れの段階）
    for (const e of this.enemies) {
      if (e.alive && e.ambientStep && types.includes(e.type)) e.ambientStep(dt, this, ticked);
    }
  }

  /**
   * 指定方向へ1マス進む。進めたら true。
   * - 安全地帯の中は自由に移動できる
   * - 結界ボタンを押しながら未浄化マスへ進むと線を引き始める
   * - 線を引いている間は自分の線には入れない
   * - 線が安全地帯に届くと領域確保
   */
  tryStep(dir, barrier) {
    const p = this.player;
    const [dx, dy] = DIRS[dir];
    const nx = p.x + dx;
    const ny = p.y + dy;
    const cell = getCell(this.grid, nx, ny);
    if (cell === -1) return false;
    const i = ny * this.grid.w + nx;

    if (!p.drawing) {
      if (cell === CLAIMED) {
        p.x = nx; p.y = ny;
        return true;
      }
      if (cell === UNCLAIMED && barrier) {
        p.drawing = true;
        p.startX = p.x; p.startY = p.y;
        p.knockTrail = null; // 自分で引き始めた線（突進の巻き込みでできた線ではない）
        p.trail = [i];
        this.grid.cells[i] = TRAIL;
        this.gridVersion++;
        p.x = nx; p.y = ny;
        this.emit({ type: 'drawStart' });
        this.checkStuck();
        return true;
      }
      return false;
    }

    // 線を引いている最中
    if (cell === TRAIL) return false;
    if (cell === UNCLAIMED) {
      p.trail.push(i);
      this.grid.cells[i] = TRAIL;
      this.gridVersion++;
      p.x = nx; p.y = ny;
      this.checkStuck();
      return true;
    }
    // cell === CLAIMED : 安全地帯に到達
    p.x = nx; p.y = ny;
    this.finishTrail();
    return true;
  }

  /** 自分の線に囲まれて動けなくなったら、ダメージなしで線を取り消す */
  checkStuck() {
    const p = this.player;
    if (!p.drawing) return;
    for (const [dx, dy] of Object.values(DIRS)) {
      const v = getCell(this.grid, p.x + dx, p.y + dy);
      if (v === UNCLAIMED || v === CLAIMED) return;
    }
    this.cancelTrail();
    this.emit({ type: 'cancel' });
  }

  clearTrailCells() {
    const cells = this.grid.cells;
    for (let i = 0; i < cells.length; i++) if (cells[i] === TRAIL) cells[i] = UNCLAIMED;
    this.gridVersion++;
  }

  cancelTrail() {
    const p = this.player;
    this.clearTrailCells();
    p.drawing = false;
    p.trail = [];
    p.x = p.startX;
    p.y = p.startY;
    p.moveAcc = 0;
  }

  finishTrail() {
    const p = this.player;
    const trail = p.trail;
    p.drawing = false;
    p.trail = [];
    const res = completeTrail(this.grid, trail, { rule: this.cfg.FILL_RULE });
    if (!res.ok) {
      // 判定に失敗しても盤面は元に戻っている。線だけ消してゲームを続行する。
      this.clearTrailCells();
      this.emit({ type: 'fillError', error: res.error });
      if (typeof console !== 'undefined') console.warn('[territory] fill failed:', res.error);
      return res;
    }
    this.gridVersion++;
    this.emit({ type: 'fill', cells: res.filled, trail: trail.slice(), split: res.split });
    this.afterPurify();
    return res;
  }

  /**
   * 浄化の後処理（結界線・円陣で共通）: 浄化済みマスにいる敵の討伐、浄化率、クリア判定。
   * @param {(e:object)=>boolean} [canPurify] 敵ごとに浄化対象かを決める（円陣用）。省略時はすべて対象
   */
  afterPurify(canPurify) {
    // 浄化されたマスにいる敵は討伐。
    // ただし pacifyOnCapture の敵（将来の神霊など）は消滅させず、鎮静処理に回す。
    let deityPacified = false;
    const ratioBefore = this.ratio; // 討伐時の浄化率（増援の「浄化率 X% 前に撃破」の判定用）
    // 神霊戦: 結界を閉じた直後（浄化済みが確定した時点）に神霊が封印されたか
    const sealed = this.deity ? this.deity.sealedGoddess(this) : false;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (canPurify && !canPurify(e)) continue;
      // 特殊な敵（蛭）: 浄化されても新しい境界線へ移って生き残ることがある
      if (typeof e.survivesPurify === 'function' && e.survivesPurify(this)) continue;
      if (getCell(this.grid, Math.floor(e.x), Math.floor(e.y)) === CLAIMED) {
        e.alive = false; // 盤面からは退場（以後は動かず、当たり判定もない）
        e.deathRatio = ratioBefore;
        if (e.pacifyOnCapture) {
          e.pacified = true;
          if (e.isDeity) deityPacified = true;
          this.emit({ type: 'pacify', x: e.x, y: e.y, enemy: e, deity: !!e.isDeity });
        } else {
          this.kills++;
          this.emit({ type: 'kill', x: e.x, y: e.y, enemy: e });
        }
      }
    }

    this.ratio = claimedRatio(this.grid);
    if (deityPacified) {
      // 神霊の鎮静成功は通常のクリアより優先し、エンディングへ引き渡す
      this.enterPacified();
      return;
    }
    // 神霊戦: 80% なら鎮静（封印も同時なら圧勝）、届かずに封印されたら領域保全。円陣は神霊を浄化できないので圧勝にならない
    if (this.deity) {
      const g = this.deity.goddess;
      const canWinBySeal = !canPurify || !g || canPurify(g);
      if (this.deity.afterPurify(this, sealed, canWinBySeal)) return;
    }
    this.checkWin();
  }

  // ------------------------------------------------------------------
  // 円陣（長押し詠唱型の領域浄化）
  // ------------------------------------------------------------------
  /** 現在のプレイヤー移動速度の倍率（円陣の使用回数で決まる固定値。累積乗算しない） */
  get playerSpeedMult() {
    const m = this.cfg.CIRCLE_SPEED_MULTS;
    return m[Math.min(this.circleUsedCount, m.length - 1)];
  }

  /** 呪詛（陰陽師の呪詛弾）の鈍足による移動速度の倍率。鈍足でなければ 1 */
  get curseMult() {
    const ai = this.cfg.ONMYO_AI;
    return this.activeCurse === 'slow' && ai ? ai.CURSE_SLOW : 1;
  }

  /** いま有効な呪詛の状態異常（なければ null） */
  get activeCurse() {
    const p = this.player;
    return p.curseTime > 0 ? p.curseKind : null;
  }

  /** 封技中（法具を新たに発動できない） */
  get toolsSealed() {
    return this.activeCurse === 'seal';
  }

  /** 封技中なら発動を断る（使用回数は減らさない。発動中の法具はそのまま） */
  rejectSealed(tool) {
    if (!this.toolsSealed) return false;
    this.emit({ type: 'toolSealed', tool });
    return true;
  }

  /** 方向入力の解釈（操作混乱のとき反転する。入力イベントそのものは書き換えない） */
  mapInputDir(dir) {
    const flip = CURSE_FLIPS[this.activeCurse];
    return flip ? (flip[dir] || dir) : dir;
  }

  /** 実際の移動速度の倍率 = 円陣の倍率 × 呪詛の倍率（毎回計算し直す。累積しない） */
  get playerMoveMult() {
    return this.playerSpeedMult * this.curseMult;
  }

  /** 敵の分類（護符・円陣の設定のキー）: talismanClass → isDeity なら deity → type */
  enemyClassOf(e) {
    return e.talismanClass || (e.isDeity ? 'deity' : e.type);
  }

  circleRuleFor(e) {
    return this.cfg.CIRCLE_ENEMY_RULES[this.enemyClassOf(e)] || { purify: true, disrupt: false };
  }

  /**
   * 円陣の詠唱を始める（ボタン・キーを押した瞬間）。開始した時点で回数を1消費し、速度の倍率が下がる。
   * 安全地帯にいるとき（結界線を引いていないとき）だけ詠唱できる。
   * @returns {'casting'|'busy'|'noUses'|'invalidPlace'|'locked'|'notPlaying'}
   */
  startCircle() {
    if (this.state !== 'playing') return 'notPlaying';
    if (!this.isToolUnlocked('circle')) {
      this.emit({ type: 'circleReject', reason: 'locked' });
      return 'locked';
    }
    if (this.circle) return 'busy';
    if (this.rejectSealed('circle')) return 'sealed';
    if (this.circleUses <= 0) {
      this.emit({ type: 'circleReject', reason: 'noUses' });
      return 'noUses';
    }
    const p = this.player;
    if (p.drawing || getCell(this.grid, p.x, p.y) !== CLAIMED) {
      this.emit({ type: 'circleReject', reason: 'invalidPlace' });
      return 'invalidPlace';
    }
    this.circleUses--;
    this.circleUsedCount++;
    p.moveAcc = 0;
    this.circle = { cx: p.x + 0.5, cy: p.y + 0.5, r: this.cfg.CIRCLE_START_RADIUS };
    this.emit({ type: 'circleStart', x: this.circle.cx, y: this.circle.cy, r: this.circle.r });
    return 'casting';
  }

  get circleCasting() {
    return !!this.circle;
  }

  /** ボタン表示用: 'locked' | 'ready' | 'casting' | 'empty' */
  get circleStatus() {
    if (!this.isToolUnlocked('circle')) return 'locked';
    if (this.circle) return 'casting';
    return this.circleUses > 0 ? 'ready' : 'empty';
  }

  /** 押している間だけ拡大する（最大半径で止まり、離すまで維持） */
  growCircle(dt) {
    const c = this.circle;
    c.r = Math.min(this.cfg.CIRCLE_MAX_RADIUS, c.r + this.cfg.CIRCLE_GROW_SPEED * dt);
  }

  /** 敵が円陣の境界（円周）に触れているか */
  touchesCircleEdge(e, circle = this.circle) {
    if (!circle) return false;
    const d = Math.hypot(e.x - circle.cx, e.y - circle.cy);
    return Math.abs(d - circle.r) <= (e.hitRadius ?? e.radius ?? 1);
  }

  /**
   * 詠唱を妨害する敵（怨霊・神霊）が円周に触れていたら詠唱を失敗させる。
   * 将来の敵 AI からも使える（妨害能力は CIRCLE_ENEMY_RULES の disrupt で決まる）。
   * @returns {object|null} 妨害した敵
   */
  checkCircleDisruption() {
    if (!this.circle) return null;
    for (const e of this.enemies) {
      if (!e.alive || e.harmless || !this.circleRuleFor(e).disrupt) continue;
      if (this.touchesCircleEdge(e)) {
        this.failCircle(e);
        return e;
      }
    }
    return null;
  }

  /**
   * ボタン・キーを離した瞬間: 範囲を確定して浄化する。
   * 最小発動半径に届いていなければ不発（浄化なし。回数・速度の倍率はそのまま）。
   * @returns {'success'|'fizzle'|'failed'|'none'}
   */
  releaseCircle() {
    const c = this.circle;
    if (!c) return 'none';
    if (this.state !== 'playing') {
      this.circle = null;
      return 'none';
    }
    // 離した瞬間に境界へ触れていても失敗
    if (this.checkCircleDisruption()) return 'failed';
    this.circle = null;
    if (c.r < this.cfg.CIRCLE_MIN_RADIUS) {
      this.emit({ type: 'circleFizzle', x: c.cx, y: c.cy, r: c.r });
      return 'fizzle';
    }
    const res = this.purifyCircle(c);
    this.emit({ type: 'circleSuccess', x: c.cx, y: c.cy, r: c.r, filled: res.filled.length });
    this.afterPurify((e) => this.circleRuleFor(e).purify);
    return 'success';
  }

  /**
   * 円陣の詠唱を中断する（入力の強制解除: 画面の回転・pointercancel・フォーカス喪失・ページの非表示）。
   * 意図的に離したとき（releaseCircle）とは違い、浄化しない。使用回数と移動速度の倍率は詠唱開始時の消費のまま
   * （敵の薙ぎ払いで詠唱が途切れたときと同じ扱い。circleInterrupt イベント・「詠唱が途切れた」と表示）。
   * @param {string} [cause] 中断の理由（'rotate' | 'pointercancel' | 'blur' | 'hidden' など）
   * @returns {boolean} 詠唱中で、中断したら true
   */
  interruptCircle(cause = 'input') {
    const c = this.circle;
    if (!c) return false;
    this.circle = null;
    this.emit({ type: 'circleInterrupt', x: c.cx, y: c.cy, r: c.r, enemy: null, cause });
    return true;
  }

  /** 円内の未浄化マスを浄化する（結界線と同じ領域分割ルールを適用） */
  purifyCircle(c) {
    const { w, h, cells } = this.grid;
    const inner = [];
    const r2 = c.r * c.r;
    const x0 = Math.max(0, Math.floor(c.cx - c.r));
    const x1 = Math.min(w - 1, Math.ceil(c.cx + c.r));
    const y0 = Math.max(0, Math.floor(c.cy - c.r));
    const y1 = Math.min(h - 1, Math.ceil(c.cy + c.r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x;
        if (cells[i] !== UNCLAIMED) continue;
        if ((x + 0.5 - c.cx) ** 2 + (y + 0.5 - c.cy) ** 2 <= r2) inner.push(i);
      }
    }
    if (inner.length === 0) return { ok: true, filled: [], circle: [] };
    // completeTrail は「確定する線のマス」を浄化し、それで分割された領域に通常のルールを適用する。
    // 円内のマスを線として渡すことで、結界線と同じ判定（最大の領域を残し他を浄化）になる。
    const res = completeTrail(this.grid, inner, { rule: this.cfg.FILL_RULE });
    if (!res.ok) {
      this.emit({ type: 'fillError', error: res.error });
      return { ok: false, filled: [], circle: [] };
    }
    this.gridVersion++;
    this.emit({ type: 'fill', cells: [...inner, ...res.filled], trail: [], split: res.split, source: 'circle' });
    return { ok: true, filled: [...inner, ...res.filled], circle: inner };
  }

  /**
   * 詠唱失敗: 浄化せずに円陣を消し、プレイヤーを近くの未浄化領域へ引きずり出す。
   * 妨害した敵には攻撃開始を知らせる（将来の敵 AI が onCircleDisrupted / aggro を使う）。
   */
  failCircle(enemy) {
    const c = this.circle;
    this.circle = null;
    const drag = this.dragPlayerOut(enemy);
    enemy.aggro = { target: 'player', since: this.time };
    if (typeof enemy.onCircleDisrupted === 'function') enemy.onCircleDisrupted(this);
    this.emit({ type: 'circleFail', x: c.cx, y: c.cy, r: c.r, enemy, dragged: !!drag });
    if (drag) this.emit({ type: 'circleDrag', from: drag.from, to: drag.to });
  }

  /**
   * プレイヤーを近くの未浄化領域へ引きずり出す。
   * 安全地帯の縁から未浄化マスへ CIRCLE_DRAG_DEPTH マスまっすぐ入った位置へ移し、
   * そこまでを結界線（引いている途中の線）として扱う。
   * - 移動先は盤面内の未浄化マスだけ。壁・盤面外・浄化済みには置かない
   * - 妨害した敵から遠く、どの敵にも触れていない場所を選ぶ。直後に短い無敵時間を付ける
   * - 有効な移動先がなければ、その場に留まる（null を返す）
   */
  dragPlayerOut(enemy) {
    const g = this.grid;
    const { w, h, cells } = g;
    const c = this.cfg;
    const p = this.player;
    const depth = c.CIRCLE_DRAG_DEPTH;
    // 安全地帯の中を歩数で探す
    const dist = new Int32Array(w * h).fill(-1);
    const start = p.y * w + p.x;
    if (cells[start] !== CLAIMED) return null;
    const queue = [start];
    dist[start] = 0;
    let best = null;
    for (let qi = 0; qi < queue.length; qi++) {
      const i = queue[qi];
      const d = dist[i];
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of Object.values(DIRS)) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (cells[j] === CLAIMED) {
          if (dist[j] === -1 && d + 1 <= c.CIRCLE_DRAG_SEARCH) { dist[j] = d + 1; queue.push(j); }
          continue;
        }
        if (cells[j] !== UNCLAIMED) continue;
        // 縁 (x,y) から (dx,dy) の向きへ depth マス、すべて未浄化か
        const path = [];
        for (let k = 1; k <= depth; k++) {
          const px = x + dx * k, py = y + dy * k;
          if (px <= 0 || py <= 0 || px >= w - 1 || py >= h - 1) break;
          if (cells[py * w + px] !== UNCLAIMED) break;
          path.push(py * w + px);
        }
        if (path.length < depth) continue;
        const end = path[path.length - 1];
        const ex = end % w + 0.5, ey = Math.floor(end / w) + 0.5;
        if (this.enemies.some((e) => e.alive && this.pathTouchesEnemy(path, e, 1.5))) continue;
        const away = enemy ? Math.hypot(ex - enemy.x, ey - enemy.y) : 0;
        const score = away - d * 0.5;
        if (!best || score > best.score) best = { score, x, y, path, ex, ey };
      }
    }
    if (!best) return null;
    const from = { x: p.x + 0.5, y: p.y + 0.5 };
    for (const i of best.path) cells[i] = TRAIL;
    this.gridVersion++;
    p.drawing = true;
    p.startX = best.x;
    p.startY = best.y;
    p.trail = best.path.slice();
    const last = best.path[best.path.length - 1];
    p.x = last % w;
    p.y = (last - p.x) / w;
    p.moveAcc = 0;
    p.invuln = Math.max(p.invuln, c.CIRCLE_DRAG_INVULN);
    return { from, to: { x: p.x + 0.5, y: p.y + 0.5 } };
  }

  /** 線の候補（マス番号の列）が敵の当たり判定（+余裕）に触れるか */
  pathTouchesEnemy(path, e, margin = 0) {
    const r = (e.hitRadius ?? 1) + margin;
    const w = this.grid.w;
    for (const i of path) {
      const cx = i % w, cy = (i - cx) / w;
      const qx = Math.max(cx, Math.min(e.x, cx + 1));
      const qy = Math.max(cy, Math.min(e.y, cy + 1));
      if ((qx - e.x) ** 2 + (qy - e.y) ** 2 < r * r) return true;
    }
    return false;
  }

  /**
   * 浄化済み領域の破壊（落ち武者の突進・薙ぎ払い）の後処理。cells はすでに UNCLAIMED に戻したマス番号。
   * 盤面の版を進めて経路・領域のキャッシュを作り直させ、浄化率を計算し直す。
   * 浄化（領域の確保）ではないので、討伐・最大領域を残す判定・クリア判定は行わない（浄化率は下がるだけ）。
   * 念のため、プレイヤーが浄化済みでないマスに取り残されたら最も近い浄化済みマスへ戻す（ダメージはない）。
   * kind: 'charge'（突進）| 'sweep'（薙ぎ払い）。演出の見分け用
   */
  breakClaimed(cells, enemy = null, kind = 'charge') {
    if (!cells.length) return;
    this.gridVersion++;
    const before = this.ratio;
    this.ratio = claimedRatio(this.grid);
    this.ensurePlayerFooting();
    this.emit({ type: 'claimBreak', cells: cells.slice(), enemy, before, after: this.ratio, kind });
  }

  /** プレイヤーの足元（線を引いていないとき）と線の始点が浄化済みマスであることを保証する */
  ensurePlayerFooting() {
    const p = this.player;
    const ok = (x, y) => getCell(this.grid, x, y) === CLAIMED;
    // 突進に巻き込まれている間は未浄化マスにいてよい（降ろすときに finishChargeKnock が整える）
    if (!p.drawing && !p.knock && !ok(p.x, p.y)) {
      const c = this.nearestClaimed(p.x, p.y);
      if (c) {
        const from = { x: p.x, y: p.y };
        p.x = c.x; p.y = c.y; p.moveAcc = 0;
        this.emit({ type: 'playerShift', from, to: c });
      }
    }
    if (p.drawing && !ok(p.startX, p.startY)) {
      const c = this.nearestClaimed(p.startX, p.startY);
      if (c) { p.startX = c.x; p.startY = c.y; }
    }
  }

  /** (x, y) から最も近い浄化済みマス（上下左右の歩数で探す。外周は必ず浄化済みなので見つかる） */
  nearestClaimed(x, y) {
    const { w, h, cells } = this.grid;
    const seen = new Uint8Array(w * h);
    const q = [y * w + x];
    seen[q[0]] = 1;
    for (let k = 0; k < q.length; k++) {
      const i = q[k];
      if (cells[i] === CLAIMED) return { x: i % w, y: Math.floor(i / w) };
      const cx = i % w, cy = Math.floor(i / w);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (!seen[j]) { seen[j] = 1; q.push(j); }
      }
    }
    return null;
  }

  /**
   * 落ち武者の連携の薙ぎ払い（突進の直後）の間、その近く（SWEEP_COMBO_CUT_RANGE）に入った結界線を断ち切る。
   * ダメージはなく、無敵時間中でも断つ（線は取り消され、プレイヤーは始点へ戻る: 既存の cancelTrail）。
   * 突進で入り込んだ落ち武者の背後を、被弾後の無敵時間を使って閉じるハメへの対策（2026-11-22）。
   */
  checkComboTrailCut() {
    const p = this.player;
    if (!p.drawing || !p.trail.length) return;
    const w = this.grid.w;
    // 突進に巻き込まれて降ろされたときの線（finishChargeKnock が作ったマス）は断たない（巻き込みの仕様を保つ）。
    // そこから新しく引いたマスが範囲に入れば断つ
    const exempt = p.knockTrail;
    for (const e of this.enemies) {
      if (!e.alive || !e.comboCutActive) continue;
      const r = e.comboCutActive();
      if (!(r > 0)) continue;
      const near = p.trail.some((i) => !(exempt && exempt.has(i)) && Math.hypot((i % w) + 0.5 - e.x, Math.floor(i / w) + 0.5 - e.y) <= r);
      if (!near) continue;
      const cells = p.trail.slice();
      this.cancelTrail();
      this.emit({ type: 'trailCut', enemy: e, cells, x: p.x, y: p.y });
      return;
    }
  }

  // ------------------------------------------------------------------
  // 落ち武者の突進に巻き込まれる（2026-11-22）
  //   安全地帯で突進を受けたプレイヤーは、被弾（hurt）の後、突進の向きへ運ばれる。
  //   運ばれる先は突進で崩れた未浄化マスだけ（浄化済み・線・外周・盤面の外へは入らない）。
  //   突進が終わったら、崩れた跡に「線を引いている状態」で降ろす（既存の線引きと同じ規則に戻る）。
  // ------------------------------------------------------------------
  startChargeKnock(enemy) {
    const p = this.player;
    if (p.knock || p.drawing || this.circle) return; // 円陣の詠唱中は被弾だけ（押し出さない）
    p.knock = { enemy, from: { x: p.x, y: p.y } };
    p.moveAcc = 0;
    this.emit({ type: 'chargeKnock', enemy, x: p.x, y: p.y });
    this.carryChargeKnock(enemy);
  }

  /** 巻き込んだプレイヤーを、落ち武者の前（CHARGE_KNOCK_AHEAD）へ 1 マスずつ運ぶ。崩れた未浄化マスだけを通る */
  carryChargeKnock(enemy) {
    const p = this.player;
    const d = enemy.chargeDir;
    if (!d) return;
    const ahead = enemy.ai.CHARGE_KNOCK_AHEAD;
    const tx = enemy.x + d.x * ahead, ty = enemy.y + d.y * ahead;
    for (let k = 0; k < 8; k++) {
      const ex = tx - (p.x + 0.5), ey = ty - (p.y + 0.5);
      if (Math.abs(ex) < 0.5 && Math.abs(ey) < 0.5) break;
      const sx = Math.abs(ex) >= 0.5 ? Math.sign(ex) : 0;
      const sy = Math.abs(ey) >= 0.5 ? Math.sign(ey) : 0;
      const tries = Math.abs(ex) >= Math.abs(ey) ? [[sx, 0], [0, sy]] : [[0, sy], [sx, 0]];
      let moved = false;
      for (const [dx, dy] of tries) {
        if (!dx && !dy) continue;
        if (getCell(this.grid, p.x + dx, p.y + dy) !== UNCLAIMED) continue;
        p.x += dx; p.y += dy;
        moved = true;
        break;
      }
      if (!moved) break;
    }
  }

  /** (x, y) のマスにいるプレイヤーが、いずれかの敵の体に触れるか */
  playerTouchesEnemyAt(x, y) {
    const pr = this.cfg.PLAYER_RADIUS;
    for (const e of this.enemies) {
      if (!e.alive || e.harmless || e.noBodyContact) continue;
      const rr = e.hitRadius + pr;
      if ((e.x - x - 0.5) ** 2 + (e.y - y - 0.5) ** 2 < rr * rr) return true;
    }
    return false;
  }

  /**
   * 巻き込んだプレイヤーを降ろす。
   * - 浄化済みマスにいるなら（崩れなかった場合）、そのまま安全地帯にいる
   * - 敵の体に重なっていれば、近くの未浄化マス（運ばれた跡の中）で重ならないところへずらす
   * - 足元から未浄化マスをたどり、浄化済みマスに接する最も近いマスまでを結界線にして「線を引いている状態」にする
   * - 線にできなければ（ありえないはずだが）、最も近い浄化済みマスへ戻す（安全な代替）
   */
  finishChargeKnock() {
    const p = this.player;
    if (!p.knock) return;
    p.knock = null;
    p.moveAcc = 0;
    if (this.state !== 'playing') return;
    const g = this.grid;
    const { w, h, cells } = g;
    if (getCell(g, p.x, p.y) === CLAIMED) {
      this.emit({ type: 'chargeKnockEnd', x: p.x, y: p.y, drawing: false });
      return;
    }
    const fallback = () => {
      const c = this.nearestClaimed(p.x, p.y);
      if (c) {
        const from = { x: p.x, y: p.y };
        p.x = c.x; p.y = c.y;
        this.emit({ type: 'playerShift', from, to: c });
      }
      this.emit({ type: 'chargeKnockEnd', x: p.x, y: p.y, drawing: false });
    };
    if (cells[p.y * w + p.x] !== UNCLAIMED) { fallback(); return; }
    // 未浄化マスの中を幅優先でたどる（上下左右）
    const bfs = (sx, sy, visit, pass = null) => {
      const prev = new Int32Array(w * h).fill(-2);
      const s = sy * w + sx;
      prev[s] = -1;
      const q = [s];
      for (let k = 0; k < q.length; k++) {
        const i = q[k];
        if (visit(i, prev)) return;
        const cx = i % w, cy = Math.floor(i / w);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (prev[j] !== -2 || cells[j] !== UNCLAIMED) continue;
          if (pass && !pass(j)) continue;
          prev[j] = i;
          q.push(j);
        }
      }
    };
    // 敵と重なっていたら、近く（4 歩以内）の重ならない未浄化マスへ
    if (this.playerTouchesEnemyAt(p.x, p.y)) {
      bfs(p.x, p.y, (i, prev) => {
        let n = 0;
        for (let j = i; prev[j] !== -1; j = prev[j]) n++;
        if (n > 4) return true;
        const x = i % w, y = Math.floor(i / w);
        if (this.playerTouchesEnemyAt(x, y)) return false;
        p.x = x; p.y = y;
        return true;
      });
    }
    // 足元から、浄化済みマスに接する最も近い未浄化マスまでの道を線にする。
    // できれば敵の体に触れない道を選ぶ（降ろした直後に線へ触れられないように）。なければ最短の道
    const touchesBody = (j) => {
      const cx = j % w, cy = Math.floor(j / w);
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const qx = Math.max(cx, Math.min(e.x, cx + 1)), qy = Math.max(cy, Math.min(e.y, cy + 1));
        const r = e.hitRadius + 0.3;
        if ((qx - e.x) ** 2 + (qy - e.y) ** 2 < r * r) return true;
      }
      return false;
    };
    let found = null;
    let start = null;
    const seek = (pass) => bfs(p.x, p.y, (i, prev) => {
      const x = i % w, y = Math.floor(i / w);
      for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        if (getCell(g, x + dx, y + dy) === CLAIMED) {
          found = { i, prev };
          start = { x: x + dx, y: y + dy };
          return true;
        }
      }
      return false;
    }, pass);
    seek((j) => !touchesBody(j));
    if (!found) seek(null);
    if (!found) { fallback(); return; }
    const trail = [];
    for (let j = found.i; j !== -1; j = found.prev[j]) trail.push(j); // 始点側 → 足元
    p.drawing = true;
    p.startX = start.x; p.startY = start.y;
    p.trail = trail;
    p.knockTrail = new Set(trail); // 連携の断ち切り（checkComboTrailCut）の対象外
    for (const i of trail) cells[i] = TRAIL;
    this.gridVersion++;
    this.emit({ type: 'drawStart', knocked: true });
    this.emit({ type: 'chargeKnockEnd', x: p.x, y: p.y, drawing: true, trail: trail.length });
    this.checkStuck();
  }

  enterPacified() {
    this.state = 'pacified';
    this.emit({ type: 'deityPacified' });
  }

  /**
   * 開発者用: 女神（神霊）の鎮静成功を強制する（女神鎮静ボタン・Shift+P）。
   * 神霊戦の勝利（浄化率 80%）と同じイベント（pacify / deityPacified）を出す。結果の種類は 'dev'。
   * @returns {boolean} 受け付けたら true
   */
  pacifyDeity(source = 'dev') {
    if (this.state !== 'playing' || this.clearRule.type !== 'pacifyDeity') return false;
    this.victory = { type: 'dev', ratio: this.ratio, sealed: false, time: this.time };
    if (this.deity) { this.deity.phase = 'done'; this.deity.victory = this.victory; this.deity.resetPreserveStack(); }
    this.emit({ type: 'pacify', deity: true, source, victory: 'dev' });
    this.enterPacified();
    return true;
  }

  checkWin() {
    if (this.state !== 'playing') return;
    const rule = this.clearRule;
    const byRatio = this.ratio >= this.clearRatio;
    const allDown = this.aliveEnemies.length === 0;
    if (rule.type === 'pacifyDeity') {
      // 女神ステージは通常の敵全滅・浄化率ではクリアしない。
      // 登場前: 落ち武者・陰陽師の討伐か浄化率で神霊が登場する（src/deityBattle.js）。神霊戦中の勝利は afterPurify で判定
      if (this.deity) this.deity.checkAppear(this);
      else if ((byRatio || allDown) && !this.awaitingDeity) {
        this.awaitingDeity = true;
        this.emit({ type: 'awaitDeity' });
      }
      return;
    }
    // 浄化率のクリアが最優先（同時に増援の条件を満たしても、増援は出さずにクリア）
    if (byRatio) {
      this.state = 'clear';
      this.emit({ type: 'clear', byRatio: true });
      return;
    }
    // 増援の判定 → 出現・復活 → 生存数を数え直してから全滅クリアを判定する。
    // 未発動の増援が条件を満たしている間（出し直し待ちを含む）は、全滅クリアにしない
    const R = this.reinforcements;
    if (R) R.evaluate(this);
    const down = this.aliveEnemies.length === 0;
    if (rule.allEnemies !== false && down && !(R && (R.hasPending || R.triggerable(this)))) {
      this.state = 'clear';
      this.emit({ type: 'clear', byRatio: false });
    }
  }

  // ------------------------------------------------------------------
  // 身代わりのヒトガタ
  // ------------------------------------------------------------------
  /**
   * 道具ボタン1回分の操作。
   * - 未起動のヒトガタがあれば、それを起動する（使用回数は減らない）
   * - なければプレイヤーの現在位置（安全地帯のみ）に設置する（使用回数を1消費）
   * @returns {'placed'|'activated'|'busy'|'noUses'|'invalidPlace'|'notPlaying'|'locked'}
   */
  useDecoy() {
    if (this.state !== 'playing') return 'notPlaying';
    if (!this.isToolUnlocked('decoy')) {
      // 未解放（Stage 1 など）: 設置も起動もしない
      this.emit({ type: 'decoyFail', reason: 'locked' });
      return 'locked';
    }
    if (this.circle) return 'casting'; // 円陣の詠唱中は他の法具を使えない
    if (this.rejectSealed('decoy')) return 'sealed'; // 封技中は設置も起動もしない（回数は減らない）
    const pending = this.decoys.find((d) => d.state === 'placed');
    if (pending) {
      this.activateDecoy(pending);
      return 'activated';
    }
    if (this.decoys.length >= this.cfg.DECOY_MAX_PLACED) {
      this.emit({ type: 'decoyFail', reason: 'busy' });
      return 'busy';
    }
    if (this.decoyUses <= 0) {
      this.emit({ type: 'decoyFail', reason: 'noUses' });
      return 'noUses';
    }
    const p = this.player;
    if (p.drawing || getCell(this.grid, p.x, p.y) !== CLAIMED) {
      this.emit({ type: 'decoyFail', reason: 'invalidPlace', x: p.x + 0.5, y: p.y + 0.5 });
      return 'invalidPlace';
    }
    const d = { id: this.decoyNextId++, x: p.x + 0.5, y: p.y + 0.5, state: 'placed', timer: 0 };
    this.decoys.push(d);
    this.decoyUses--;
    this.emit({ type: 'decoyPlace', decoy: d });
    return 'placed';
  }

  activateDecoy(d) {
    d.state = 'active';
    d.timer = this.cfg.DECOY_DURATION;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const r = getDecoyResponse(e.decoyResponse);
      if (r.onActivate) r.onActivate(e, d, this);
    }
    this.emit({ type: 'decoyActivate', decoy: d });
  }

  updateDecoys(dt) {
    if (this.decoys.length === 0) return;
    for (const d of this.decoys) {
      if (d.state !== 'active') continue;
      d.timer -= dt;
      if (d.timer <= 0) {
        d.timer = 0;
        d.state = 'expired';
        for (const e of this.enemies) {
          if (!e.alive) continue;
          const r = getDecoyResponse(e.decoyResponse);
          if (r.onExpire) r.onExpire(e, d, this);
        }
        this.lureCache.delete(d.id);
        this.emit({ type: 'decoyExpire', decoy: d });
      }
    }
    this.decoys = this.decoys.filter((d) => d.state !== 'expired');
  }

  /** ボタン表示用の状態: 'locked' | 'ready' | 'placed' | 'active' | 'empty' */
  get decoyStatus() {
    if (!this.isToolUnlocked('decoy')) return 'locked';
    if (this.decoys.some((d) => d.state === 'placed')) return 'placed';
    const anyActive = this.decoys.some((d) => d.state === 'active');
    if (this.decoys.length >= this.cfg.DECOY_MAX_PLACED && anyActive) return 'active';
    if (this.decoyUses <= 0) return anyActive ? 'active' : 'empty';
    return 'ready';
  }

  // ------------------------------------------------------------------
  // 追跡する敵のための経路（式鬼・黒猫・ガマガエル）
  // ------------------------------------------------------------------
  /**
   * プレイヤーへ向かう経路の距離場（ヒトガタと同じ計算）。敵は浄化済みマスに入れないので、
   * 「プレイヤーに最も近い、たどり着ける未浄化マス」へ壁を回り込んで向かう。
   * 盤面が変わったらすぐ、プレイヤーが動いたら CHASE_FIELD_INTERVAL 秒ごとに作り直す（全敵で共有）。
   */
  /**
   * プレイヤーへの経路（盤面かプレイヤーのマスが変わったら、CHASE_FIELD_INTERVAL 秒おきに作り直す）。
   * @param {object} [owner] 専用の記録を持つ敵（落ち武者）。省略時は全員で共有する記録。
   *   共有の記録は「最初に問い合わせた敵」の時刻で作り直されるので、他の敵がいるだけで作り直しの時刻がずれる。
   *   落ち武者は専用の記録を使い、向き・狭い通路の判定（縮む条件）が他の怪異の有無に左右されないようにする（2026-11-24）
   */
  getPlayerField(owner = null) {
    const p = this.player;
    const cell = p.y * this.grid.w + p.x;
    const c = owner ? owner.ownChaseCache : this.chaseCache;
    if (c && c.version === this.gridVersion && c.reset === this.resetCount
      && (c.cell === cell || this.time - c.time < this.cfg.CHASE_FIELD_INTERVAL)) {
      return c.field;
    }
    const field = buildLureField(this.grid, p.x + 0.5, p.y + 0.5);
    const rec = { version: this.gridVersion, reset: this.resetCount, cell, time: this.time, field };
    if (owner) owner.ownChaseCache = rec;
    else this.chaseCache = rec;
    return field;
  }

  /**
   * 敵 e からプレイヤーへ向かう向き（単位ベクトル）。
   * @param {boolean} [own] e 専用の経路の記録を使う（落ち武者）
   * @returns {{dx:number, dy:number, arrived:boolean, target:number[]}|null}
   */
  chaseDirection(e, own = false) {
    return lureDirection(this.getPlayerField(own ? e : null), e.x, e.y, e.radius + 1.5);
  }

  /**
   * 蛭のための、境界線をたどったプレイヤーへの歩数（全蛭で共有）。
   * 目標はプレイヤーに最も近い境界マス。盤面かプレイヤーのマスが変わったら作り直す。
   * @returns {{target:number, dist:Int32Array}}
   */
  getLeechField() {
    const p = this.player;
    const pc = p.y * this.grid.w + p.x;
    const c = this.leechCache;
    if (c && c.version === this.gridVersion && c.reset === this.resetCount && c.pc === pc) return c;
    const target = nearestBoundaryCell(this.grid, p.x + 0.5, p.y + 0.5);
    this.leechCache = { version: this.gridVersion, reset: this.resetCount, pc, target, dist: boundaryDistances(this.grid, target) };
    return this.leechCache;
  }

  /** 敵からプレイヤーの中心までの距離 */
  distToPlayer(e) {
    return Math.hypot(this.player.x + 0.5 - e.x, this.player.y + 0.5 - e.y);
  }

  getLureField(d) {
    const cached = this.lureCache.get(d.id);
    if (cached && cached.version === this.gridVersion) return cached.field;
    const field = buildLureField(this.grid, d.x, d.y);
    this.lureCache.set(d.id, { version: this.gridVersion, field });
    return field;
  }

  /**
   * 敵がいまヒトガタに引き寄せられているなら、進むべき方向と強さを返す。
   * 起動中のヒトガタが複数ある場合は最も近いものを使う。
   * @returns {{dx:number, dy:number, strength:number, arrived:boolean, decoy:object}|null}
   */
  getLureFor(e) {
    let best = null;
    let bestD = Infinity;
    for (const d of this.decoys) {
      if (d.state !== 'active') continue;
      const dd = Math.hypot(d.x - e.x, d.y - e.y);
      if (dd > this.cfg.DECOY_RANGE || dd >= bestD) continue;
      best = d;
      bestD = dd;
    }
    if (!best) return null;
    const strength = getDecoyResponse(e.decoyResponse).strength(e, best, this);
    if (!(strength > 0)) return null;
    const dir = lureDirection(this.getLureField(best), e.x, e.y, e.radius + 1.5);
    if (!dir) return null;
    return { dx: dir.dx, dy: dir.dy, strength: Math.min(1, strength), arrived: dir.arrived, decoy: best };
  }

  // ------------------------------------------------------------------
  // 護符（プレイヤーに追従する円形の防御結界）
  // ------------------------------------------------------------------
  /**
   * 護符を発動する（1ステージ TALISMAN_USES 回）。
   * @returns {'activated'|'busy'|'noUses'|'locked'|'notPlaying'}
   */
  useTalisman() {
    if (this.state !== 'playing') return 'notPlaying';
    if (!this.isToolUnlocked('talisman')) {
      this.emit({ type: 'talismanFail', reason: 'locked' });
      return 'locked';
    }
    if (this.circle) return 'casting'; // 円陣の詠唱中は他の法具を使えない
    if (this.talisman) {
      this.emit({ type: 'talismanFail', reason: 'busy' });
      return 'busy';
    }
    if (this.rejectSealed('talisman')) return 'sealed';
    if (this.talismanUses <= 0) {
      this.emit({ type: 'talismanFail', reason: 'noUses' });
      return 'noUses';
    }
    this.talismanUses--;
    this.talisman = { elapsed: 0 };
    this.repelCooldown.clear();
    this.emit({ type: 'talismanActivate' });
    return 'activated';
  }

  updateTalisman(dt) {
    for (const [e, t] of this.repelCooldown) {
      if (t - dt <= 0) this.repelCooldown.delete(e);
      else this.repelCooldown.set(e, t - dt);
    }
    const t = this.talisman;
    if (!t) return;
    t.elapsed += dt;
    if (t.elapsed >= this.cfg.TALISMAN_DURATION - 1e-9) {
      // 燃え尽きて結界が消える（同じステージでは再使用不可）
      const c = this.talismanCenter;
      this.talisman = null;
      this.emit({ type: 'talismanExpire', x: c.x, y: c.y });
    }
  }

  /** 結界の中心（プレイヤーの中心に追従する） */
  get talismanCenter() {
    return { x: this.player.x + 0.5, y: this.player.y + 0.5 };
  }

  get talismanActive() {
    return !!this.talisman;
  }

  /** 残り時間（秒）。発動していなければ 0 */
  get talismanRemaining() {
    return this.talisman ? Math.max(0, this.cfg.TALISMAN_DURATION - this.talisman.elapsed) : 0;
  }

  /** ボタン表示用: 'locked' | 'ready' | 'active' | 'empty' */
  get talismanStatus() {
    if (!this.isToolUnlocked('talisman')) return 'locked';
    if (this.talisman) return 'active';
    return this.talismanUses > 0 ? 'ready' : 'empty';
  }

  isInTalisman(x, y) {
    if (!this.talisman) return false;
    const c = this.talismanCenter;
    const r = this.cfg.TALISMAN_RADIUS;
    return (x - c.x) ** 2 + (y - c.y) ** 2 <= r * r;
  }

  /** 護符の効果の分類（設定 TALISMAN_EFFECTS のキー） */
  talismanClassOf(e) {
    return this.enemyClassOf(e);
  }

  /**
   * いまこの敵に効いている護符の効果（なければ null）。
   * - 護符の発動中で、敵の中心が範囲内にあり、発動からの経過が効果の有効時間内のときだけ有効
   * - 有効時間は発動から数えるので、範囲を出入りしてもリセットされない
   * 将来の敵（式鬼・怨霊・神霊）の AI からも、これか enemySpeedMultiplier() を使う。
   */
  talismanEffectFor(e) {
    const t = this.talisman;
    if (!t || !e.alive) return null;
    const eff = this.cfg.TALISMAN_EFFECTS[this.talismanClassOf(e)];
    if (!eff || t.elapsed >= eff.duration) return null;
    if (!this.isInTalisman(e.x, e.y)) return null;
    return eff;
  }

  /**
   * 敵の移動速度に掛ける倍率（護符の減速）。毎回計算し直すので、重複・再侵入で累積しない。
   * 敵は「基本速度 × この倍率」で移動する。浮遊霊は常に 1。
   */
  enemySpeedMultiplier(e) {
    const eff = this.talismanEffectFor(e);
    return eff && eff.type === 'slow' ? eff.mult : 1;
  }

  /** プレイヤーへの接触ダメージを護符が防ぐか */
  talismanBlocksContact(e) {
    const eff = this.talismanEffectFor(e);
    return !!(eff && eff.type === 'noContactDamage');
  }

  /** 護符が接触を防いだ: 反発の演出を出し、敵の進路を外向きにする（速さは変えない） */
  repelFromTalisman(e) {
    const c = this.talismanCenter;
    let dx = e.x - c.x;
    let dy = e.y - c.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    if (typeof e.vx === 'number' && typeof e.vy === 'number' && e.vx * dx + e.vy * dy < 0) {
      const sp = Math.hypot(e.vx, e.vy);
      e.vx = dx * sp;
      e.vy = dy * sp;
    }
    if (typeof e.onRepelled === 'function') e.onRepelled(this); // 虫怪: 止まってから向きを変える
    if (!this.repelCooldown.has(e)) {
      this.repelCooldown.set(e, this.cfg.TALISMAN_REPEL_COOLDOWN);
      const r = this.cfg.PLAYER_RADIUS + e.hitRadius * 0.5;
      this.emit({ type: 'talismanRepel', x: c.x + dx * r, y: c.y + dy * r, enemy: e });
    }
  }

  // ------------------------------------------------------------------
  // 当たり判定
  // ------------------------------------------------------------------
  checkCollisions() {
    const p = this.player;
    if (!p.drawing || p.invuln > 0) return;
    const pr = this.cfg.PLAYER_RADIUS;
    const pcx = p.x + 0.5;
    const pcy = p.y + 0.5;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (e.harmless) continue; // 当たり判定のない状態（狭い通路を通る落ち武者）
      // 敵の攻撃（ガマガエルの舌など）。結界線を引いている最中だけ当たる（既存の被弾ルールと同じ）
      if (typeof e.attackHits === 'function') {
        const cause = e.attackHits(this, pcx, pcy, pr);
        if (cause) {
          this.hurt(cause);
          return;
        }
      }
      const rr = e.hitRadius + pr;
      // noBodyContact の敵（蛭）は、プレイヤーに触れてもダメージを与えない（結界線への接触だけ）
      if (!e.noBodyContact && (e.x - pcx) ** 2 + (e.y - pcy) ** 2 < rr * rr) {
        if (this.talismanBlocksContact(e)) {
          // 護符: 浮遊霊のプレイヤーへの接触ダメージだけを無効化する。
          // 従来の判定ではプレイヤーに触れた敵は「プレイヤーへの接触」として扱い、線の判定はしない。
          // その分類は変えずにダメージだけを防ぐ。プレイヤーから離れた線への接触は従来どおりダメージ。
          this.repelFromTalisman(e);
          continue;
        } else {
          this.hurt('player');
          return;
        }
      }
      if (this.enemyTouchesTrail(e)) {
        this.hurt('trail');
        return;
      }
    }
  }

  /**
   * 安全地帯にいても当たる例外の攻撃（落ち武者の薙ぎ払い）。結界線を引いていなくても調べる。
   * 敵は areaAttackHits(game, px, py, pr) を持つ。通常の敵との接触は今までどおり安全地帯では無害。
   */
  checkAreaAttacks() {
    const p = this.player;
    if (p.invuln > 0 || this.state !== 'playing') return;
    const pr = this.cfg.PLAYER_RADIUS;
    for (const e of this.enemies) {
      if (!e.alive || e.harmless || typeof e.areaAttackHits !== 'function') continue;
      const cause = e.areaAttackHits(this, p.x + 0.5, p.y + 0.5, pr);
      if (cause) {
        this.hurt(cause);
        // 円陣の詠唱中に当たったら詠唱は中断（浄化なし。使用回数・移動速度の倍率は詠唱開始時の消費のまま）
        if (this.circle) {
          const c = this.circle;
          this.circle = null;
          this.emit({ type: 'circleInterrupt', x: c.cx, y: c.cy, r: c.r, enemy: e, cause });
        }
        return;
      }
    }
  }

  /**
   * 呪詛弾（陰陽師）。浄化済み領域も貫通し、安全地帯にいるプレイヤーにも、弾が触れたときだけ当たる。
   * 敵は curseHits(game, px, py, pr) を持つ（当たった弾は消える）。
   */
  checkCurses() {
    const ai = this.cfg.ONMYO_AI;
    if (!ai) return;
    const p = this.player;
    const pr = this.cfg.PLAYER_RADIUS;
    for (const e of this.enemies) {
      if (!e.alive || typeof e.curseHits !== 'function') continue;
      if (ai.TALISMAN_BLOCKS_CURSE && this.talisman && typeof e.blockBullets === 'function') {
        const c = this.talismanCenter;
        if (e.blockBullets(c.x, c.y, this.cfg.TALISMAN_RADIUS)) this.emit({ type: 'curseBlocked', x: c.x, y: c.y });
      }
      if (p.curseGuard > 0) continue;                         // 同じ扇の弾が続けて当たらない
      if (!ai.CURSE_DURING_INVULN && p.invuln > 0) continue;  // 無敵時間中はすり抜ける（仮）
      if (e.curseHits(this, p.x + 0.5, p.y + 0.5, pr)) {
        this.applyCurse(e);
        if (this.state !== 'playing') return;
      }
    }
  }

  /**
   * 呪詛を受けた: 状態異常を 1 つ抽選して付ける。同時に有効なのは 1 つだけ
   * （別の種類なら古いものを解除して置き換え、同じ種類なら残り時間が戻るだけ）。
   * HP は設定 CURSE_DAMAGE が true のときだけ減る。
   * @param {string} [kind] 付ける種類（省略時は抽選。テスト・開発用に forceCurse でも固定できる）
   */
  applyCurse(enemy, kind = null) {
    const ai = this.cfg.ONMYO_AI;
    const p = this.player;
    const k = kind || this.forceCurse || rollCurseKind(this.curseRng || this.rng, ai);
    const prev = this.activeCurse;
    if (prev && prev !== k) this.emit({ type: 'curseEnd', kind: prev, replaced: true });
    p.curseKind = k;
    p.curseTime = curseDuration(k, ai);
    p.curseGuard = ai.CURSE_HIT_GUARD;
    this.emit({ type: 'curseHit', kind: k, refreshed: prev === k, x: p.x + 0.5, y: p.y + 0.5, enemy });
    if (ai.CURSE_DAMAGE) this.hurt('curse');
  }

  /** 呪詛の時間切れ: 状態異常を解除する（入力・速度・法具は毎回計算し直すので、ここで戻すものはない） */
  endCurse() {
    const p = this.player;
    const kind = p.curseKind;
    p.curseKind = null;
    p.curseTime = 0;
    this.emit({ type: 'curseEnd', kind });
  }

  enemyTouchesTrail(e) {
    const r = e.hitRadius;
    const x0 = Math.floor(e.x - r);
    const x1 = Math.floor(e.x + r);
    const y0 = Math.floor(e.y - r);
    const y1 = Math.floor(e.y + r);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        if (getCell(this.grid, cx, cy) !== TRAIL) continue;
        // マス（正方形）の中で敵の中心に最も近い点までの距離
        const qx = Math.max(cx, Math.min(e.x, cx + 1));
        const qy = Math.max(cy, Math.min(e.y, cy + 1));
        if ((qx - e.x) ** 2 + (qy - e.y) ** 2 < r * r) return true;
      }
    }
    return false;
  }

  hurt(cause) {
    const p = this.player;
    if (p.invuln > 0 || this.state !== 'playing') return;
    // 即死の攻撃（神霊の落とし穴）。無敵時間中は当たらない（上の判定。即死だけの特別な貫通・無効化は設けない）
    const lethal = cause === 'pitfall' && this.cfg.GODDESS_AI && this.cfg.GODDESS_AI.PIT_LETHAL;
    if (lethal) p.hp = 0;
    else p.hp--;
    // 線を引いている最中なら線を取り消して戻す。安全地帯で受けた攻撃（薙ぎ払い）はその場に留まる
    if (p.drawing) this.cancelTrail();
    p.invuln = this.cfg.INVULN_TIME;
    this.emit({ type: 'hurt', cause, hp: p.hp, lethal: !!lethal });
    if (p.hp <= 0) {
      p.hp = 0;
      this.state = 'gameover';
      this.emit({ type: 'gameover' });
    }
  }
}
