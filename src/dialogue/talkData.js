// 戦闘前・戦闘後の会話（アドベンチャー形式。2026-11-25）のデータ。ゲームのロジックには書かない。
// 戦闘中セリフ・口上（dialogueData.js の DIALOGUES）とは別の仕組み。
//
// ■ 会話の登録: STAGE_TALKS[ステージ ID] = { pre: [...], post: [...] }
//   pre  : 戦闘前の会話（ステージ開始時。神使・神霊は穢れた姿 corrupted_portrait.png）
//   post : 戦闘後の会話（クリア・鎮静の後。神使・神霊は正気に戻った姿 normal_portrait.png）
//   登録がない（または空の）フェーズは省略して、従来どおり進む。
//   ステージ ID は stageConfig の並び（stage1 = 蛾 … stage6 = 女神）。
//
// ■ セリフ（配列の 1 件）
//   speaker   : 話者 ID（TALK_CHARACTERS のキー）
//   name      : 表示名（省略時は TALK_CHARACTERS の name）
//   text      : セリフ（長い文は会話ウインドウの中で折り返す）
//   expression: 立ち絵の指定（任意。TALK_CHARACTERS[speaker].portraits のキー。省略時は pre = corrupted / post = normal）
//
// ■ 立ち絵の差し替え: 画像ファイルを同じ名前で置き換えるだけでよい（主人公は player/normal_portrait.png）。
//   表示位置・倍率は TALK_CHARACTERS の layout で調整する（画像自体は加工しない）。

import { CHARACTER_IMAGE_DIR } from '../stageConfig.js';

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
  DEFAULT_EXPRESSION: { pre: 'corrupted', post: 'normal' },
  // 会話ウインドウの配色（暫定）
  COLORS: { BG: '#292635', BORDER: '#77708a', NAME: '#d6b8ff', TEXT: '#f7f3ff' },
};

const portraitsOf = (id) => ({
  corrupted: `${CHARACTER_IMAGE_DIR}/${id}/corrupted_portrait.png`,
  normal: `${CHARACTER_IMAGE_DIR}/${id}/normal_portrait.png`,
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
  player: { name: '陰陽師', side: 'left', portraits: { normal: `${CHARACTER_IMAGE_DIR}/player/normal_portrait.png` }, color: '#3a3456', glyph: '陰', layout: { scale: 0.92, x: -0.02, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  moth: { name: '蛾の神使', side: 'right', portraits: portraitsOf('moth'), color: '#8a6aa8', glyph: '蛾', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  willow: { name: '柳の神使', side: 'right', portraits: portraitsOf('willow'), color: '#4a6a4a', glyph: '柳', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  rabbit: { name: '兎の神使', side: 'right', portraits: portraitsOf('rabbit'), color: '#8a7a9a', glyph: '兎', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  snake: { name: '蛇の神使', side: 'right', portraits: portraitsOf('snake'), color: '#8a3a4a', glyph: '蛇', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  turtle: { name: '亀の神使', side: 'right', portraits: portraitsOf('turtle'), color: '#5a6a5a', glyph: '亀', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  goddess: { name: '豊雲姫尊', side: 'right', portraits: portraitsOf('goddess'), color: '#8a2a3a', glyph: '神', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
};

/**
 * ステージごとの戦闘前・戦闘後の会話。正式シナリオ原稿 docs/会話案.txt（2026-11-27）をそのまま登録
 * （tests/scenario.test.js で原稿と一字一句一致することを確かめる。セリフを変えるときは原稿と両方を直す）。
 * stage1 蛾 / stage2 柳 / stage3 兎 / stage4 亀 / stage5 蛇 / stage6 神霊（MAIN_ORDER と同じ並び）
 */
export const STAGE_TALKS = {
  stage1: {
    pre: [
      { speaker: 'moth', text: "コレ、止まれ" },
      { speaker: 'moth', text: "なんで人間ごときがこんなところにおるんじゃ？" },
      { speaker: 'player', text: "勅命により参った" },
      { speaker: 'moth', text: "勅命とな？何をしに来たんじゃ？" },
      { speaker: 'player', text: "神域の穢れを祓うため" },
      { speaker: 'moth', text: "フンッ！何を今更…" },
      { speaker: 'moth', text: "もう遅い、もう遅いのじゃ…" },
      { speaker: 'player', text: "押し通らせて頂く…" },
    ],
    post: [
      { speaker: 'moth', text: "私は…何を…？" },
      { speaker: 'player', text: "…" },
      { speaker: 'moth', text: "私を救ってくれたのですね、ありがとうございます" },
      { speaker: 'player', text: "礼には及びませぬ" },
      { speaker: 'moth', text: "神域が少し力を取り戻したようです" },
      { speaker: 'moth', text: "あなたも本来の力を少し振るえるようになったのではないですか？" },
      { speaker: 'player', text: "では、先を急ぎますので…" },
      { speaker: 'moth', text: "どうか、あの方をお救い下さい" },
      { speaker: 'moth', text: "この穢れを封じようとお独りで戦っておられます" },
      { speaker: 'player', text: "承知した" },
    ],
  },
  stage2: {
    pre: [
      { speaker: 'willow', text: "かつて、この地がどのような場所であったか知っていますか？" },
      { speaker: 'player', text: "…" },
      { speaker: 'willow', text: "人は祈り、神は応えました" },
      { speaker: 'willow', text: "司祭たるお役目を持つあなたの主は酷いことをしましたね" },
      { speaker: 'player', text: "勅命により穢れを祓い参った" },
      { speaker: 'willow', text: "…そうですか" },
      { speaker: 'willow', text: "それがあなたのお役目という事ですね" },
      { speaker: 'willow', text: "ですが、あなたの主はお役目を果たせているのでしょうか？" },
      { speaker: 'player', text: "…" },
      { speaker: 'willow', text: "それでも進むのですか？" },
      { speaker: 'player', text: "進まねばならぬ" },
      { speaker: 'willow', text: "…ならば、お止めしましょう" },
    ],
    post: [
      { speaker: 'willow', text: "お助けいただき、ありがとうございます" },
      { speaker: 'willow', text: "悪い夢を見ていたようですわ…" },
      { speaker: 'player', text: "…" },
      { speaker: 'willow', text: "しかし、この穢れを祓うという事は" },
      { speaker: 'willow', text: "あなた達人間が災厄を引き受けるという事に他なりません" },
      { speaker: 'player', text: "承知している" },
      { speaker: 'willow', text: "そうですか、ならば多くは言いません" },
      { speaker: 'willow', text: "…少し、あなたの力が解放されたようですね" },
      { speaker: 'player', text: "では、先を急ぎますので…" },
    ],
  },
  stage3: {
    pre: [
      { speaker: 'rabbit', text: "あれれー？なんでこんなとこに人間がいるの？" },
      { speaker: 'player', text: "勅命により、この地の穢れを祓うために参った" },
      { speaker: 'rabbit', text: "あー、そういうことね" },
      { speaker: 'rabbit', text: "出来るかなー？" },
      { speaker: 'player', text: "無理だとしても避けるわけにはいかぬ故…" },
      { speaker: 'rabbit', text: "あーはいはい、がんばってね？" },
      { speaker: 'rabbit', text: "しかし君らの主、帝様だっけ？どえらいことをやらかしたね！" },
      { speaker: 'player', text: "承知している…" },
      { speaker: 'rabbit', text: "なら、僕らがどう思っているかも知っているよねー？" },
    ],
    post: [
      { speaker: 'rabbit', text: "あんた、強いねー？" },
      { speaker: 'player', text: "…" },
      { speaker: 'rabbit', text: "もしかして、僕らのうち誰かの血が混ざってるんじゃない？" },
      { speaker: 'player', text: "では、失礼する" },
      { speaker: 'rabbit', text: "ちょっと、待ちなよ" },
      { speaker: 'rabbit', text: "神域の力がだいぶもどってきたみたいだよ" },
      { speaker: 'rabbit', text: "ずいぶん力を振るいやすくなったんじゃない？" },
    ],
  },
  stage4: {
    pre: [
      { speaker: 'turtle', text: "貴方ですか、この地に差し向けられた陰陽師とやらは…" },
      { speaker: 'player', text: "…" },
      { speaker: 'turtle', text: "我が主様は慈悲深い方なのですよ…" },
      { speaker: 'turtle', text: "人の穢れを一身に背負ってしまわれた…" },
      { speaker: 'player', text: "…" },
      { speaker: 'turtle', text: "我ら神霊は人無しでは在ることは出来ない" },
      { speaker: 'turtle', text: "しかし、あまりに好き勝手をされるようであれば黙って見ているのも難しい" },
      { speaker: 'turtle', text: "帰りなさい、そして裁きを待ちなさい" },
      { speaker: 'player', text: "勅命故、それは出来ない" },
      { speaker: 'turtle', text: "ならば力尽くでお帰り願おう" },
      { speaker: 'player', text: "承知した" },
    ],
    post: [
      { speaker: 'turtle', text: "驚くべき凄まじい法力ですね" },
      { speaker: 'player', text: "…" },
      { speaker: 'turtle', text: "貴方を襲ったのは気の迷いではありません" },
      { speaker: 'turtle', text: "正気を取り戻して初めて分かりますが" },
      { speaker: 'turtle', text: "強烈な衝動が我らを突き動かしているのです" },
      { speaker: 'player', text: "…" },
      { speaker: 'turtle', text: "我らが主神はその渦中にいます" },
      { speaker: 'turtle', text: "どうか鎮めてくださいますよう…" },
      { speaker: 'player', text: "承知した" },
    ],
  },
  stage5: {
    pre: [
      { speaker: 'snake', text: "ほう…、随分と力を持った人の子だね" },
      { speaker: 'snake', text: "一応聞いてやる、このような場所へ何をしに来た？" },
      { speaker: 'player', text: "勅命により、穢れを祓いに来た" },
      { speaker: 'snake', text: "勅命、勅命…" },
      { speaker: 'snake', text: "そればかりだね" },
      { speaker: 'snake', text: "お前自身はどうしたいんだい？" },
      { speaker: 'player', text: "神域の穢れを祓う" },
      { speaker: 'snake', text: "それは帝の望みだろう？" },
      { speaker: 'snake', text: "己が聞いておるのはそなたの望みさ" },
      { speaker: 'player', text: "…" },
      { speaker: 'snake', text: "フフッ、答えられぬか" },
      { speaker: 'snake', text: "ならば少し遊んでやろうぞ" },
    ],
    post: [
      { speaker: 'snake', text: "あんた、どこの柱の眷属だい？" },
      { speaker: 'player', text: "…" },
      { speaker: 'snake', text: "まぁいいや、あいつの穢れを祓っておくれよ" },
      { speaker: 'snake', text: "その結果、人が滅びようとも知らないけどさ" },
      { speaker: 'player', text: "…" },
      { speaker: 'snake', text: "可愛くないねぇ、全部知ってるのかい" },
      { speaker: 'snake', text: "さぁ、早く奥へいっとくれ" },
      { speaker: 'snake', text: "酷く苦しんでるのが手に取るようにわかるんだ" },
      { speaker: 'snake', text: "あいつとは神になる前からの付き合いなんだよ" },
    ],
  },
  stage6: {
    pre: [
      { speaker: 'goddess', text: "よくぞここまで参ったな、人の子よ" },
      { speaker: 'player', text: "勅命により、穢れを祓わせて頂く" },
      { speaker: 'goddess', text: "フフッ、祓うとな？" },
      { speaker: 'player', text: "勅命故" },
      { speaker: 'goddess', text: "哀れな捨て駒よ、この穢れは尋常ではないぞ" },
      { speaker: 'goddess', text: "祓ったところで一時凌ぎじゃ、罪深き人間共の元へ還るだけじゃぞ" },
      { speaker: 'player', text: "承知している" },
      { speaker: 'goddess', text: "いと哀れなり、暗愚な王に仕えた己を呪え" },
      { speaker: 'player', text: "…承知している" },
    ],
    // 戦闘後（神霊の鎮静）は勝利の種類で分岐: game.victory.type（normal 通常勝利 / overwhelming 完勝。開発者の鎮静 dev は normal）
    'post:normal': [
      { speaker: 'goddess', text: "悍ましい悪夢の中にいたようじゃ…" },
      { speaker: 'goddess', text: "礼を言うぞ、人の子よ" },
    ],
    'post:overwhelming': [
      { speaker: 'goddess', text: "悍ましい悪夢の中にいたようじゃ…" },
      { speaker: 'goddess', text: "礼を言うぞ" },
      { speaker: 'goddess', text: "しかし、気の毒じゃがそなたの仕える帝は滅びねばならん" },
      { speaker: 'goddess', text: "穢れは祓えたとしても消えぬのじゃ" },
      { speaker: 'goddess', text: "心して、強く生きよ" },
      { speaker: 'goddess', text: "そして、お主の母によろしく伝えておいておくれ" },
    ],
  },
};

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
