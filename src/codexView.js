// 法具のアンロック画面と図鑑（法術之巻・怪異之巻）の表示（2026-11-27）。
// 解説は src/codexData.js（アンロック画面と法術之巻で同じデータ。文章は content/ja/codex.json）。
// 文章は textContent で入れる（HTML として解釈しない）。空欄の項目は見出しごと出さない。怪異のアイコンは src/codexIcons.js（既存の描画）。
// どちらも表示だけで、法具の解放・進行・記録には触れない。
import { TOOL_CODEX, TOOL_ORDER, BASIC_GUIDE, ENEMY_CODEX, ENEMY_CLASSES, CLASS_LABELS, CODEX_LABELS } from './codexData.js?v=0.10.0-beta';
import { textToBlocks, isBlank, ENEMY_CAUTION_LABELS } from './codexText.js?v=0.10.0-beta';
import { tr } from './i18n.js?v=0.10.0-beta';
import { drawEnemyIcon } from './codexIcons.js?v=0.10.0-beta';
import { requestImage, whenDecoded, IMAGE_PRIORITY } from './images.js?v=0.10.0-beta';
import { linkedBlocks } from './ibunView.js?v=0.10.0-beta'; // 異聞之巻の用語リンク（content/ibun.json の links。Phase 3）

const FIGURE_TIMEOUT = 30; // 図の読み込みを待つ上限（秒）。超えたら「読み込めませんでした」（後から届けば絵を出す）
const UNLOCK_WAIT_MAX = 10; // 法具解放画面を出すまで絵を待つ上限（秒）

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

/** 縦横比を保って枠に収める法具のイラスト（読み込めなくても説明は読める） */
export function toolFigure(tool) {
  const fig = el('div', 'cx-figure');
  const img = el('img');
  img.alt = tool.name;
  img.decoding = 'async';
  img.draggable = false;
  const fail = el('div', 'cx-figure-fail', tr('codex.figureFailed'));
  fail.hidden = true;
  const wait = el('div', 'cx-figure-wait', tr('codex.figureWait'));
  img.hidden = true;
  fig.dataset.state = 'loading';
  fig.append(img, wait, fail);
  // 読み込みとデコードが終わってから出す（この図だけに反映するので、別の項目を開いた後に届いても混ざらない）
  const set = (state) => {
    fig.dataset.state = state;
    img.hidden = state !== 'loaded';
    fail.hidden = state !== 'failed';
    wait.hidden = state !== 'loading';
  };
  const timer = setTimeout(() => { if (fig.dataset.state === 'loading') set('failed'); }, FIGURE_TIMEOUT * 1000);
  const e = requestImage(tool.image, IMAGE_PRIORITY.OPEN);
  e.whenDone(() => {
    clearTimeout(timer);
    if (!e.ok) { set('failed'); return; }
    img.src = tool.image;
    whenDecoded(img, (ok) => set(ok ? 'loaded' : 'failed'));

  });
  return fig;
}

/**
 * 文章を表示の要素にする（改行はそのまま、空行は段落の区切り = 少し間を空ける、行頭「- 」「・」は箇条書き、「## 」は小見出し。src/codexText.js の textToBlocks）。
 * @param {string} text  @param {string} [pClass] 段落の class（既定 cx-text）
 * @param {string|null} [key] 文章の ID（'codex:enemies.wisp.description' など）。あれば異聞之巻の用語リンクを付ける（表示する文字は同じ）
 * @returns {HTMLElement[]}
 */
export function textBlocks(text, pClass = 'cx-text', key = null) {
  if (key) return linkedBlocks(text, pClass, { key });
  return textToBlocks(text).flatMap((b) => {
    if (b.type === 'p') return b.text.split(/\n(?:[ \t　]*\n)+/).map((t) => el('p', pClass, t));
    if (b.type === 'h') return el('div', 'cx-subhead', b.text);
    const ul = el('ul', 'cx-list');
    for (const t of b.items) ul.appendChild(el('li', null, t));
    return ul;
  });
}

/** 解説の 1 項目（見出し + 本文）。本文が空欄なら null（見出しごと出さない）。見出しが空欄なら本文だけ */
function section(head, text, key = null) {
  if (isBlank(text)) return null;
  const s = el('div', 'cx-sec');
  if (!isBlank(head)) s.appendChild(el('div', 'cx-sec-head', head));
  s.append(...textBlocks(text, 'cx-text', key));
  return s;
}
/** null を除いて加える */
const add = (parent, ...nodes) => { for (const n of nodes) if (n) parent.appendChild(n); };

/**
 * 法具の解説の本体（名称・イラスト・紹介文・効果・使用回数・操作方法・注意事項。対象・持続時間は空欄なので出ない）。アンロック画面と法術之巻で共通。
 * @param {string} id 法具 ID
 */
export function buildToolBody(id) {
  const t = TOOL_CODEX[id];
  const box = el('div', 'cx-tool');
  box.dataset.tool = id;
  const L = CODEX_LABELS;
  box.appendChild(el('div', 'cx-name', t.name));
  box.appendChild(toolFigure(t));
  const k = (f) => `codex:tools.${id}.${f}`;
  add(box, ...textBlocks(t.intro, 'cx-intro', k('intro')));
  add(box, section(L.toolEffect, t.effect, k('effect')), section(L.toolTarget, t.target, k('target')), section(L.toolDuration, t.duration, k('duration')), section(L.toolUses, t.uses, k('uses')));
  // 操作: PC・スマホのうち空欄の行は出さない（両方空欄なら見出しごと出さない）
  const rows = [[L.toolPc, t.pc], [L.toolMobile, t.mobile]].filter(([, v]) => !isBlank(v));
  if (rows.length || !isBlank(t.opsNote)) {
    const ops = el('div', 'cx-sec');
    if (!isBlank(L.toolOps)) ops.appendChild(el('div', 'cx-sec-head', L.toolOps));
    if (rows.length) {
      const tbl = el('div', 'cx-ops');
      for (const [k, v] of rows) tbl.append(el('span', 'cx-ops-k', k), el('span', 'cx-ops-v', v));
      ops.appendChild(tbl);
    }
    ops.append(...textBlocks(t.opsNote, 'cx-text', k('opsNote'))); // PC・スマホ共通の説明
    box.appendChild(ops);
  }
  add(box, section(L.toolNotes, t.notes, k('notes')));
  return box;
}

// ------------------------------------------------------------------ 法具のアンロック画面
/**
 * 戦闘後の会話の後・救出演出の前に出す。閉じる処理は 1 度だけ。
 * 「先へ進む」ボタン（クリック・タップ）・Enter・Space で閉じる（開いてすぐの入力は受け付けない = 前の画面の入力を持ち越さない）。
 */
export class ToolUnlockView {
  /** @param {HTMLElement} parent #frame  @param {{ minOpen?: number }} [o] */
  constructor(parent, { minOpen = 0.4 } = {}) {
    this.minOpen = minOpen;
    this.root = el('div', 'tu-root');
    this.root.id = 'tool-unlock';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.panel = el('div', 'tu-panel');
    this.head = el('div', 'tu-head', tr('unlock.head'));
    this.scroll = el('div', 'tu-scroll scroll-y');
    this.btn = el('button', 'tu-next', tr('unlock.next'));
    this.btn.type = 'button';
    this.panel.append(this.head, this.scroll, this.btn);
    this.root.appendChild(this.panel);
    this.note = el('div', 'img-loading', tr('unlock.wait')); // 絵を待つ間の控えめな表示
    this.note.hidden = true;
    this.root.appendChild(this.note);
    this.pending = false; // 絵を待っている（まだ画面を見せていない・閉じられない）
    this.token = 0;
    parent.appendChild(this.root);
    this.toolId = null;
    this.onClose = null;
    this.openedAt = 0;
    this.closeCount = 0; // テスト用: 閉じた回数
    this.btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.close(); });
    // パネルの外のタップ・クリックは下の画面へ渡さない（閉じもしない）
    for (const t of ['pointerdown', 'click']) this.root.addEventListener(t, (e) => e.stopPropagation());
  }

  get open() { return !this.root.hidden; }

  /** @param {string} toolId @param {() => void} onClose */
  show(toolId, onClose) {
    if (!TOOL_CODEX[toolId]) { if (onClose) onClose(); return false; }
    this.toolId = toolId;
    this.onClose = onClose;
    this.scroll.replaceChildren(buildToolBody(toolId));
    this.scroll.scrollTop = 0;
    this.root.hidden = false;
    this.root.classList.remove('closing');
    this.openedAt = performance.now();
    // 絵が揃ってから見せる（揃っていれば待たない。待ちきれなければ説明だけ先に見せる）。待つ間の入力では閉じない
    const token = ++this.token;
    const e = requestImage(TOOL_CODEX[toolId].image, IMAGE_PRIORITY.OPEN);
    this.setPending(!e.done);
    if (!e.done) {
      const go = () => {
        if (token !== this.token || !this.pending) return;
        this.setPending(false);
        this.openedAt = performance.now();
      };
      setTimeout(go, UNLOCK_WAIT_MAX * 1000);
      e.whenDone(go);
    }
    return true;
  }

  setPending(v) {
    this.pending = v;
    this.root.classList.toggle('pending', v);
    this.note.hidden = !v;
  }

  /** 開いてから minOpen 秒たったか（前の画面の Enter・タップを持ち越さない） */
  get ready() { return this.open && !this.pending && performance.now() - this.openedAt >= this.minOpen * 1000; }

  /** Enter / Space（main.js のキー操作から） */
  key() {
    if (this.ready) this.close();
  }

  close() {
    if (!this.open || !this.ready) return false; // 閉じた後・開いた直後の入力は無視（閉じる処理は 1 度だけ）
    const cb = this.onClose;
    this.onClose = null;
    this.toolId = null;
    this.token++;
    this.root.hidden = true;
    this.closeCount++;
    if (cb) cb();
    return true;
  }

  /** やり直し・ステージ移動などで、閉じる処理（次の演出）を呼ばずに消す */
  cancel() {
    this.token++; // 待っている絵が後から届いても何もしない
    this.setPending(false);
    this.onClose = null;
    this.toolId = null;
    this.root.hidden = true;
  }
}

// ------------------------------------------------------------------ 図鑑（タイトル画面の「敵を知り、己を知る」）
/** 一覧・本文の共通の戻る操作（data-act はタイトル画面の titleAction へ） */
function navRow(buttons) {
  const row = el('div', 'cx-nav');
  for (const [label, act] of buttons) {
    const b = el('button', null, label);
    b.type = 'button';
    b.dataset.act = act;
    row.appendChild(b);
  }
  return row;
}

/**
 * 法術之巻の一覧: 冒頭の基本の心得 + 3 つの法具。
 * 図鑑は出立前に知識を得る場所なので、解放状態は表示しない（すべて同じ見た目で、すべて読める。v0.9.0-beta）
 */
export function buildArtsList() {
  const page = el('div', 'cx-page');
  page.appendChild(el('h2', 'ts-head', tr('codex.arts')));
  const body = el('div', 'cx-scroll scroll-y');
  const g = el('button', 'cx-item cx-guide');
  g.type = 'button';
  g.dataset.act = 'guide';
  g.append(el('span', 'cx-item-name', BASIC_GUIDE.title));
  if (!isBlank(BASIC_GUIDE.subtitle)) g.append(el('span', 'cx-item-sub', BASIC_GUIDE.subtitle));
  body.appendChild(g);
  for (const id of TOOL_ORDER) {
    const t = TOOL_CODEX[id];
    const b = el('button', 'cx-item');
    b.type = 'button';
    b.dataset.act = `tool:${id}`;
    b.append(el('span', 'cx-item-name', t.name));
    body.appendChild(b);
  }
  page.appendChild(body);
  page.appendChild(navRow([[tr('codex.back'), 'codex'], [tr('codex.backTitle'), 'top']]));
  return page;
}

/** 法術之巻: 基本の心得 */
export function buildGuide() {
  const page = el('div', 'cx-page');
  page.appendChild(el('h2', 'ts-head', BASIC_GUIDE.title));
  const body = el('div', 'cx-scroll scroll-y cx-doc');
  for (const s of BASIC_GUIDE.sections) add(body, section(s.head, s.text, `codex:guide.sections.${s.id}.text`));
  // 操作表: すべて空欄の行は出さない（全行が空欄なら見出しごと出さない）
  const rows = BASIC_GUIDE.controls.filter((r) => r.some((v) => !isBlank(v)));
  if (rows.length) {
    const L = CODEX_LABELS;
    const ops = el('div', 'cx-sec');
    if (!isBlank(L.guideControls)) ops.appendChild(el('div', 'cx-sec-head', L.guideControls));
    const tbl = el('div', 'cx-ctl');
    tbl.append(el('span', 'cx-ctl-h', ''), el('span', 'cx-ctl-h', L.guidePc), el('span', 'cx-ctl-h', L.guideMobile));
    for (const [k, pc, sp] of rows) tbl.append(el('span', 'cx-ctl-k', k), el('span', null, pc), el('span', null, sp));
    ops.appendChild(tbl);
    body.appendChild(ops);
  }
  add(body, section('', BASIC_GUIDE.note, 'codex:guide.note')); // 末尾の案内文
  page.appendChild(body);
  page.appendChild(navRow([[tr('codex.backList'), 'arts'], [tr('codex.backTitle'), 'top']]));
  return page;
}

/** 法術之巻: 法具の本文（アンロック画面と同じ解説）。解放状態に関係なく同じ内容を読める（読んでも解放はされない） */
export function buildToolPage(id) {
  const page = el('div', 'cx-page');
  const body = el('div', 'cx-scroll scroll-y cx-doc');
  body.append(buildToolBody(id));
  page.appendChild(body);
  page.appendChild(navRow([[tr('codex.backList'), 'arts'], [tr('codex.backTitle'), 'top']]));
  return page;
}

/** 怪異之巻の一覧（分類ごと。アイコンは既存の描画） */
export function buildEnemyList() {
  const page = el('div', 'cx-page');
  page.appendChild(el('h2', 'ts-head', tr('codex.enemies')));
  const body = el('div', 'cx-scroll scroll-y');
  for (const cls of ENEMY_CLASSES) {
    const list = ENEMY_CODEX.filter((e) => e.class === cls);
    if (!list.length) continue;
    if (!isBlank(CLASS_LABELS[cls])) body.appendChild(el('div', 'cx-class', CLASS_LABELS[cls]));
    const grid = el('div', 'cx-grid');
    for (const e of list) {
      const b = el('button', 'cx-cell');
      b.type = 'button';
      b.dataset.act = `enemy:${e.type}`;
      b.append(drawEnemyIcon(e.type, 96), el('span', 'cx-cell-name', e.name));
      grid.appendChild(b);
    }
    body.appendChild(grid);
  }
  page.appendChild(body);
  page.appendChild(navRow([[tr('codex.back'), 'codex'], [tr('codex.backTitle'), 'top']]));
  return page;
}

/** 怪異之巻: 怪異の本文 */
export function buildEnemyPage(type) {
  const e = ENEMY_CODEX.find((x) => x.type === type);
  const page = el('div', 'cx-page');
  const body = el('div', 'cx-scroll scroll-y cx-doc');
  const top = el('div', 'cx-enemy-top');
  const info = el('div', 'cx-enemy-info');
  if (!isBlank(e.category)) info.append(el('div', 'cx-class-tag', e.category));
  info.append(el('div', 'cx-name', e.name));
  top.append(drawEnemyIcon(type, 128), info);
  body.appendChild(top);
  add(body, section('', e.description, `codex:enemies.${type}.description`)); // 本文（見出しなし）
  // 心得: 見出しは分類ごと。神霊は心得を出さない（意図的な仕様）
  const key = ENEMY_CAUTION_LABELS[e.class];
  if (key) add(body, section(CODEX_LABELS[key], e.caution, `codex:enemies.${type}.caution`));
  page.appendChild(body);
  page.appendChild(navRow([[tr('codex.backList'), 'enemies'], [tr('codex.backTitle'), 'top']]));
  return page;
}
