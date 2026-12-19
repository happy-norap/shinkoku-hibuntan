// 虫怪の自然発生と生息数の上限（CONFIG.BUG_SPAWN。2026-11-24）。DOM 非依存（テスト対象）。
//
// - 戦闘開始から INTERVAL 秒ごとに 1 回だけ判定する（毎フレームは探さない）。
//   時間はゲームの更新（固定間隔）で進めるので、フレームレート・一時停止・タブの非表示に左右されない。
//   判定を逃した分はためない（1 回の判定で出すのは最大 1 匹。まとめて出さない）。
// - 上限 = ceil(BASE_MAX × 未浄化率)。未浄化率 = 1 − 浄化率（game.ratio）。
//   生きている虫怪（初期配置・自然発生・出現演出中をすべて含む）が上限以上なら出さない。上限が下がっても消さない。
// - 出現位置: プレイヤーの現在位置から直線距離で最も遠い未浄化マスの中心から順に調べ、置ける最初の地点。
//   置ける = 体（ENEMY_RADIUS + 増援と同じ余白 0.5）が浄化済み・外周・結界線に重ならない（増援と同じ fitsAt）、
//            引いている途中の結界線から増援と同じ TRAIL_MIN_DIST 以上、他の敵・プレイヤーの体に重ならない。
//   どこにも置けなければ、その回は出さない。
// - 出した虫怪は既存の虫怪と同じ（createEnemy('bug')。共食い・ガマガエル・魚妖の捕食・浄化の対象）。
//   出現演出（EFFECT_TIME 秒）の間だけ動かず、当たり判定・捕食・共食いの対象にならない（Bug.spawnTime）。
// - 戦闘前の会話などで止めるときは game.bugSpawnHold = true（その間は時間が進まない）。
// - 乱数は専用（ゲーム共通の乱数の並びを変えない）。
import { getCell, UNCLAIMED } from './territory.js?v=0.10.0-beta';
import { REINFORCE_CONFIG } from './reinforcementConfig.js?v=0.10.0-beta';
import { fitsAt, createEnemy } from './enemies.js?v=0.10.0-beta';

function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** ステージの上書きを反映した設定（stage.bugSpawn が CONFIG.BUG_SPAWN を上書き）。設定がなければ無効 */
export function bugSpawnSettings(cfg, stage) {
  const base = cfg.BUG_SPAWN;
  if (!base) return { ENABLED: false };
  return { ...base, ...((stage && stage.bugSpawn) || {}) };
}

export class BugSpawner {
  /**
   * @param {object} game
   * @param {object} [settings] 省略時はステージ設定から作る。ステージのないゲーム（旧来の単体テスト用）では無効
   */
  constructor(game, settings) {
    this.s = settings || (game.stage ? bugSpawnSettings(game.cfg, game.stage) : { ENABLED: false });
    this.timer = 0;        // 前回の判定からの経過（秒）
    this.checks = 0;       // 判定の回数
    this.spawned = 0;      // 出した数
    this.skipCap = 0;      // 上限で出さなかった回数
    this.skipNoSpot = 0;   // 置ける場所がなく出さなかった回数
    this.log = [];         // 直近の判定（開発者表示・テスト用。最大 40 件）
    this.rng = rngFrom(((game.seed || 0) ^ 0x2c51b7) + (game.resetCount || 0) * 1299709);
  }

  get enabled() {
    return !!this.s.ENABLED;
  }

  /** 生きている虫怪の数（出現演出中も含む） */
  static count(game) {
    let n = 0;
    for (const e of game.enemies) if (e.alive && e.type === 'bug') n++;
    return n;
  }

  /** いまの上限（上限を使わない設定なら Infinity） */
  cap(game) {
    if (!this.s.CAP_ENABLED) return Infinity;
    const unclaimed = Math.max(0, Math.min(1, 1 - game.ratio));
    return Math.ceil(this.s.BASE_MAX * unclaimed - 1e-9);
  }

  update(dt, game) {
    if (!this.enabled || game.state !== 'playing' || game.bugSpawnHold) return;
    this.timer += dt;
    const iv = this.s.INTERVAL;
    if (this.timer + 1e-9 < iv) return;
    this.timer = 0; // 逃した分はためない
    this.check(game);
  }

  /** 1 回分の判定。出した虫怪を返す（出さなければ null） */
  check(game) {
    this.checks++;
    const count = BugSpawner.count(game);
    const cap = this.cap(game);
    const rec = { t: +game.time.toFixed(3), count, cap: cap === Infinity ? null : cap, result: '' };
    let bug = null;
    if (count >= cap) {
      this.skipCap++;
      rec.result = 'cap';
    } else {
      const spot = BugSpawner.findSpot(game);
      if (!spot) {
        this.skipNoSpot++;
        rec.result = 'noSpot';
      } else {
        bug = this.spawnAt(game, spot.x, spot.y);
        rec.result = 'spawn';
        rec.x = +spot.x.toFixed(1);
        rec.y = +spot.y.toFixed(1);
      }
    }
    this.log.push(rec);
    if (this.log.length > 40) this.log.shift();
    return bug;
  }

  spawnAt(game, x, y) {
    const e = createEnemy('bug', { x, y, angle: this.rng() * Math.PI * 2, cfg: game.cfg, rng: this.rng });
    e.natural = true;                 // 自然発生（区別は記録・描画用のみ。判定・上限では区別しない）
    e.spawnDur = Math.max(0, this.s.EFFECT_TIME || 0);
    e.spawnTime = e.spawnDur;
    game.enemies.push(e);
    this.spawned++;
    game.emit({ type: 'bugSpawn', x, y, enemy: e, dur: e.spawnDur });
    return e;
  }

  /** 置ける地点か（体が未浄化マスの中に収まり、結界線・他の敵・プレイヤーに重ならない） */
  static canPlace(game, x, y, trail) {
    const cfg = game.cfg;
    const r = cfg.ENEMY_RADIUS + 0.5;
    if (getCell(game.grid, Math.floor(x), Math.floor(y)) !== UNCLAIMED) return false;
    if (!fitsAt(game, x, y, r, true)) return false;
    const tm = REINFORCE_CONFIG.TRAIL_MIN_DIST;
    for (const t of trail) if ((t.x - x) ** 2 + (t.y - y) ** 2 < tm * tm) return false;
    const p = game.player;
    const pr = r + (cfg.PLAYER_RADIUS || 0.5);
    if ((p.x + 0.5 - x) ** 2 + (p.y + 0.5 - y) ** 2 < pr * pr) return false;
    for (const e of game.enemies) {
      if (!e.alive) continue;
      const er = r + Math.max(e.radius || 0, e.hitRadius || 0);
      if ((e.x - x) ** 2 + (e.y - y) ** 2 < er * er) return false;
    }
    return true;
  }

  /** プレイヤーから最も遠い、置ける地点 {x, y, d}（なければ null） */
  static findSpot(game) {
    const { w, h, cells } = game.grid;
    const p = game.player;
    const px = p.x + 0.5, py = p.y + 0.5;
    const idx = [];
    const dist = new Float64Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (cells[i] !== UNCLAIMED) continue;
        dist[i] = (x + 0.5 - px) ** 2 + (y + 0.5 - py) ** 2;
        idx.push(i);
      }
    }
    if (!idx.length) return null;
    idx.sort((a, b) => dist[b] - dist[a] || a - b);
    const trail = p.drawing && p.trail.length ? p.trail.map((i) => ({ x: (i % w) + 0.5, y: Math.floor(i / w) + 0.5 })) : [];
    for (const i of idx) {
      const x = (i % w) + 0.5, y = Math.floor(i / w) + 0.5;
      if (BugSpawner.canPlace(game, x, y, trail)) return { x, y, d: Math.sqrt(dist[i]) };
    }
    return null;
  }

  /** 開発者表示用 */
  state(game) {
    return {
      enabled: this.enabled,
      timer: +this.timer.toFixed(2),
      count: BugSpawner.count(game),
      cap: this.cap(game) === Infinity ? '∞' : this.cap(game),
      spawned: this.spawned,
      skipCap: this.skipCap,
      skipNoSpot: this.skipNoSpot,
    };
  }
}
