// エンディングの進行（タイムライン）。描画や DOM に依存しない。
// 描画側は、ここが計算する値（calm, fog, light, dialogue など）を読むだけにする。
import { ENDING_CONFIG } from './config.js?v=0.10.0-beta';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (x) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

export class EndingScene {
  /**
   * @param {object} [opts]
   * @param {object} [opts.config]  ENDING_CONFIG の一部を上書き
   * @param {Array}  [opts.rescued] 救出された女性のリスト（省略時は設定の RESCUED_WOMEN）
   */
  constructor(opts = {}) {
    this.cfg = { ...ENDING_CONFIG, ...(opts.config || {}) };
    this.scenes = this.cfg.SCENES;
    this.rescued = opts.rescued || this.cfg.RESCUED_WOMEN;
    this.index = 0;
    this.t = 0;        // 現在のシーン内の経過秒
    this.total = 0;    // エンディング全体の経過秒
    this.finished = false;
    this.events = [{ type: 'sceneStart', id: this.scenes[0].id }];
  }

  get scene() {
    return this.finished ? null : this.scenes[this.index];
  }

  /** 'lastBarrier' | 'recovery' | 'rescued' | 'jichin' | 'end' */
  get sceneId() {
    return this.finished ? 'end' : this.scenes[this.index].id;
  }

  update(dt) {
    if (this.finished) {
      this.t += dt; // 終了画面での経過（「成就」の文字を消していく）
      return;
    }
    this.t += dt;
    this.total += dt;
    while (!this.finished && this.t >= this.scenes[this.index].duration) {
      this.t -= this.scenes[this.index].duration;
      this.nextScene();
    }
  }

  nextScene() {
    this.index++;
    if (this.index >= this.scenes.length) {
      this.finished = true;
      this.t = 0;
      this.events.push({ type: 'sceneStart', id: 'end' });
      this.events.push({ type: 'finish' });
    } else {
      this.events.push({ type: 'sceneStart', id: this.scenes[this.index].id });
    }
  }

  /** タップ / キーで次のシーンへ進める。進めたら true */
  advance() {
    if (this.finished || this.t < this.cfg.MIN_SKIP) return false;
    this.t = 0;
    this.nextScene();
    return true;
  }

  drainEvents() {
    const ev = this.events;
    this.events = [];
    return ev;
  }

  // ------------------------------------------------------------------
  // 描画用の値（すべて 0〜1 など）
  // ------------------------------------------------------------------

  /** 神霊の穏やかさ。0 = 怒りに飲まれた姿、1 = 本来の姿 */
  get calm() {
    const id = this.sceneId;
    if (id === 'lastBarrier') return 0;
    if (id === 'recovery') return smooth(this.t / this.scene.transformEnd);
    return 1;
  }

  /** 神霊を覆う黒紫の霊障の濃さ（シーン1で崩れていく） */
  get shroud() {
    if (this.sceneId !== 'lastBarrier') return 0;
    return 1 - smooth(this.t / this.scene.duration);
  }

  /** 画面全体を覆う霊障の濃さ */
  get fog() {
    const id = this.sceneId;
    const s = this.scene;
    if (id === 'lastBarrier') return 1 - 0.3 * smooth(this.t / s.duration);
    if (id === 'recovery') return 0.7 - 0.1 * smooth(this.t / s.duration);
    if (id === 'rescued') return 0.6 - 0.1 * smooth(this.t / s.duration);
    if (id === 'jichin') return 0.5 * (1 - smooth(this.t / s.fogClearEnd));
    return 0;
  }

  /** 白・金色の穏やかな光の強さ */
  get light() {
    const id = this.sceneId;
    const s = this.scene;
    if (id === 'lastBarrier') return 0.3 * smooth((this.t - s.duration * 0.35) / (s.duration * 0.65));
    if (id === 'recovery') return 0.3 + 0.15 * this.calm;
    if (id === 'rescued') return 0.45;
    if (id === 'jichin') return 0.45 + 0.55 * smooth(this.t / 3);
    return 1;
  }

  /** 神霊のお辞儀の深さ */
  get bow() {
    const id = this.sceneId;
    const s = this.scene;
    if (id === 'rescued') return smooth((this.t - s.bowAt) / s.bowDuration);
    if (id === 'jichin') return 1 - smooth(this.t / 1.5);
    return 0;
  }

  /**
   * 神霊の視線。x: -1(左)〜1(右)、down: 0(正面)〜1(主人公＝画面下を見る)
   */
  get gaze() {
    const id = this.sceneId;
    const s = this.scene;
    if (id === 'recovery') return { x: 0, down: smooth((this.t - s.transformEnd * 0.6) / 1.2) };
    if (id === 'rescued') {
      if (this.t < s.lookBackAt) {
        // 女性たちを見渡す
        const k = smooth(this.t / 0.8) * (1 - smooth((this.t - (s.lookBackAt - 0.6)) / 0.6));
        return { x: Math.sin(this.t * 1.6) * k, down: 0.15 * (1 - k) };
      }
      return { x: 0, down: smooth((this.t - s.lookBackAt) / 0.6) };
    }
    if (id === 'jichin' || id === 'end') return { x: 0, down: 0.3 };
    return { x: 0, down: 0 };
  }

  /** i 番目の女性の不透明度（シーン3で順に現れ、以後は表示されたまま） */
  womanAlpha(i) {
    const id = this.sceneId;
    if (id === 'lastBarrier' || id === 'recovery') return 0;
    if (id !== 'rescued') return 1;
    const s = this.scene;
    return smooth((this.t - (s.womenStart + i * s.womenStagger)) / s.womenFade);
  }

  get rescuedCount() {
    return this.rescued.length;
  }

  /** 表示中のセリフ。{ speaker, text(全文), visible(表示済み部分) } または null */
  get dialogue() {
    const id = this.sceneId;
    const s = this.scene;
    let text = null;
    let since = 0;
    if (id === 'recovery' && this.t >= s.lineAt) {
      text = this.cfg.LINES.recognition;
      since = this.t - s.lineAt;
    } else if (id === 'rescued' && this.t >= s.lineAt) {
      text = this.cfg.LINES.thanks;
      since = this.t - s.lineAt;
    }
    if (!text) return null;
    const chars = [...text];
    const n = Math.min(chars.length, Math.floor(since * this.cfg.CHARS_PER_SEC) + 1);
    return { speaker: this.cfg.SPEAKER, text, visible: chars.slice(0, n).join(''), complete: n >= chars.length };
  }

  /** 画面中央の文字。{ text, alpha } または null */
  get centerText() {
    const id = this.sceneId;
    if (id === 'end') {
      // 終了画面ではタイトルと重ならないよう、ゆっくり消す
      const a = 1 - smooth(this.t / 1.2);
      return a > 0 ? { text: this.cfg.CENTER_TEXT, alpha: a } : null;
    }
    if (id !== 'jichin') return null;
    const s = this.scene;
    if (this.t < s.textAt) return null;
    return { text: this.cfg.CENTER_TEXT, alpha: smooth((this.t - s.textAt) / s.textFade) };
  }
}

/**
 * ゲームのイベント列から、エンディングを始めるべきかを判定する。
 * 神霊（isDeity の敵）の鎮静成功イベントだけが対象。通常のクリアでは始まらない。
 */
export function shouldStartEnding(events) {
  return events.some((e) => e.type === 'pacify' && e.deity === true);
}
