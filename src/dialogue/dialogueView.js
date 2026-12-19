// 会話・カットインの表示（DOM）。進行は DialogueSystem が持ち、ここは表示だけ。
// - 戦闘中セリフ・口上: プレイエリアの上端に、立ち絵＋名前＋セリフの小さな帯。入力は奪わない（pointer-events: none）
// - ストーリー会話: プレイエリアの下部に会話ウィンドウ。クリック・タップで次へ
// プレイエリア（#frame）の中に置くので、スマートフォンの方向パッド・法具ボタン（#controls）は覆わない。
// 豊雲姫尊の口上（2026-12-20）: 上端の帯が主人公に重なるときは、プレイエリアの下端に出す（主人公を隠さない）。
//   出るときに主人公の位置で上か下かを決め、表示中に主人公が帯の下へ入ったら、反対側が空いていれば移す（短い間に行き来しない）。
//   位置だけを変える（文章・表示時間・口上の進行は変えない）。ほかの話し手の戦闘中セリフは上端のまま

import { tr } from '../i18n.js?v=0.10.0-beta';
import { requestImage, IMAGE_PRIORITY } from '../images.js?v=0.10.0-beta';

/** 帯の位置を変える話し手（豊雲姫尊） */
export const MOVABLE_SPEAKERS = ['goddess'];
/** 主人公のまわりに空ける余白（プレイエリアの高さに対する割合。約 1.5 マス）・帯の端からの間隔（CSS の top / bottom と同じ px） */
const CUT_MARGIN = 0.035;
const CUT_EDGE_PX = 6;
/** 表示中に移したあと、次に移せるまでの時間（ミリ秒。行き来しないように） */
const CUT_MOVE_COOLDOWN = 900;

/**
 * 口上の帯を上・下のどちらに出すか（DOM 非依存・単体テスト対象）。
 * @param {{ player: {x:number,y:number}|null, boxH: number, boxL: number, boxR: number, H: number, edge?: number, margin?: number, current?: 'top'|'bottom'|null }} o
 *   player: 主人公の位置（プレイエリアに対する割合 0〜1）。boxH: 帯の高さ（px）。boxL / boxR: 帯の左右の端（割合）。H: プレイエリアの高さ（px）
 * @returns {'top'|'bottom'} current があれば、重なっていない限りそのまま
 */
export function chooseCutPlace({ player, boxH, boxL = 0, boxR = 1, H, edge = CUT_EDGE_PX, margin = CUT_MARGIN, current = null }) {
  const cur = current || 'top';
  if (!player || !(H > 0)) return cur;
  const band = (place) => (place === 'top'
    ? [edge / H - margin, (edge + boxH) / H + margin]
    : [1 - (edge + boxH) / H - margin, 1 - edge / H + margin]);
  const hits = (place) => {
    const [t, b] = band(place);
    return player.y >= t && player.y <= b && player.x >= boxL - margin && player.x <= boxR + margin;
  };
  if (!hits(cur)) return cur;
  const other = cur === 'top' ? 'bottom' : 'top';
  return hits(other) ? cur : other; // 両方に重なる（帯がとても高い）ときは動かさない
}

export class DialogueView {
  /**
   * @param {HTMLElement} frame  プレイエリア（#frame）
   * @param {import('./dialogueSystem.js').DialogueSystem} system
   * @param {{ playerAt?: () => ({x:number,y:number}|null), now?: () => number }} [o]
   *   playerAt: 主人公の位置（プレイエリアに対する割合 0〜1。戦闘中でなければ null）。無ければ口上も上端のまま
   */
  constructor(frame, system, { playerAt = null, now = () => performance.now() } = {}) {
    this.system = system;
    this.playerAt = playerAt;
    this.now = now;
    this.cutPlace = 'top';
    this.cutMovedAt = -Infinity;
    this.root = document.createElement('div');
    this.root.className = 'dlg-root';
    frame.appendChild(this.root);

    // 戦闘中セリフ（カットイン）
    this.cut = el('div', 'dlg-cut');
    this.cutPortrait = el('div', 'dlg-portrait');
    this.cutBody = el('div', 'dlg-body');
    this.cutName = el('div', 'dlg-name');
    this.cutText = el('div', 'dlg-text');
    this.cutBody.append(this.cutName, this.cutText);
    this.cut.append(this.cutPortrait, this.cutBody);

    // ストーリー会話
    this.story = el('div', 'dlg-story');
    this.storyPortrait = el('div', 'dlg-portrait');
    this.storyBody = el('div', 'dlg-body');
    this.storyName = el('div', 'dlg-name');
    this.storyText = el('div', 'dlg-text');
    this.storyNext = el('div', 'dlg-next');
    this.storyBody.append(this.storyName, this.storyText, this.storyNext);
    this.story.append(this.storyPortrait, this.storyBody);
    this.story.setAttribute('role', 'dialog');

    this.root.append(this.cut, this.story);
    this.cutKey = '';
    this.storyKey = '';
    this.onAdvance = null;
    this.story.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.onAdvance) this.onAdvance();
    });
  }

  /** 毎フレーム呼ぶ。表示内容が変わったときだけ DOM を書き換える */
  update() {
    const sys = this.system;
    const s = sys.storyView;
    const sKey = s ? `${s.id}|${s.index}` : '';
    if (sKey !== this.storyKey) {
      this.storyKey = sKey;
      if (s) {
        this.storyName.textContent = s.name;
        this.storyName.hidden = !s.name;
        this.storyText.textContent = s.text;
        this.storyNext.textContent = s.index + 1 < s.total ? `▼ ${s.index + 1}/${s.total}` : tr('talk.storyEnd');
        setPortrait(this.storyPortrait, s.portrait);
        this.story.dataset.side = s.side;
      }
      this.story.classList.toggle('show', !!s);
    }

    const b = sys.battleView;
    // serial: 同じ会話（例: 領域保全の 1 回目→2 回目）が続けて流れても別の表示として書き換える
    const bKey = b ? `${b.id}|${b.serial}|${b.index}` : '';
    if (bKey !== this.cutKey) {
      this.cutKey = bKey;
      if (b) {
        this.cutName.textContent = b.name;
        this.cutName.hidden = !b.name;
        this.cutText.textContent = b.text;
        setPortrait(this.cutPortrait, b.portrait);
        this.cut.dataset.side = b.side;
        this.cut.dataset.mode = b.mode;
        // 新しい行は上端を基準に、主人公に重なるなら下端へ（文章を入れた後の高さで判断する）
        this.cutPlace = 'top';
        this.cut.dataset.place = 'top';
        if (this.movable(b)) this.placeCut(true);
        // 同じ行の表示し直しでもフェードインし直す
        this.cut.classList.remove('show');
        void this.cut.offsetWidth;
      }
      this.cut.classList.toggle('show', !!b);
    }
    else if (b && this.movable(b)) this.placeCut(false);
    // 消える少し前にフェードアウト
    if (b) this.cut.classList.toggle('fading', b.duration - b.t < sys.cfg.FADE);
  }

  /** 位置を変える口上か */
  movable(b) {
    return !!this.playerAt && MOVABLE_SPEAKERS.includes(b.speaker);
  }

  /** 口上の帯を、主人公に重ならない側へ置く。fresh: 新しい行（すぐ決める）。表示中は短い間に行き来しない */
  placeCut(fresh) {
    const H = this.root.clientHeight, W = this.root.clientWidth;
    if (!(H > 0) || !(W > 0)) return;
    const t = this.now();
    if (!fresh && t - this.cutMovedAt < CUT_MOVE_COOLDOWN) return;
    const player = this.playerAt();
    const left = this.cut.offsetLeft;
    const place = chooseCutPlace({ player, boxH: this.cut.offsetHeight, boxL: left / W, boxR: (left + this.cut.offsetWidth) / W, H, current: this.cutPlace });
    if (place === this.cutPlace) return;
    this.cutPlace = place;
    this.cut.dataset.place = place;
    if (!fresh) {
      this.cutMovedAt = t;
      // 移したときは、その場でフェードインし直す（位置が飛んだように見せない）
      this.cut.classList.remove('show');
      void this.cut.offsetWidth;
      this.cut.classList.add('show');
    }
  }
}

function el(tag, cls) {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}

/** 立ち絵: 画像があれば画像、なければ仮の枠（色と一文字）。立ち絵の指定が無ければ枠ごと隠す */
function setPortrait(box, p) {
  const token = (box.imageToken || 0) + 1;
  box.imageToken = token; // 前のセリフの画像が後から届いても、今の立ち絵に出さない
  box.textContent = '';
  box.hidden = !p;
  if (!p) return;
  box.style.setProperty('--pc', p.color);
  box.textContent = p.glyph; // 読み込みが済んでいない・読み込めないときは仮の枠（戦闘は止めない）
  const e = p.src ? requestImage(p.src, IMAGE_PRIORITY.BACKGROUND) : null;
  if (!e) return;
  e.whenDone(() => {
    if (box.imageToken !== token || !e.ok) return;
    const img = new Image();
    img.alt = '';
    img.decoding = 'sync';
    img.src = p.src; // 読み込み・デコード済み
    box.replaceChildren(img);
  });
}
