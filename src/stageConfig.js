// ステージ構成の設定データ。
// - 神使を追加するときは SHINSHI に1件足し、MAIN_ORDER に ID を入れる（コードの変更は不要）。
// - Stage 1〜5 の登場順は MAIN_ORDER の並び順（正式シナリオで 蛾→柳→兎→亀→蛇 に確定。2026-11-27）。
// - 女神の正体・怒りの原因は未決定のため、ここでは名前・モチーフ・画像だけを扱う。
// - キャラクター画像は assets/images/characters/<ID>/ に置く（ID は SHINSHI のキーと 'goddess'）。
//     corrupted.webp: 未浄化・霊障状態（ステージ中の背景・救出前の立ち絵・エンディングの怒りの姿）
//     normal.webp   : 浄化・救出後の正常状態（救出演出・救出後の立ち絵・エンディング）
//   画像が読み込めなければ、これまでの仮の表示に戻る。

import { tr } from './i18n.js?v=0.10.0-beta'; // 名称は content/<言語>/ui.json

/** 全ステージ共通の既定値（各ステージで上書きできる） */
export const STAGE_DEFAULTS = {
  // 敵の種類と数（type は src/enemies.js の ENEMY_TYPES の名前）
  enemies: [{ type: 'wisp', count: 3 }],
  // クリア条件
  //   purify      : 浄化率 ratio 以上、または敵全滅（allEnemies: true のとき）でクリア
  //   pacifyDeity : 女神（神霊）の鎮静成功でのみクリア。通常の敵全滅・浄化率ではクリアしない
  clear: { type: 'purify', ratio: 0.8, allEnemies: true },
  background: null,    // 背景画像のパス（480x640 推奨）。null なら仮の背景
  rescuedImage: null,  // 救出後の画像のパス。null なら仮の救出演出
  bgm: 'battle_01',    // 戦闘の曲（src/bgmConfig.js の曲名）。本編は MAIN_STAGE_BGM で決まる
  // 虫怪の自然発生（CONFIG.BUG_SPAWN の上書き）。null = CONFIG.BUG_SPAWN のまま（Stage 1〜6 は共通）。
  // 例: { INTERVAL: 6 } / { ENABLED: false } / { BASE_MAX: 12, CAP_ENABLED: true }
  bugSpawn: null,
};

/**
 * 法具の定義。key = 法具の識別子（解放記録に入る ID）。
 * implemented: 効果が実装済みか。
 */
export const TOOLS = {
  decoy:    { name: tr('tool.decoy'), short: tr('tool.decoy.short'), implemented: true },
  circle:   { name: tr('tool.circle'), short: tr('tool.circle.short'), implemented: true },
  talisman: { name: tr('tool.talisman'), short: tr('tool.talisman.short'), implemented: true },
};

/** キャラクター画像のパス（index.html からの相対パス） */
export const CHARACTER_IMAGE_DIR = 'assets/images/characters';
export function characterImages(id) {
  return {
    corrupted: `${CHARACTER_IMAGE_DIR}/${id}/corrupted.webp`,
    normal: `${CHARACTER_IMAGE_DIR}/${id}/normal.webp`,
  };
}

/** 神使のステージに使う画像: 背景 = 霊障状態、救出演出 = 正常状態 */
const shinshiStageImages = (id) => {
  const im = characterImages(id);
  return { background: im.corrupted, rescuedImage: im.normal };
};

/**
 * 神使の定義。key = 救出対象の識別子（救出記録に入る ID。画像のフォルダ名と同じ）。
 * reward: 救出した時点で解放される法具の ID（未定なら null）
 * stage: そのステージ固有の設定（STAGE_DEFAULTS を上書き）
 * endingImage: エンディングで表示する画像のパス（null なら仮の描画）
 */
export const SHINSHI = {
  moth:   { name: tr('name.moth'), motif: tr('motif.moth'), reward: 'decoy',    endingImage: characterImages('moth').normal,   stage: shinshiStageImages('moth') },
  willow: { name: tr('name.willow'), motif: tr('motif.willow'), reward: 'circle',   endingImage: characterImages('willow').normal, stage: shinshiStageImages('willow') },
  rabbit: { name: tr('name.rabbit'), motif: tr('motif.rabbit'), reward: 'talisman', endingImage: characterImages('rabbit').normal, stage: shinshiStageImages('rabbit') },
  snake:  { name: tr('name.snake'), motif: tr('motif.snake'), reward: null,       endingImage: characterImages('snake').normal,  stage: shinshiStageImages('snake') }, // 報酬未定
  turtle: { name: tr('name.turtle'), motif: tr('motif.turtle'), reward: null,       endingImage: characterImages('turtle').normal, stage: shinshiStageImages('turtle') }, // 報酬未定
};

/**
 * 本編 Stage 1〜5 の登場順。並べ替えるだけで順番が変わる。
 * 蛾→柳→兎 は確定（法具の解放順）。Stage 4 は亀、Stage 5 は蛇（正式シナリオ）。
 */
export const MAIN_ORDER = ['moth', 'willow', 'rabbit', 'turtle', 'snake']; // 正式シナリオ（2026-11-27）: Stage 4 亀・Stage 5 蛇

/**
 * 本編の戦闘の曲（ステージ番号の順。登場する神使の並べ替えでは変わらない）。
 * Stage 1〜3 = battle_01、Stage 4〜5 と Stage 6 の神霊の登場前 = battle_02。
 * 神霊戦の曲は FINAL_STAGE.bossBgm。会話・ゲームオーバー・エンディングの曲は main.js の desiredBgm
 */
export const MAIN_STAGE_BGM = ['battle_01', 'battle_01', 'battle_01', 'battle_02', 'battle_02', 'battle_02'];

/**
 * 本編の最終ステージ（女神）。女神の鎮静成功でのみ本編エンディングへ進む。
 * 登場前は落ち武者・陰陽師と戦い、両方の討伐か浄化率 50% の早い方で神霊が登場する（src/deityBattle.js・CONFIG.DEITY_BATTLE）。
 */
export const FINAL_STAGE = {
  name: tr('name.goddess'),   // 豊雲姫尊 = 神霊の正式名称（とよくもひめのみこと。2026-11-27）。敵の分類名は「神霊」のまま（ENEMY_NAMES）
  motif: tr('motif.goddess'),
  enemies: [{ type: 'ochimusha', count: 1 }, { type: 'onmyoji', count: 1 }], // 神霊の登場前の配置
  boss: { id: 'goddess', name: tr('name.goddess'), implemented: true },
  clear: { type: 'pacifyDeity' },
  background: characterImages('goddess').corrupted,       // 鎮静前の背景（霊障状態）
  pacifiedBackground: characterImages('goddess').normal,  // 鎮静（通常勝利・圧勝）後の背景（正常状態）
  bossBgm: 'goddess_battle', // 神霊戦の曲（登場の演出・口上の間は無音、終わってから）
};

/**
 * EXTRA ステージ（本編クリア後に追加する独立した区分）。
 * 現時点では候補のみで、ステージ・キャラクターは未制作（enabled: false）。
 * EXTRA を追加・有効化しても、本編の6ステージとエンディングの条件は変わらない。
 */
export const EXTRA_STAGES = [
  { id: 'extra_jellyfish', name: 'クラゲ（候補）', motif: 'クラゲ', rescue: null, enabled: false },
  { id: 'extra_crystal',   name: '水晶（候補）',   motif: '水晶',   rescue: null, enabled: false },
  { id: 'extra_spider',    name: '蜘蛛（候補）',   motif: '蜘蛛',   rescue: null, enabled: false },
];
