// 異聞之巻の表示（Phase 3・2026-12-16）: 一覧・用語・神霊之記・秘聞之巻のページ、用語リンク、用語の解説を重ねて出す窓（TermView）、立ち絵の拡大表示。
// 構成と決まりは src/ibunData.js、解放の判定は src/record.js（攻略記録）。文章は textContent / テキストノードで入れる（HTML として解釈しない）。
// どれも表示だけで、ゲームの進行・会話・BGM・攻略記録には触れない。
import { textToBlocks, isBlank } from './codexText.js?v=0.10.0-beta';
import { requestImage, whenDecoded, IMAGE_PRIORITY } from './images.js?v=0.10.0-beta';
import {
  ibunText, termName, findTerm, termState, isTermOpen, ibunSections, openMore, openRelated, shinreiEntry, linksFor, segmentText, searchTerms,
} from './ibunData.js?v=0.10.0-beta';

/**
 * 用語リンクの共通の設定（main.js が入れる）。
 * record: 攻略記録（src/record.js の PlayRecord）/ open(id): 用語の解説を開く（TermView.open）。どちらも無ければリンクを付けない
 */
export const TERM_LINKS = { record: null, open: null };

const FIGURE_TIMEOUT = 30; // 絵の読み込みを待つ上限（秒）

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const button = (cls, text, act) => {
  const b = el('button', cls, text);
  b.type = 'button';
  if (act) b.dataset.act = act;
  return b;
};

// ------------------------------------------------------------------ 用語リンク
function termLink(text, id) {
  const b = el('button', 'term-link', text);
  b.type = 'button';
  b.dataset.term = id;
  // 会話の層（どこを押しても次のセリフへ）・タイトル画面のボタン操作へ伝えない
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (TERM_LINKS.open) TERM_LINKS.open(id, b);
  });
  return b;
}

/**
 * 文章を要素に入れる（用語リンクはボタン、それ以外はテキストノード）。未解放・存在しない用語はただの文字。
 * @param {HTMLElement} parent
 * @param {string} text
 * @param {object} [o]
 * @param {string|null} [o.key]   文章の ID（content/ibun.json の links。例 'talk:stage1.pre.05'）
 * @param {boolean} [o.inline]    [[用語ID|語]] を読む（異聞之巻の文章）
 * @param {Set<string>} [o.used]  使ったリンク（1 つの文章の中で、同じリンクを 2 度付けない）
 * @param {Map<string, number>} [o.seen] 数えた語の数（何番目の語にリンクするかを、段落をまたいで文章の頭から数える）
 */
export function appendLinked(parent, text, { key = null, inline = false, used = new Set(), seen = new Map() } = {}) {
  const rec = TERM_LINKS.record;
  const links = key && rec ? linksFor(key) : [];
  if (!inline && !links.length) { parent.appendChild(document.createTextNode(String(text ?? ''))); return; }
  for (const p of segmentText(text, { links, inline, nameOf: termName, used, seen })) {
    if (p.term && rec && TERM_LINKS.open && isTermOpen(p.term, rec)) parent.appendChild(termLink(p.text, p.term));
    else parent.appendChild(document.createTextNode(p.text));
  }
}
/** 要素の中身を、リンク付きの文章に入れ替える（会話のセリフ） */
export function setLinkedText(target, text, o = {}) {
  target.replaceChildren();
  appendLinked(target, text, o);
}

/**
 * 図鑑と同じ書き方の文章（段落・箇条書き・小見出し。src/codexText.js の textToBlocks）を、リンク付きの要素にする。
 * @returns {HTMLElement[]}
 */
export function linkedBlocks(text, pClass = 'cx-text', o = {}) {
  const used = o.used || new Set();
  const seen = o.seen || new Map();
  return textToBlocks(text).flatMap((b) => {
    if (b.type === 'p') {
      return b.text.split(/\n(?:[ \t　]*\n)+/).map((t) => { const p = el('p', pClass); appendLinked(p, t, { ...o, used, seen }); return p; });
    }
    if (b.type === 'h') {
      // 小見出しにはリンクを付けない。ただし何番目の語かは文章の頭から数えるので、見出しの中の語も数える
      if (o.key && TERM_LINKS.record) segmentText(b.text, { links: linksFor(o.key), used: new Set(used), seen });
      return el('div', 'cx-subhead', b.text);
    }
    const ul = el('ul', 'cx-list');
    for (const t of b.items) { const li = el('li'); appendLinked(li, t, { ...o, used, seen }); ul.appendChild(li); }
    return ul;
  });
}

// ------------------------------------------------------------------ 絵（図鑑と同じ: 読み込み・デコードの後に出す。読めなくても文章は読める）
function figure(src, alt, cls = 'cx-figure') {
  const fig = el('div', cls);
  const img = el('img');
  img.alt = alt;
  img.decoding = 'async';
  img.draggable = false;
  img.hidden = true;
  const wait = el('div', 'cx-figure-wait', ibunText('codex.figureWait') || '…');
  const fail = el('div', 'cx-figure-fail', ibunText('codex.figureFailed') || '×');
  fail.hidden = true;
  fig.append(img, wait, fail);
  const set = (state) => {
    fig.dataset.state = state;
    img.hidden = state !== 'loaded';
    fail.hidden = state !== 'failed';
    wait.hidden = state !== 'loading';
  };
  set('loading');
  if (!src) { set('failed'); return fig; }
  const timer = setTimeout(() => { if (fig.dataset.state === 'loading') set('failed'); }, FIGURE_TIMEOUT * 1000);
  const e = requestImage(src, IMAGE_PRIORITY.OPEN);
  e.whenDone(() => {
    clearTimeout(timer);
    if (!e.ok) { set('failed'); return; }
    img.src = src;
    whenDecoded(img, (ok) => set(ok ? 'loaded' : 'failed'));
  });
  return fig;
}

// ------------------------------------------------------------------ 用語の解説（ページと重ねる窓で共通）
/**
 * @param {string} id
 * @param {import('./record.js').PlayRecord} record
 * @param {object} [o]
 * @param {(id: string) => HTMLElement} [o.relatedButton] 関連用語のボタン（既定: タイトル画面の data-act="term:<ID>"）
 * @returns {HTMLElement|null} 未解放なら null（何も見せない）
 */
export function buildTermBody(id, record, { relatedButton = (rid) => button('ib-related-item', termName(rid), `term:${rid}`) } = {}) {
  const t = findTerm(id);
  if (!t || termState(t, record) !== 'open') return null;
  const box = el('div', 'ib-term');
  box.dataset.term = id;
  // 出自（origin）・仮原稿の印（provisional）は内部の管理用。ゲームには表示しない（Phase 4B・2026-12-18 の方針）
  box.append(el('div', 'cx-name', termName(id)));
  const reading = ibunText(`ibun.term.${id}.reading`);
  if (!isBlank(reading)) box.append(el('div', 'ib-reading', reading));
  for (const src of t.images || []) box.append(figure(src, termName(id)));
  const used = new Set();
  box.append(...linkedBlocks(ibunText(`ibun.term.${id}.body`), 'cx-text', { inline: true, used }));
  for (const m of openMore(t, record)) {
    const s = el('div', 'cx-sec ib-more');
    s.dataset.more = m.id;
    s.append(...linkedBlocks(ibunText(`ibun.term.${id}.more.${m.id}`), 'cx-text', { inline: true, used }));
    box.append(s);
  }
  const rel = openRelated(t, record);
  if (rel.length) {
    const s = el('div', 'cx-sec ib-related');
    s.append(el('div', 'cx-sec-head', ibunText('ibun.ui.related')));
    const row = el('div', 'ib-related-row');
    for (const rid of rel) row.append(relatedButton(rid));
    s.append(row);
    box.append(s);
  }
  return box;
}

// ------------------------------------------------------------------ タイトル画面の「敵を知り、己を知る」→ 異聞之巻
const navRow = (buttons) => {
  const row = el('div', 'cx-nav');
  for (const [label, act] of buttons) row.appendChild(button(null, label, act));
  return row;
};
/** 一覧の検索の言葉（ページを作り直しても残す） */
const ibunState = { query: '', form: 'normal' };
export const IBUN_VIEW_STATE = ibunState;

/** 一覧の 1 行 */
function listItem(label, sub, act) {
  const b = button('cx-item', null, act);
  b.append(el('span', 'cx-item-name', label));
  if (!isBlank(sub)) b.append(el('span', 'cx-item-sub', sub));
  return b;
}
function lockedItem() {
  const b = listItem(ibunText('ibun.ui.locked'), ibunText('ibun.ui.lockedNote'), null);
  b.classList.add('ib-locked');
  b.disabled = true;
  b.setAttribute('aria-disabled', 'true');
  return b;
}

function fillList(body, record) {
  body.replaceChildren();
  const q = ibunState.query.trim();
  if (q) {
    const found = searchTerms(q, record);
    if (!found.length) body.append(el('p', 'cx-text ib-none', ibunText('ibun.ui.noMatch')));
    for (const t of found) body.append(listItem(termName(t.id), ibunText(`ibun.term.${t.id}.reading`), `term:${t.id}`));
    return;
  }
  let shown = 0;
  for (const sec of ibunSections(record)) {
    const nodes = [];
    if (sec.kind === 'hibun') {
      if (sec.state === 'hidden') continue; // エンディングの前は、秘聞之巻があることも見せない
      const b = listItem(ibunText('ibun.cat.hibun'), sec.state === 'sealed' ? ibunText('ibun.ui.sealed') : '', 'hibun');
      b.classList.add('ib-hibun', `ib-hibun-${sec.state}`);
      nodes.push(b);
    } else if (sec.kind === 'shinrei') {
      for (const it of sec.items) {
        nodes.push(it.open ? listItem(shinreiEntry(it.id).name, '', `shinrei:${it.id}`) : lockedItem());
      }
    } else {
      for (const it of sec.items) nodes.push(it.state === 'open' ? listItem(termName(it.id), ibunText(`ibun.term.${it.id}.reading`), `term:${it.id}`) : lockedItem());
    }
    if (!nodes.length) continue;
    if (sec.kind !== 'hibun') body.append(el('div', 'cx-class', ibunText(`ibun.cat.${sec.id}`)));
    else body.append(el('div', 'cx-class ib-hibun-head', ''));
    body.append(...nodes);
    shown += nodes.length;
  }
  if (!shown) body.append(el('p', 'cx-text ib-none', ibunText('ibun.ui.empty')));
}

/**
 * 異聞之巻の一覧（分類ごと。未解放は出さないか「？？？」。神霊之記・秘聞之巻は最後）。検索は読める用語の名前・読みだけ
 * @param {import('./record.js').PlayRecord} record
 * @param {{ back: string, backTitle: string }} labels 戻るボタンの文言
 */
export function buildIbunList(record, labels) {
  const page = el('div', 'cx-page ib-page');
  page.appendChild(el('h2', 'ts-head', ibunText('ibun.ui.title')));
  const search = el('input', 'ib-search');
  search.type = 'search';
  search.placeholder = ibunText('ibun.ui.search');
  search.setAttribute('aria-label', ibunText('ibun.ui.search'));
  search.value = ibunState.query;
  search.autocomplete = 'off';
  search.spellcheck = false;
  const body = el('div', 'cx-scroll scroll-y');
  search.addEventListener('input', () => { ibunState.query = search.value; fillList(body, record); });
  fillList(body, record);
  page.append(search, body, navRow([[labels.back, 'codex'], [labels.backTitle, 'top']]));
  return page;
}

/** 用語のページ（未解放なら null） */
export function buildTermPage(id, record, labels) {
  const body = buildTermBody(id, record);
  if (!body) return null;
  const page = el('div', 'cx-page ib-page');
  const scroll = el('div', 'cx-scroll scroll-y cx-doc');
  scroll.append(body);
  page.append(scroll, navRow([[labels.backList, 'ibun'], [labels.backTitle, 'top']]));
  return page;
}

/** 神霊之記のページ（未解放なら null）: 名前・姿の切り替え（穢れた姿 / 正気を取り戻した姿）・拡大・人物の解説 */
export function buildShinreiPage(id, record, labels) {
  const s = shinreiEntry(id);
  if (!s || !record.isMet(s.unlock)) return null;
  const page = el('div', 'cx-page ib-page');
  const scroll = el('div', 'cx-scroll scroll-y cx-doc');
  const box = el('div', 'ib-shinrei');
  box.dataset.shinrei = id;
  box.append(el('div', 'cx-name', s.name));
  const reading = ibunText(`ibun.shinrei.${id}.reading`);
  if (!isBlank(reading)) box.append(el('div', 'ib-reading', reading));
  const forms = el('div', 'ib-forms');
  forms.setAttribute('role', 'group');
  const figBox = el('div', 'ib-figure-box');
  const zoomBtn = button('ib-zoom-btn', ibunText('ibun.ui.enlarge'));
  const show = (form) => {
    ibunState.form = form;
    for (const b of forms.children) b.setAttribute('aria-pressed', String(b.dataset.form === form));
    const src = s.images[form];
    const fig = figure(src, `${s.name}（${ibunText(`ibun.ui.form.${form}`)}）`, 'cx-figure ib-portrait');
    fig.dataset.form = form;
    fig.addEventListener('click', () => openZoom(src, fig.querySelector('img').alt));
    figBox.replaceChildren(fig);
    zoomBtn.onclick = () => openZoom(src, fig.querySelector('img').alt);
  };
  for (const form of ['corrupted', 'normal']) {
    const b = button('ib-form', ibunText(`ibun.ui.form.${form}`));
    b.dataset.form = form;
    b.addEventListener('click', () => show(form));
    forms.append(b);
  }
  show(ibunState.form === 'corrupted' ? 'corrupted' : 'normal');
  box.append(forms, figBox, zoomBtn, ...linkedBlocks(ibunText(`ibun.shinrei.${id}.body`), 'cx-text', { inline: true }));
  // 創作上の注記（豊雲姫尊のモチーフなど）: 本文の後に独立して出す。空欄なら出さない
  const note = ibunText(`ibun.shinrei.${id}.note`);
  if (!isBlank(note)) {
    const n = el('div', 'ib-note');
    n.append(...linkedBlocks(note, 'cx-text', { inline: true }));
    box.append(n);
  }
  scroll.append(box);
  page.append(scroll, navRow([[labels.backList, 'ibun'], [labels.backTitle, 'top']]));
  return page;
}

/** 秘聞之巻のページ: エンディングの前は null / 通常エンドだけ = 封印の言葉 / 完勝エンド = 本文 */
export function buildHibunPage(record, labels) {
  const st = record.hibunState;
  if (st === 'hidden') return null;
  const page = el('div', 'cx-page ib-page');
  const scroll = el('div', 'cx-scroll scroll-y cx-doc');
  const box = el('div', `ib-hibun-page ib-hibun-${st}`);
  if (st === 'sealed') {
    box.append(el('div', 'cx-name', ibunText('ibun.cat.hibun')), el('div', 'ib-seal', ibunText('ibun.ui.sealed')), el('p', 'ib-sealed-text', ibunText('ibun.hibun.sealed')));
  } else {
    // 本文は「## 見出し」で区切った 3 項目（神域の異変・穢れの代償・陰陽師の謎）を 1 ページに収める（Phase 4B の案 A）
    box.append(el('div', 'cx-name', ibunText('ibun.hibun.title')), ...linkedBlocks(ibunText('ibun.hibun.body'), 'cx-text', { inline: true }));
  }
  scroll.append(box);
  page.append(scroll, navRow([[labels.backList, 'ibun'], [labels.backTitle, 'top']]));
  return page;
}

// ------------------------------------------------------------------ 立ち絵の拡大表示（画面全体に重ねる。押す・Esc・Enter で閉じる）
let zoomEl = null;
export function openZoom(src, alt) {
  closeZoom();
  zoomEl = el('div', 'ib-zoom');
  zoomEl.setAttribute('role', 'dialog');
  zoomEl.setAttribute('aria-modal', 'true');
  const fig = figure(src, alt, 'ib-zoom-figure');
  const close = button('ib-zoom-close', ibunText('ibun.ui.close'));
  zoomEl.append(fig, close);
  zoomEl.addEventListener('pointerdown', (e) => e.stopPropagation());
  zoomEl.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); closeZoom(); });
  document.body.appendChild(zoomEl);
  close.focus({ preventScroll: true });
}
export function closeZoom() {
  if (zoomEl) zoomEl.remove();
  zoomEl = null;
}
export const zoomOpen = () => !!zoomEl;

// ------------------------------------------------------------------ 用語の解説を重ねる窓（会話・図鑑・異聞之巻のリンクから）
/**
 * いまの画面の上に用語の解説を出す。閉じると元の画面のまま（会話は同じセリフ・同じ立ち絵）。
 * 開いている間のキー操作はこの窓だけが受け取る（会話の「次へ」・戦闘・タイトル画面の操作へ伝えない）。
 * Esc・Enter・Space（ボタンを選んでいないとき）・外側を押す・「閉じる」で閉じる。関連用語・文中のリンクは窓の中で開き、「戻る」で前の用語へ
 */
export class TermView {
  constructor({ parent = document.body } = {}) {
    this.root = el('div', 'term-view');
    this.root.id = 'term-view';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.panel = el('div', 'term-panel');
    this.scroll = el('div', 'term-scroll scroll-y');
    const foot = el('div', 'term-foot');
    this.backBtn = button('term-back', ibunText('ibun.ui.back'));
    this.closeBtn = button('term-close', ibunText('ibun.ui.close'));
    foot.append(this.backBtn, this.closeBtn);
    this.panel.append(this.scroll, foot);
    this.root.append(this.panel);
    parent.appendChild(this.root);
    this.stack = [];
    this.returnFocus = null;
    this.openCount = 0; // テスト用
    this.closeCount = 0;
    // 窓の外も中も、押した操作を下の画面（会話の層・キャンバス・タイトル画面）へ伝えない
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === this.root) this.close();
    });
    this.backBtn.addEventListener('click', () => this.back());
    this.closeBtn.addEventListener('click', () => this.close());
    // 開いている間のキー: キャプチャで最初に受け取り、ほかへ渡さない（キーを離した keyup は渡す = 押しっぱなしの記録を残さない）
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      e.stopImmediatePropagation();
      if (e.code === 'Escape') { e.preventDefault(); this.close(); return; }
      if (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') {
        // 選んでいるボタン（閉じる・戻る・関連用語・文中のリンク）があれば押す。無ければ閉じる
        // （ブラウザの既定の動きは使わない: Space は keyup で押される = ゲームの keyup の処理に左右される）
        const a = document.activeElement;
        e.preventDefault();
        if (e.repeat) return;
        if (a && a.tagName === 'BUTTON' && this.root.contains(a)) a.click();
        else this.close();
      }
    }, true);
  }

  get isOpen() { return !this.root.hidden; }
  get termId() { return this.stack.length ? this.stack[this.stack.length - 1] : null; }

  /** 用語を開く。未解放・存在しない用語は開かない（false） */
  open(id, from = null) {
    const rec = TERM_LINKS.record;
    if (!rec || !isTermOpen(id, rec)) return false;
    if (!this.isOpen) { this.stack = []; this.returnFocus = from || document.activeElement; }
    this.stack.push(id);
    this.render();
    this.root.hidden = false;
    this.openCount++;
    this.closeBtn.focus({ preventScroll: true });
    return true;
  }
  back() {
    if (this.stack.length > 1) { this.stack.pop(); this.render(); }
  }
  render() {
    const rec = TERM_LINKS.record;
    const body = buildTermBody(this.termId, rec, {
      relatedButton: (rid) => {
        const b = button('ib-related-item', termName(rid));
        b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); this.open(rid); });
        return b;
      },
    });
    this.scroll.replaceChildren(...(body ? [body] : []));
    this.scroll.scrollTop = 0;
    this.backBtn.hidden = this.stack.length < 2;
  }
  close() {
    if (!this.isOpen) return;
    this.root.hidden = true;
    this.stack = [];
    this.scroll.replaceChildren();
    this.closeCount++;
    const f = this.returnFocus;
    this.returnFocus = null;
    if (f && f.isConnected && typeof f.focus === 'function') { try { f.focus({ preventScroll: true }); } catch (_) { /* 何もしない */ } }
  }
}

// 拡大表示の間のキー（どの画面の操作にも渡さない。Esc・Enter・Space で閉じる）
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (!zoomEl) return;
    e.stopImmediatePropagation();
    if (['Escape', 'Enter', 'Space', 'NumpadEnter'].includes(e.code)) { e.preventDefault(); closeZoom(); }
  }, true);
}
