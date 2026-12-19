// エンディング「鎮まりし神」の設定。
// 文言・時間配分・救出された女性・差し替え用の画像はここで変更する。
//
// ※ 神霊の正体や怒りの原因は未決定のため、ここでは扱わない。
import { characterImages } from '../stageConfig.js?v=0.10.0-beta';
import { tr } from '../i18n.js?v=0.10.0-beta'; // 文言は content/<言語>/ui.json

export const ENDING_CONFIG = {
  TITLE: tr('ending.title'),
  SPEAKER: tr('name.goddess'), // 神霊の正式名称（2026-11-27。今は画面のセリフ無し）
  // エンディングの画面のセリフ（null = 出さない）。
  // 正式シナリオ（2026-11-27）の通常エンド・完勝エンドの会話（talkData.js の STAGE_TALKS.stage6）が鎮静の直後に流れるため、
  // 以前の仮のセリフ（気づき「……そうか…」・礼「人の子よ……礼を言う」）は重複するので出さない。演出（見つめる・見渡す・お辞儀）はそのまま
  LINES: {
    recognition: null, // シーン2: 自分が怒りに囚われていたことに気づく
    thanks: null,      // シーン3: 女性たちを見渡した後、主人公に向き直って
  },
  // シーン4: 画面中央に表示
  CENTER_TEXT: tr('ending.center'),

  // シーンの順序と時間配分（秒）。各シーン内の時刻はシーン開始からの経過秒。
  SCENES: [
    // シーン1: 最後の結界。神霊を覆う黒紫の霊障が崩れ、柔らかな光が現れる
    { id: 'lastBarrier', duration: 5.5 },
    // シーン2: 神霊の回復。穏やかな姿に戻り、主人公を見つめて気づく
    { id: 'recovery', duration: 9, transformEnd: 3, lineAt: 3.6 },
    // シーン3: 救出された女性たち。神霊が見渡し、主人公に向き直って礼を言い、頭を下げる
    {
      id: 'rescued', duration: 11,
      womenStart: 0.5, womenStagger: 0.7, womenFade: 1.2,
      lookBackAt: 4.2, lineAt: 4.8, bowAt: 7.4, bowDuration: 1.8,
    },
    // シーン4: 地鎮。最後の霊障が消え、穏やかな光が広がる
    { id: 'jichin', duration: 7, fogClearEnd: 2.5, textAt: 2.4, textFade: 1.6 },
  ],

  CHARS_PER_SEC: 11,   // セリフの表示速度（文字/秒）
  MIN_SKIP: 0.6,       // シーン開始からこの秒数が経つまでは、タップで先送りしない

  // 救出された神使の仮の描画（最大5人）。
  // 本編では救出記録（src/progress.js）から人数・顔ぶれが決まり、
  // 本編の登場位置 i 番目の神使に i 番目の仮パレットを使う。
  // 本番の画像は src/stageConfig.js の各神使の endingImage に設定する。
  // 救出記録を渡さずに EndingScene を作った場合（テスト等）は、この配列がそのまま使われる。
  RESCUED_WOMEN: [
    { image: null, kimono: ['#d9cdea', '#f7f2fb', '#c9b8e0'], sleeve: ['#efe6f6', '#b9a5d6'], obi: '#b8233a' },
    { image: null, kimono: ['#e8c9d3', '#fbeef2', '#d9aebd'], sleeve: ['#f6e2ea', '#d29bb0'], obi: '#3a4f9a' },
    { image: null, kimono: ['#cfe0d4', '#f1f8f2', '#b5ceba'], sleeve: ['#e4f0e6', '#9cc0a5'], obi: '#c58a2a' },
    { image: null, kimono: ['#e9dfc6', '#fbf6ea', '#d8c9a2'], sleeve: ['#f3ecd9', '#c9b37e'], obi: '#4a6b4a' },
    { image: null, kimono: ['#c9d6e6', '#eef3f9', '#aebfd6'], sleeve: ['#e0e9f3', '#94a9c6'], obi: '#8a3a6a' },
  ],

  // エンディングの背景画像（480x640 推奨）。未設定ならゲームの神社の絵（中央の女性なし）を使う。
  BACKGROUND_IMAGE: null,

  // 神霊の画像（未設定なら Canvas の仮描画）。
  // raging: 怒りに飲まれた姿（霊障状態 corrupted.webp）/ calm: 鎮静後の本来の姿（正常状態 normal.webp）。
  // どちらも足元を基準に中央へ描く（縦横比はそのまま。背景つきの一枚絵なので縁をぼかして置く）。
  DEITY: {
    ragingImage: characterImages('goddess').corrupted,
    calmImage: characterImages('goddess').normal,
    height: 240, // 画像を使う場合の表示の高さ（内部座標 px）
  },
};
