// タイトル画面の設定（2026-11-27）。文言・背景の見え方・背景の怪異の生態系（数・発生・補充・上限）はここで調整する。
// 文言は content/<言語>/ui.json から入る（src/i18n.js）。
// 数値は暫定値。通常の戦闘（CONFIG・stageConfig）には影響しない。

import { tr } from './i18n.js?v=0.10.0-beta';

export const TITLE_CONFIG = {
  // ---- 文言 ----
  GAME_TITLE: tr('game.title'),
  GAME_TITLE_KANA: tr('game.kana'),
  MENU: {
    START: tr('title.start'),
    CODEX: tr('title.codex'),
  },
  // 「敵を知り、己を知る」の画面（怪異之巻・法術之巻の入口。各巻の解説は src/codexData.js）
  CODEX: {
    TITLE: tr('codex.title'),
    ENEMIES: tr('codex.enemies'),
    ARTS: tr('codex.arts'),
    IBUN: tr('ibun.ui.title'), // 異聞之巻（Phase 3）: 文言は content/<言語>/ibun.json
    BACK_TITLE: tr('codex.backTitle'),
  },

  // ---- 背景の見え方 ----
  BG_OPACITY: 0.6,          // 戦闘フィールド（背景）の不透明度。タイトル・選択肢・♪ ボタンには掛けない
  BG_BASE: '#0c0614',       // 背景の下地（黒〜暗い紫）
  BG_SHADE: 'rgba(6, 2, 10, 0.55)', // タイトル文字の周りの暗いグラデーション（中心の色。外側へ透明に。null = なし）
  START_FADE: 0.8,          // 「勅命を受け出立する」で背景・文字が消えるまで（秒）。その後にステージタイトル・戦闘前の会話
  EFFECT_MAX: 240,          // 演出の粒子・輪・文字の上限（長時間の表示で増え続けない）

  // ---- 浄化領域（タイトル画面を開くたびに作る。虫食い状） ----
  FIELD: {
    CLAIM_RATIO: 0.25,      // 浄化済みの割合（内側のマスに対して。外周は別）
    BLOB_MIN_R: 4,          // 虫食いの穴 1 つの半径（マス）の下限
    BLOB_MAX_R: 10,         //   同・上限。形は角度ごとに半径を揺らした不規則な丸
    EDGE_BLOB_CHANCE: 0.4,  // 外周から食い込む穴の割合
    OPEN_CLEARANCE: 4,      // 魚妖の群れが通れる広さ（壁から this マス以上離れた場所）が 1 つにつながっていること
    MIN_POCKET: 60,         // これより小さい未浄化の取り残しは浄化済みにする（マス数）
    MAX_TRIES: 800,
  },

  // ---- 初期配置（プレイヤー・式鬼・黒猫・落ち武者・陰陽師・神霊は出さない） ----
  ENEMIES: {
    wisp: 8,
    toad: 2,                // 式神（ガマガエル）
    leech: 2,               // 式神（蛭）
    bug: 6,
    fishSchools: [6, 8],    // 魚妖の群れ（匹数）
  },

  // ---- 虫怪の発生（タイトル画面専用。プレイヤーから遠い地点を選ぶ通常の自然発生は使わない） ----
  BUG_SPAWN: {
    POINTS: 2,              // 発生地点の数（互いに離れた未浄化の広い場所）
    INTERVAL: 2,            // 各地点から 1 匹出す間隔（秒）。出せなかった分はためない
    SPEED_MULT: 1.3,        // 虫怪の移動速度の倍率（タイトル画面の虫怪だけ）
    MAX: 24,                // 虫怪の生存上限
    EFFECT_TIME: 0.5,       // 出現演出（既存の自然発生と同じ）
    SEARCH_RADIUS: 6,       // 発生地点に他の怪異が重なっているとき、周りを探す半径（マス）。なければその回は見送り
  },

  // ---- 補充（捕食で減ったとき。種類ごとの下限・上限・間隔） ----
  //   MIN を下回ったら INTERVAL 秒ごとに 1 体（魚妖は 1 群れ）を足す。MAX を超えては足さない。既存の怪異と重ならない場所だけ
  REFILL: {
    wisp: { MIN: 8, MAX: 8, INTERVAL: 6 },
    toad: { MIN: 2, MAX: 3, INTERVAL: 12 },
    leech: { MIN: 2, MAX: 3, INTERVAL: 12 },
    fish: { MIN: 10, MAX: 16, INTERVAL: 15, SCHOOL: 6 }, // 魚妖は群れで補充（SCHOOL 匹）
  },

  // ---- 見えない目標（ガマガエル・蛭はプレイヤーの方へ動く AI なので、浄化済みの場所を移る目標を代わりに置く） ----
  WANDER: {
    INTERVAL: 7,            // 目標を移す間隔（秒）
  },
  DEAD_KEEP: 3,             // 退場した怪異を一覧から片付けるまでの秒数（捕食演出の途中では消さない）
};
