// 会話・カットインの表示（DOM）。進行は DialogueSystem が持ち、ここは表示だけ。
// - 戦闘中セリフ・口上: プレイエリアの上端に、立ち絵＋名前＋セリフの小さな帯。入力は奪わない（pointer-events: none）
// - ストーリー会話: プレイエリアの下部に会話ウィンドウ。クリック・タップで次へ
// プレイエリア（#frame）の中に置くので、スマートフォンの方向パッド・法具ボタン（#controls）は覆わない。

import { requestImage, IMAGE_PRIORITY } from '../images.js?v=0.9.2-beta';

export class DialogueView {
  /**
   * @param {HTMLElement} frame  プレイエリア（#frame）
   * @param {import('./dialogueSystem.js').DialogueSystem} system
   */
  constructor(frame, system) {
    this.system = system;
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
        this.storyNext.textContent = s.index + 1 < s.total ? `▼ ${s.index + 1}/${s.total}` : '▼ 終わり';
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
        // 同じ行の表示し直しでもフェードインし直す
        this.cut.classList.remove('show');
        void this.cut.offsetWidth;
      }
      this.cut.classList.toggle('show', !!b);
    }
    // 消える少し前にフェードアウト
    if (b) this.cut.classList.toggle('fading', b.duration - b.t < sys.cfg.FADE);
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
