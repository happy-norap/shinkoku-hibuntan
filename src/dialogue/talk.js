// 戦闘前・戦闘後の会話（アドベンチャー形式）の進行。DOM 非依存（テストから直接動かせる）。
// - TalkScene   : 1 つの会話（セリフの送り・スキップ・話者の強調・終了のフェード）
// - TalkDirector: どの会話を始めるか（ステージの登録）と、会話の間のゲームの止め方
//     'pre'     戦闘前: game.updateTalkAmbient だけを進める（浮遊霊・虫怪・魚妖・黒猫が通常の移動。他はすべて停止）
//     'post'    戦闘後: ゲームは止まったまま（クリア・鎮静の時点で game.update は何もしない）。
//               会話の前に浄化演出（purify.js: 穢れた姿 → 白い光 → 正気に戻った姿）を挟む（startPost）
//   戦闘前の会話はステージタイトルが消え終わるまで 'waiting'（何も表示しない。ゲームは会話中と同じ保持状態）
//     'preview' 開発者の確認: ゲームを止めて表示だけ（記録・フラグには触れない）
import { TALK_CONFIG, TALK_CHARACTERS, STAGE_TALKS, stageTalk } from './talkData.js?v=0.10.0-beta';
import { PurifyFx } from './purify.js?v=0.10.0-beta';

export class TalkScene {
  /**
   * @param {object} o
   * @param {object[]} o.lines   セリフ（talkData.js の形）
   * @param {'pre'|'post'} [o.phase] 立ち絵の既定（pre = 穢れた姿 / post = 正気に戻った姿）
   * @param {string} [o.id]      識別用
   * @param {Function} [o.onEnd] 終わったとき 1 度だけ呼ぶ（reason: 'completed' | 'skipped'）
   */
  constructor({ lines, phase = 'pre', id = '', onEnd = null, wait = null, imageReady = null, characters = TALK_CHARACTERS, config = TALK_CONFIG }) {
    this.lines = (lines || []).filter((l) => l && typeof l.text === 'string');
    this.phase = phase;
    this.id = id;
    this.onEnd = onEnd;
    this.chars = characters;
    this.cfg = config;
    this.index = 0;
    // 'waiting'（ステージタイトルの終了待ち。何も表示しない）| 'open' | 'closing' | 'done'
    this.wait = wait;
    this.state = this.lines.length ? 'open' : 'done';
    this.imageReady = imageReady; // 立ち絵の準備ができたか (src) => boolean（失敗で終わったものも true）。無ければ待たない
    this.loadT = 0;        // 立ち絵を待った時間（ステージタイトルの後）
    this.timedOut = false; // 立ち絵を待ちきれずに始めた
    this.waitT = 0;    // 待った時間
    this.gapT = 0;     // タイトルが消えてからの時間
    this.t = 0;        // 開いてからの時間（表示のフェード用）
    this.closeT = 0;
    this.reason = null;
    this.endCalls = 0;
    // 左右に立つキャラクター: 各側で最初に話す話者
    this.cast = { left: null, right: null };
    for (const l of this.lines) {
      const c = this.chars[l.speaker];
      const side = c ? c.side || 'left' : null;
      if (side && !this.cast[side]) this.cast[side] = l.speaker;
    }
    // 話さない側は聞き手として既定のキャラクター（主人公）を立たせる（セリフがある会話だけ）
    const dc = (this.lines.length && this.cfg.DEFAULT_CAST) || {};
    for (const side of ['left', 'right']) {
      if (!this.cast[side] && dc[side] && this.chars[dc[side]]) this.cast[side] = dc[side];
    }
    // タイトルの終了待ち・立ち絵の読み込み待ち（揃っていれば待たずに始める）
    if (this.state === 'open' && (wait || !this.imagesReady)) this.state = 'waiting';
  }

  /** この会話に出る立ち絵のパス（重複なし） */
  get sources() {
    const out = new Set();
    for (const side of ['left', 'right']) {
      const id = this.cast[side];
      if (!id) continue;
      for (const l of this.lines) out.add(this.portraitSrc(id, l).src);
    }
    out.delete(null);
    return [...out];
  }

  get imagesReady() { return !this.imageReady || this.sources.every((s) => this.imageReady(s)); }

  /** 立ち絵の読み込みを待っている（ステージタイトルの後）。表示用 */
  get loading() { return this.state === 'waiting' && this.loadT > 0; }

  get open() { return this.state === 'open'; }
  get done() { return this.state === 'done'; }
  get line() { return this.lines[Math.min(this.index, this.lines.length - 1)] || null; }

  /** 次のセリフへ。最後のセリフなら会話を閉じる。受け付けたら true */
  advance() {
    if (this.state !== 'open') return false;
    if (this.index + 1 < this.lines.length) this.index++;
    else this.close('completed');
    return true;
  }

  /** 会話を最後まで省略する */
  skip() {
    if (this.state === 'waiting') {
      // タイトルの終了待ち（何も表示していない）: 表示せずにそのまま終える（開発者の「飛ばす」など）
      this.index = this.lines.length - 1;
      this.reason = 'skipped';
      this.finish();
      return true;
    }
    if (this.state !== 'open') return false;
    this.index = this.lines.length - 1;
    this.close('skipped');
    return true;
  }

  close(reason) {
    if (this.state !== 'open') return;
    this.state = 'closing';
    this.reason = reason;
    this.closeT = 0;
    if (!(this.cfg.CLOSE_FADE > 0)) this.finish();
  }

  /** 終了処理（1 度だけ） */
  finish() {
    if (this.state === 'done' && this.endCalls) return;
    this.state = 'done';
    this.endCalls++;
    if (this.onEnd) this.onEnd(this.reason || 'completed');
  }

  update(dt) {
    if (this.state === 'waiting') {
      this.waitT += dt;
      const T = this.cfg.TITLE || {};
      const max = T.WAIT_MAX > 0 ? T.WAIT_MAX : Infinity;
      if (!this.wait || this.gapT > 0 || this.wait() || this.waitT >= max) {
        // 立ち絵が揃うまで始めない（待ちきれなければ仮表示で始める）
        if (!this.imagesReady) {
          this.loadT += dt;
          const lim = (this.cfg.LOAD && this.cfg.LOAD.TALK_MAX) || 0;
          if (this.loadT < lim) return;
          this.timedOut = true;
        }
        this.gapT += dt;
        if (!this.wait || this.gapT >= (T.GAP || 0) || this.waitT >= max) {
          this.state = 'open';
          this.t = 0; // ここからフェードイン（OPEN_FADE）
        }
      }
      return;
    }
    this.t += dt;
    if (this.state === 'closing') {
      this.closeT += dt;
      if (this.closeT >= this.cfg.CLOSE_FADE) this.finish();
    }
  }

  /** 画面全体の不透明度（開くとき・閉じるときのフェード） */
  get fade() {
    if (this.state === 'done' || this.state === 'waiting') return 0;
    if (this.state === 'closing') return this.cfg.CLOSE_FADE > 0 ? Math.max(0, 1 - this.closeT / this.cfg.CLOSE_FADE) : 0;
    return this.cfg.OPEN_FADE > 0 ? Math.min(1, this.t / this.cfg.OPEN_FADE) : 1;
  }

  /** いま話している側（'left' | 'right' | null） */
  get speakerSide() {
    const l = this.line;
    if (!l) return null;
    if (this.cast.left === l.speaker) return 'left';
    if (this.cast.right === l.speaker) return 'right';
    return null;
  }

  /** そのセリフのときのキャラクターの姿 */
  portraitSrc(id, l) {
    const ps = (this.chars[id] || {}).portraits || {};
    const def = this.cfg.DEFAULT_EXPRESSION[this.phase] || 'normal';
    const expr = (l && l.speaker === id && l.expression) || def;
    return { src: ps[expr] || ps.normal || null, expression: ps[expr] ? expr : 'normal' };
  }

  /** 立ち絵の表示内容（キャラクターがいない側は null） */
  portrait(side) {
    const id = this.cast[side];
    if (!id) return null;
    const c = this.chars[id] || {};
    const l = this.line;
    const { src, expression } = this.portraitSrc(id, l);
    const speaking = this.speakerSide === side;
    return {
      id,
      side,
      expression,
      src,
      alpha: speaking ? this.cfg.SPEAKER_ALPHA : this.cfg.LISTENER_ALPHA,
      speaking,
      color: c.color || '#444',
      glyph: c.glyph || (c.name || '?').slice(0, 1),
      layout: { scale: 1, x: 0, y: 0, flip: false, anchorX: 0.5, anchorY: 1, ...(c.layout || {}) },
    };
  }

  /** 表示用の内容 */
  get view() {
    const l = this.line;
    if (!l) return null;
    const c = this.chars[l.speaker] || {};
    return {
      id: this.id,
      phase: this.phase,
      state: this.state,
      timedOut: this.timedOut,
      fade: this.fade,
      name: l.name ?? c.name ?? '',
      text: l.text,
      key: l.key || null, // 文章 ID（用語リンク用。無いセリフもある）
      index: this.index,
      total: this.lines.length,
      last: this.index + 1 >= this.lines.length,
      speakerSide: this.speakerSide,
      left: this.portrait('left'),
      right: this.portrait('right'),
    };
  }
}

export class TalkDirector {
  /**
   * @param {object} [o]
   * @param {object} [o.talks] STAGE_TALKS の差し替え（テスト用）
   */
  constructor({ talks = STAGE_TALKS, characters = TALK_CHARACTERS, config = TALK_CONFIG } = {}) {
    this.talks = talks;
    this.chars = characters;
    this.cfg = config;
    this.scene = null;
    this.mode = null; // 'pre' | 'post' | 'preview' | null
    this.serial = 0;
    this.fx = null;   // 戦闘後の浄化演出（PurifyFx）
    this.dim = 0;     // 戦闘後の背景の暗転（黒の不透明度。0..DIM.ALPHA）
  }

  /**
   * 背景の暗転を進める（update から毎フレーム）。
   *   浄化演出: A は 0 → B で立ち絵のフェードインと同じ曲線で暗くなる → C〜G・戦闘後の会話の間は維持
   *   演出なしの戦闘後の会話: 会話のフェードイン（OPEN_FADE）に合わせて暗くなる
   *   解除: 戦闘後の会話が閉じ始めたとき（会話が無ければ G で立ち絵が消え始めたとき）から RELEASE 秒で 0 へ
   */
  updateDim(dt) {
    const D = this.cfg.DIM;
    if (!D || D.ENABLED === false || !(D.ALPHA > 0)) { this.dim = 0; return; }
    const A = D.ALPHA;
    const fx = this.fx;
    const s = this.scene;
    const release = () => { this.dim = D.RELEASE > 0 ? Math.max(0, this.dim - (A / D.RELEASE) * dt) : 0; };
    if (fx) {
      const ph = fx.phase;
      if (ph === 'linger') this.dim = 0;
      else if (ph === 'appear') this.dim = A * fx.portraitAlpha; // 立ち絵のフェードインと同期
      else if (ph === 'toTalk' && !fx.toTalk) release();          // 会話が無い: 立ち絵が消えるのに合わせて解除
      else this.dim = A;
    } else if (s && s.phase === 'post') {
      if (s.state === 'open') this.dim = Math.max(this.dim, A * s.fade); // 会話のフェードインと同期（演出の後は維持）
      else release();
    } else {
      release();
    }
  }

  /** 会話中・浄化演出中か（ゲームの通常の更新・入力を止める） */
  get active() { return !!this.scene || !!this.fx; }

  /** ステージタイトルの終了を待っているか（戦闘前。何も表示しない） */
  get waiting() { return !!this.scene && this.scene.state === 'waiting'; }

  /** このステージにその会話が登録されているか */
  has(stageId, phase) { return !!stageTalk(stageId, phase, this.talks); }

  /**
   * ステージの会話を始める。登録がなければ何もしないで false。
   * @param {'pre'|'post'} phase
   * @param {string} stageId
   * @param {object} [o]
   * @param {boolean} [o.preview] 開発者の確認（ゲームを止めて表示だけ。終了時の処理は onEnd だけ）
   * @param {Function} [o.onEnd]  終わったとき 1 度だけ呼ぶ（cancel では呼ばない）
   */
  start(phase, stageId, { preview = false, onEnd = null, wait = null, variant = null, imageReady = null } = {}) {
    const lines = stageTalk(stageId, phase, this.talks, variant);
    if (!lines) return false;
    return this.play(lines, { phase, mode: preview ? 'preview' : phase, id: `${stageId}:${phase}`, onEnd, wait, imageReady });
  }

  /**
   * 任意のセリフで会話を始める（開発者の立ち絵の確認など）。
   * wait: () => boolean。true になるまで何も表示しない（戦闘前: ステージタイトルが消え終わるまで）
   */
  play(lines, { phase = 'pre', mode = 'preview', id = 'custom', onEnd = null, wait = null, imageReady = null, config = this.cfg, keepFx = false } = {}) {
    if (!keepFx) this.cancel();
    const serial = keepFx ? this.serial : ++this.serial;
    const scene = new TalkScene({
      lines, phase, id, characters: this.chars, config, imageReady,
      wait: wait && this.cfg.TITLE && this.cfg.TITLE.WAIT === false ? null : wait,
      onEnd: (reason) => {
        if (this.scene === scene) { this.scene = null; this.mode = null; }
        if (serial === this.serial && onEnd) onEnd(reason);
      },
    });
    if (scene.done) return false;
    this.scene = scene;
    this.mode = mode;
    return true;
  }

  /**
   * 戦闘後: 浄化演出（purify.js）→ 戦闘後の会話。どちらも無ければ何もしないで false。
   * @param {string} stageId
   * @param {object} o
   * @param {string|null} o.charId   浄化される神使・神霊（null・立ち絵が無いなら演出を省いて会話だけ）
   * @param {boolean} [o.preview]    開発者の確認（記録・フラグには触れない。終了時の処理は onEnd だけ）
   * @param {boolean} [o.talk]       false なら演出だけ（開発者の確認）
   * @param {boolean} [o.skipFx]     演出を省く（開発者の確認）
   * @param {Function} [o.imageReady] 画像の読み込みが終わったか
   * @param {Function} [o.onEnd]     会話（無ければ演出）が終わったとき 1 度だけ（cancel では呼ばない）
   */
  startPost(stageId, { charId = null, preview = false, talk = true, skipFx = false, imageReady = null, onEnd = null, variant = null } = {}) {
    // variant: 会話の分岐（神霊の鎮静: 'normal' 通常勝利 / 'overwhelming' 完勝）。始めた時点で決めて最後まで変えない
    const lines = talk ? stageTalk(stageId, 'post', this.talks, variant) : null;
    const c = charId ? this.chars[charId] : null;
    const P = this.cfg.PURIFY;
    const useFx = !!(c && c.portraits && P && P.ENABLED !== false && !skipFx);
    if (!useFx) {
      if (!lines) return false;
      return this.play(lines, { phase: 'post', mode: preview ? 'preview' : 'post', id: `${stageId}:post`, onEnd, imageReady });
    }
    this.cancel();
    const serial = ++this.serial;
    const mode = preview ? 'preview' : 'post';
    const done = (reason) => { if (serial === this.serial && onEnd) onEnd(reason); };
    // 戦闘後の会話は演出の続きで始まるので、会話の立ち絵も演出の前に揃えておく
    const needs = lines ? new TalkScene({ lines, phase: 'post', characters: this.chars, config: this.cfg }).sources : [];
    const fx = new PurifyFx({
      needs,
      charId, character: c, toTalk: !!lines, imageReady, config: this.cfg,
      onPhase: (ph) => {
        if (ph !== 'toTalk' || !lines || serial !== this.serial) return;
        // G: 会話を始める（会話ウインドウ・主人公は G の時間でフェードイン。右の立ち絵は演出の立ち絵が移動して受け渡す）
        this.play(lines, {
          phase: 'post', mode, id: `${stageId}:post`, keepFx: true,
          config: { ...this.cfg, OPEN_FADE: fx.duration('toTalk') },
          onEnd: done,
        });
        if (fx.timedOut && this.scene) this.scene.timedOut = true; // 間に合わない立ち絵は会話でも仮表示
      },
      onEnd: () => {
        if (this.fx === fx) this.fx = null;
        if (!lines) {
          this.mode = null;
          done('completed');
        }
      },
    });
    this.fx = fx;
    this.mode = mode;
    return true;
  }

  /** 会話を捨てる（リスタート・ステージの切り替え）。終了時の処理は呼ばない */
  cancel() {
    this.serial++;
    this.scene = null;
    this.fx = null;
    this.mode = null;
    this.dim = 0; // やり直し・ステージ切り替え・エンディング: 暗転を残さない
  }

  // 浄化演出の間は会話を進められない（演出の後に会話が始まる）
  advance() { return this.scene && !this.fx ? this.scene.advance() : false; }
  skip() { return this.scene && !this.fx ? this.scene.skip() : false; }

  /** 演出を最後まで飛ばす（開発者の確認用） */
  skipFx() {
    if (!this.fx) return false;
    this.fx.skipAll();
    return true;
  }

  /** 会話の時間を進める（終了のフェードが終わったら onEnd） */
  update(dt) {
    if (this.fx) this.fx.update(dt);
    if (this.scene) this.scene.update(dt);
    // 最初のフレームの dt は負になりうる（requestAnimationFrame の時刻が読み込み時の performance.now より前）。暗転は 0 から増やさない
    this.updateDim(Math.max(0, dt));
  }

  /**
   * 会話の間のゲームの 1 ステップ（通常の game.update の代わり）。
   * 戦闘前は決まった怪異の移動だけを進める。戦闘後・確認中は何もしない（ゲームは止まったまま）
   */
  stepGame(game, dt) {
    if (this.mode === 'pre' && game.updateTalkAmbient) game.updateTalkAmbient(dt);
  }

  get view() {
    return this.scene ? this.scene.view : null;
  }

  /** 画像の読み込みを待っている時間（秒）。待っていなければ 0。表示用 */
  get loadingT() {
    if (this.fx) return this.fx.started ? 0 : this.fx.gateT;
    return this.scene && this.scene.loading ? this.scene.loadT : 0;
  }

  /** 浄化演出の表示内容（無ければ null） */
  get fxView() {
    return this.fx ? this.fx.view : null;
  }
}
