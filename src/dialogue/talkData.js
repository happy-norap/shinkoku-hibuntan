// 戦闘前・戦闘後の会話（アドベンチャー形式。2026-11-25）のデータ。ゲームのロジックには書かない。
// 戦闘中セリフ・口上（dialogueData.js の DIALOGUES）とは別の仕組み。
//
// ■ 会話の登録: STAGE_TALKS[ステージ ID] = { pre: [...], post: [...] }
//   pre  : 戦闘前の会話（ステージ開始時。神使・神霊は穢れた姿 corrupted_portrait.webp）
//   post : 戦闘後の会話（クリア・鎮静の後。神使・神霊は正気に戻った姿 normal_portrait.webp）
//   登録がない（または空の）フェーズは省略して、従来どおり進む。
//   ステージ ID は stageConfig の並び（stage1 = 蛾 … stage6 = 女神）。
//
// ■ セリフ（配列の 1 件）
//   speaker   : 話者 ID（TALK_CHARACTERS のキー）
//   name      : 表示名（省略時は TALK_CHARACTERS の name）
//   text      : セリフ。tr('ステージ.場面.番号') で content/<言語>/talk.json から取り出す（長い文は会話ウインドウの中で折り返す）
//   expression: 立ち絵の指定（任意。TALK_CHARACTERS[speaker].portraits のキー。省略時は pre = corrupted / post = normal）
//
// ■ 立ち絵の差し替え: 同じ名前の WebP を置き換える（元の PNG を差し替えたときは WebP に変換し直す。README「画像の軽量化」）（主人公は player/normal_portrait.webp）。
//   表示位置・倍率は TALK_CHARACTERS の layout で調整する（画像自体は加工しない）。

import { CHARACTER_IMAGE_DIR } from '../stageConfig.js?v=0.10.0-beta';
import { tr } from '../i18n.js?v=0.10.0-beta'; // セリフ・名前の文章は content/<言語>/talk.json・ui.json

/** 会話画面の表示設定（暫定） */
export const TALK_CONFIG = {
  SPEAKER_ALPHA: 1.0,     // 話しているキャラクターの不透明度
  LISTENER_ALPHA: 0.4,    // 聞いているキャラクターの不透明度
  // 会話で一度も話さない側に、聞き手として立たせるキャラクター（神霊の通常エンド・完勝エンドの主人公）。セリフは足さない
  DEFAULT_CAST: { left: 'player' },
  SPEAKER_FADE: 0.2,      // 話者が切り替わるときのフェード（秒）
  OPEN_FADE: 0.4,         // 会話画面（立ち絵・会話ウインドウ）が現れるフェード（秒）
  // 戦闘前: ステージタイトル（canvas のバナー）が消え終わってから会話を出す。待つ間もゲームは会話中と同じ保持状態
  TITLE: {
    WAIT: true,      // false ならタイトルを待たずにすぐ出す（従来の動き）
    GAP: 0,          // タイトルが消え終わってから会話のフェードインを始めるまでの間（秒）
    WAIT_MAX: 4.0,   // タイトルの終了を待つ上限（秒）。タイトルが無い・終わりを検出できないときの保険
  },
  // 戦闘後: 背景（戦闘フィールド）の暗転。立ち絵の背後に半透明の黒を重ねる（立ち絵・光・会話ウインドウは暗くしない）。
  // 暗くなる速さは立ち絵のフェードインと同じ（浄化演出 B / 演出なしの戦闘後の会話は OPEN_FADE）。戦闘前の会話・戦闘中は暗くしない
  DIM: {
    ENABLED: true,
    ALPHA: 0.4,      // 黒の不透明度（背景が見えなくなるほど暗くしない）
    RELEASE: 0.4,    // 暗転の解除（秒）。戦闘後の会話の終了（会話が無ければ G で立ち絵が消えるとき）から救出・クリア演出へ
    COLOR: '#000',
  },
  // 戦闘後: 浄化演出（src/dialogue/purify.js）。秒は暫定。A〜G の順に進み、G で戦闘後の会話へつながる
  PURIFY: {
    ENABLED: true,
    LINGER: 0.8,     // A 撃破・鎮静の余韻（何も出さない）
    APPEAR: 0.6,     // B 穢れた姿の立ち絵がフィールド中央に現れる
    LIGHT: 1.2,      // C 体から白い光が広がり、画面全体を覆う
    WHITE: 0.3,      // D 真っ白のまま保つ（この間に立ち絵を正気に戻った姿へ切り替える）
    FADE: 1.5,       // E 光が消えて正気に戻った姿が見える
    AFTER: 0.6,      // F 正気に戻った姿の余韻
    TO_TALK: 0.4,    // G 立ち絵が右の位置へ移動し、主人公と会話ウインドウが現れる（会話が無ければ立ち絵が消える）
    LOAD_WAIT_MAX: 1.0, // 立ち絵の読み込みを待つ上限（秒。A と D を最大この分だけ延ばす。読み込めなければ仮表示で進む）
    CENTER_X: 0.5,   // 中央表示の立ち絵の中心（フィールドの幅に対する割合）
    CENTER_Y: 0.5,   // 中央表示の立ち絵の中心（フィールドの高さに対する割合。上から）
    GLOW: 1.2,       // 光に包まれたときの立ち絵の明るさの増分（brightness(1 + GLOW)）
    SOFT: 0.35,      // 光の縁のぼかし幅（光の半径に対する割合）
  },
  CLOSE_FADE: 0.3,        // 会話の終了時に会話ウインドウと立ち絵が消えるフェード（秒）。消え終わってから戦闘へ
  PORTRAIT_HEIGHT: 0.64,  // 立ち絵の高さ（戦闘フィールドの高さに対する割合。layout.scale で個別に拡大縮小）
  BASE_X: { left: 0.27, right: 0.73 }, // 立ち絵の基準の横位置（フィールドの幅に対する割合）
  BASELINE: 0.1,          // 立ち絵の下端の高さ（フィールドの下端から。会話ウインドウの背後に隠れる）
  // スマートフォン横画面（body.ui-landscape）の会話: 3:4 のフィールドの枠ではなく画面全体（セーフエリアの内側）に重ねる。
  // 割合は画面全体に対するもの。縦横比を保ち、左右にはみ出す・中央に寄りすぎるときは高さを縮めて収める（talkView.js）
  LANDSCAPE: {
    PORTRAIT_HEIGHT: 0.92,             // 立ち絵の高さ（画面の高さに対する割合。顔が会話ウインドウより上に来る）
    BASE_X: { left: 0.19, right: 0.81 }, // 立ち絵の基準の横位置（画面の幅に対する割合）
    BASELINE: 0,                       // 立ち絵の下端（画面の下端。下半身は会話ウインドウの背後）
    EDGE: 0.01,                        // 画面の左右の端との最小の間隔（画面の幅に対する割合）
    MAX_W: 0.4,                        // 立ち絵 1 枚の最大の幅（画面の幅に対する割合。超えるときは高さを縮める）
    PURIFY: { CENTER_X: 0.5, CENTER_Y: 0.5 }, // 浄化演出の立ち絵の中心（画面全体に対する割合）
  },
  // 画像の読み込み待ち（必要な立ち絵の読み込みとデコードが終わるまで、会話・浄化演出を始めない）。もう揃っていれば待たない
  LOAD: {
    TALK_MAX: 30,    // 会話の開始を待つ上限（秒）。超えたら、間に合わない立ち絵は仮表示（一文字）で始める
    PURIFY_MAX: 45,  // 浄化演出の開始を待つ上限（秒）。超えたら仮表示で始める（演出は省かない）
    NOTE_DELAY: 0.6, // これより長く待つときだけ「読み込み中」を出す（秒）
    NOTE: tr('talk.wait'),
  },
  DEFAULT_EXPRESSION: { pre: 'corrupted', post: 'normal' },
  // 会話ウインドウの配色（暫定）
  COLORS: { BG: '#292635', BORDER: '#77708a', NAME: '#d6b8ff', TEXT: '#f7f3ff' },
};

const portraitsOf = (id) => ({
  corrupted: `${CHARACTER_IMAGE_DIR}/${id}/corrupted_portrait.webp`,
  normal: `${CHARACTER_IMAGE_DIR}/${id}/normal_portrait.webp`,
});

/**
 * 会話に出るキャラクター。
 *   name     : 既定の表示名
 *   side     : 'left' | 'right'（画面のどちら側に立つか）
 *   portraits: { 立ち絵 ID: 画像パス }。読み込めなければ color と glyph の仮表示で会話を続ける
 *   layout   : 描画側の調整（画像は加工しない）
 *     scale  : 表示倍率（PORTRAIT_HEIGHT に掛ける）
 *     x, y   : 基準位置からのずれ（フィールドの幅・高さに対する割合。y は上が正）
 *     flip   : 左右反転
 *     anchorX: 画像の横の基準点（0 = 左端, 0.5 = 中央, 1 = 右端）を基準位置に合わせる
 *     anchorY: 画像の縦の基準点（1 = 下端）を BASELINE に合わせる
 */
export const TALK_CHARACTERS = {
  // 主人公: 正式なデザインは未確定。仮の立ち絵（シルエット）。表示名も暫定
  player: { name: tr('name.player'), side: 'left', portraits: { normal: `${CHARACTER_IMAGE_DIR}/player/normal_portrait.webp` }, color: '#3a3456', glyph: '陰', layout: { scale: 0.92, x: -0.02, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  moth: { name: tr('name.moth'), side: 'right', portraits: portraitsOf('moth'), color: '#8a6aa8', glyph: '蛾', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  willow: { name: tr('name.willow'), side: 'right', portraits: portraitsOf('willow'), color: '#4a6a4a', glyph: '柳', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  rabbit: { name: tr('name.rabbit'), side: 'right', portraits: portraitsOf('rabbit'), color: '#8a7a9a', glyph: '兎', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  snake: { name: tr('name.snake'), side: 'right', portraits: portraitsOf('snake'), color: '#8a3a4a', glyph: '蛇', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  turtle: { name: tr('name.turtle'), side: 'right', portraits: portraitsOf('turtle'), color: '#5a6a5a', glyph: '亀', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  goddess: { name: tr('name.goddess'), side: 'right', portraits: portraitsOf('goddess'), color: '#8a2a3a', glyph: '神', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
};

/**
 * ステージごとの戦闘前・戦闘後の会話。正式シナリオ原稿 docs/会話案.txt（2026-11-29 改行入りの採用原稿）をそのまま content/ja/talk.json に登録
 * （tests/scenario.test.js で原稿と一字一句・改行位置まで一致することを確かめる。セリフを変えるときは原稿と両方を直す）。
 * text の \n は原稿の鉤括弧の中の改行（同じ会話ウインドウの中で改行する。会話送りの回数は増えない）。
 * 表示は .talk-text の white-space: pre-wrap（手動の改行を残し、幅が足りなければ禁則処理つきで自動で折り返す）。
 * stage1 蛾 / stage2 柳 / stage3 兎 / stage4 亀 / stage5 蛇 / stage6 神霊（MAIN_ORDER と同じ並び）
 */
export const STAGE_TALKS = {
  stage1: {
    pre: [
      { speaker: 'moth', text: tr('stage1.pre.01') },
      { speaker: 'moth', text: tr('stage1.pre.02') },
      { speaker: 'player', text: tr('stage1.pre.03') },
      { speaker: 'moth', text: tr('stage1.pre.04') },
      { speaker: 'player', text: tr('stage1.pre.05') },
      { speaker: 'moth', text: tr('stage1.pre.06') },
      { speaker: 'moth', text: tr('stage1.pre.07') },
      { speaker: 'player', text: tr('stage1.pre.08') },
    ],
    post: [
      { speaker: 'moth', text: tr('stage1.post.01') },
      { speaker: 'player', text: tr('stage1.post.02') },
      { speaker: 'moth', text: tr('stage1.post.03') },
      { speaker: 'player', text: tr('stage1.post.04') },
      { speaker: 'moth', text: tr('stage1.post.05') },
      { speaker: 'moth', text: tr('stage1.post.06') },
      { speaker: 'player', text: tr('stage1.post.07') },
      { speaker: 'moth', text: tr('stage1.post.08') },
      { speaker: 'moth', text: tr('stage1.post.09') },
      { speaker: 'player', text: tr('stage1.post.10') },
    ],
  },
  stage2: {
    pre: [
      { speaker: 'willow', text: tr('stage2.pre.01') },
      { speaker: 'player', text: tr('stage2.pre.02') },
      { speaker: 'willow', text: tr('stage2.pre.03') },
      { speaker: 'willow', text: tr('stage2.pre.04') },
      { speaker: 'player', text: tr('stage2.pre.05') },
      { speaker: 'willow', text: tr('stage2.pre.06') },
      { speaker: 'willow', text: tr('stage2.pre.07') },
      { speaker: 'willow', text: tr('stage2.pre.08') },
      { speaker: 'player', text: tr('stage2.pre.09') },
      { speaker: 'willow', text: tr('stage2.pre.10') },
      { speaker: 'player', text: tr('stage2.pre.11') },
      { speaker: 'willow', text: tr('stage2.pre.12') },
    ],
    post: [
      { speaker: 'willow', text: tr('stage2.post.01') },
      { speaker: 'willow', text: tr('stage2.post.02') },
      { speaker: 'player', text: tr('stage2.post.03') },
      { speaker: 'willow', text: tr('stage2.post.04') },
      { speaker: 'willow', text: tr('stage2.post.05') },
      { speaker: 'player', text: tr('stage2.post.06') },
      { speaker: 'willow', text: tr('stage2.post.07') },
      { speaker: 'willow', text: tr('stage2.post.08') },
      { speaker: 'player', text: tr('stage2.post.09') },
    ],
  },
  stage3: {
    pre: [
      { speaker: 'rabbit', text: tr('stage3.pre.01') },
      { speaker: 'player', text: tr('stage3.pre.02') },
      { speaker: 'rabbit', text: tr('stage3.pre.03') },
      { speaker: 'rabbit', text: tr('stage3.pre.04') },
      { speaker: 'player', text: tr('stage3.pre.05') },
      { speaker: 'rabbit', text: tr('stage3.pre.06') },
      { speaker: 'rabbit', text: tr('stage3.pre.07') },
      { speaker: 'player', text: tr('stage3.pre.08') },
      { speaker: 'rabbit', text: tr('stage3.pre.09') },
    ],
    post: [
      { speaker: 'rabbit', text: tr('stage3.post.01') },
      { speaker: 'player', text: tr('stage3.post.02') },
      { speaker: 'rabbit', text: tr('stage3.post.03') },
      { speaker: 'player', text: tr('stage3.post.04') },
      { speaker: 'rabbit', text: tr('stage3.post.05') },
      { speaker: 'rabbit', text: tr('stage3.post.06') },
      { speaker: 'rabbit', text: tr('stage3.post.07') },
    ],
  },
  stage4: {
    pre: [
      { speaker: 'turtle', text: tr('stage4.pre.01') },
      { speaker: 'player', text: tr('stage4.pre.02') },
      { speaker: 'turtle', text: tr('stage4.pre.03') },
      { speaker: 'turtle', text: tr('stage4.pre.04') },
      { speaker: 'player', text: tr('stage4.pre.05') },
      { speaker: 'turtle', text: tr('stage4.pre.06') },
      { speaker: 'turtle', text: tr('stage4.pre.07') },
      { speaker: 'turtle', text: tr('stage4.pre.08') },
      { speaker: 'player', text: tr('stage4.pre.09') },
      { speaker: 'turtle', text: tr('stage4.pre.10') },
      { speaker: 'player', text: tr('stage4.pre.11') },
    ],
    post: [
      { speaker: 'turtle', text: tr('stage4.post.01') },
      { speaker: 'player', text: tr('stage4.post.02') },
      { speaker: 'turtle', text: tr('stage4.post.03') },
      { speaker: 'turtle', text: tr('stage4.post.04') },
      { speaker: 'turtle', text: tr('stage4.post.05') },
      { speaker: 'player', text: tr('stage4.post.06') },
      { speaker: 'turtle', text: tr('stage4.post.07') },
      { speaker: 'turtle', text: tr('stage4.post.08') },
      { speaker: 'player', text: tr('stage4.post.09') },
    ],
  },
  stage5: {
    pre: [
      { speaker: 'snake', text: tr('stage5.pre.01') },
      { speaker: 'snake', text: tr('stage5.pre.02') },
      { speaker: 'player', text: tr('stage5.pre.03') },
      { speaker: 'snake', text: tr('stage5.pre.04') },
      { speaker: 'snake', text: tr('stage5.pre.05') },
      { speaker: 'snake', text: tr('stage5.pre.06') },
      { speaker: 'player', text: tr('stage5.pre.07') },
      { speaker: 'snake', text: tr('stage5.pre.08') },
      { speaker: 'snake', text: tr('stage5.pre.09') },
      { speaker: 'player', text: tr('stage5.pre.10') },
      { speaker: 'snake', text: tr('stage5.pre.11') },
      { speaker: 'snake', text: tr('stage5.pre.12') },
    ],
    post: [
      { speaker: 'snake', text: tr('stage5.post.01') },
      { speaker: 'player', text: tr('stage5.post.02') },
      { speaker: 'snake', text: tr('stage5.post.03') },
      { speaker: 'snake', text: tr('stage5.post.04') },
      { speaker: 'player', text: tr('stage5.post.05') },
      { speaker: 'snake', text: tr('stage5.post.06') },
      { speaker: 'snake', text: tr('stage5.post.07') },
      { speaker: 'snake', text: tr('stage5.post.08') },
      { speaker: 'snake', text: tr('stage5.post.09') },
    ],
  },
  stage6: {
    pre: [
      { speaker: 'goddess', text: tr('stage6.pre.01') },
      { speaker: 'player', text: tr('stage6.pre.02') },
      { speaker: 'goddess', text: tr('stage6.pre.03') },
      { speaker: 'player', text: tr('stage6.pre.04') },
      { speaker: 'goddess', text: tr('stage6.pre.05') },
      { speaker: 'goddess', text: tr('stage6.pre.06') },
      { speaker: 'player', text: tr('stage6.pre.07') },
      { speaker: 'goddess', text: tr('stage6.pre.08') },
      { speaker: 'player', text: tr('stage6.pre.09') },
    ],
    // 戦闘後（神霊の鎮静）は勝利の種類で分岐: game.victory.type（normal 通常勝利 / overwhelming 完勝。開発者の鎮静 dev は normal）
    'post:normal': [
      { speaker: 'goddess', text: tr('stage6.post.normal.01') },
      { speaker: 'goddess', text: tr('stage6.post.normal.02') },
    ],
    'post:overwhelming': [
      { speaker: 'goddess', text: tr('stage6.post.overwhelming.01') },
      { speaker: 'goddess', text: tr('stage6.post.overwhelming.02') },
      { speaker: 'goddess', text: tr('stage6.post.overwhelming.03') },
      { speaker: 'goddess', text: tr('stage6.post.overwhelming.04') },
      { speaker: 'goddess', text: tr('stage6.post.overwhelming.05') },
      { speaker: 'goddess', text: tr('stage6.post.overwhelming.06') },
    ],
  },
};
// セリフの文章 ID（content/<言語>/talk.json の ID。tr の引数と同じ）。異聞之巻の用語リンク（content/ibun.json の links の 'talk:<ID>'）に使う
for (const [stage, talks] of Object.entries(STAGE_TALKS)) {
  for (const [phase, lines] of Object.entries(talks)) lines.forEach((l, i) => { l.key = `${stage}.${phase.replace(':', '.')}.${String(i + 1).padStart(2, '0')}`; });
}

/**
 * 戦闘後の会話の終わりに出す法具のアンロック（原稿の「〇〇のアンロックと解説」。セリフではない）。
 * 法具の解放そのもの（記録）は従来どおりクリアの時点（progress.completeStage）。ここは画面へつなぐための対応表
 */
export const TALK_TOOL_UNLOCKS = { stage1: 'decoy', stage2: 'circle', stage3: 'talisman' };

/**
 * ステージの会話（無い・空なら null）。
 * phase は 'pre' | 'post'。variant を渡すと 'post:variant' を優先する（神霊の通常勝利 / 完勝）
 */
export function stageTalk(stageId, phase, talks = STAGE_TALKS, variant = null) {
  const t = talks[stageId];
  if (!t) return null;
  const pick = (k) => (Array.isArray(t[k]) && t[k].length ? t[k] : null);
  if (variant) {
    const v = pick(`${phase}:${variant}`);
    if (v) return v;
  }
  const lines = pick(phase);
  if (lines) return lines;
  // 分岐しかない場合（stage6 の post）: 既定の分岐（normal）
  return phase === 'post' ? pick(`${phase}:normal`) : null;
}
