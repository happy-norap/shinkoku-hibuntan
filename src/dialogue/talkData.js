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
//   text      : セリフ（長い文は会話ウインドウの中で折り返す）
//   expression: 立ち絵の指定（任意。TALK_CHARACTERS[speaker].portraits のキー。省略時は pre = corrupted / post = normal）
//
// ■ 立ち絵の差し替え: 同じ名前の WebP を置き換える（元の PNG を差し替えたときは WebP に変換し直す。README「画像の軽量化」）（主人公は player/normal_portrait.webp）。
//   表示位置・倍率は TALK_CHARACTERS の layout で調整する（画像自体は加工しない）。

import { CHARACTER_IMAGE_DIR } from '../stageConfig.js?v=0.9.2-beta';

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
    NOTE: '― 気配を辿っています ―',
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
  player: { name: '陰陽師', side: 'left', portraits: { normal: `${CHARACTER_IMAGE_DIR}/player/normal_portrait.webp` }, color: '#3a3456', glyph: '陰', layout: { scale: 0.92, x: -0.02, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  moth: { name: '蛾の神使', side: 'right', portraits: portraitsOf('moth'), color: '#8a6aa8', glyph: '蛾', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  willow: { name: '柳の神使', side: 'right', portraits: portraitsOf('willow'), color: '#4a6a4a', glyph: '柳', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  rabbit: { name: '兎の神使', side: 'right', portraits: portraitsOf('rabbit'), color: '#8a7a9a', glyph: '兎', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  snake: { name: '蛇の神使', side: 'right', portraits: portraitsOf('snake'), color: '#8a3a4a', glyph: '蛇', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  turtle: { name: '亀の神使', side: 'right', portraits: portraitsOf('turtle'), color: '#5a6a5a', glyph: '亀', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
  goddess: { name: '豊雲姫尊', side: 'right', portraits: portraitsOf('goddess'), color: '#8a2a3a', glyph: '神', layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1 } },
};

/**
 * ステージごとの戦闘前・戦闘後の会話。正式シナリオ原稿 docs/会話案.txt（2026-11-29 改行入りの採用原稿）をそのまま登録
 * （tests/scenario.test.js で原稿と一字一句・改行位置まで一致することを確かめる。セリフを変えるときは原稿と両方を直す）。
 * text の \n は原稿の鉤括弧の中の改行（同じ会話ウインドウの中で改行する。会話送りの回数は増えない）。
 * 表示は .talk-text の white-space: pre-wrap（手動の改行を残し、幅が足りなければ禁則処理つきで自動で折り返す）。
 * stage1 蛾 / stage2 柳 / stage3 兎 / stage4 亀 / stage5 蛇 / stage6 神霊（MAIN_ORDER と同じ並び）
 */
export const STAGE_TALKS = {
  stage1: {
    pre: [
      { speaker: 'moth', text: "コレ、止まれ" },
      { speaker: 'moth', text: "なんで人間ごときが\nこんなところにおるんじゃ？" },
      { speaker: 'player', text: "勅命により参った" },
      { speaker: 'moth', text: "勅命とな？\n何をしに来たんじゃ？" },
      { speaker: 'player', text: "神域の穢れを祓うため" },
      { speaker: 'moth', text: "フンッ！何を今更…" },
      { speaker: 'moth', text: "もう遅い、もう遅いのじゃ…" },
      { speaker: 'player', text: "押し通らせて頂く…" },
    ],
    post: [
      { speaker: 'moth', text: "私は…何を…？" },
      { speaker: 'player', text: "…" },
      { speaker: 'moth', text: "私を救ってくれたのですね、\nありがとうございます" },
      { speaker: 'player', text: "礼には及びませぬ" },
      { speaker: 'moth', text: "神域が少し力を\n取り戻したようです" },
      { speaker: 'moth', text: "あなたも本来の力を少し\n振るえるようになったのでは\nないですか？" },
      { speaker: 'player', text: "では、先を急ぎますので…" },
      { speaker: 'moth', text: "どうか、\nあの方をお救い下さい" },
      { speaker: 'moth', text: "この穢れを封じようと\nお独りで戦っておられます" },
      { speaker: 'player', text: "承知した" },
    ],
  },
  stage2: {
    pre: [
      { speaker: 'willow', text: "かつて、この地が\nどのような場所であったか\n知っていますか？" },
      { speaker: 'player', text: "…" },
      { speaker: 'willow', text: "人は祈り、神は応えました" },
      { speaker: 'willow', text: "司祭たるお役目を持つ\nあなたの主は\n酷いことをしましたね" },
      { speaker: 'player', text: "勅命により\n穢れを祓い参った" },
      { speaker: 'willow', text: "…そうですか" },
      { speaker: 'willow', text: "それがあなたの\nお役目という事ですね" },
      { speaker: 'willow', text: "ですが、あなたの主は\nお役目を果たせているのでしょうか？" },
      { speaker: 'player', text: "…" },
      { speaker: 'willow', text: "それでも進むのですか？" },
      { speaker: 'player', text: "進まねばならぬ" },
      { speaker: 'willow', text: "…ならば、お止めしましょう" },
    ],
    post: [
      { speaker: 'willow', text: "お助けいただき、\nありがとうございます" },
      { speaker: 'willow', text: "悪い夢を見ていたようですわ…" },
      { speaker: 'player', text: "…" },
      { speaker: 'willow', text: "しかし、\nこの穢れを祓うという事は" },
      { speaker: 'willow', text: "あなた達人間が\n災厄を引き受けるという事に\n他なりません" },
      { speaker: 'player', text: "承知している" },
      { speaker: 'willow', text: "そうですか、\nならば多くは言いません" },
      { speaker: 'willow', text: "…少し、あなたの力が\n解放されたようですね" },
      { speaker: 'player', text: "では、先を急ぎますので…" },
    ],
  },
  stage3: {
    pre: [
      { speaker: 'rabbit', text: "あれれー？\nなんでこんなとこに\n人間がいるの？" },
      { speaker: 'player', text: "勅命により、\nこの地の穢れを祓うために参った" },
      { speaker: 'rabbit', text: "あー、そういうことね" },
      { speaker: 'rabbit', text: "出来るかなー？" },
      { speaker: 'player', text: "無理だとしても\n避けるわけにはいかぬ故…" },
      { speaker: 'rabbit', text: "あーはいはい、\nがんばってね？" },
      { speaker: 'rabbit', text: "しかし君らの主、帝様だっけ？\nどえらいことをやらかしたね！" },
      { speaker: 'player', text: "承知している…" },
      { speaker: 'rabbit', text: "なら、僕らが\nどう思っているかも\n知っているよねー？" },
    ],
    post: [
      { speaker: 'rabbit', text: "あんた、強いねー？" },
      { speaker: 'player', text: "…" },
      { speaker: 'rabbit', text: "もしかして、\n僕らのうち誰かの血が\n混ざってるんじゃない？" },
      { speaker: 'player', text: "では、失礼する" },
      { speaker: 'rabbit', text: "ちょっと、待ちなよ" },
      { speaker: 'rabbit', text: "神域の力がだいぶ\n戻ってきたみたいだよ" },
      { speaker: 'rabbit', text: "ずいぶん力を振るいやすく\nなったんじゃない？" },
    ],
  },
  stage4: {
    pre: [
      { speaker: 'turtle', text: "貴方ですか、\nこの地に差し向けられた\n陰陽師とやらは…" },
      { speaker: 'player', text: "…" },
      { speaker: 'turtle', text: "我が主様は\n慈悲深い方なのですよ…" },
      { speaker: 'turtle', text: "人の穢れを\n一身に背負ってしまわれた…" },
      { speaker: 'player', text: "…" },
      { speaker: 'turtle', text: "我ら神霊は人無しでは\n在ることは出来ない" },
      { speaker: 'turtle', text: "しかし、あまりに\n好き勝手をされるようであれば\n黙って見ているのも難しい" },
      { speaker: 'turtle', text: "帰りなさい、\nそして裁きを待ちなさい" },
      { speaker: 'player', text: "勅命故、それは出来ない" },
      { speaker: 'turtle', text: "ならば力尽くで\nお帰り願おう" },
      { speaker: 'player', text: "承知した" },
    ],
    post: [
      { speaker: 'turtle', text: "驚くべき凄まじい法力ですね" },
      { speaker: 'player', text: "…" },
      { speaker: 'turtle', text: "貴方を襲ったのは\n気の迷いではありません" },
      { speaker: 'turtle', text: "正気を取り戻して\n初めて分かりますが" },
      { speaker: 'turtle', text: "強烈な衝動が\n我らを突き動かしているのです" },
      { speaker: 'player', text: "…" },
      { speaker: 'turtle', text: "我らが主神は\nその渦中にいます" },
      { speaker: 'turtle', text: "どうか鎮めてくださいますよう…" },
      { speaker: 'player', text: "承知した" },
    ],
  },
  stage5: {
    pre: [
      { speaker: 'snake', text: "ほう…、\n随分と力を持った人の子だね" },
      { speaker: 'snake', text: "一応聞いてやる、\nこのような場所へ何をしに来た？" },
      { speaker: 'player', text: "勅命により、\n穢れを祓いに来た" },
      { speaker: 'snake', text: "勅命、勅命…" },
      { speaker: 'snake', text: "そればかりだね" },
      { speaker: 'snake', text: "お前自身はどうしたいんだい？" },
      { speaker: 'player', text: "神域の穢れを祓う" },
      { speaker: 'snake', text: "それは帝の望みだろう？" },
      { speaker: 'snake', text: "己が聞いておるのは\nそなたの望みさ" },
      { speaker: 'player', text: "…" },
      { speaker: 'snake', text: "フフッ、答えられぬか" },
      { speaker: 'snake', text: "ならば少し遊んでやろうぞ" },
    ],
    post: [
      { speaker: 'snake', text: "あんた、\nどこの柱の眷属だい？" },
      { speaker: 'player', text: "…" },
      { speaker: 'snake', text: "まぁいいや、\nあいつの穢れを祓っておくれよ" },
      { speaker: 'snake', text: "その結果、\n人が滅びようとも\n知らないけどさ" },
      { speaker: 'player', text: "…" },
      { speaker: 'snake', text: "可愛くないねぇ、\n全部知ってるのかい" },
      { speaker: 'snake', text: "さぁ、早く奥へいっとくれ" },
      { speaker: 'snake', text: "酷く苦しんでるのが\n手に取るようにわかるんだ" },
      { speaker: 'snake', text: "あいつとは神になる前からの\n付き合いなんだよ" },
    ],
  },
  stage6: {
    pre: [
      { speaker: 'goddess', text: "よくぞここまで参ったな、\n人の子よ" },
      { speaker: 'player', text: "勅命により、\n穢れを祓わせて頂く" },
      { speaker: 'goddess', text: "フフッ、祓うとな？" },
      { speaker: 'player', text: "勅命故" },
      { speaker: 'goddess', text: "哀れな捨て駒よ、\nこの穢れは尋常ではないぞ" },
      { speaker: 'goddess', text: "祓ったところで一時凌ぎじゃ、\n罪深き人間共の元へ\n還るだけじゃぞ" },
      { speaker: 'player', text: "承知している" },
      { speaker: 'goddess', text: "いと哀れなり、\n暗愚な王に仕えた己を呪え" },
      { speaker: 'player', text: "…承知している" },
    ],
    // 戦闘後（神霊の鎮静）は勝利の種類で分岐: game.victory.type（normal 通常勝利 / overwhelming 完勝。開発者の鎮静 dev は normal）
    'post:normal': [
      { speaker: 'goddess', text: "悍ましい悪夢の中に\nいたようじゃ…" },
      { speaker: 'goddess', text: "礼を言うぞ、人の子よ" },
    ],
    'post:overwhelming': [
      { speaker: 'goddess', text: "悍ましい悪夢の中に\nいたようじゃ…" },
      { speaker: 'goddess', text: "礼を言うぞ" },
      { speaker: 'goddess', text: "しかし、気の毒じゃが\nそなたの仕える帝は\n滅びねばならん" },
      { speaker: 'goddess', text: "穢れは祓えたとしても\n消えぬのじゃ" },
      { speaker: 'goddess', text: "心して、強く生きよ" },
      { speaker: 'goddess', text: "そして、お主の母に\nよろしく伝えておいておくれ" },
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
