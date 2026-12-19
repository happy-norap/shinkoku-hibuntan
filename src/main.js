// エントリーポイント: ゲーム・ステージ進行・描画・入力・HUD・エンディング・BGM をつなぐ
import { Game, CURSE_NAMES, CURSE_KINDS } from './game.js?v=0.10.0-beta';
import { Renderer } from './renderer.js?v=0.10.0-beta';
import { Input } from './input.js?v=0.10.0-beta';
import { EndingScene } from './ending/scene.js?v=0.10.0-beta';
import { EndingRenderer } from './ending/renderer.js?v=0.10.0-beta';
import { ENDING_CONFIG } from './ending/config.js?v=0.10.0-beta';
import { BgmPlayer } from './bgm.js?v=0.10.0-beta';
import { BGM_TRACKS, BGM_SETTINGS } from './bgmConfig.js?v=0.10.0-beta';
import { desiredBgm } from './bgmScene.js?v=0.10.0-beta';
import { STAGES } from './stages.js?v=0.10.0-beta';
import { Progress, toEndingRescued } from './progress.js?v=0.10.0-beta';
import { ENEMY_TYPES, ENEMY_NAMES } from './enemies.js?v=0.10.0-beta';
import { OCHI_SCENARIOS, setupOchiScenario, ONMYO_SCENARIOS, setupOnmyoScenario, GODDESS_SCENARIOS, setupGoddessScenario } from './devScenarios.js?v=0.10.0-beta';
import { DialogueSystem } from './dialogue/dialogueSystem.js?v=0.10.0-beta';
import { DialogueView } from './dialogue/dialogueView.js?v=0.10.0-beta';
import { DIALOGUES } from './dialogue/dialogueData.js?v=0.10.0-beta';
import { TalkDirector, TalkScene } from './dialogue/talk.js?v=0.10.0-beta';
import { TalkView } from './dialogue/talkView.js?v=0.10.0-beta';
import { TALK_CHARACTERS, stageTalk } from './dialogue/talkData.js?v=0.10.0-beta';
import { simulateTrigger, REASON_LABELS } from './reinforcements.js?v=0.10.0-beta';
import { TitleScene, TITLE_STAGE, capRendererEffects } from './title.js?v=0.10.0-beta';
import { TITLE_CONFIG } from './titleConfig.js?v=0.10.0-beta';
import { ToolUnlockView, buildArtsList, buildGuide, buildToolPage, buildEnemyList, buildEnemyPage } from './codexView.js?v=0.10.0-beta';
import { TOOL_CODEX, applyCodexText, CODEX_LOAD } from './codexData.js?v=0.10.0-beta';
import { RELEASE, VERSION } from './buildInfo.js?v=0.10.0-beta';
import { tr, applyStaticText, I18N } from './i18n.js?v=0.10.0-beta';
import { LANG, LANG_CHOICES, saveLang, urlForLang } from './langs.js?v=0.10.0-beta';
import { preloadImages, demoteQueuedImages, imageQueueState, IMAGE_PRIORITY } from './images.js?v=0.10.0-beta';
import { decideLayoutMode, fitLandscapeField } from './layoutMode.js?v=0.10.0-beta';
import { PlayRecord, recordOptionsFor } from './record.js?v=0.10.0-beta';
import { IBUN_LOAD, applyIbun, TALK_IDS } from './ibunData.js?v=0.10.0-beta';
import {
  TERM_LINKS, TermView, setLinkedText, buildIbunList, buildTermPage, buildShinreiPage, buildHibunPage, zoomOpen, closeZoom, IBUN_VIEW_STATE,
} from './ibunView.js?v=0.10.0-beta';

const STEP = 1 / 60; // ゲーム更新は固定間隔
const RESCUE_OVERLAY_DELAY = 1.8; // 救出演出を見せてからクリア画面を出す（秒）

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const stageEl = $('stage');
const frame = $('frame');
const overlay = $('overlay');

// 表示言語: HTML に直接書いた文言を入れ替える（文章は content/<言語>/。言語は起動のときに決まる）
document.documentElement.lang = LANG;
document.title = tr('game.title');
applyStaticText(document);
// 文章データそのものを読めなかったときだけ出す案内（文章データが無いので、ここに直接書く）。ゲームは止めない
if (!I18N.ok) {
  const note = document.createElement('div');
  note.id = 'text-error';
  note.setAttribute('role', 'alert');
  note.textContent = '文章を読み込めませんでした。ページを再読み込みしてください。 / Could not load the text. Please reload the page.';
  document.body.appendChild(note);
}

const params = new URLSearchParams(location.search);
if (params.get('touch') === '1') document.body.classList.add('force-touch');
// 開発者用: ?dev=1 のときだけ確認用の操作（ステージ移動・女神鎮静・エンディング）を有効にする。
// 公開用ファイル一式（RELEASE = true）では URL から開発者モードに入れない
const DEV = !RELEASE && params.get('dev') === '1';

const progress = new Progress(STAGES);
const game = new Game({ stage: progress.stage, tools: progress.unlockedTools });
const renderer = new Renderer(canvas, game);
const endingRenderer = new EndingRenderer(canvas, renderer);
// BGM: 最初のユーザー操作まで鳴らさない（iOS Safari・Android Chrome の自動再生制限）。オン・オフは端末に保存
const loadBgmMuted = () => { try { return localStorage.getItem(BGM_SETTINGS.MUTE_STORAGE_KEY) === '1'; } catch (_) { return false; } };
const bgm = new BgmPlayer(BGM_TRACKS, {
  locked: true,
  muted: loadBgmMuted() || (DEV && params.get('bgm') === '0'),
  createContext: () => {
    const AC = window.AudioContext || window.webkitAudioContext;
    return AC ? new AC() : null;
  },
});
let bgmPreview = null; // 開発者の試聴中の曲（null = 場面の曲）
const input = new Input();
input.attachKeyboard(window);
input.attachDpad($('dpad'));
input.attachBarrierButton($('btn-barrier'));
input.attachTapButton($('btn-decoy'), 'decoy');
input.attachTapButton($('btn-talisman'), 'talisman');
input.attachCircleButton($('btn-circle'));

// ---- 会話・カットイン・イベント口上 ----
// ストーリー会話の間はゲームの更新を止める。戦闘中セリフ・口上ではゲームは止めない
// 立ち絵の状態: 救出済みの神使・鎮静した神霊は正常状態（normal）、それ以外は霊障状態（corrupted）
const portraitExpression = (pid) => {
  if (pid === 'goddess') return game.victory || mode === 'ending' ? 'normal' : 'corrupted';
  if (STAGES.shinshi[pid]) return progress.isRescued(pid) ? 'normal' : 'corrupted';
  return null;
};
const dialogue = new DialogueSystem({ dev: DEV, portraitExpression });
// 豊雲姫尊の口上の帯は、主人公に重なるときプレイエリアの下端に出す（主人公の位置は、プレイエリアに対する割合）
const dialogueView = new DialogueView(frame, dialogue, {
  playerAt: () => (mode === 'game' && game.player ? { x: (game.player.x + 0.5) / game.cfg.GRID_W, y: (game.player.y + 0.5) / game.cfg.GRID_H } : null),
});
game.enemyPauseFilter = (e) => dialogue.isEnemyPaused(e); // 口上の間だけ指定の敵の AI を止める
dialogueView.onAdvance = () => dialogue.advance();
dialogue.on('dialogue_started', (ev) => {
  // ストーリー会話が始まったら押しっぱなしの入力を離す（会話の後に勝手に動かない）
  if (ev.mode === 'story') input.releaseAll();
});

// ---- 戦闘前・戦闘後の会話（src/dialogue/talk.js。データは talkData.js の STAGE_TALKS） ----
// 戦闘前: ステージの配置が終わった後に始める。会話中は決まった怪異の移動だけが進み、他はすべて止まる。
// 戦闘後: クリア・鎮静の後に始める（ゲームは止まったまま）。終わったら救出演出・クリア画面・エンディングへ
const talk = new TalkDirector();
const talkView = new TalkView(frame, talk);
// ---- 攻略記録と異聞之巻の用語リンク（Phase 3。src/record.js・src/ibunData.js・src/ibunView.js） ----
// 攻略記録: 通常のプレイ = localStorage の shinkoku.record / 開発者モード・テスト = shinkoku.record.dev（通常の記録に混ざらない）。
// 異聞之巻の解放にだけ使う（クリア・エンディングの判定・ゲームの進行には使わない）
// 自動テスト（tests/ のページの中で開いたゲーム）も開発用の保存先にする（公開版では判定しない）
const UNDER_TEST = !RELEASE && (() => { try { return window.parent !== window && /\/tests\//.test(window.parent.location.pathname); } catch (_) { return false; } })();
const record = new PlayRecord(recordOptionsFor(params, { dev: DEV || UNDER_TEST }));
// 用語の解説の窓（会話・図鑑のリンクから。いまの画面の上に重ねる。開いている間はゲーム・会話の時間を止め、キーはこの窓だけが受け取る）
const termView = new TermView();
TERM_LINKS.record = record;
TERM_LINKS.open = (id, from) => termView.open(id, from);
// 会話のセリフ: content/ibun.json の links の 'talk:<文章 ID>' があれば用語リンクを付ける（表示する文字は同じ）
talkView.renderText = (target, v) => {
  // 攻略記録: 実際に表示されたセリフ（会話ウインドウが開いている間だけ。SKIP で飛ばしたセリフ・終わりのフェード中・開発者の確認は残さない）。
  // リンクの前に記録するので、そのセリフで解放される用語は、そのセリフから開ける
  if (v.key && v.state === 'open' && talk.mode && talk.mode !== 'preview') record.seeLine(v.key);
  setLinkedText(target, v.text, { key: v.key ? `talk:${v.key}` : null });
};
/** 攻略記録の会話の ID（stage1:pre / stage6:post:normal など。src/ibunData.js の TALK_IDS） */
function talkRecordId(stageId, phase, variant = null) {
  for (const id of [variant ? `${stageId}:${phase}:${variant}` : null, `${stageId}:${phase}`, `${stageId}:${phase}:normal`]) if (id && TALK_IDS.includes(id)) return id;
  return null;
}
// 開発者モード: ?talk=0 で戦闘前の会話を自動で出さない（「会話の確認…」から切り替え・再生できる）
let talkAuto = !(DEV && params.get('talk') === '0');
/** 会話の終わりの共通処理: 押しっぱなしの入力を離してから onEnd */
const afterTalk = (onEnd) => (reason) => {
  input.releaseAfterTalk();
  acc = 0;
  if (onEnd) onEnd(reason);
};
/**
 * 会話を始める。戦闘前はステージタイトル（renderer.banner）が消え終わるまで何も出さない
 * （待つ間もゲームは会話中と同じ保持状態: 決まった怪異の移動だけ・戦闘のタイマーは進まない）
 */
function startTalk(phase, { preview = false, onEnd = null, stageId = progress.stage.id } = {}) {
  input.releaseAll();
  const id = preview ? null : talkRecordId(stageId, phase);
  const started = talk.start(phase, stageId, {
    preview,
    wait: phase === 'pre' ? () => !renderer.banner : null,
    imageReady: (src) => talkView.imageReady(src),
    // 攻略記録: 最後まで進めた会話（SKIP・やり直しでの中断は残さない）
    onEnd: afterTalk((reason) => { if (id && reason === 'completed') record.finishTalk(id); if (onEnd) onEnd(reason); }),
  });
  // 攻略記録: 会話を始めた（記録だけ。解放条件には使わない。セリフは表示されたときに 1 つずつ残す）。開発者の確認（preview）は残さない
  if (started && id) record.viewTalk(id);
  return started;
}
/** 神霊の鎮静後の会話の分岐: 完勝（overwhelming）だけ専用の会話。通常勝利・開発者の鎮静は通常 */
const victoryTalkVariant = (victory) => (victory && victory.type === 'overwhelming' ? 'overwhelming' : 'normal');
/**
 * 法具のアンロック画面（「― 法 力 解 放 ―」）。戦闘後の会話の後・救出演出の前に呼ぶ。
 * 法具の解放（記録）はクリアの時点で 1 度だけ（progress.completeStage）。ここは表示だけで、閉じたら next（救出演出・クリア画面）。
 * 新しく解放した法具がないとき（再クリアなど）は出さずにすぐ next。解説は src/codexData.js（法術之巻と同じ）
 */
const toolUnlockLog = []; // テスト・開発用: アンロック画面へ渡した法具
const toolUnlock = new ToolUnlockView(frame);
function openToolUnlock(toolId, next) {
  if (!toolId || !TOOL_CODEX[toolId]) { next(); return; }
  toolUnlockLog.push({ tool: toolId, stage: progress.stage.id });
  input.releaseAll();
  toolUnlock.show(toolId, () => {
    input.releaseAll(); // 閉じる操作を次の画面・戦闘へ持ち越さない
    acc = 0;
    next();
  });
}
/** 開発者用: アンロック画面だけを表示する（解放状態・記録・進行は変えない。閉じても何も起きない） */
function previewToolUnlock(toolId) {
  if (!TOOL_CODEX[toolId]) return;
  input.releaseAll();
  toolUnlock.show(toolId, () => { input.releaseAll(); acc = 0; });
}
// アンロック画面の Enter / Space は画面を閉じるだけ（戦闘の操作・クリア画面の「次へ」へ伝えない）
window.addEventListener('keydown', (e) => {
  if (!toolUnlock.open) return;
  if (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') {
    if (!audioUnlocked) unlockAudio();
    if (!e.repeat) toolUnlock.key();
  } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'PageUp' || e.code === 'PageDown') {
    // 説明のスクロール（キーボード）
    const s = toolUnlock.scroll;
    const d = e.code === 'ArrowUp' ? -40 : e.code === 'ArrowDown' ? 40 : (e.code === 'PageUp' ? -1 : 1) * s.clientHeight * 0.8;
    s.scrollTop += d;
  } else if (e.code !== 'Tab') {
    e.stopImmediatePropagation(); // R（やり直し）などもこの画面では受け付けない
    return;
  }
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
/** ステージで浄化される神使・神霊（救出対象。最終ステージは女神） */
const purifyCharOf = (stage) => stage.rescue || (stage.boss && stage.boss.id) || null;
// 開発者モード: 浄化演出を省く（「戦闘前後の会話…」から切り替え）
let fxSkip = false;
/**
 * 戦闘後: 浄化演出 → 戦闘後の会話（どちらも無ければ false。呼び出し側がすぐ次の処理へ）。
 * talk: false で演出だけ（開発者の確認）
 */
function startPost({ preview = false, talk: withTalk = true, onEnd = null, stage = progress.stage, charId = purifyCharOf(stage), variant = null } = {}) {
  input.releaseAll();
  // 攻略記録の会話の ID（会話が無いステージ・演出だけ・開発者の確認は null）
  const id = !preview && withTalk && stageTalk(stage.id, 'post', undefined, variant) ? talkRecordId(stage.id, 'post', variant) : null;
  const started = talk.startPost(stage.id, {
    charId,
    preview,
    variant,
    talk: withTalk,
    skipFx: DEV && fxSkip,
    imageReady: (src) => talkView.imageReady(src),
    // 攻略記録: 最後まで進めた会話（SKIP は残さない）
    onEnd: afterTalk((reason) => { if (id && reason === 'completed') record.finishTalk(id); if (onEnd) onEnd(reason); }),
  });
  // 攻略記録: 戦闘後の会話を始めた（浄化演出の始まりの時点。記録だけ）
  if (started && id) record.viewTalk(id);
  return started;
}
/** ステージの立ち絵（浄化される神使・神霊の両方の姿と、会話に出るキャラクター）を先読みする */
function preloadStagePortraits(stage) {
  const ids = new Set();
  const cid = purifyCharOf(stage);
  if (cid) ids.add(cid);
  for (const phase of ['pre', 'post']) {
    for (const l of stageTalk(stage.id, phase) || []) ids.add(l.speaker);
  }
  const srcs = [];
  for (const id of ids) {
    const c = TALK_CHARACTERS[id];
    if (c && c.portraits) srcs.push(...Object.values(c.portraits));
  }
  talkView.preload(preTalkSources(stage), IMAGE_PRIORITY.NOW); // 戦闘前の会話に要る立ち絵が最優先
  talkView.preload(srcs, IMAGE_PRIORITY.POST);
  // このステージで授かる法具のイラスト（アンロック画面）
  if (stage.reward && TOOL_CODEX[stage.reward]) preloadImages(TOOL_CODEX[stage.reward].image, IMAGE_PRIORITY.LATER);
}
/** 戦闘前の会話に要る立ち絵 */
function preTalkSources(stage) {
  const lines = stageTalk(stage.id, 'pre');
  return lines ? new TalkScene({ lines, phase: 'pre' }).sources : [];
}
/** 戦闘中: 次のステージの戦闘前の会話の立ち絵と背景を、現在のステージの画像の後に 1 枚ずつ先読みする */
let nextPreloaded = null;
function preloadNextStage() {
  const s = progress.stage;
  if (nextPreloaded === s) return;
  nextPreloaded = s;
  const next = STAGES.main.find((x) => x.id === s.next);
  if (!next) return;
  talkView.preload(preTalkSources(next), IMAGE_PRIORITY.NEXT);
  preloadImages(next.background, IMAGE_PRIORITY.NEXT_BG);
}
// 会話中の Space / Enter は会話を進めるだけ（戦闘の操作・結界には伝えない。キャプチャで先に受け取る）
window.addEventListener('keydown', (e) => {
  if (mode !== 'game' || !talk.active) return;
  if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!audioUnlocked) unlockAudio(); // BGM の開始（ブラウザの自動再生制限）は会話の操作でも行う
    if (!e.repeat) talk.advance();
  }
}, true);
talkView.onAdvance = () => { if (!audioUnlocked) unlockAudio(); talk.advance(); };
talkView.onSkip = () => { if (!audioUnlocked) unlockAudio(); talk.skip(); };

$('btn-restart').addEventListener('click', (e) => {
  e.preventDefault();
  e.currentTarget.blur();
  input.requestRestart();
});
// クリア画面などのボタン（状態に応じて「次のステージへ」「もう一度」などになる）
let overlayAction = () => input.requestRestart();
$('ov-restart').addEventListener('click', (e) => {
  e.preventDefault();
  e.currentTarget.blur();
  overlayAction();
});

// スマートフォンでのスクロール・ズーム・長押しメニューを抑止
// （図鑑・アンロック画面の説明（.scroll-y）だけは指でスクロールできる）
document.addEventListener('touchmove', (e) => {
  if (e.target && e.target.closest && e.target.closest('.scroll-y')) return;
  e.preventDefault();
}, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

// ---- 画面の種類（PC / スマートフォン縦画面 / 横画面）。src/layoutMode.js ----
// タッチ端末の横画面だけ body.ui-landscape（左: 方向パッド・やり直し・BGM / 中央: HUD とフィールド / 右: 結界と法具。style.css）。
// PC（マウス操作）はウィンドウを横長にしても切り替えない。切り替えはページを読み込み直さず、ゲームの状態はそのまま
const appEl = $('app');
const finePointerMq = window.matchMedia('(hover: hover) and (pointer: fine)');
let layoutMode = null;
const layoutModeHooks = []; // 画面の種類が変わったとき（初回を除く）に呼ぶ（図鑑の作り直しなど）
let layoutReady = false; // 初回の layout が終わったか
/** 画面の種類を判定し直す。変わったら（初回を除き）入力を強制解除する。@returns {boolean} 変わったか */
function updateLayoutMode() {
  const m = decideLayoutMode({
    width: window.innerWidth,
    height: window.innerHeight,
    finePointer: finePointerMq.matches,
    forceTouch: document.body.classList.contains('force-touch'),
  });
  if (m === layoutMode) return false;
  const prev = layoutMode;
  layoutMode = m;
  document.body.classList.toggle('ui-landscape', m === 'landscape');
  document.body.dataset.layout = m;
  // ボタンの位置が変わるので、押している指・押下表示・円陣の詠唱は離す（円陣は確定せず中断）。
  // アドレスバーの出し入れなど、種類が変わらない大きさの変化では解除しない
  if (prev !== null) {
    input.forceRelease('rotate');
  }
  return true;
}

// ---- 画面サイズに合わせてプレイエリアを拡大縮小（内部座標 480x640・縦横比 3:4 は共通） ----
function layout() {
  const modeChanged = updateLayoutMode();
  const cs = getComputedStyle(stageEl);
  const availH = stageEl.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const aspect = renderer.W / renderer.H;
  let w;
  let h;
  if (layoutMode === 'landscape') {
    // 横画面: フィールドの高さを最大限使い、左右に操作部の最小幅（--ls-side-min）を残す。中央の列の幅は --ls-field-w
    const as = getComputedStyle(appEl);
    const availW = appEl.clientWidth - parseFloat(as.paddingLeft) - parseFloat(as.paddingRight);
    const sideMin = parseFloat(as.getPropertyValue('--ls-side-min')) || 0;
    ({ w, h } = fitLandscapeField({ availW, availH, sideMin, aspect }));
    appEl.style.setProperty('--ls-field-w', `${w}px`);
  } else {
    const availW = stageEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    w = availW;
    h = w / aspect;
    if (h > availH) {
      h = availH;
      w = h * aspect;
    }
    w = Math.max(1, Math.floor(w));
    h = Math.max(1, Math.floor(h));
    appEl.style.removeProperty('--ls-field-w');
  }
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
  frame.style.setProperty('--fw', `${w}px`); // 会話ウインドウ・クリア画面の文字の大きさの基準
  renderer.resize(w, h);
  // 会話の立ち絵の位置を次の描画で計算し直す（横画面は画面全体に配置。会話の進行・演出はそのまま）
  talkView.setLayoutMode(layoutMode);
  // 画面の種類が変わったとき（初回を除く）: 大きさが決まった後で呼ぶ（図鑑の読んでいた位置を新しい大きさで戻す）
  if (modeChanged && layoutReady) for (const f of layoutModeHooks) f(layoutMode);
  layoutReady = true;
}
/** 回転の直後はブラウザの表示領域が落ち着くまで数回測り直す（iOS Safari は回転直後の大きさが仮のことがある） */
function relayoutSoon() {
  layout();
  requestAnimationFrame(layout);
  setTimeout(layout, 300);
}
new ResizeObserver(layout).observe(stageEl);
window.addEventListener('resize', layout);
// アドレスバーの出し入れ（表示領域の高さだけが変わる）: 測り直すだけで、入力は解除しない
if (window.visualViewport) window.visualViewport.addEventListener('resize', layout);
// 画面の回転: レイアウトの種類が変わらない回転（左右の横向きの入れ替えなど）でも、押している指は離す
const onRotate = () => {
  input.forceRelease('rotate');
  relayoutSoon();
};
window.addEventListener('orientationchange', onRotate);
if (window.screen && window.screen.orientation && window.screen.orientation.addEventListener) {
  window.screen.orientation.addEventListener('change', onRotate);
}
// マウス・タッチの環境が変わった（タブレットのキーボードの着脱など）
if (finePointerMq.addEventListener) finePointerMq.addEventListener('change', relayoutSoon);

// ---- ステージ ----
let audioUnlocked = false;
let clearInfo = null; // 直前のステージクリアの結果（救出した神使など）
let clearTimer = 0;

const stageLabel = (s) => tr(s.category === 'extra' ? 'stage.extra' : 'stage.main', { number: s.number });

/**
 * ステージを始める（開始・やり直し・次のステージ）。
 * @param {object} stage
 * @param {{ talk?: boolean }} [o] talk: false で戦闘前の会話を出さない（開発者の個別確認）
 */
function loadStage(stage, { talk: withTalk = true } = {}) {
  talk.cancel(); // 前の会話・立ち絵を残さない（終了時の処理も呼ばない）
  toolUnlock.cancel(); // アンロック画面も閉じる（救出演出へは進めない）
  game.setUnlockedTools(progress.unlockedTools); // 解放済みの法具はステージを進んでも維持
  game.setStage(stage);
  demoteQueuedImages(); // 前の場面の、まだ始めていない先読みは後回し
  nextPreloaded = null;
  if (withTalk && talkAuto) talkView.preload(preTalkSources(stage), IMAGE_PRIORITY.NOW); // 背景より先に頼む
  renderer.setStage(stage);
  renderer.showBanner(stageLabel(stage), stage.name);
  clearInfo = null;
  clearTimer = 0;
  bgmPreview = null; // BGM は毎フレームの syncBgm（場面から決める）
  updateStageBar();
  preloadStagePortraits(stage); // 浄化演出・会話の立ち絵（読み込めなくても進行は止めない）
  // 戦闘前の会話（フィールドと怪異の初期配置が終わった後。ステージタイトルが消えてから表示）。登録がなければ従来どおりすぐ戦闘
  if (withTalk && talkAuto) startTalk('pre', { stageId: stage.id });
  talkView.update();
}

function nextStage() {
  if (game.state !== 'clear') return;
  const next = progress.advance();
  if (next) loadStage(next);
}

const stageBar = { no: $('stage-no'), name: $('stage-name'), rescued: $('stage-rescued'), tools: $('stage-tools') };
function updateStageBar() {
  const s = progress.stage;
  stageBar.no.textContent = stageLabel(s);
  stageBar.name.textContent = s.name;
  const motifs = progress.mainRescued.map((r) => r.motif);
  stageBar.rescued.textContent = motifs.length ? tr('stage.rescued', { names: motifs.join(tr('list.separator')) }) : '';
  const tools = progress.unlockedTools.map((id) => STAGES.tools[id]?.short || id);
  stageBar.tools.textContent = tr('stage.tools', { names: tools.length ? tools.join(tr('list.separator')) : tr('stage.toolsNone') });
}

// ---- 場面（通常ゲーム / エンディング） ----
let mode = 'game';
let ending = null;

function startEnding(reason) {
  if (mode === 'ending') return;
  mode = 'ending';
  dialogue.stopAll(); // 表示中の会話・カットインは閉じる（エンディングは既存の演出のまま）
  dialogueView.update();
  talk.cancel(); // 戦闘前・戦闘後の会話も閉じる（開発者のエンディング確認など）
  talkView.update();
  const rescued = toEndingRescued(progress.mainRescued, ENDING_CONFIG.RESCUED_WOMEN, STAGES.main);
  // 神霊戦の結果（通常勝利 'normal' / 圧勝 'overwhelming' / 開発者 'dev'）。エンディングの演出の分岐は次の工程で作る（今は記録だけ）
  const victory = game.victory ? game.victory.type : null;
  // 攻略記録: 最終ステージのクリアと、通常エンド・完勝エンドへの到達（完勝 = 圧勝 overwhelming。開発者のエンディング確認は開発用の記録へ）。
  // 完勝エンドの記録は後から通常エンドを見ても消えない（秘聞之巻を封印し直さない）
  if (reason === 'deityPacified') record.clearStage(progress.stage.id);
  record.reachEnding(victory === 'overwhelming' ? 'complete' : 'normal');
  ending = new EndingScene({ rescued });
  ending.victory = victory;
  endingRenderer.reset(ending);
  input.releaseAll();
  document.body.classList.add('in-ending'); // BGM は syncBgm が ending へ切り替える
  console.info(`[ending] start (${reason}) victory=${victory} rescued=${rescued.map((r) => r.id).join(',')}`);
}

/** エンディング終了後は本編の最初から（救出記録もリセット） */
function exitEnding() {
  mode = 'game';
  ending = null;
  document.body.classList.remove('in-ending');
  progress.mainCompleted = true;
  progress.reset();
  loadStage(progress.stage);
}

// エンディング中はタップ / Space / Enter で次の場面へ
canvas.addEventListener('pointerdown', () => {
  if (mode === 'ending' && ending) ending.advance();
});
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (mode === 'ending' && ending) {
    if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      ending.advance();
    }
    return;
  }
  // ストーリー会話: Space / Enter で次のセリフへ
  if (mode === 'game' && dialogue.storyActive && (e.code === 'Space' || e.code === 'Enter')) {
    e.preventDefault();
    dialogue.advance();
    return;
  }
  // クリア画面で Enter / N → 次のステージへ
  if ((e.code === 'Enter' || e.code === 'KeyN') && !e.shiftKey && shownOverlay === 'stageClear') {
    e.preventDefault();
    overlayAction();
  }
});

// 最初の操作でBGMを開始（ブラウザの自動再生制限のため）。
// 拒否された再生・iOS で中断された音声の再開のため、操作のたびに呼ぶ（鳴っていれば何もしない）
const unlockAudio = () => {
  audioUnlocked = true;
  bgm.unlock();
};
for (const type of ['keydown', 'pointerdown', 'pointerup', 'touchend', 'click']) window.addEventListener(type, unlockAudio, true);
// バックグラウンドへ移ったら止め、戻ったら今の曲だけを鳴らす（重複しない）
document.addEventListener('visibilitychange', () => bgm.setHidden(document.hidden));
window.addEventListener('pagehide', () => bgm.setHidden(true));
window.addEventListener('pageshow', () => bgm.setHidden(document.hidden));
// BGM のオン・オフ（切り替えは端末に保存。曲が変わっても解除されない）
const bgmBtn = $('btn-bgm');
function refreshBgmButton() {
  bgmBtn.textContent = '♪';
  bgmBtn.classList.toggle('off', bgm.muted);
  bgmBtn.setAttribute('aria-label', bgm.muted ? tr('button.bgmOffLabel') : tr('button.bgmOnLabel'));
  bgmBtn.title = bgm.muted ? tr('button.bgmOffTitle') : tr('button.bgmOnTitle');
}
bgmBtn.addEventListener('click', (e) => {
  e.preventDefault();
  e.currentTarget.blur();
  bgm.setMuted(!bgm.muted);
  try { localStorage.setItem(BGM_SETTINGS.MUTE_STORAGE_KEY, bgm.muted ? '1' : '0'); } catch (_) { /* 保存できなくても切り替えは効く */ }
  refreshBgmButton();
});
refreshBgmButton();
/** 場面の BGM（src/bgmScene.js）。同じ曲なら再生位置はそのまま */
function syncBgm() {
  if (bgmPreview) { bgm.play(bgmPreview, { fadeIn: BGM_SETTINGS.FADE_IN, fadeOut: BGM_SETTINGS.FADE_OUT }); return; }
  const want = desiredBgm({ mode, game, stage: progress.stage, talk, leaving: titleLeaving });
  bgm.play(want.track, { fadeIn: BGM_SETTINGS.FADE_IN, fadeOut: want.fadeOut ?? BGM_SETTINGS.FADE_OUT });
}

// ---- タイトル画面（src/title.js・文言と数値は src/titleConfig.js） ----
// 背景はタイトル専用の Game（TitleScene）。本編の game・進行・記録には触れない。
// 描画は本編の renderer を使い回す（タイトルの間だけ renderer.game をタイトルの Game へ差し替える）
const titleEl = $('title-screen');
let titleScene = null;
let titleLeaving = false; // 「勅命を受け出立する」の後の暗転中
let titleLeaveTimer = 0;
let titlePage = 'top';
const titleText = (path) => path.split('.').reduce((o, k) => (o ? o[k] : undefined), TITLE_CONFIG);
titleEl.querySelector('.ts-title').textContent = TITLE_CONFIG.GAME_TITLE;
titleEl.querySelector('.ts-kana').textContent = TITLE_CONFIG.GAME_TITLE_KANA;
const versionEl = titleEl.querySelector('.ts-version');
if (versionEl) {
  versionEl.textContent = tr('title.version', { version: VERSION.replace(/-.*$/, '') });
  versionEl.dataset.version = VERSION;
}
for (const el of titleEl.querySelectorAll('[data-text]')) el.textContent = titleText(el.dataset.text) ?? '';
frame.style.setProperty('--title-bg-opacity', String(TITLE_CONFIG.BG_OPACITY));
frame.style.setProperty('--title-base', TITLE_CONFIG.BG_BASE);
frame.style.setProperty('--title-shade', TITLE_CONFIG.BG_SHADE || 'transparent');
frame.style.setProperty('--title-fade', `${TITLE_CONFIG.START_FADE}s`);

// 言語の選択（選べる言語が 2 つ以上のときだけ出す）。選ぶと保存して読み込み直す。
// タイトル画面にだけあるので、会話・戦闘の途中で言語は変わらない（進行はもともと保存していないので、失うものもない）
const langEl = titleEl.querySelector('.ts-lang');
if (LANG_CHOICES.length > 1) {
  langEl.setAttribute('aria-label', tr('language.label'));
  for (const l of LANG_CHOICES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.act = `lang:${l.code}`;
    b.lang = l.code;
    b.textContent = l.name; // その言語での名前（翻訳しない）
    b.setAttribute('aria-pressed', String(l.code === LANG));
    langEl.appendChild(b);
  }
  langEl.hidden = false;
}
function changeLang(code) {
  if (code === LANG || !saveLang(code)) return;
  const url = urlForLang(location.href, code);
  if (url === location.href) location.reload();
  else location.replace(url);
}

const titleButtons = () => [...titleEl.querySelectorAll('.ts-page:not([hidden]) button:not(:disabled)')];
const bookEl = titleEl.querySelector('[data-page="book"]');
/**
 * タイトル画面の場面: top（タイトル）/ codex（敵を知り、己を知る）/ enemies・enemy:<type>（怪異之巻）/
 * arts・guide・tool:<id>（法術之巻）。図鑑は表示だけ（法具の解放・進行・記録は変えない）
 */
/** 図鑑の 1 ページ（一覧または本文）。図鑑は解放状態に関係なく、すべての解説を同じ内容で読める（解放状態は表示しない） */
function buildBookPage(page) {
  if (page === 'enemies') return buildEnemyList();
  if (page === 'arts') return buildArtsList();
  if (page === 'guide') return buildGuide();
  if (page.startsWith('enemy:')) return buildEnemyPage(page.slice(6));
  if (page.startsWith('tool:')) return buildToolPage(page.slice(5));
  // 異聞之巻（Phase 3）: 解放していない項目のページは作らない（null = 開けない）。解放の判定は攻略記録
  const labels = { back: tr('codex.back'), backTitle: tr('codex.backTitle'), backList: tr('codex.backList') };
  if (page === 'ibun') return buildIbunList(record, labels);
  if (page.startsWith('term:')) return buildTermPage(page.slice(5), record, labels);
  if (page.startsWith('shinrei:')) return buildShinreiPage(page.slice(8), record, labels);
  if (page === 'hibun') return buildHibunPage(record, labels);
  return null;
}
const isIbunPage = (page) => page === 'ibun' || page === 'hibun' || page.startsWith('term:') || page.startsWith('shinrei:');
/** その図鑑のページが属する一覧（enemies / arts / ibun） */
const bookListOf = (page) => (isIbunPage(page) ? 'ibun' : page === 'enemies' || page.startsWith('enemy:') ? 'enemies' : 'arts');
/**
 * 図鑑の表示を作る。PC・縦画面は従来どおり 1 ページずつ（一覧 → 本文）。
 * スマートフォン横画面は左に一覧・右に本文（一覧のページでは右に案内）。ページの内容・ボタンの操作（data-act）は同じ
 */
function buildBook(page) {
  const single = buildBookPage(page);
  if (!single) return null;
  const listKey = bookListOf(page);
  if (layoutMode !== 'landscape') {
    single.dataset.role = page === listKey ? 'list' : 'detail';
    return single;
  }
  const split = document.createElement('div');
  split.className = 'cx-split';
  const list = page === listKey ? single : buildBookPage(listKey);
  list.dataset.role = 'list';
  const sel = list.querySelector(`[data-act="${page}"]`);
  if (sel) sel.classList.add('selected');
  let detail = single;
  if (page === listKey) {
    detail = document.createElement('div');
    detail.className = 'cx-page cx-empty';
    detail.textContent = tr('codex.choose');
  }
  detail.dataset.role = 'detail';
  split.append(list, detail);
  return split;
}
// 図鑑の一覧・本文の読んでいた位置（スクロールの割合。回転で幅が変わると本文の長さも変わるため割合で持つ）。
// 回転の直後は大きさの変化でスクロール位置が切り詰められるので、その間（RESIZE_GUARD ミリ秒）のスクロールは記録しない
const bookScroll = { list: 0, detail: 0 };
const BOOK_RESIZE_GUARD = 600;
let lastResizeAt = -Infinity;
window.addEventListener('resize', () => { lastResizeAt = performance.now(); });
const scrollRatio = (s) => s.scrollTop / Math.max(1, s.scrollHeight - s.clientHeight);
bookEl.addEventListener('scroll', (e) => {
  const s = e.target;
  if (!(s instanceof HTMLElement) || !s.classList.contains('cx-scroll')) return;
  const pane = s.closest('[data-role]');
  if (!pane || performance.now() - lastResizeAt < BOOK_RESIZE_GUARD) return;
  bookScroll[pane.dataset.role] = scrollRatio(s);
}, true);
function restoreBookScroll() {
  for (const role of ['list', 'detail']) {
    const s = bookEl.querySelector(`[data-role="${role}"] .cx-scroll`);
    if (s) s.scrollTop = Math.round(bookScroll[role] * Math.max(0, s.scrollHeight - s.clientHeight));
  }
}
function showTitlePage(page) {
  const book = buildBook(page);
  if (!book && page !== 'top' && page !== 'codex') return;
  // 一覧・本文の読んでいた位置とキーボードの選択（回転や本文の切り替えで作り直しても戻す）
  const prevPage = titlePage;
  const focused = document.activeElement && bookEl.contains(document.activeElement) ? document.activeElement.dataset.act : null;
  titlePage = page;
  const key = book ? 'book' : page;
  if (book) bookEl.replaceChildren(book);
  else bookEl.replaceChildren();
  for (const p of titleEl.querySelectorAll('.ts-page')) p.hidden = p.dataset.page !== key;
  // 別の巻へ移ったら一覧は先頭から、別の項目を開いたら本文は先頭から
  if (!book || !prevPage || !buildBookPage(prevPage) || bookListOf(prevPage) !== bookListOf(page)) bookScroll.list = 0;
  if (prevPage !== page) bookScroll.detail = 0;
  if (!book) return;
  restoreBookScroll();
  if (focused) {
    const b = bookEl.querySelector(`button[data-act="${focused}"]`);
    if (b) b.focus({ preventScroll: true });
  }
}
// 画面の種類（縦・横）が変わったら、開いている図鑑のページを同じページのまま作り直す（1 ページ ⇔ 左右 2 列）。
// 回転直後の測り直し（relayoutSoon の 300ms 後）で大きさが変わるので、落ち着いた後にもう一度位置を戻す
layoutModeHooks.push(() => {
  if (mode !== 'title' || titlePage === 'top' || titlePage === 'codex') return;
  const page = titlePage;
  showTitlePage(page);
  setTimeout(() => { if (mode === 'title' && titlePage === page) restoreBookScroll(); }, BOOK_RESIZE_GUARD - 150);
});
function titleAction(act) {
  if (mode !== 'title' || titleLeaving) return;
  if (act === 'start') titleStart();
  else if (act.startsWith('lang:')) changeLang(act.slice(5));
  else showTitlePage(act); // codex / enemies / arts / top（図鑑の中身は準備中。曲は title のまま）
}
titleEl.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  e.preventDefault();
  btn.blur();
  titleAction(btn.dataset.act);
});

function enterTitle() {
  if (titleScene) titleScene.dispose(); // 二重に作らない（敵・タイマーを残さない）
  talk.cancel();
  talkView.update();
  dialogue.stopAll();
  dialogueView.update();
  input.releaseAll();
  mode = 'title';
  titleLeaving = false;
  titleScene = new TitleScene();
  renderer.game = titleScene.game;
  renderer.hidePlayer = true;
  renderer.setStage(TITLE_STAGE);
  renderer.resetEffects();
  renderer.version = -1;
  document.body.classList.remove('title-leaving');
  document.body.classList.add('in-title');
  showTitlePage('top');
  titleEl.hidden = false;
  layout();
  // タイトルを見せた後に、最初のステージの戦闘前の会話の立ち絵を先読みする（表示・操作を遅らせない）
  demoteQueuedImages();
  const scene = titleScene;
  setTimeout(() => { if (mode === 'title' && titleScene === scene) talkView.preload(preTalkSources(progress.stage), IMAGE_PRIORITY.NOW); }, 300);
}

function titleStart() {
  if (mode !== 'title' || titleLeaving) return;
  titleLeaving = true; // ここから BGM は dialogue（desiredBgm）
  titleLeaveTimer = TITLE_CONFIG.START_FADE;
  document.body.classList.add('title-leaving');
}

/** タイトルの背景を捨てて、本編を最初のステージ（progress.stage）から始める */
function exitTitle() {
  if (titleScene) titleScene.dispose();
  titleScene = null;
  titleLeaving = false;
  titleEl.hidden = true;
  document.body.classList.remove('in-title', 'title-leaving');
  renderer.game = game;
  renderer.hidePlayer = false;
  renderer.resetEffects();
  renderer.version = -1;
  mode = 'game';
  input.releaseAll();
  acc = 0;
  loadStage(progress.stage);
  layout();
}

// タイトル画面のキー操作: 上下（左右）で選択、Enter / Space で決定（ゲームの操作には渡さない）
window.addEventListener('keydown', (e) => {
  if (mode !== 'title') return;
  // 異聞之巻の検索欄: 文字の入力はそのまま（ゲーム・タイトルの操作へは渡さない）。下矢印で一覧へ、Esc は一つ上へ
  const typing = e.target instanceof HTMLInputElement && titleEl.contains(e.target);
  if (typing && !['Escape', 'ArrowDown', 'Enter', 'NumpadEnter'].includes(e.code)) { e.stopImmediatePropagation(); return; }
  const btns = titleButtons();
  const i = btns.indexOf(document.activeElement);
  const step = { ArrowUp: -1, ArrowLeft: -1, KeyW: -1, KeyA: -1, ArrowDown: 1, ArrowRight: 1, KeyS: 1, KeyD: 1 }[e.code];
  if (step) {
    if (btns.length) btns[i < 0 ? (step > 0 ? 0 : btns.length - 1) : (i + step + btns.length) % btns.length].focus();
  } else if (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') {
    if (typing) { e.stopImmediatePropagation(); return; }
    // data-act の無いボタン（用語リンク・神霊之記の姿の切り替えなど）は、そのボタンを押す
    const b = btns[Math.max(0, i)];
    if (!e.repeat && b) { if (b.dataset.act) titleAction(b.dataset.act); else b.click(); }
  } else if (e.code === 'Escape' || e.code === 'Backspace') {
    // 一つ上へ: 本文 → 一覧 → 敵を知り、己を知る → タイトル
    if (e.code === 'Backspace' && typing) { e.stopImmediatePropagation(); return; }
    const up = titlePage.startsWith('enemy:') ? 'enemies'
        : titlePage.startsWith('term:') || titlePage.startsWith('shinrei:') || titlePage === 'hibun' ? 'ibun'
      : titlePage.startsWith('tool:') || titlePage === 'guide' ? 'arts'
        : titlePage === 'codex' ? 'top' : 'codex';
    if (titlePage !== 'top') showTitlePage(up);
  } else {
    // その他のキー（R・Z・Shift+… の開発者操作など）はゲームへ渡さない（ブラウザの操作は妨げない）
    e.stopImmediatePropagation();
    return;
  }
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

// ---- 開発者用の確認操作 ----
const dev = {
  /** 現在のステージの敵をすべて退場させて、通常のクリア判定を通す（Stage 6 ではクリアしない） */
  clear() {
    if (mode !== 'game' || game.state !== 'playing') return;
    game.reinforcements = null; // 開発者のクリアは増援を飛ばす（増援の確認は「増援の確認…」から）
    for (const e of game.aliveEnemies) {
      e.alive = false;
      game.kills++;
      game.emit({ type: 'kill', x: e.x, y: e.y, enemy: e });
    }
    game.checkWin();
  },
  /** 救出せずに次のステージへ */
  next() {
    if (mode !== 'game') return;
    const next = progress.advance();
    if (next) loadStage(next);
  },
  /** 本編の神使を全員救出済みにして Stage 6 へ */
  stage6() {
    if (mode !== 'game') return;
    for (const s of STAGES.main) if (s.rescue) progress.rescue(s.rescue);
    loadStage(progress.goTo(STAGES.main[STAGES.main.length - 1].id));
  },
  /** 女神の鎮静成功（女神戦が未完成の間の代わり。Stage 6 でのみ有効） */
  pacify() {
    if (mode !== 'game') return;
    if (!game.pacifyDeity('dev')) {
      const p = game.player;
      renderer.texts.push({ text: '女神鎮静は Stage 6 でのみ有効', x: (p.x + 0.5) * renderer.C, y: (p.y + 0.5) * renderer.C - 14, t: 0, life: 1.6 });
    }
  },
  ending() { startEnding('dev'); },
  /** 現在のステージを、指定した種類の敵だけでやり直す（敵の行動を個別に確認する） */
  solo(type) {
    if (mode !== 'game' || !ENEMY_TYPES[type]) return;
    loadStage({ ...progress.stage, enemies: [{ type, count: DEV_SOLO_COUNTS[type] ?? 3 }] }, { talk: false });
    const p = game.player;
    renderer.texts.push({ text: `確認: ${ENEMY_NAMES[type]}のみ`, x: (p.x + 0.5) * renderer.C, y: (p.y + 0.5) * renderer.C - 14, t: 0, life: 1.6 });
  },
  /** 落ち武者の怨霊の行動を個別に確認する（chase / slash / sweep / roar / squeeze） */
  ochi(kind) {
    if (mode !== 'game' || !OCHI_SCENARIOS[kind]) return;
    loadStage({ ...progress.stage, enemies: [] }, { talk: false });
    setupOchiScenario(game, kind);
    const p = game.player;
    renderer.texts.push({ text: `確認: 落ち武者（${OCHI_SCENARIOS[kind]}）`, x: (p.x + 0.5) * renderer.C, y: (p.y + 0.5) * renderer.C - 14, t: 0, life: 1.8 });
  },
  /** 神霊戦の確認（GODDESS_SCENARIOS のキー）。Stage 6 でなければ Stage 6 へ移ってから */
  goddess(kind) {
    if (mode !== 'game' || !GODDESS_SCENARIOS[kind]) return;
    const last = STAGES.main[STAGES.main.length - 1];
    if (progress.stage.id !== last.id) {
      for (const s of STAGES.main) if (s.rescue) progress.rescue(s.rescue);
      progress.goTo(last.id);
    }
    loadStage({ ...progress.stage, enemies: [] }, { talk: false });
    setupGoddessScenario(game, kind);
    const p = game.player;
    renderer.texts.push({ text: `確認: 神霊（${GODDESS_SCENARIOS[kind]}）`, x: (p.x + 0.5) * renderer.C, y: (p.y + 0.5) * renderer.C - 14, t: 0, life: 2 });
  },
  /** 陰陽師の怨霊の行動を個別に確認する（ONMYO_SCENARIOS のキー） */
  onmyo(kind) {
    if (mode !== 'game' || !ONMYO_SCENARIOS[kind]) return;
    loadStage({ ...progress.stage, enemies: [] }, { talk: false });
    setupOnmyoScenario(game, kind);
    const p = game.player;
    renderer.texts.push({ text: `確認: 陰陽師（${ONMYO_SCENARIOS[kind]}）`, x: (p.x + 0.5) * renderer.C, y: (p.y + 0.5) * renderer.C - 14, t: 0, life: 2 });
  },
  /**
   * 会話の確認: 'play:ID' 再生 / 'sig:N' 模擬通知 / 'ctl:priority' 優先度テスト / 'ctl:stop' 中断 / 'ctl:state' 状態
   */
  dialogue(cmd) {
    if (mode !== 'game') return;
    const [kind, arg] = cmd.split(/:(.*)/s);
    if (kind === 'play') dialogue.play(arg, { force: true });
    else if (kind === 'sig') {
      const s = DEV_DIALOGUE_SIGNALS[+arg];
      if (s) dialogue.notify(s.type, typeof s.payload === 'function' ? s.payload() : s.payload);
    } else if (arg === 'priority') {
      // 低（表示）→ 低（待機）→ 技の宣言（低を中断）→ フェーズ移行（技を中断、最優先）
      dialogue.play('test_low_1', { force: true });
      dialogue.play('test_low_2', { force: true });
      setTimeout(() => dialogue.play('test_goddess_thunder', { force: true }), 1200);
      setTimeout(() => dialogue.play('test_phase', { force: true }), 2600);
    } else if (arg === 'stop') dialogue.stopAll();
    else if (arg === 'state') console.info('[dialogue]', JSON.stringify(dialogue.state));
  },
  /**
   * 戦闘前・戦闘後の会話の確認（記録・救出フラグは変えない）:
   *   'pre' タイトル → 戦闘前の会話を最初から（ステージをやり直す）/ 'post' 戦闘後の会話のプレビュー / 'skip' 演出・会話を飛ばす
   *   / 'fxpost' 浄化演出 → 戦闘後の会話 / 'fx:キャラクター' 浄化演出だけ / 'fxskip' 浄化演出の省略の切り替え
   *   / 'auto' 戦闘前の会話の自動表示の切り替え / 'pt:キャラクター:corrupted|normal' 立ち絵の確認
   */
  talk(cmd) {
    if (mode !== 'game') return;
    const p = game.player;
    const say = (text) => renderer.texts.push({ text, x: (p.x + 0.5) * renderer.C, y: (p.y + 0.5) * renderer.C - 14, t: 0, life: 1.8 });
    if (cmd === 'pre') {
      loadStage(progress.stage, { talk: false });
      if (!startTalk('pre')) say('このステージには戦闘前の会話がない');
    } else if (cmd === 'post') {
      if (!startTalk('post', { preview: true })) say('このステージには戦闘後の会話がない');
    } else if (cmd.startsWith('spre:') || cmd.startsWith('spost:')) {
      // ステージ別のプレビュー（いまのステージ・記録・法具は変えない）: 'spre:stage3' / 'spost:stage2' / 'spost:stage6:overwhelming'
      const [kind, sid, variant] = cmd.split(':');
      const st = STAGES.main.find((s) => s.id === sid);
      if (!st) return;
      preloadStagePortraits(st);
      const ok = kind === 'spre'
        ? startTalk('pre', { preview: true, stageId: sid })
        : startPost({ preview: true, stage: st, variant: variant || null });
      if (!ok) say('会話が登録されていない');
    } else if (cmd === 'fxpost') {
      // 浄化演出 → 戦闘後の会話（記録・救出フラグ・クリア処理には触れない）
      if (!startPost({ preview: true })) say('このステージには浄化演出も戦闘後の会話もない');
    } else if (cmd.startsWith('fx:')) {
      // 浄化演出だけ（キャラクター別）
      const cid = cmd.slice(3);
      if (!startPost({ preview: true, talk: false, charId: cid })) say(fxSkip ? '演出の省略が ON' : 'このキャラクターの立ち絵がない');
    } else if (cmd === 'fxskip') {
      fxSkip = !fxSkip;
      if (fxSkip) talk.skipFx(); // 再生中の演出も飛ばす
      say(`浄化演出: ${fxSkip ? '省略する' : '再生する'}`);
      refreshTalkMenu();
    } else if (cmd === 'skip') {
      if (!talk.skipFx() && !talk.skip()) say('会話中ではない');
    } else if (cmd === 'auto') {
      talkAuto = !talkAuto;
      say(`戦闘前の会話の自動表示: ${talkAuto ? 'ON' : 'OFF'}`);
      refreshTalkMenu();
    } else if (cmd.startsWith('pt:')) {
      const [, cid, expr] = cmd.split(':');
      const c = TALK_CHARACTERS[cid];
      if (!c) return;
      const label = expr === 'normal' ? '正気に戻った姿' : '穢れた姿';
      const lines = cid === 'player'
        ? [{ speaker: 'player', text: '【確認】主人公の仮の立ち絵（話者）' }]
        : [
          { speaker: cid, expression: expr, text: `【確認】${c.name}の立ち絵（${label}・話者）` },
          { speaker: 'player', text: '【確認】主人公が話者のとき（右は聞き手 40%）' },
        ];
      input.releaseAll();
      talk.play(lines, { phase: expr === 'normal' ? 'post' : 'pre', mode: 'preview', id: `preview:${cid}:${expr}`, imageReady: (src) => talkView.imageReady(src), onEnd: () => { input.releaseAfterTalk(); acc = 0; } });
    }
  },
  /**
   * 増援の確認: 'fire' 強制発動 / 'sim:purify' 浄化率の条件 / 'sim:alive' 生存数の条件 / 'sim:boss' ボスの早期撃破
   *   / 'restart' やり直して履歴のリセットを確認 / 'state' 状態をコンソールに出力
   */
  reinforce(cmd) {
    if (mode !== 'game') return;
    const p = game.player;
    const say = (text) => renderer.texts.push({ text, x: (p.x + 0.5) * renderer.C, y: (p.y + 0.5) * renderer.C - 14, t: 0, life: 1.8 });
    const R = game.reinforcements;
    if (cmd === 'restart') {
      loadStage(progress.stage);
      say(`やり直し: 増援 ${game.reinforcements ? (game.reinforcements.hasUnfired ? '未発動に戻った' : '発動済み') : 'なし'}`);
    } else if (cmd === 'state') {
      console.info('[reinforce]', JSON.stringify(R ? R.state(game) : null));
    } else if (!R) {
      say('このステージ（配置）には増援がない');
    } else if (game.state !== 'playing') {
      say('プレイ中のみ');
    } else if (cmd === 'fire') {
      if (!R.force(game)) say('増援は発動済み');
    } else if (cmd.startsWith('sim:')) {
      const r = simulateTrigger(game, cmd.slice(4));
      say(r ? `模擬: ${r}` : 'この条件はない・発動済み・満たせない');
    }
  },
  /** BGM の試聴: 曲名で固定して鳴らす / 'auto' で場面の曲に戻す（ステージの移動・やり直しでも戻る）。記録は変えない */
  bgm(name) {
    if (name === 'auto') bgmPreview = null;
    else if (BGM_TRACKS[name]) bgmPreview = name;
    else return;
    unlockAudio();
    updateBgmState();
  },
};
/** 開発者用: 鳴っている BGM の表示 */
function updateBgmState() {
  const el = $('dev-bgm-state');
  if (!el) return;
  const s = `BGM:${bgm.current || '無音'}${bgmPreview ? '（試聴）' : ''}${bgm.muted ? '・オフ' : ''}${bgm.locked ? '・操作待ち' : ''}`;
  if (el.textContent !== s) el.textContent = s;
}
/** 開発者用: 「会話の確認…」の選択肢（自動表示の ON / OFF を表示に反映する） */
function refreshTalkMenu() {
  const sel = $('dev-talk');
  if (!sel) return;
  sel.textContent = '';
  const add = (parent, v, text) => {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = text;
    parent.appendChild(o);
  };
  add(sel, '', '戦闘前後の会話…');
  const ops = document.createElement('optgroup');
  ops.label = '会話（記録は変えない）';
  add(ops, 'pre', 'タイトル → 戦闘前の会話（やり直し）');
  add(ops, 'fxpost', '浄化演出 → 戦闘後の会話のプレビュー');
  add(ops, 'post', '戦闘後の会話だけのプレビュー');
  add(ops, 'skip', '演出・会話を飛ばす');
  add(ops, 'auto', `戦闘前の会話の自動表示: ${talkAuto ? 'ON → OFF' : 'OFF → ON'}`);
  add(ops, 'fxskip', `浄化演出: ${fxSkip ? '省略 → 再生' : '再生 → 省略'}`);
  sel.appendChild(ops);
  // 正式シナリオのステージ別プレビュー（戦闘後は浄化演出から。記録・法具は変えない）
  const sg = document.createElement('optgroup');
  sg.label = 'ステージ別の会話（記録は変えない）';
  for (const s of STAGES.main) {
    const who = s.rescue ? (STAGES.shinshi[s.rescue] || {}).motif : '神霊';
    add(sg, `spre:${s.id}`, `${stageLabel(s)} ${who} 戦闘前`);
    if (s.rescue) add(sg, `spost:${s.id}`, `${stageLabel(s)} ${who} 戦闘後`);
  }
  add(sg, `spost:${STAGES.main[STAGES.main.length - 1].id}:normal`, '神霊 通常エンド（鎮静後の会話）');
  add(sg, `spost:${STAGES.main[STAGES.main.length - 1].id}:overwhelming`, '神霊 完勝エンド（鎮静後の会話）');
  sel.appendChild(sg);
  const fxg = document.createElement('optgroup');
  fxg.label = '浄化演出だけ（記録は変えない）';
  for (const [cid, c] of Object.entries(TALK_CHARACTERS)) {
    if (cid === 'player') continue;
    add(fxg, `fx:${cid}`, `浄化演出: ${c.name}`);
  }
  sel.appendChild(fxg);
  for (const [expr, label] of [['corrupted', '立ち絵: 穢れた姿'], ['normal', '立ち絵: 正気に戻った姿']]) {
    const g = document.createElement('optgroup');
    g.label = label;
    for (const [cid, c] of Object.entries(TALK_CHARACTERS)) {
      if (cid === 'player') continue;
      add(g, `pt:${cid}:${expr}`, `${c.name}（${expr === 'normal' ? '正気' : '穢れ'}）`);
    }
    sel.appendChild(g);
  }
  const pg = document.createElement('optgroup');
  pg.label = '立ち絵: 主人公';
  add(pg, 'pt:player:normal', '主人公（仮の立ち絵）');
  sel.appendChild(pg);
}
/** 開発者用の模擬通知（発動条件の確認） */
const DEV_DIALOGUE_SIGNALS = [
  { label: '浄化率 20% を跨ぐ', type: 'purification_changed', payload: () => ({ percent: Math.max(20, dialogue.lastPercent + 0.1) }) },
  { label: '神霊の技: 落雷', type: 'enemy_skill_used', payload: { enemyType: 'goddess', skill: 'thunder' } },
  { label: '神霊の技: 落とし穴', type: 'enemy_skill_used', payload: { enemyType: 'goddess', skill: 'pitfall' } },
  { label: '神霊の技: 霧', type: 'enemy_skill_used', payload: { enemyType: 'goddess', skill: 'mist' } },
  { label: '神霊の技: 領域保全', type: 'enemy_skill_used', payload: { enemyType: 'goddess', skill: 'territory_preservation' } },
  { label: '神霊の技: 領域保全（連続 2 回目）', type: 'enemy_skill_used', payload: { enemyType: 'goddess', skill: 'territory_preservation', count: 2 } },
  { label: '神霊の技: 領域保全（連続 3 回目）', type: 'enemy_skill_used', payload: { enemyType: 'goddess', skill: 'territory_preservation', count: 3 } },
  { label: '神霊の技: 領域保全（連続 4 回目）', type: 'enemy_skill_used', payload: { enemyType: 'goddess', skill: 'territory_preservation', count: 4 } },
  { label: 'フェーズ移行（神霊 2）', type: 'phase_changed', payload: { boss: 'goddess', phase: 2 } },
  { label: 'ゲームイベント test_signal', type: 'game_event', payload: { name: 'test_signal' } },
];
// 敵の個別確認で出す数（魚妖は群れ2つ分）
const DEV_SOLO_COUNTS = { wisp: 3, fish: 6, bug: 3, shiki: 2, cat: 2, toad: 2, leech: 2, ochimusha: 1, onmyoji: 1 };

/** ?enemies=fish:6,bug:2 の形を [{type,count}] にする（不正な指定は無視） */
function parseEnemiesParam(s) {
  if (!s) return null;
  const list = s.split(',').map((part) => {
    const [type, n] = part.split(':');
    const count = Math.max(0, Math.min(30, parseInt(n ?? '3', 10) || 0));
    return ENEMY_TYPES[type] && count > 0 ? { type, count } : null;
  }).filter(Boolean);
  return list.length ? list : null;
}

function applyDevParams() {
  // ?rescued=all または ?rescued=snake,rabbit で救出記録を用意
  const r = params.get('rescued');
  const ids = r === 'all' || (params.get('ending') === '1' && r === null)
    ? STAGES.main.filter((s) => s.rescue).map((s) => s.rescue)
    : (r || '').split(',').filter((id) => STAGES.shinshi[id]);
  for (const id of ids) progress.rescue(id);
  // ?stage=1〜6 で開始ステージを指定
  const n = parseInt(params.get('stage'), 10);
  if (n >= 1 && n <= STAGES.main.length) progress.goTo(STAGES.main[n - 1].id);
}

if (DEV) {
  applyDevParams();
  const btn = $('btn-dev-ending');
  btn.hidden = false;
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    btn.blur();
    dev.ending();
  });
  const bar = $('devbar');
  bar.hidden = false;
  document.body.classList.add('dev');
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-dev]');
    if (!b) return;
    e.preventDefault();
    b.blur();
    if (b.dataset.dev === 'solo') dev.solo(b.dataset.enemy);
    else if (b.dataset.dev === 'ochi') dev.ochi(b.dataset.kind);
    else dev[b.dataset.dev]();
  });
  const onmyoSel = $('dev-onmyo');
  if (onmyoSel) {
    for (const [k, label] of Object.entries(ONMYO_SCENARIOS)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = label;
      onmyoSel.appendChild(o);
    }
    onmyoSel.addEventListener('change', () => {
      const k = onmyoSel.value;
      onmyoSel.value = '';
      onmyoSel.blur();
      if (k) dev.onmyo(k);
    });
  }
  const goddessSel = $('dev-goddess');
  if (goddessSel) {
    for (const [k, label] of Object.entries(GODDESS_SCENARIOS)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = label;
      goddessSel.appendChild(o);
    }
    goddessSel.addEventListener('change', () => {
      const k = goddessSel.value;
      goddessSel.value = '';
      goddessSel.blur();
      if (k) dev.goddess(k);
    });
  }
  // 会話の確認（キー操作は追加しない。既存の Shift+キーと競合させない）
  const dlgSel = $('dev-dialogue');
  if (dlgSel) {
    const group = (label, items) => {
      const g = document.createElement('optgroup');
      g.label = label;
      for (const [v, text] of items) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = text;
        g.appendChild(o);
      }
      dlgSel.appendChild(g);
    };
    const MODE_LABEL = { story: '会話', battle: '戦闘中', event: '口上' };
    group('再生', DIALOGUES.map((d) => [`play:${d.id}`, `${MODE_LABEL[d.mode] || d.mode}: ${d.id}`]));
    group('模擬通知', DEV_DIALOGUE_SIGNALS.map((s, i) => [`sig:${i}`, s.label]));
    group('操作', [['ctl:priority', '優先度テスト（低→低→技→フェーズ）'], ['ctl:stop', '会話を中断・終了'], ['ctl:state', '状態をコンソールに出力']]);
    dlgSel.addEventListener('change', () => {
      const v = dlgSel.value;
      dlgSel.value = '';
      dlgSel.blur();
      if (v) dev.dialogue(v);
    });
  }
  // 戦闘前・戦闘後の会話の確認（キー操作は追加しない。既存の Shift+キーと競合させない）
  const talkSel = $('dev-talk');
  if (talkSel) {
    talkSel.addEventListener('change', () => {
      const v = talkSel.value;
      talkSel.value = '';
      talkSel.blur();
      if (v) dev.talk(v);
    });
    refreshTalkMenu();
  }
  // 増援の確認（キー操作は追加しない。既存の Shift+キーと競合させない）
  const reinfSel = $('dev-reinforce');
  if (reinfSel) {
    const items = [
      ['fire', '増援を強制発動'],
      ['sim:purify', '模擬: 浄化率の条件'],
      ['sim:alive', '模擬: 生存数の条件'],
      ['sim:boss', '模擬: ボスの早期撃破（St4・5）'],
      ['restart', 'やり直し（履歴のリセット確認）'],
      ['state', '状態をコンソールに出力'],
    ];
    for (const [v, text] of items) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = text;
      reinfSel.appendChild(o);
    }
    reinfSel.addEventListener('change', () => {
      const v = reinfSel.value;
      reinfSel.value = '';
      reinfSel.blur();
      if (v) dev.reinforce(v);
    });
  }
  // BGM の試聴（7 曲を個別に。'auto' で場面の曲に戻す）
  const bgmSel = $('dev-bgm');
  if (bgmSel) {
    const items = [['auto', '場面の曲に戻す'], ...Object.keys(BGM_TRACKS).map((k) => [k, `試聴: ${k}`])];
    for (const [v, text] of items) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = text;
      bgmSel.appendChild(o);
    }
    bgmSel.addEventListener('change', () => {
      const v = bgmSel.value;
      bgmSel.value = '';
      bgmSel.blur();
      if (v) dev.bgm(v);
    });
  }
  // 法具のアンロック画面のプレビュー（解放状態・記録・進行は変えない）
  const unlockSel = $('dev-unlock');
  if (unlockSel) {
    for (const id of Object.keys(TOOL_CODEX)) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = `アンロック画面: ${TOOL_CODEX[id].name}`;
      unlockSel.appendChild(o);
    }
    unlockSel.addEventListener('change', () => {
      const v = unlockSel.value;
      unlockSel.value = '';
      unlockSel.blur();
      if (v) previewToolUnlock(v);
    });
  }
  const keys = { KeyE: 'ending', KeyC: 'clear', KeyN: 'next', Digit6: 'stage6', KeyP: 'pacify' };
  window.addEventListener('keydown', (e) => {
    if (!e.shiftKey || e.repeat || !keys[e.code]) return;
    e.preventDefault();
    dev[keys[e.code]]();
  });
}

// ?dev=1&enemies=fish:6,bug:2 で、最初のステージの敵を差し替える
const devEnemies = DEV ? parseEnemiesParam(params.get('enemies')) : null;
// 起動時はタイトル画面。?title=0 と、開発者の確認用の指定（敵・行動・会話・エンディング・開始ステージ）があるときは直接ステージから
const DEV_DIRECT = DEV && ['enemies', 'ochi', 'onmyo', 'goddess', 'dlg', 'ending', 'stage'].some((k) => params.get(k));
// ?title=0（タイトルを飛ばす。テスト・確認用）は公開用ファイル一式では無効
if ((RELEASE || params.get('title') !== '0') && !DEV_DIRECT) enterTitle();
else loadStage(devEnemies ? { ...progress.stage, enemies: devEnemies } : progress.stage, { talk: !devEnemies });
// ?dev=1&ochi=slash で、落ち武者の行動の確認から始める（chase / slash / sweep / roar / squeeze）
if (DEV && OCHI_SCENARIOS[params.get('ochi')]) dev.ochi(params.get('ochi'));
// ?dev=1&onmyo=block で、陰陽師の行動の確認から始める（ONMYO_SCENARIOS のキー）
if (DEV && ONMYO_SCENARIOS[params.get('onmyo')]) dev.onmyo(params.get('onmyo'));
// ?dev=1&goddess=thunder で、神霊戦の確認から始める（GODDESS_SCENARIOS のキー。Stage 6 へ移る）
if (DEV && GODDESS_SCENARIOS[params.get('goddess')]) dev.goddess(params.get('goddess'));
// ?dev=1&curse=flipV で、呪詛弾の状態異常を固定する（slow / flipV / flipH / flipAll / seal）
if (DEV && CURSE_KINDS.includes(params.get('curse'))) game.forceCurse = params.get('curse');
// ?dev=1&dlg=test_rabbit_prebattle で、会話イベントを再生して始める
if (DEV && params.get('dlg')) {
  const id = params.get('dlg');
  setTimeout(() => dialogue.play(id, { force: true }), 200); // ステージ開始（reset）の処理の後に再生する
}
layout();
if (DEV && params.get('ending') === '1') dev.ending();

// ---- HUD ----
const hud = {
  ratio: $('hud-ratio'), goal: $('hud-goal'), hp: $('hud-hp'), enemies: $('hud-enemies'), decoy: $('hud-decoy'),
  decoyBtn: $('btn-decoy'), decoyLabel: document.querySelector('#btn-decoy .label'),
  talisman: $('hud-talisman'), talismanBtn: $('btn-talisman'), talismanLabel: document.querySelector('#btn-talisman .label'),
  circle: $('hud-circle'), circleBtn: $('btn-circle'), circleLabel: document.querySelector('#btn-circle .label'),
  speed: $('hud-speed'), stageSpeed: $('stage-speed'), curse: $('stage-curse'),
};
const TALISMAN_LABELS = {
  ready: tr('button.talisman.ready'),
  empty: tr('button.talisman.empty'),
  locked: tr('button.talisman.locked'),
}; // 発動中（active）は残り秒数が入るので updateHud で作る
const DECOY_LABELS = {
  ready: tr('button.decoy.ready'),
  placed: tr('button.decoy.placed'),
  active: tr('button.decoy.active'),
  empty: tr('button.decoy.empty'),
  locked: tr('button.decoy.locked'),
};
let lastHud = '';
function updateHud() {
  const p = game.player;
  const ratio = `${(game.ratio * 100).toFixed(1)}%`;
  // 女神ステージ: 神霊の登場前は目標なし（—）、神霊戦では鎮静の浄化率（80%）
  const goal = game.clearRule.type === 'pacifyDeity' && !(game.deity && game.deity.phase !== 'pre')
    ? '/—' : `/${Math.round(game.clearRatio * 100)}%`;
  const hp = '●'.repeat(p.hp) + '○'.repeat(Math.max(0, game.cfg.PLAYER_HP - p.hp));
  const enemies = String(game.aliveEnemies.length);
  const decoy = game.isToolUnlocked('decoy') ? String(game.decoyUses) : '—';
  const status = game.decoyStatus;
  const tStatus = game.talismanStatus;
  const talisman = tStatus === 'locked' ? '—' : String(game.talismanUses);
  const tLabel = tStatus === 'active'
    ? tr('button.talisman.active', { seconds: Math.ceil(game.talismanRemaining) })
    : TALISMAN_LABELS[tStatus];
  const cStatus = game.circleStatus;
  const circle = cStatus === 'locked' ? '—' : String(game.circleUses);
  const cLabel = tr(`button.circle.${cStatus}`, { uses: game.circleUses });
  // 円陣の倍率 × 呪詛（陰陽師の呪詛弾）の減速。呪詛中は「呪」を付ける
  const percent = Math.round(game.playerMoveMult * 100);
  const curseMark = game.curseMult < 1 ? ` ${tr('hud.curseMark')}` : '';
  const speed = `${tr('stage.speed', { percent })}${curseMark}`;
  // 呪詛の状態異常: 名前と残り時間（0.1 秒単位）。封技中は法具のボタン・HUD を無効表示にする
  const curseKind = game.activeCurse;
  const curse = curseKind ? tr('hud.curseTime', { name: CURSE_NAMES[curseKind], seconds: p.curseTime.toFixed(1) }) : '';
  const sealed = game.toolsSealed;
  const key = [ratio, goal, hp, enemies, decoy, status, talisman, tStatus, tLabel, circle, cStatus, cLabel, speed, curse, sealed].join('|');
  if (key === lastHud) return;
  lastHud = key;
  hud.ratio.textContent = ratio;
  hud.goal.textContent = goal;
  hud.hp.textContent = hp;
  hud.enemies.textContent = enemies;
  hud.decoy.textContent = decoy;
  hud.decoyLabel.textContent = DECOY_LABELS[status];
  hud.decoyBtn.dataset.state = status;
  hud.talisman.textContent = talisman;
  hud.talismanLabel.textContent = tLabel;
  hud.talismanBtn.dataset.state = tStatus;
  hud.circle.textContent = circle;
  hud.circleLabel.textContent = cLabel;
  hud.circleBtn.dataset.state = cStatus;
  const slow = game.playerMoveMult < 1;
  hud.speed.textContent = `${percent}%${curseMark}`;
  hud.speed.classList.toggle('slow', slow);
  hud.stageSpeed.textContent = speed;
  hud.stageSpeed.classList.toggle('slow', slow);
  hud.curse.hidden = !curseKind;
  hud.curse.textContent = curse;
  hud.curse.dataset.kind = curseKind || '';
  // 封技: 発動前の法具だけ無効表示（発動中・詠唱中の表示はそのまま）
  const seal = (btn, label, st, busy) => {
    const on = sealed && st !== 'locked' && !busy.includes(st);
    btn.dataset.sealed = on ? '1' : '';
    if (on) label.textContent = tr('button.sealed');
  };
  seal(hud.decoyBtn, hud.decoyLabel, status, ['active']);
  seal(hud.talismanBtn, hud.talismanLabel, tStatus, ['active']);
  seal(hud.circleBtn, hud.circleLabel, cStatus, ['casting']);
  for (const el of [hud.decoy, hud.talisman, hud.circle]) el.classList.toggle('sealed', sealed && el.textContent !== '—');
}

// 開発者用: 会話システムの状態（会話 / 戦闘中・口上 / 待機の数）
const dlgStateEl = $('dev-dlg-state');
let lastDlgState = '';
function updateDialogueState() {
  if (!dlgStateEl) return;
  const s = dialogue.state;
  const text = `会話:${s.story ? `${s.story.id} ${s.story.line}/${s.story.lines}` : '—'} 表示:${s.battle ? `${s.battle.id} ${s.battle.line}/${s.battle.lines}` : '—'} 待機:${s.queue.length}`;
  if (text === lastDlgState) return;
  lastDlgState = text;
  dlgStateEl.textContent = text;
}

// 開発者用: 増援の状態（発動済みか・理由・復活・出し直し待ち・敵の数）
const reinfStateEl = $('dev-reinf-state');
let lastReinfState = '';
function updateReinforceState() {
  if (!reinfStateEl) return;
  const R = game.reinforcements;
  let text = '増援:なし';
  if (R) {
    const parts = R.events.map((ev) => {
      const f = R.fired.get(ev.id);
      return f ? `発動済(${REASON_LABELS[f.reason] || f.reason}: ${f.trigger})` : '未発動';
    });
    text = `増援:${parts.join(',')}${R.revives ? ` 復活${R.revives}` : ''}${R.pending.length ? ` 待機${R.pending.length}` : ''}`;
  }
  text += ` 敵${game.aliveEnemies.length}`;
  if (text === lastReinfState) return;
  lastReinfState = text;
  reinfStateEl.textContent = text;
}

// 開発者用: 神霊戦の状態（段階・神霊の状態・攻撃・霧・領域保全の回数・結果）
const deityStateEl = $('dev-deity-state');
let lastDeityState = '';
function updateDeityState() {
  if (!deityStateEl) return;
  const D = game.deity;
  let text = '';
  if (D) {
    const s = D.state(game);
    const PH = { pre: '登場前', deity: '神霊戦', done: '鎮静' };
    text = `神霊:${PH[s.phase] || s.phase}`;
    if (s.goddess) text += ` ${s.goddess.state}${s.goddess.attack ? ` ${s.goddess.attack}` : ''}${s.goddess.fog ? ' 霧' : ''} 保全${s.preserves}`;
    if (s.victory) text += ` 結果:${s.victory}`;
  }
  if (text === lastDeityState) return;
  lastDeityState = text;
  deityStateEl.textContent = text;
}

/** 増援の会話: 会話システムへの通知は observeGame が行う。dialogueId があれば戦闘中セリフ・口上として流す（ゲームは止めない） */
function playReinforcementDialogue(events) {
  for (const ev of events) {
    if (ev.type !== 'reinforcement' || !ev.dialogueId) continue;
    const def = dialogue.defs.get(ev.dialogueId);
    if (!def) continue;
    if ((def.mode || 'battle') === 'story') {
      console.warn(`[reinforce] ${ev.id}: dialogue "${ev.dialogueId}" is story mode (game would pause) – skipped`);
      continue;
    }
    dialogue.fire(ev.priority != null ? { ...def, priority: ev.priority } : def);
  }
}

let shownOverlay = 'none';
function updateOverlay() {
  let want = 'none';
  if (mode === 'title' || toolUnlock.open) want = 'none'; // アンロック画面の間はクリア画面を出さない
  else if (mode === 'game' && (dialogue.storyActive || talk.active)) want = 'none'; // 会話の間はクリア画面などを出さない
  else if (mode === 'ending') want = ending && ending.finished ? 'ending' : 'none';
  else if (game.state === 'gameover') want = 'gameover';
  else if (game.state === 'clear') {
    const delay = clearInfo && clearInfo.shinshi ? RESCUE_OVERLAY_DELAY : 0;
    if (clearTimer >= delay) want = 'stageClear';
  }
  if (want === shownOverlay) return;
  shownOverlay = want;
  if (want === 'none') {
    overlay.hidden = true;
    overlay.className = '';
    return;
  }
  const title = overlay.querySelector('.ov-title');
  const sub = overlay.querySelector('.ov-sub');
  const btn = $('ov-restart');
  if (want === 'ending') {
    title.textContent = ending.cfg.TITLE;
    sub.textContent = tr('ending.end');
    btn.textContent = tr('ending.restart');
    overlayAction = () => input.requestRestart();
  } else if (want === 'stageClear') {
    title.textContent = tr('result.clear');
    const sh = clearInfo && clearInfo.shinshi;
    const tool = clearInfo && clearInfo.tool;
    sub.textContent = sh
      ? [tr('result.rescued', { name: sh.name }), ...(tool ? [tr('result.tool', { name: tool.name })] : [])].join('\n')
      : tr('result.score', { ratio: (game.ratio * 100).toFixed(1), kills: game.kills });
    const hasNext = !!progress.stage.next;
    btn.textContent = hasNext ? tr('result.next') : tr('result.retry');
    overlayAction = hasNext ? nextStage : () => input.requestRestart();
  } else {
    title.textContent = tr('result.gameover');
    sub.textContent = tr('result.ratio', { ratio: (game.ratio * 100).toFixed(1) });
    btn.textContent = tr('result.retry');
    overlayAction = () => input.requestRestart();
  }
  overlay.className = want === 'stageClear' ? 'clear rescue' : want;
  overlay.hidden = false;
}

// ---- メインループ ----
let last = performance.now();
let acc = 0;
let circleWasHeld = false;
function frameLoop(now) {
  // 更新は固定間隔で刻むので、多少フレームが落ちても速度は変わらない。
  // 長時間止まっていた（タブ切替など）場合だけ上限で打ち切る。
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;

  // 入力の強制解除（画面の回転・pointercancel・フォーカス喪失・ページの非表示）で円陣が離された:
  // 確定せず詠唱を中断する（浄化なし。使用回数と速度の倍率は詠唱開始時の消費のまま）。
  // ここで game.circle が消えるので、後の「離した」処理（releaseCircle）は何もしない（解除の順序に左右されない）
  const circleAborted = input.consumeCircleAbort();
  if (circleAborted && game.circleCasting) game.interruptCircle(input.lastForcedRelease || 'input');

  if (mode === 'title') {
    // タイトル画面: プレイヤーの操作・法具・やり直しは捨てる。本編の game は進めない（時間・判定・記録も動かない）
    input.consumeRestart();
    input.consumeDecoy();
    input.consumeTalisman();
    if (titleScene && !document.hidden) {
      titleScene.update(dt);
      renderer.handleEvents(titleScene.drainEvents());
      capRendererEffects(renderer);
    }
    renderer.draw(dt);
    if (titleLeaving) {
      titleLeaveTimer -= dt;
      if (titleLeaveTimer <= 0) exitTitle();
    }
    syncBgm();
    bgm.update(dt);
    updateOverlay();
    requestAnimationFrame(frameLoop);
    return;
  }

  if (mode === 'game' && (termView.isOpen || zoomOpen())) {
    // 用語の解説（会話・法具の解放画面のリンクから）を開いている間: ゲーム・会話・演出の時間を止める（閉じたら同じ場面・同じセリフから）。
    // 操作・法具・やり直しの入力は捨てる。BGM はそのまま
    input.consumeRestart();
    input.consumeDecoy();
    input.consumeTalisman();
    circleWasHeld = input.circleHeld;
    acc = 0;
    renderer.draw(0);
    syncBgm();
    bgm.update(dt);
    updateOverlay();
    requestAnimationFrame(frameLoop);
    return;
  }

  if (input.consumeRestart()) {
    if (mode === 'ending') exitEnding();
    else loadStage(progress.stage); // 現在のステージをやり直す（救出記録は残る）
    acc = 0;
  }

  if (mode === 'game' && toolUnlock.open) {
    // 法具のアンロック画面: ゲームは止める（クリア後なので通常は止まっている。開発者のプレビュー中も戦闘を進めない）。法具・移動の入力は捨てる
    input.consumeDecoy();
    input.consumeTalisman();
    circleWasHeld = input.circleHeld;
    acc = 0;
  } else if (mode === 'game' && talk.active) {
    // 戦闘前・戦闘後の会話中: プレイヤーの操作・法具は捨てる。ゲームは talk.stepGame だけ（戦闘前は決まった怪異の移動だけ。
    // 戦闘後・確認中は何も進めない）。経過時間・攻撃・召喚・自然発生などのタイマーは進まない
    input.consumeDecoy();
    input.consumeTalisman();
    circleWasHeld = input.circleHeld; // 会話中に押した円陣は、会話の後に詠唱を始めない
    acc += dt;
    while (acc >= STEP) {
      talk.stepGame(game, STEP);
      acc -= STEP;
    }
  } else if (mode === 'game' && dialogue.storyActive) {
    // ストーリー会話中: ゲームは止める（敵 AI・時間も止まる）。法具・移動の入力は捨てる
    input.consumeDecoy();
    input.consumeTalisman();
    circleWasHeld = input.circleHeld; // 会話中に押した円陣は、会話の後に詠唱を始めない
    acc = 0;
  } else if (mode === 'game') {
    if (input.consumeDecoy()) game.useDecoy();
    if (input.consumeTalisman()) game.useTool('talisman'); // 法具の解放管理（unlockedTools）を通して発動
    // 円陣: 押した瞬間に詠唱開始、離した瞬間に確定（長押し）
    // 強制解除のあった回は、新しい詠唱の開始も確定もしない（押し直してから）
    const held = input.circleHeld;
    if (held && !circleWasHeld && !circleAborted) game.useTool('circle');
    if (!held && circleWasHeld && !circleAborted) game.releaseCircle();
    circleWasHeld = held;
    acc += dt;
    while (acc >= STEP) {
      game.update(STEP, input.state());
      acc -= STEP;
    }
    preloadNextStage();
  }
  if (mode === 'game') {
    const events = game.drainEvents();
    // 会話: ゲームの出来事を発動条件へ翻訳し、戦闘中セリフ・口上の時間を進める（ゲームの判定には触れない）
    dialogue.observeGame(game, events);
    playReinforcementDialogue(events);
    dialogue.update(dt);
    dialogueView.update();
    if (DEV) { updateDialogueState(); updateReinforceState(); updateDeityState(); updateBgmState(); }
    renderer.handleEvents(events);
    if (events.some((e) => e.type === 'clear')) {
      // ステージクリア: 囚われていた神使を救出（記録はこの時点で 1 度だけ。重複しない）
      clearInfo = progress.completeStage();
      // 攻略記録（異聞之巻の解放用。進行の判定には使わない）: クリアしたステージと救出した神使
      record.clearStage(clearInfo.stage.id);
      if (clearInfo.id) record.rescue(clearInfo.id);
      clearTimer = 0;
      updateStageBar();
      const info = clearInfo;
      const stage = progress.stage;
      const rescueFx = () => {
        if (info.shinshi && clearInfo === info) renderer.startRescue({ ...info.shinshi, image: stage.rescuedImage });
      };
      // 浄化演出 → 戦闘後の会話（あれば）→ 法具のアンロック画面（新しく解放した法具があれば）→ 救出演出・クリア画面（スキップしても同じ）
      const afterPost = () => {
        if (clearInfo !== info) return; // やり直し・ステージ移動の後は何もしない
        openToolUnlock(info.tool ? info.tool.id : null, rescueFx);
      };
      if (!startPost({ stage, onEnd: afterPost })) afterPost();
    }
    // 浄化演出・戦闘後の会話の間はクリア画面を待たせる
    if (game.state === 'clear' && !dialogue.storyActive && !talk.active && !toolUnlock.open) clearTimer += dt;
    // 本編エンディングは、Stage 6 で女神（神霊）の鎮静成功イベントが出たときだけ。浄化演出・戦闘後の会話があれば終わってから
    if (progress.shouldStartMainEnding(events)) {
      // 勝利の種類（game.victory）は鎮静の時点で決まり、会話の終わりまで変わらない（会話はここで選んで固定）
      const variant = victoryTalkVariant(game.victory);
      if (!startPost({ variant, onEnd: () => startEnding('deityPacified') })) startEnding('deityPacified');
    }
  }
  talk.update(dt);
  talkView.update();
  // 会話・浄化演出の間（ステージタイトルの終了待ちも含む）: 横画面では戦闘用の操作部を隠す（style.css の body.ui-landscape.in-talk）
  document.body.classList.toggle('in-talk', talk.active);

  if (mode === 'ending') {
    input.consumeDecoy(); // エンディング中の道具操作は捨てる
    input.consumeTalisman();
    ending.update(dt);
    ending.drainEvents();
    endingRenderer.draw(ending, dt);
  } else {
    renderer.draw(dt);
    updateHud();
  }
  syncBgm();
  bgm.update(dt);
  updateOverlay();
  requestAnimationFrame(frameLoop);
}
requestAnimationFrame(frameLoop);

// デバッグ用（ブラウザのコンソールから参照できる）
window.__game = game;
window.__input = input;
window.__layout = { get mode() { return layoutMode; }, relayout: layout }; // 画面の種類（pc / portrait / landscape）の確認用
window.__progress = progress;
window.__dev = DEV ? dev : undefined;
window.__dialogue = dialogue;
window.__bgm = bgm; // BGM の確認用（current: 場面の曲・audible: 鳴っている曲・muted）
window.__talk = { director: talk, view: talkView, renderer, toolUnlockLog }; // renderer: ステージタイトル（banner）の確認用
window.__images = { state: imageQueueState }; // 画像の読み込みの確認用
window.__ending = {
  start: DEV ? () => startEnding('dev') : undefined, // 開発者モード以外では起動できない
  get scene() { return ending; },
  get mode() { return mode; },
};
// タイトル画面の確認用（テスト）
window.__title = {
  get scene() { return titleScene; },
  get mode() { return mode; },
  get page() { return titlePage; },
  get leaving() { return titleLeaving; },
  get renderer() { return renderer; },
  start: () => titleAction('start'),
  go: (page) => titleAction(page),
};
// 図鑑の文章の差し替え（開発者モードだけ。編集ツール tools/content-editor のプレビューが使う）。
// 文章データを反映し、開いている図鑑のページを同じ位置のまま作り直す。保存はしない（ゲームの進行・記録にも触れない）
window.__codex = DEV ? {
  get load() { return CODEX_LOAD; },
  get page() { return titlePage; },
  apply(doc) {
    applyCodexText(doc);
    if (mode === 'title' && titlePage !== 'top' && titlePage !== 'codex') showTitlePage(titlePage);
  },
} : undefined;
// 攻略記録・異聞之巻の確認用（テスト・開発者）。記録の書き換えは開発者モードだけ（開発用の保存先 shinkoku.record.dev）
window.__record = {
  get data() { return JSON.parse(JSON.stringify(record.data)); },
  get key() { return record.key; },
  get saveFailed() { return record.saveFailed; },
  get broken() { return record.broken; },
  get hibun() { return record.hibunState; },
  set: DEV ? (data) => { record.replace(data); refreshIbunPage(); } : undefined,
  reset: DEV ? () => { record.reset(); refreshIbunPage(); } : undefined,
};
window.__ibun = {
  termView,
  get load() { return IBUN_LOAD; },
  get view() { return IBUN_VIEW_STATE; },
  zoomOpen,
  closeZoom,
  // 編集ツールのプレビュー用: 構成を差し替えて、開いている異聞之巻のページを作り直す（保存はしない）
  apply: DEV ? (data) => { applyIbun(data); refreshIbunPage(); } : undefined,
  refresh: DEV ? () => refreshIbunPage() : undefined,
};
/** 開いている異聞之巻のページを作り直す（記録・構成が変わったとき。解放されていないページになったら一覧へ） */
function refreshIbunPage() {
  if (mode !== 'title' || !isIbunPage(titlePage)) return;
  showTitlePage(buildBookPage(titlePage) ? titlePage : 'ibun');
}
// 法具のアンロック画面の確認用（テスト）
window.__toolUnlock = { view: toolUnlock, log: toolUnlockLog, preview: DEV ? previewToolUnlock : undefined };
