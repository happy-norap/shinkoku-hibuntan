// 異聞之巻（Phase 3・2026-12-16）: 用語・神霊之記・秘聞之巻の構成と、解放・用語リンクの決まり。DOM 非依存（テスト対象）。
//
// ■ ファイル
//   content/ibun.json        構成（言語に関係しない）: 分類の並び・用語（固定 ID・分類・並び順・出自・解放条件・未解放の見せ方・画像・関連用語・段階的な追加解説）・
//                            神霊之記（神使 5 人・豊雲姫尊の解放条件）・用語リンク（どの文章のどの語から、どの用語へ）
//   content/<言語>/ibun.json 文章（ほかの文章と同じ形 { format, version, lang, kind: 'ibun', text: { ID: 文章 } }。src/i18n.js が読む。訳が無ければ日本語）
//     ibun.ui.*（画面の文言）/ ibun.cat.<分類>（分類名）/ ibun.term.<ID>.name・reading・body・more.<段階>（用語）/
//     ibun.shinrei.<ID>.reading・body・note（読み・人物の解説・本文の後に独立して出す創作上の注記。読みと注記は任意。名前は ui.json の name.<ID>）/
//     ibun.hibun.sealed・title・body（秘聞之巻。本文は「## 見出し」で 3 項目を 1 ページに収める）
//   制作者・翻訳者の訳語対応表（docs/localization/localization_glossary.md）とは別のもの（こちらはプレイヤーが読む読み物）。
//
// ■ 解放条件（unlock）: { type: 'always' } / { type: 'talk', id: 'stage1:pre' }（その会話を最後まで進めた。SKIP は満たさない）/
//   { type: 'line', id: 'stage1.pre.05' }（そのセリフが表示された）/ { type: 'clear', id: 'stage2' }（クリアした）/
//   { type: 'rescued', id: 'moth' }（救出した）/ { type: 'ending' }（通常エンドか完勝エンドを見た）/ { type: 'complete' }（完勝エンドを見た）/
//   { type: 'any', of: [条件, …] }（どれか 1 つ。会話を SKIP した人もステージのクリアなどで解放できるようにする代わりの条件。入れ子にはしない）。
//   判定は src/record.js の PlayRecord.isMet（攻略記録）。知らない条件は「満たさない」（見せない側）。
// ■ 未解放の見せ方（locked）: 'hidden'（一覧にも出さない）/ 'shown'（「？？？」として、あることだけ見せる。名前・本文・画像は出さない）。
// ■ 出自（origin）: 'real'（実在の日本の文化・宗教・歴史）/ 'mixed'（実在のものに本作の設定が加わる）/ 'work'（本作独自の設定）。画面に表示する。
// ■ 用語リンク（固定 ID による明示的なリンク。文字列の自動検出はしない）
//   1. 異聞之巻の文章の中: [[用語ID]] または [[用語ID|表示する語]]
//   2. ほかの文章（会話・怪異之巻・法術之巻・基本の心得）: content/ibun.json の links に「文章の ID・用語 ID・言語ごとの語」を書く
//      （確定した文章のファイルには手を入れない。語が文章に見つからなければリンクは付かない = 文章はそのまま表示される）。
//      文章の ID: 'talk:stage1.pre.05'（会話）/ 'codex:enemies.wisp.description'・'codex:tools.decoy.intro'・'codex:guide.sections.barrier.text'（図鑑）
//      同じ語が何度も出るときは nth: { 言語: 何番目 }（1 から。無ければ 1 番目。段落・箇条書きをまたいで文章の頭から数える）。
//      context: { 言語: リンクした所の前後の文字 } は、文章が変わってリンクの位置がずれたかもしれないことを見つけるための控え
//      （今の文章と違えば「要見直し」。編集ツールが保存のときに書く。無ければ確かめない）。
//   未解放の用語へのリンクは、ただの文字として表示する（押せない・解説を出さない）。
import { loadTextJson } from './textLoad.js?v=0.10.0-beta';
import { I18N } from './i18n.js?v=0.10.0-beta';
import { LANG, BASE_LANG } from './langs.js?v=0.10.0-beta';
import { STAGE_TALKS, TALK_CHARACTERS } from './dialogue/talkData.js?v=0.10.0-beta';
import { STAGES } from './stages.js?v=0.10.0-beta';
import { MAIN_ORDER } from './stageConfig.js?v=0.10.0-beta';

export const IBUN_FORMAT = 'shinkoku-hibuntan/ibun';
export const IBUN_VERSION = 1;
export const IBUN_PATH = 'content/ibun.json';
export const ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
export const ORIGINS = ['real', 'mixed', 'work'];
export const LOCKED_MODES = ['hidden', 'shown'];
export const CATEGORY_KINDS = ['terms', 'shinrei', 'hibun'];
/** 神霊之記に載せられるキャラクター（神使 5 人と豊雲姫尊。立ち絵は会話と同じ画像） */
export const SHINREI_IDS = [...MAIN_ORDER, 'goddess'];

/** 会話の ID（攻略記録の talks・解放条件 talk の id）。例 'stage1:pre' / 'stage6:post:normal' */
export const TALK_IDS = Object.entries(STAGE_TALKS).flatMap(([stage, t]) => Object.keys(t).map((phase) => `${stage}:${phase}`));
export const STAGE_IDS = STAGES.main.map((s) => s.id);
/** セリフの文章 ID（'stage1.pre.05' など。src/dialogue/talkData.js が付ける） */
export const LINE_IDS = Object.values(STAGE_TALKS).flatMap((t) => Object.values(t).flatMap((lines) => lines.map((l) => l.key))).filter(Boolean);

/** 解放条件の種類（label: 編集ツールの表示 / ids: 選べる ID） */
export const UNLOCK_TYPES = {
  always: { label: 'いつでも読める' },
  talk: { label: '会話を最後まで進めた後', ids: TALK_IDS },
  line: { label: 'セリフが表示された後', ids: LINE_IDS },
  clear: { label: 'ステージをクリアした後', ids: STAGE_IDS },
  rescued: { label: '神使を救出した後', ids: MAIN_ORDER },
  ending: { label: '通常エンドか完勝エンドの後' },
  complete: { label: '完勝エンドの後だけ' },
  any: { label: '次のどれか（代わりの条件）' },
};
/** 代わりの条件（any）に入れられる数 */
export const ANY_MAX = 4;

/** 解放条件の問題（無ければ null） */
export function unlockError(u) {
  if (!u || typeof u !== 'object') return '解放条件がない';
  const t = UNLOCK_TYPES[u.type];
  if (!t) return `知らない解放条件: ${u.type}`;
  if (t.ids && !t.ids.includes(u.id)) return `解放条件「${t.label}」の ID が正しくない: ${u.id ?? '（なし）'}`;
  if (u.type === 'any') {
    if (!Array.isArray(u.of) || u.of.length < 1 || u.of.length > ANY_MAX) return `代わりの条件は 1〜${ANY_MAX} 個`;
    for (const c of u.of) {
      if (c && c.type === 'any') return '代わりの条件の中に、代わりの条件は入れられない';
      const e = unlockError(c);
      if (e) return `代わりの条件: ${e}`;
    }
  }
  return null;
}

/** 空の構成（読めなかったとき。異聞之巻は空で表示し、ゲームは止めない） */
export const emptyIbun = () => ({ format: IBUN_FORMAT, version: IBUN_VERSION, categories: [], terms: [], shinrei: [], links: [] });

// ------------------------------------------------------------------ 用語リンクの書き方
const INLINE_RE = /\[\[([a-z][a-z0-9_]{0,31})(?:\|([^\]\n]*))?\]\]/g;
/** 文章の中の [[用語ID|語]] の用語 ID（重複あり） */
export const inlineTermIds = (text) => [...String(text ?? '').matchAll(INLINE_RE)].map((m) => m[1]);
/** [[…]] を表示する語に置き換えた文章（検索・文字数の確認用） */
export const stripInline = (text, nameOf = (id) => id) => String(text ?? '').replace(INLINE_RE, (m, id, label) => (label != null && label !== '' ? label : nameOf(id)));

/**
 * 文章を「ただの文字」と「リンク」に分ける。
 * @param {string} text
 * @param {object} o
 * @param {Array<{ term: string, cands?: Array<{ word: string, nth: number }>, words?: string[] }>} [o.links] ほかの文章に付けるリンク
 *   （各リンクは 1 か所だけ: cands の最初に見つかった語の nth 番目。words だけのときは 1 番目）
 * @param {boolean} [o.inline] [[…]] を読む（異聞之巻の文章）
 * @param {(id: string) => string} [o.nameOf] [[ID]] だけのときの表示（用語の名前）
 * @param {Set<string>} [o.used] 使ったリンク（段落をまたいで 1 度だけ付けるため、呼び出し側で共有する）
 * @param {Map<string, number>} [o.seen] それまでの段落で数えた語の数（nth を段落をまたいで数えるため、呼び出し側で共有する）
 * @returns {Array<{ text: string, term?: string }>}
 */
export function segmentText(text, { links = [], inline = false, nameOf = (id) => id, used = new Set(), seen = new Map() } = {}) {
  let parts = [];
  const s = String(text ?? '');
  if (inline) {
    let last = 0;
    for (const m of s.matchAll(INLINE_RE)) {
      if (m.index > last) parts.push({ text: s.slice(last, m.index) });
      parts.push({ text: m[2] != null && m[2] !== '' ? m[2] : nameOf(m[1]), term: m[1] });
      last = m.index + m[0].length;
    }
    if (last < s.length) parts.push({ text: s.slice(last) });
  } else parts = [{ text: s }];
  for (const [i, link] of links.entries()) {
    const key = `${i}:${link.term}`;
    if (used.has(key)) continue;
    const cands = link.cands || (link.words || []).map((word) => ({ word, nth: 1 }));
    for (const { word, nth = 1 } of cands) {
      if (!word) continue;
      const sk = `${key}:${word}`;
      let count = seen.get(sk) || 0;
      let hit = null;
      for (let at = 0; at < parts.length && !hit; at++) {
        const p = parts[at];
        if (p.term) continue;
        for (let k = p.text.indexOf(word); k >= 0; k = p.text.indexOf(word, k + word.length)) {
          if (++count === nth) { hit = { at, k }; break; }
        }
      }
      seen.set(sk, count);
      if (!hit) continue;
      const p = parts[hit.at];
      const out = [];
      if (hit.k > 0) out.push({ text: p.text.slice(0, hit.k) });
      out.push({ text: word, term: link.term });
      if (hit.k + word.length < p.text.length) out.push({ text: p.text.slice(hit.k + word.length) });
      parts.splice(hit.at, 1, ...out);
      used.add(key);
      break;
    }
  }
  return parts.filter((p) => p.text !== '');
}

// ------------------------------------------------------------------ リンクの位置（何番目の語か）と要見直し
/** 位置の控え（context）に残す、語の前後の文字数 */
export const LINK_CONTEXT = 8;
/** 文章の中の語の位置（重ならないように頭から数える。0 始まりの文字位置） */
export function occurrences(text, word) {
  const s = String(text ?? ''), out = [];
  if (!word) return out;
  for (let k = s.indexOf(word); k >= 0; k = s.indexOf(word, k + word.length)) out.push(k);
  return out;
}
/** その言語の出現位置（1 から。指定が無ければ 1） */
export const linkNth = (l, lang) => (l && l.nth && Number.isInteger(l.nth[lang]) && l.nth[lang] >= 1 ? l.nth[lang] : 1);
/** nth 番目の語の前後の文字（位置の控え）。無ければ null */
export function linkContext(text, word, nth = 1) {
  const s = String(text ?? '');
  const k = occurrences(s, word)[nth - 1];
  return k === undefined ? null : s.slice(Math.max(0, k - LINK_CONTEXT), k + word.length + LINK_CONTEXT);
}
/**
 * リンクの状態（確かめ・編集ツールで共通）
 * @returns {{ state: 'none'|'missing'|'nth'|'review'|'ok', word: string, nth: number, count: number, context: string|null }}
 *   none: その言語の語が無い / missing: 文章に語が無い / nth: その番目が無い / review: 要見直し（位置の控えと今の文章が違う）/ ok
 */
export function linkStatus(l, lang, text) {
  const word = String((l && l.match && l.match[lang]) ?? '');
  const nth = linkNth(l, lang);
  const count = occurrences(text, word).length;
  const context = word ? linkContext(text, word, nth) : null;
  let state = 'ok';
  if (!word.trim()) state = 'none';
  else if (!count) state = 'missing';
  else if (count < nth) state = 'nth';
  else if (l.context && typeof l.context[lang] === 'string' && l.context[lang] !== context) state = 'review';
  return { state, word, nth, count, context };
}

// ------------------------------------------------------------------ 構成の確かめ（ゲームの読み込み・編集ツールの保存・テストで共通）
/**
 * @param {object} data content/ibun.json
 * @param {object} [o]
 * @param {Record<string, string>} [o.text] 日本語の文章（content/ja/ibun.json の text。あれば、名前・本文の有無と [[…]] の行き先を確かめる）
 * @param {(key: string, lang: string) => string|null|undefined} [o.findText] リンク元の文章（あれば、語が文章にあるかを確かめる。無い文章は null）
 * @returns {{ errors: string[], warnings: string[] }} errors: 保存・表示できない問題 / warnings: 表示はできるが確かめてほしいこと
 */
export function validateIbun(data, { text = null, findText = null } = {}) {
  const errors = [], warnings = [];
  if (!data || typeof data !== 'object') return { errors: ['異聞之巻の構成の形ではない'], warnings };
  if (data.format !== IBUN_FORMAT) errors.push(`format が ${IBUN_FORMAT} ではない`);
  if (data.version !== IBUN_VERSION) errors.push(`version が ${IBUN_VERSION} ではない`);
  for (const k of ['categories', 'terms', 'shinrei', 'links']) if (!Array.isArray(data[k])) errors.push(`${k} が一覧ではない`);
  if (errors.length) return { errors, warnings };
  const cats = new Map();
  for (const c of data.categories) {
    if (!c || !ID_RE.test(c.id)) { errors.push(`分類の ID が正しくない: ${c && c.id}`); continue; }
    if (cats.has(c.id)) errors.push(`分類の ID が重複: ${c.id}`);
    if (!CATEGORY_KINDS.includes(c.kind)) errors.push(`分類の種類が正しくない: ${c.id}（${c.kind}）`);
    cats.set(c.id, c);
  }
  const terms = new Map();
  for (const t of data.terms) {
    if (!t || !ID_RE.test(t.id)) { errors.push(`用語の ID が正しくない（半角の英小文字・数字・_、32 文字まで）: ${t && t.id}`); continue; }
    if (terms.has(t.id)) errors.push(`用語の ID が重複: ${t.id}`);
    terms.set(t.id, t);
  }
  for (const t of terms.values()) {
    const at = `用語 ${t.id}`;
    const c = cats.get(t.category);
    if (!c) errors.push(`${at}: 分類が無い: ${t.category}`);
    else if (c.kind !== 'terms') errors.push(`${at}: 用語を入れられない分類: ${t.category}`);
    if (!Number.isFinite(t.order)) errors.push(`${at}: 並び順が数ではない`);
    if (!ORIGINS.includes(t.origin)) errors.push(`${at}: 出自が正しくない: ${t.origin}`);
    if (!LOCKED_MODES.includes(t.locked)) errors.push(`${at}: 未解放の見せ方が正しくない: ${t.locked}`);
    const ue = unlockError(t.unlock);
    if (ue) errors.push(`${at}: ${ue}`);
    if (!Array.isArray(t.images) || t.images.some((p) => typeof p !== 'string' || !/^assets\/images\/[A-Za-z0-9_./-]+\.(webp|png|jpe?g)$/.test(p) || p.includes('..'))) errors.push(`${at}: 画像のパスが正しくない（assets/images/ の中の webp・png・jpg）`);
    if (!Array.isArray(t.related)) errors.push(`${at}: 関連用語が一覧ではない`);
    else for (const r of t.related) {
      if (r === t.id) errors.push(`${at}: 関連用語に自分自身がある`);
      else if (!terms.has(r)) errors.push(`${at}: 関連用語が存在しない: ${r}`);
    }
    if (!Array.isArray(t.more)) errors.push(`${at}: 追加の解説が一覧ではない`);
    else {
      const seen = new Set();
      for (const m of t.more) {
        if (!m || !/^[0-9a-z_]{1,16}$/.test(m.id) || seen.has(m.id)) { errors.push(`${at}: 追加の解説の ID が正しくない・重複: ${m && m.id}`); continue; }
        seen.add(m.id);
        const me = unlockError(m.unlock);
        if (me) errors.push(`${at} の追加の解説 ${m.id}: ${me}`);
      }
    }
    if (text) {
      if (!String(text[`ibun.term.${t.id}.name`] ?? '').trim()) errors.push(`${at}: 名前（日本語）が空欄`);
      if (!String(text[`ibun.term.${t.id}.body`] ?? '').trim()) errors.push(`${at}: 解説（日本語）が空欄`);
      for (const m of t.more || []) if (!String(text[`ibun.term.${t.id}.more.${m.id}`] ?? '').trim()) errors.push(`${at}: 追加の解説 ${m.id}（日本語）が空欄`);
    }
  }
  const sh = new Set();
  for (const s of data.shinrei) {
    if (!s || !SHINREI_IDS.includes(s.id)) { errors.push(`神霊之記の ID が正しくない: ${s && s.id}`); continue; }
    if (sh.has(s.id)) errors.push(`神霊之記の ID が重複: ${s.id}`);
    sh.add(s.id);
    if (!Number.isFinite(s.order)) errors.push(`神霊之記 ${s.id}: 並び順が数ではない`);
    const ue = unlockError(s.unlock);
    if (ue) errors.push(`神霊之記 ${s.id}: ${ue}`);
  }
  for (const [i, l] of data.links.entries()) {
    const at = `リンク ${i + 1}（${l && l.text}）`;
    if (!l || typeof l.text !== 'string' || !/^(talk|codex):[A-Za-z0-9_.]+$/.test(l.text)) { errors.push(`${at}: 文章の ID が正しくない`); continue; }
    if (!terms.has(l.term)) errors.push(`${at}: 存在しない用語へのリンク: ${l.term}`);
    if (!l.match || typeof l.match !== 'object' || Array.isArray(l.match) || !String(l.match.ja ?? '').trim()) { errors.push(`${at}: 日本語の語が無い`); continue; }
    for (const k of ['nth', 'context']) if (l[k] != null && (typeof l[k] !== 'object' || Array.isArray(l[k]))) errors.push(`${at}: ${k} の形が正しくない`);
    for (const [lang, n] of Object.entries((l.nth && typeof l.nth === 'object') ? l.nth : {})) if (!Number.isInteger(n) || n < 1 || n > 99) errors.push(`${at}: ${lang} の出現位置が正しくない（1〜99）: ${n}`);
    for (const [lang, c] of Object.entries((l.context && typeof l.context === 'object') ? l.context : {})) if (typeof c !== 'string') errors.push(`${at}: ${lang} の位置の控えが文字ではない`);
    if (findText) {
      for (const [lang, word] of Object.entries(l.match)) {
        if (!String(word ?? '').trim()) continue;
        const s = findText(l.text, lang);
        if (s === null || s === undefined) { if (lang === BASE_LANG) errors.push(`${at}: リンク元の文章が存在しない`); continue; }
        if (s === '') continue; // 未翻訳（日本語の語で探す）
        const st = linkStatus(l, lang, s);
        if (st.state === 'missing') warnings.push(`${at}: ${lang} の文章に「${word}」が無い（リンクは付かない）`);
        else if (st.state === 'nth') warnings.push(`${at}: ${lang} の文章の「${word}」は ${st.count} か所だけで、${st.nth} 番目が無い（リンクは付かない）`);
        else if (st.state === 'review') warnings.push(`${at}: 要見直し: ${lang} の文章が変わり、リンクの位置（${st.nth} 番目の「${word}」）がずれたかもしれない`);
      }
    }
  }
  if (text) {
    for (const [id, s] of Object.entries(text)) {
      for (const ref of inlineTermIds(s)) if (!terms.has(ref)) errors.push(`${id}: 存在しない用語へのリンク [[${ref}]]`);
    }
  }
  return { errors, warnings };
}

// ------------------------------------------------------------------ 読み込み
/** 構成を読む。読めない・形が違うときは空の構成（ゲームは止めない） */
export async function loadIbun(opts = {}) {
  try {
    const data = await loadTextJson(IBUN_PATH, opts);
    const { errors } = validateIbun(data);
    if (errors.length) { console.error('異聞之巻の構成に問題があります（異聞之巻は空で表示します）:', errors); return { data: emptyIbun(), ok: false, error: errors.join(' / ') }; }
    return { data, ok: true, error: null };
  } catch (err) {
    console.error('異聞之巻の構成を読み込めませんでした（異聞之巻は空で表示します）', err);
    return { data: emptyIbun(), ok: false, error: String(err.message || err) };
  }
}

export const IBUN_LOAD = await loadIbun();
/** いまの構成（編集ツールのプレビューは applyIbun で差し替える） */
export const IBUN = { data: IBUN_LOAD.data };
/** 構成を差し替える（開発者モード・編集ツールのプレビュー用。問題があれば差し替えない） */
export function applyIbun(data) {
  const { errors } = validateIbun(data);
  if (errors.length) throw new Error(errors.join(' / '));
  IBUN.data = data;
}

// ------------------------------------------------------------------ 表示の材料（record: src/record.js の PlayRecord）
/** 異聞之巻の文章（無ければ ''。訳が無ければ日本語。I18N は src/i18n.js） */
export const ibunText = (id) => I18N.text.get(id) ?? '';
export const termName = (id) => ibunText(`ibun.term.${id}.name`) || id;
export const findTerm = (id) => IBUN.data.terms.find((t) => t.id === id) || null;
const byOrder = (a, b) => a.order - b.order || (a.id < b.id ? -1 : 1);

/** 用語の状態: 'open'（読める）/ 'shown'（？？？として出す）/ 'hidden'（出さない。存在しない用語も） */
export function termState(term, record) {
  const t = typeof term === 'string' ? findTerm(term) : term;
  if (!t) return 'hidden';
  if (record.isMet(t.unlock)) return 'open';
  return t.locked === 'shown' ? 'shown' : 'hidden';
}
export const isTermOpen = (id, record) => termState(id, record) === 'open';

/** 分類の一覧（並びは構成のとおり）と、その分類の項目 */
export function ibunSections(record) {
  return IBUN.data.categories.map((c) => {
    if (c.kind === 'shinrei') {
      const items = [...IBUN.data.shinrei].sort(byOrder).map((s) => ({ id: s.id, kind: 'shinrei', open: record.isMet(s.unlock) }));
      return { ...c, items };
    }
    if (c.kind === 'hibun') return { ...c, items: [], state: record.hibunState };
    const items = IBUN.data.terms.filter((t) => t.category === c.id).sort(byOrder)
      .map((t) => ({ id: t.id, kind: 'term', state: termState(t, record) }))
      .filter((x) => x.state !== 'hidden');
    return { ...c, items };
  });
}

/** 読める追加の解説（段階順） */
export const openMore = (term, record) => (term.more || []).filter((m) => record.isMet(m.unlock));
/** 読める関連用語（未解放は出さない） */
export const openRelated = (term, record) => (term.related || []).filter((id) => isTermOpen(id, record));

/** 神霊之記の項目（立ち絵は会話と同じ画像: corrupted 穢れた姿 / normal 正気を取り戻した姿） */
export function shinreiEntry(id) {
  const s = IBUN.data.shinrei.find((x) => x.id === id);
  if (!s) return null;
  const c = TALK_CHARACTERS[id];
  return { ...s, name: (c && c.name) || id, images: (c && c.portraits) || {} };
}

/** ほかの文章に付けるリンク（いまの言語の語。訳が無く日本語で表示しているときは日本語の語も探す） */
export function linksFor(key, lang = LANG) {
  return IBUN.data.links.filter((l) => l.text === key).map((l) => {
    const cands = [];
    for (const g of [lang, BASE_LANG]) {
      const word = l.match[g];
      if (word && String(word).trim() && !cands.some((c) => c.word === word)) cands.push({ word, nth: linkNth(l, g) });
    }
    return { term: l.term, cands, words: cands.map((c) => c.word) };
  });
}

/** 用語を検索する（読める用語の名前・読みだけ。未解放の用語は探せない） */
export function searchTerms(word, record) {
  // ローマ字の長音記号（ō など。U+0304）は無視して探す（英語の読み「shōki」を「shoki」でも見つける。日本語の文字は変わらない）
  const norm = (s) => String(s ?? '').normalize('NFD').replace(/\u0304/g, '').normalize('NFC').toLowerCase();
  const q = norm(word).trim();
  if (!q) return [];
  return IBUN.data.terms.filter((t) => termState(t, record) === 'open')
    .filter((t) => [termName(t.id), ibunText(`ibun.term.${t.id}.reading`)].some((s) => norm(s).includes(q)));
}
