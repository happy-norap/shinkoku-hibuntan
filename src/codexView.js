// 法具のアンロック画面と図鑑（法術之巻・怪異之巻）の表示（2026-11-27）。
// 解説は src/codexData.js（アンロック画面と法術之巻で同じデータ）。怪異のアイコンは src/codexIcons.js（既存の描画）。
// どちらも表示だけで、法具の解放・進行・記録には触れない。
import { TOOL_CODEX, TOOL_ORDER, BASIC_GUIDE, ENEMY_CODEX, ENEMY_CLASSES } from './codexData.js';
import { drawEnemyIcon } from './codexIcons.js';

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
  const fail = el('div', 'cx-figure-fail', '（絵を読み込めませんでした）');
  fail.hidden = true;
  img.addEventListener('error', () => { img.hidden = true; fail.hidden = false; fig.dataset.state = 'failed'; });
  img.addEventListener('load', () => { fig.dataset.state = 'loaded'; });
  fig.dataset.state = 'loading';
  img.src = tool.image;
  fig.append(img, fail);
  return fig;
}

/** 解説の 1 項目（見出し + 本文 or 箇条） */
function section(head, body) {
  const s = el('div', 'cx-sec');
  s.appendChild(el('div', 'cx-sec-head', head));
  if (Array.isArray(body)) {
    const ul = el('ul', 'cx-list');
    for (const t of body) ul.appendChild(el('li', null, t));
    s.appendChild(ul);
  } else {
    s.appendChild(el('p', 'cx-text', body));
  }
  return s;
}

/**
 * 法具の解説の本体（名称・イラスト・紹介・効果・対象・回数・操作・注意）。アンロック画面と法術之巻で共通。
 * @param {string} id 法具 ID
 */
export function buildToolBody(id) {
  const t = TOOL_CODEX[id];
  const box = el('div', 'cx-tool');
  box.dataset.tool = id;
  box.appendChild(el('div', 'cx-name', t.name));
  box.appendChild(toolFigure(t));
  box.appendChild(el('p', 'cx-intro', t.intro));
  const eff = section('効果', t.effect);
  if (t.effects) {
    const ul = el('ul', 'cx-list');
    for (const x of t.effects) ul.appendChild(el('li', null, x));
    eff.appendChild(ul);
  }
  box.appendChild(eff);
  box.appendChild(section('対象', t.target));
  box.appendChild(section('使える回数', t.uses));
  const ops = el('div', 'cx-sec');
  ops.appendChild(el('div', 'cx-sec-head', '操作'));
  const tbl = el('div', 'cx-ops');
  tbl.append(el('span', 'cx-ops-k', 'PC'), el('span', 'cx-ops-v', t.pc), el('span', 'cx-ops-k', 'スマホ'), el('span', 'cx-ops-v', t.mobile));
  ops.appendChild(tbl);
  box.appendChild(ops);
  if (t.notes && t.notes.length) box.appendChild(section('注意', t.notes));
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
    this.head = el('div', 'tu-head', '― 法 力 解 放 ―');
    this.scroll = el('div', 'tu-scroll scroll-y');
    this.btn = el('button', 'tu-next', '先へ進む');
    this.btn.type = 'button';
    this.panel.append(this.head, this.scroll, this.btn);
    this.root.appendChild(this.panel);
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
    return true;
  }

  /** 開いてから minOpen 秒たったか（前の画面の Enter・タップを持ち越さない） */
  get ready() { return this.open && performance.now() - this.openedAt >= this.minOpen * 1000; }

  /** Enter / Space（main.js のキー操作から） */
  key() {
    if (this.ready) this.close();
  }

  close() {
    if (!this.open || !this.ready) return false; // 閉じた後・開いた直後の入力は無視（閉じる処理は 1 度だけ）
    const cb = this.onClose;
    this.onClose = null;
    this.toolId = null;
    this.root.hidden = true;
    this.closeCount++;
    if (cb) cb();
    return true;
  }

  /** やり直し・ステージ移動などで、閉じる処理（次の演出）を呼ばずに消す */
  cancel() {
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
  page.appendChild(el('h2', 'ts-head', '法術之巻'));
  const body = el('div', 'cx-scroll scroll-y');
  const g = el('button', 'cx-item cx-guide');
  g.type = 'button';
  g.dataset.act = 'guide';
  g.append(el('span', 'cx-item-name', BASIC_GUIDE.title), el('span', 'cx-item-sub', '移動・結界・浄化・操作'));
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
  page.appendChild(navRow([['戻る', 'codex'], ['タイトルへ戻る', 'top']]));
  return page;
}

/** 法術之巻: 基本の心得 */
export function buildGuide() {
  const page = el('div', 'cx-page');
  page.appendChild(el('h2', 'ts-head', BASIC_GUIDE.title));
  const body = el('div', 'cx-scroll scroll-y cx-doc');
  for (const s of BASIC_GUIDE.sections) body.appendChild(section(s.head, s.text));
  const ops = el('div', 'cx-sec');
  ops.appendChild(el('div', 'cx-sec-head', '操作'));
  const tbl = el('div', 'cx-ctl');
  tbl.append(el('span', 'cx-ctl-h', ''), el('span', 'cx-ctl-h', 'PC'), el('span', 'cx-ctl-h', 'スマホ'));
  for (const [k, pc, sp] of BASIC_GUIDE.controls) tbl.append(el('span', 'cx-ctl-k', k), el('span', null, pc), el('span', null, sp));
  ops.appendChild(tbl);
  body.appendChild(ops);
  page.appendChild(body);
  page.appendChild(navRow([['一覧へ', 'arts'], ['タイトルへ戻る', 'top']]));
  return page;
}

/** 法術之巻: 法具の本文（アンロック画面と同じ解説）。解放状態に関係なく同じ内容を読める（読んでも解放はされない） */
export function buildToolPage(id) {
  const page = el('div', 'cx-page');
  const body = el('div', 'cx-scroll scroll-y cx-doc');
  body.append(buildToolBody(id));
  page.appendChild(body);
  page.appendChild(navRow([['一覧へ', 'arts'], ['タイトルへ戻る', 'top']]));
  return page;
}

/** 怪異之巻の一覧（分類ごと。アイコンは既存の描画） */
export function buildEnemyList() {
  const page = el('div', 'cx-page');
  page.appendChild(el('h2', 'ts-head', '怪異之巻'));
  const body = el('div', 'cx-scroll scroll-y');
  for (const cls of ENEMY_CLASSES) {
    const list = ENEMY_CODEX.filter((e) => e.category === cls);
    if (!list.length) continue;
    body.appendChild(el('div', 'cx-class', cls));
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
  page.appendChild(navRow([['戻る', 'codex'], ['タイトルへ戻る', 'top']]));
  return page;
}

/** 怪異之巻: 怪異の本文 */
export function buildEnemyPage(type) {
  const e = ENEMY_CODEX.find((x) => x.type === type);
  const page = el('div', 'cx-page');
  const body = el('div', 'cx-scroll scroll-y cx-doc');
  const top = el('div', 'cx-enemy-top');
  const info = el('div', 'cx-enemy-info');
  info.append(el('div', 'cx-class-tag', e.category), el('div', 'cx-name', e.name));
  top.append(drawEnemyIcon(type, 128), info);
  body.appendChild(top);
  body.appendChild(section('特徴', e.feature));
  body.appendChild(section('主な能力', e.abilities));
  if (e.ecology) body.appendChild(section('生態', e.ecology));
  body.appendChild(section('戦いの心得', e.caution));
  page.appendChild(body);
  page.appendChild(navRow([['一覧へ', 'enemies'], ['タイトルへ戻る', 'top']]));
  return page;
}
