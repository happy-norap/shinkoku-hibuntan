// 開発者用: 落ち武者の怨霊の行動を個別に確認するための盤面づくり。
// DOM 非依存（テストからも同じ盤面を作れる）。Game を作り直した直後に呼ぶ。
import { CLAIMED, UNCLAIMED, claimedRatio } from './territory.js?v=0.10.0-beta';

export const OCHI_SCENARIOS = {
  chase: '追跡',
  slash: '振り下ろし',
  sweep: '薙ぎ払い',
  roar: '雄たけび・召集',
  squeeze: '狭い通路',
  charge: '突進（細い領域を突破）',
  chargeThick: '突進（厚い領域で停止）',
};

/** 盤面の (x0..x1, y0..y1) のマスを浄化済みにする（壁を作る） */
export function claimRect(game, x0, y0, x1, y1) {
  const { w, h, cells } = game.grid;
  for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) cells[y * w + x] = CLAIMED;
  }
  game.gridVersion++;
  game.ratio = claimedRatio(game.grid);
}

/** 盤面の (x0..x1, y0..y1) のマスを未浄化に戻す（外周は除く。確認用の地形づくり） */
export function openRect(game, x0, y0, x1, y1) {
  const { w, h, cells } = game.grid;
  for (let y = Math.max(1, y0); y <= Math.min(h - 2, y1); y++) {
    for (let x = Math.max(1, x0); x <= Math.min(w - 2, x1); x++) cells[y * w + x] = UNCLAIMED;
  }
  game.gridVersion++;
  game.ratio = claimedRatio(game.grid);
}

/** プレイヤーを (x, y)（浄化済みのマス）に立たせる */
function placePlayer(game, x, y) {
  const p = game.player;
  p.x = x; p.y = y;
  p.startX = x; p.startY = y;
}

export const GODDESS_SCENARIOS = {
  appear: '登場（敵の一掃・浄化率 30% へ）',
  thunder: '落雷（広範囲・安全地帯では当たらない）',
  pitfall: '落とし穴（安全地帯でも当たる・即死）',
  fog: '幽世狭霧',
  mist: '霧化移動（狭い領域から移る）',
  preserve: '領域保全（首を閉じて封印）',
  win: '通常勝利（首を閉じて 80%）',
  overwhelming: '圧勝（首を閉じて 80% + 封印）',
};

/**
 * 神霊戦（Stage 6）の確認用の盤面にする。game は女神ステージ（clear: pacifyDeity）であること。
 * preserve / win / overwhelming: 左に小部屋（20×20）、右に大部屋、間を首（幅 5）がつなぐ。
 *   プレイヤーは首の下に立つ。上へ線を引いて首を閉じると小部屋が浄化される。
 * @returns {object|null} 神霊
 */
export function setupGoddessScenario(game, kind) {
  if (!GODDESS_SCENARIOS[kind] || !game.deity) return null;
  const D = game.deity;
  const { w, h } = game.grid;
  let g;
  if (kind === 'appear') {
    // 下半分を浄化して浄化率を上げてから登場させる（30% まで戻る）
    claimRect(game, 0, Math.round(h * 0.45), w - 1, h - 1);
    D.appear(game, 'dev');
    g = D.goddess;
  } else if (kind === 'preserve' || kind === 'win' || kind === 'overwhelming') {
    claimRect(game, 0, 0, w - 1, h - 1);
    openRect(game, 10, 20, 29, 39);               // 小部屋（20×20 = 400 マス）
    openRect(game, 30, 28, 49, 32);               // 首（幅 5）
    if (kind === 'preserve') openRect(game, 50, 1, w - 2, 115); // 大部屋（浄化率 約 50%）
    else openRect(game, 50, 1, w - 2, 51);        // 大部屋（首を閉じると約 80.2%。閉じる前は約 76%）
    placePlayer(game, 40, 33);
    const inPocket = kind !== 'win';
    g = D.forceDeityPhase(game, inPocket ? 20 : 72, inPocket ? 30 : 30);
    g.holdPosition = true; // その場に留まる（確認用）
    g.attackTimer = Infinity;
    g.fogTimer = Infinity;
  } else if (kind === 'mist') {
    // 小部屋に神霊、離れた大部屋へ霧化して移る
    claimRect(game, 0, 0, w - 1, h - 1);
    openRect(game, 8, 8, 27, 27);
    openRect(game, 40, 40, w - 2, h - 20);
    placePlayer(game, 48, h - 10);
    g = D.forceDeityPhase(game, 17.5, 17.5);
    g.attackTimer = Infinity;
    g.fogTimer = Infinity;
  } else {
    g = D.forceDeityPhase(game, w / 2, h * 0.3);
    g.attackTimer = kind === 'fog' ? Infinity : 1.0;
    g.fogTimer = kind === 'fog' ? 0.5 : Infinity;
    if (kind === 'thunder' || kind === 'pitfall') g.forceAttack = kind;
  }
  game.chaseCache = null;
  game.emit({ type: 'devScenario', kind: `goddess:${kind}` });
  return g;
}

export const ONMYO_SCENARIOS = {
  move: '広い未浄化領域への移動',
  idle: '安全地点での待機',
  block: 'プレイヤーによる進路妨害',
  cat: '式神召喚（黒猫）',
  toad: '式神召喚（ガマガエル）',
  leech: '式神召喚（蛭・境界線上）',
  lower: '下級敵召喚',
  curse: '呪詛弾の扇状発射',
  pierce: '浄化済み領域を通過する呪詛弾',
  kill: '領域浄化による討伐',
};

/**
 * 陰陽師 1 体だけの確認用の盤面にする。確認したい行動以外の召喚・呪詛攻撃は止めておく。
 * @returns {object|null} 陰陽師
 */
export function setupOnmyoScenario(game, kind) {
  if (!ONMYO_SCENARIOS[kind]) return null;
  game.enemies = [];
  const { w, h } = game.grid;
  let x = w / 2, y = h * 0.4;
  let summon = Infinity, curse = Infinity, force = null;
  switch (kind) {
    case 'move':
      // 左上の細い通り（幅 11 マス）から、下の広い未浄化領域へ移る
      claimRect(game, 12, 1, w - 2, 60);
      x = 6.5; y = 20.5;
      break;
    case 'idle':
      x = w / 2; y = 50.5;
      break;
    case 'block': {
      // 上の小部屋 → 通路 → 下の広い領域。通路の真ん中の浄化済みの島にプレイヤーが立つ（進路上）
      claimRect(game, 1, 1, w - 2, 72);
      openRect(game, 30, 1, 66, 12);   // 小部屋
      openRect(game, 40, 13, 56, 72);  // 通路（幅 17）
      claimRect(game, 46, 44, 50, 48); // 島（左右に幅 6 の抜け道）
      placePlayer(game, 48, 46);
      x = 48.5; y = 6.5;
      summon = game.cfg.ONMYO_AI.SUMMON_FIRST_DELAY;
      break;
    }
    case 'cat': case 'toad': case 'leech': case 'lower':
      x = w / 2; y = 45.5;
      summon = 1.0;
      force = kind;
      break;
    case 'curse':
      x = w / 2; y = 60.5;
      curse = 1.0;
      break;
    case 'pierce':
      // 下側を浄化し、プレイヤーは浄化済みの中に立つ。呪詛弾は浄化済み領域を通って届く
      claimRect(game, 1, 70, w - 2, h - 2);
      placePlayer(game, 48, 96);
      x = w / 2; y = 45.5;
      curse = 1.0;
      break;
    case 'kill': {
      // 小部屋（上）と広い領域（下）を細い首（幅 5 マス）がつなぐ。プレイヤーは首の横に立つ。
      // 首を横切る線（46〜50 マス）を引くと小部屋が浄化され、陰陽師を討伐できる
      claimRect(game, 1, 1, w - 2, 56);
      openRect(game, 30, 28, 66, 49);  // 小部屋
      openRect(game, 46, 50, 50, 56);  // 首
      placePlayer(game, 45, 53);
      x = 48.5; y = 36.5;
      break;
    }
    default:
      break;
  }
  const e = game.spawnEnemy('onmyoji', x, y, { angle: Math.PI / 2 });
  e.summonTimer = summon;
  e.curseTimer = curse;
  e.forceSummon = force;
  game.chaseCache = null;
  game.emit({ type: 'devScenario', kind: `onmyo:${kind}` });
  return e;
}

/**
 * 落ち武者 1 体だけの確認用の盤面にする。
 * 確認したい行動以外の時間制の行動（雄たけび・薙ぎ払い）は止めておく。
 * @returns {object|null} 落ち武者
 */
export function setupOchiScenario(game, kind) {
  if (!OCHI_SCENARIOS[kind]) return null;
  game.enemies = [];
  const { w, h } = game.grid;
  const p = game.player;
  let x = w / 2, y = h * 0.3;
  let roar = Infinity, sweep = Infinity, charge = Infinity; // 確認したい行動以外は止めておく
  switch (kind) {
    case 'charge':
    case 'chargeThick': {
      // 下に浄化済みの足場（プレイヤーが待機する）、その上に横一列の浄化済みの帯（細い: 幅 5 / 厚い: 幅 16）。
      // 落ち武者は帯の上。待機しているプレイヤーへ突進し、細い帯は突破、厚い帯は表面を削って止まる
      const ground = h - 12;
      claimRect(game, 0, ground, w - 1, h - 1);
      const thick = kind === 'chargeThick' ? 16 : 5;
      const band1 = ground - (kind === 'chargeThick' ? 4 : 9), band0 = band1 - thick + 1;
      claimRect(game, 0, band0, w - 1, band1);
      openRect(game, 1, band1 + 1, w - 2, ground - 1);
      y = band0 - 8;
      p.x = Math.floor(x); p.y = ground;
      p.startX = p.x; p.startY = p.y;
      charge = 1.0;
      break;
    }
    case 'chase':
      break;
    case 'slash':
      // 開始位置の近くに置く（線を引いて近づくと振り下ろす）
      y = h - 22;
      break;
    case 'sweep': {
      // 下側を浄化して浄化率 40% 以上にし、境界の近くに置く。プレイヤーは安全地帯の中、範囲内に立つ
      const top = Math.round(h * 0.56);
      claimRect(game, 0, top, w - 1, h - 1);
      y = top - 6;
      p.x = Math.floor(x) + 4;
      p.y = top + 3;
      p.startX = p.x; p.startY = p.y;
      sweep = 1.5;
      break;
    }
    case 'roar':
      y = h * 0.4;
      roar = 1.0;
      break;
    case 'squeeze': {
      // 横向きの壁の真ん中に幅 3 マスのすき間。落ち武者は上、プレイヤーは下
      const wy = Math.round(h * 0.5);
      const gap0 = Math.floor(w / 2) - 1, gap1 = Math.floor(w / 2) + 1;
      claimRect(game, 0, wy, gap0 - 1, wy + 5);
      claimRect(game, gap1 + 1, wy, w - 1, wy + 5);
      y = wy - 16;
      x = w / 2 - 12;
      break;
    }
    default:
      break;
  }
  const e = game.spawnEnemy('ochimusha', x, y, { angle: Math.PI / 2 });
  e.roarTimer = roar;
  e.sweepTimer = sweep;
  e.chargeTimer = charge;
  if (kind === 'sweep') e.sweepUnlocked = game.ratio >= e.ai.SWEEP_UNLOCK_RATIO;
  game.chaseCache = null;
  game.emit({ type: 'devScenario', kind });
  return e;
}
