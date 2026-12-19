// 戦闘後の浄化演出（DOM 非依存。表示は talkView.js）。
//   A linger  撃破・鎮静の余韻（ゲームは止まったまま・フィールドはそのまま。何も出さない）
//   B appear  穢れた姿（corrupted_portrait）がフィールド中央にフェードイン
//   C light   体から白い光が広がって画面全体を覆う（点滅させない。光の量は増えるだけ）
//   D white   真っ白のまま保つ。入った瞬間に立ち絵を正気に戻った姿（normal_portrait）へ切り替える
//   E fade    光が消えて正気に戻った姿が見える（位置・大きさは変えない）
//   F after   正気に戻った姿の余韻
//   G toTalk  立ち絵が中央から右の位置へ移動（会話があれば主人公と会話ウインドウが現れる。無ければ立ち絵が消える）
// 始める前に、穢れた姿・正気に戻った姿・続く会話の立ち絵がすべて揃うのを待つ（LOAD.PURIFY_MAX まで。待つ間は A の手前で何も出さない）
// 秒は TALK_CONFIG.PURIFY。立ち絵の読み込みが間に合わなければ A・D を最大 LOAD_WAIT_MAX 秒だけ延ばす（空白・ちらつきを出さない）
import { TALK_CONFIG } from './talkData.js?v=0.10.0-beta';

export const PURIFY_PHASES = ['linger', 'appear', 'light', 'white', 'fade', 'after', 'toTalk'];
const DUR_KEY = { linger: 'LINGER', appear: 'APPEAR', light: 'LIGHT', white: 'WHITE', fade: 'FADE', after: 'AFTER', toTalk: 'TO_TALK' };

const clamp01 = (v) => Math.max(0, Math.min(1, v));
/** なめらかな加減速（0→1） */
export const smooth = (k) => { const x = clamp01(k); return x * x * (3 - 2 * x); };

export class PurifyFx {
  /**
   * @param {object} o
   * @param {string} o.charId           浄化される神使・神霊（TALK_CHARACTERS のキー）
   * @param {object} [o.character]      TALK_CHARACTERS[charId]
   * @param {boolean} [o.toTalk]        G の後に会話が続くか（false なら G で立ち絵が消える）
   * @param {(src: string) => boolean} [o.imageReady] 画像の読み込みが終わったか（失敗も「終わった」）。無ければ常に true
   * @param {Function} [o.onPhase]      段階が変わったとき (phase) => void
   * @param {Function} [o.onEnd]        G が終わったとき 1 度だけ
   */
  constructor({ charId, character = null, toTalk = false, imageReady = null, needs = [], onPhase = null, onEnd = null, config = TALK_CONFIG }) {
    this.charId = charId;
    this.character = character || {};
    this.toTalk = toTalk;
    this.imageReady = imageReady || (() => true);
    this.onPhase = onPhase;
    this.onEnd = onEnd;
    this.cfg = config;
    this.P = config.PURIFY;
    this.index = 0;
    this.t = 0;          // いまの段階の経過時間
    this.elapsed = 0;    // 全体の経過時間
    this.swapped = false;   // 正気に戻った姿へ切り替えたか
    this.swapWhite = null;  // 切り替えた瞬間の白の量（テスト用。1 = 完全に白い）
    this.finished = false;
    this.endCalls = 0;
    // 画像の準備待ち（演出の時間は進めない）
    this.needs = [...new Set([this.srcs.corrupted, this.srcs.normal, ...needs].filter(Boolean))];
    this.started = false;
    this.gateT = 0;
    this.timedOut = false; // 待ちきれずに仮表示で始めた
  }

  get phase() { return this.finished ? 'done' : PURIFY_PHASES[this.index]; }
  get done() { return this.finished; }
  duration(phase = this.phase) { return Math.max(0, +this.P[DUR_KEY[phase]] || 0); }

  get srcs() {
    const ps = this.character.portraits || {};
    return { corrupted: ps.corrupted || ps.normal || null, normal: ps.normal || ps.corrupted || null };
  }
  get expression() { return this.swapped ? 'normal' : 'corrupted'; }
  get src() { return this.srcs[this.expression]; }

  ready(src) { return !src || !!this.imageReady(src); }

  /** その段階を終えてよいか（時間 + 画像の読み込み） */
  canLeave() {
    const d = this.duration();
    if (this.t < d) return false;
    const wait = Math.max(0, +this.P.LOAD_WAIT_MAX || 0);
    if (this.phase === 'linger') return this.ready(this.srcs.corrupted) || this.t >= d + wait;
    if (this.phase === 'white') return this.ready(this.srcs.normal) || this.t >= d + wait;
    return true;
  }

  /** 画面の白さ（光の濃さ × 広がり。1 = 完全に白く覆われている） */
  get coverage() { return Math.min(this.white, this.spread); }

  enter(i) {
    const coverBefore = this.coverage; // 前の段階の終わりの白さ
    this.index = i;
    this.t = 0;
    if (this.phase === 'white' && !this.swapped) {
      // 画面が完全に白くなってから切り替える（切り替わる瞬間は見えない）
      this.swapWhite = coverBefore;
      this.swapped = true;
    }
    if (this.onPhase) this.onPhase(this.phase);
  }

  update(dt) {
    if (this.finished) return;
    if (!this.started) {
      const ok = this.needs.every((s) => this.ready(s));
      if (!ok) {
        this.gateT += dt;
        if (this.gateT < ((this.cfg.LOAD && this.cfg.LOAD.PURIFY_MAX) || 0)) return;
        this.timedOut = true;
      }
      this.started = true;
    }
    this.t += dt;
    this.elapsed += dt;
    // 長いフレーム（タブの切り替えなど）でも段階を飛ばしすぎない: 1 回の更新で進めるのは時間を使い切った段階だけ
    let guard = 0;
    while (!this.finished && this.canLeave() && guard++ < PURIFY_PHASES.length) {
      const over = this.t - this.duration();
      if (this.index + 1 >= PURIFY_PHASES.length) {
        this.finish();
        break;
      }
      this.enter(this.index + 1);
      // 持ち越すのはこのフレームで超えた分だけ（読み込み待ちで延ばした時間は持ち越さない）
      this.t = Math.max(0, Math.min(over, dt, this.duration()));
    }
  }

  /** 演出を最後まで飛ばす（開発者の確認用） */
  skipAll() {
    if (this.finished) return;
    this.started = true;
    if (!this.swapped) { this.swapWhite = 1; this.swapped = true; }
    // G に入ったことを知らせてから終える（会話があればここで始まる）
    const last = PURIFY_PHASES.length - 1;
    if (this.index < last) this.enter(last);
    this.t = this.duration();
    this.finish();
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    this.endCalls++;
    if (this.onEnd) this.onEnd();
  }

  /** 段階の進み具合（0..1） */
  get k() {
    const d = this.duration();
    return d > 0 ? clamp01(this.t / d) : 1;
  }

  /** 白い光の広がり（0 = 無し → 1 = 画面全体を覆う） */
  get spread() {
    switch (this.phase) {
      case 'linger': case 'appear': return 0;
      case 'light': return smooth(this.k);
      default: return 1;
    }
  }

  /** 白の濃さ（光の層の不透明度。0..1） */
  get white() {
    switch (this.phase) {
      case 'linger': case 'appear': return 0;
      case 'light': return clamp01(this.k * 4); // 立ち上がりだけ少し早く（以後は広がりで覆う）
      case 'white': return 1;
      case 'fade': return 1 - smooth(this.k);
      default: return 0;
    }
  }

  /** 画面が完全に白く覆われているか */
  get whiteout() { return this.phase === 'white' || (this.phase === 'light' && this.k >= 1); }

  /** 立ち絵の明るさの増分（光に包まれている間だけ明るくなる） */
  get glow() {
    const g = +this.P.GLOW || 0;
    switch (this.phase) {
      case 'light': return g * smooth(this.k);
      case 'white': return g;
      case 'fade': return g * (1 - smooth(this.k));
      default: return 0;
    }
  }

  /** 中央の立ち絵の不透明度 */
  get portraitAlpha() {
    switch (this.phase) {
      case 'linger': return 0;
      case 'appear': return smooth(this.k);
      case 'toTalk': return this.toTalk ? 1 : 1 - smooth(this.k);
      case 'done': return this.toTalk ? 1 : 0;
      default: return 1;
    }
  }

  /** 中央 → 右の位置への移動（0..1。会話が無いときは動かさない） */
  get slide() {
    if (!this.toTalk) return 0;
    if (this.phase === 'toTalk') return smooth(this.k);
    return this.phase === 'done' ? 1 : 0;
  }

  get view() {
    return {
      charId: this.charId,
      phase: this.phase,
      src: this.src,
      expression: this.expression,
      alpha: this.portraitAlpha,
      spread: this.spread,
      white: this.white,
      glow: this.glow,
      slide: this.slide,
      toTalk: this.toTalk,
      timedOut: this.timedOut,
      color: this.character.color || '#444',
      glyph: this.character.glyph || (this.character.name || '?').slice(0, 1),
      layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1, ...(this.character.layout || {}) },
    };
  }
}
