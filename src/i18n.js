// 画面の文言・会話・戦闘中の文字（2026-12-14、多言語化 Phase 2A）。DOM を使わない（applyStaticText だけ要素を受け取る）。
//
// 文章は content/<言語>/ の ui.json（画面の文言・名称）・talk.json（戦闘前後の会話）・battle.json（戦闘中の文字・口上）。
//   形: { format, version, lang, kind, text: { "ID": "文章" } }。ID は全言語で共通。
//   図鑑の文章（codex.json）は別の形（src/codexText.js）のまま。
// プログラムは tr('ID') で文章を取り出す。{{名前}} には tr の 2 つ目の引数の値が入る（語順は言語ごとに変えられる）。
// 言語は起動のときに決まる（src/langs.js）。翻訳が無い・空欄の文章は基準の言語（日本語）で表示し、I18N.missing に ID を残す。
import { BASE_LANG, ID_LANG, LANG } from './langs.js?v=0.10.0-beta';
import { loadTextJson } from './textLoad.js?v=0.10.0-beta';

export const TEXT_FORMAT = 'shinkoku-hibuntan/text';
export const TEXT_VERSION = 1;
/** 文章ファイルの種類 */
// ibun: 異聞之巻の文章（Phase 3。構成 = 用語の並び・解放条件・リンクは言語に関係しない content/ibun.json。src/ibunData.js）
export const TEXT_KINDS = ['ui', 'talk', 'battle', 'ibun'];
export const textPath = (lang, kind) => `content/${lang}/${kind}.json`;

const TOKEN = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const isBlank = (s) => !String(s ?? '').trim();
/** 文章の中の {{名前}} の一覧（重複なし・並べ替え済み） */
export const placeholders = (s) => [...new Set([...String(s ?? '').matchAll(TOKEN)].map((m) => m[1]))].sort();

/**
 * 文章ファイルを確かめる。base（基準の言語の同じ種類のファイル）を渡すと、ID の余り・{{名前}} の違いも見る。
 * 翻訳の不足（無い・空欄）は問題にせず missing に返す。
 * @returns {{ errors: string[], missing: string[] }}
 */
export function checkText(doc, { lang, kind, base = null }) {
  const errors = [], missing = [];
  if (!doc || typeof doc !== 'object' || !doc.text || typeof doc.text !== 'object' || Array.isArray(doc.text)) return { errors: ['文章データの形ではない'], missing };
  if (doc.format !== TEXT_FORMAT) errors.push(`format が ${TEXT_FORMAT} ではない`);
  if (doc.version !== TEXT_VERSION) errors.push(`version が ${TEXT_VERSION} ではない`);
  if (doc.lang !== lang) errors.push(`lang が ${lang} ではない`);
  if (doc.kind !== kind) errors.push(`kind が ${kind} ではない`);
  for (const [id, s] of Object.entries(doc.text)) {
    if (typeof s !== 'string') errors.push(`文字列ではない: ${id}`);
    else if (base && !(id in base.text)) errors.push(`基準の言語に無い ID: ${id}`);
    else if (!base && isBlank(s)) errors.push(`空欄: ${id}`);
    else if (base && !isBlank(s) && String(placeholders(s)) !== String(placeholders(base.text[id]))) errors.push(`{{名前}} が基準の言語と違う: ${id}`);
  }
  if (base) for (const id of Object.keys(base.text)) if (isBlank(doc.text[id])) missing.push(id);
  return { errors, missing };
}

/**
 * 文章を読む。基準の言語を先に敷き、選んだ言語の文章を重ねる。読めないファイルがあっても例外にしない。
 * @returns {Promise<{ text: Map<string, string>, missing: string[], errors: string[], ok: boolean }>}
 *   ok: 基準の言語がすべて読めたか（false のとき、無い文章は ID のまま表示される）
 */
export async function loadTexts(lang = LANG, opts = {}) {
  const text = new Map(), missing = [], errors = [];
  let ok = true;
  const get = (l, kind) => loadTextJson(textPath(l, kind), opts).then((doc) => ({ doc }), (err) => ({ err }));
  const translated = lang !== BASE_LANG && lang !== ID_LANG;
  await Promise.all(TEXT_KINDS.map(async (kind) => {
    const [b, o] = await Promise.all([get(BASE_LANG, kind), translated ? get(lang, kind) : null]);
    const be = b.err ? [String(b.err.message || b.err)] : checkText(b.doc, { lang: BASE_LANG, kind }).errors;
    if (be.length) errors.push(...be.map((e) => `${BASE_LANG}/${kind}: ${e}`));
    const base = b.doc && b.doc.text && typeof b.doc.text === 'object' ? b.doc : null;
    if (!base) ok = false;
    else for (const [id, s] of Object.entries(base.text)) text.set(id, lang === ID_LANG ? [id, ...placeholders(s).map((p) => `{{${p}}}`)].join(' ') : String(s));
    if (!translated) return;
    if (o.err) { errors.push(`${lang}/${kind}: ${o.err.message || o.err}`); if (base) missing.push(...Object.keys(base.text)); return; }
    const r = checkText(o.doc, { lang, kind, base });
    errors.push(...r.errors.map((e) => `${lang}/${kind}: ${e}`));
    missing.push(...r.missing);
    for (const [id, s] of Object.entries((o.doc && o.doc.text) || {})) if (typeof s === 'string' && !isBlank(s) && (!base || id in base.text)) text.set(id, s);
  }));
  return { text, missing, errors, ok };
}

/** 読み込みの結果。missing: 日本語で補っている文章の ID / unknown: 文章データに無いのに使おうとした ID */
export const I18N = { lang: LANG, unknown: new Set(), ...(await loadTexts()) };
if (I18N.errors.length) console.error('文章データに問題があります', I18N.errors);
if (I18N.missing.length) console.warn(`未翻訳の文章 ${I18N.missing.length} 件（日本語で表示）`, I18N.missing);

/**
 * 画面（canvas）に描く見出しの書体（2026-12-15、Phase 2C）。英語だけ Cinzel（style.css の @font-face・assets/fonts/）を使い、
 * 日本語は今までと同じ明朝体。書体が読み込めないときや、書体に無い文字は、後ろの書体で表示される
 */
export const DISPLAY_FONT = LANG === 'en'
  ? '"Cinzel", "Noto Serif", "Hiragino Mincho ProN", "Yu Mincho", serif'
  : '"Hiragino Mincho ProN", "Yu Mincho", serif';
// 英語の書体は CSS で使われるまで読み込まれないので、canvas の見出しに間に合うよう先に読み込む（失敗しても後ろの書体で表示される）
if (LANG === 'en' && typeof document !== 'undefined' && document.fonts) {
  for (const f of ['700 30px Cinzel', '400 16px "Noto Serif"', '700 16px "Noto Serif"']) document.fonts.load(f, 'A').catch(() => {});
}

/** 文章を取り出す。values の値が {{名前}} に入る。無い ID は ID のまま返す（止めない） */
export function tr(id, values = null) {
  const s = I18N.text.get(id);
  if (s === undefined) {
    if (!I18N.unknown.has(id)) { I18N.unknown.add(id); console.warn(`文章データに無い ID: ${id}`); }
    return id;
  }
  return values ? s.replace(TOKEN, (m, k) => (Object.prototype.hasOwnProperty.call(values, k) ? String(values[k]) : m)) : s;
}

/**
 * HTML に直接書いた文言を入れ替える: data-i18n（中の文字）・data-i18n-title・data-i18n-label（aria-label）。
 * index.html の日本語は、読み込みが終わるまでの表示と検索・共有のために残してある（ui.json と同じであることをテストで確かめる）
 */
export function applyStaticText(root) {
  for (const e of root.querySelectorAll('[data-i18n]')) e.textContent = tr(e.dataset.i18n);
  for (const e of root.querySelectorAll('[data-i18n-title]')) e.title = tr(e.dataset.i18nTitle);
  for (const e of root.querySelectorAll('[data-i18n-label]')) e.setAttribute('aria-label', tr(e.dataset.i18nLabel));
}
