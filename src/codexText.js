// 図鑑（怪異之巻・法術之巻）の文章データの決まり（2026-12-11）。DOM を使わない（ゲーム・編集ツール・テストで共通）。
//
// 文章は content/<言語>/codex.json に置く（日本語は content/ja/codex.json）。ここには文章を書かない。
// 文章のファイルが持つのは「表示する文章」だけ。怪異・法具の内部 ID・分類・画像・性能・表示順は src/codexData.js（コード側）。
//
// 文章の書き方（編集ツール「神哭秘聞譚 Content Editor」でも同じ）:
//   - 改行はそのまま改行として表示する。
//   - 行頭が「- 」または「・」の行は箇条書きになる（続けて書いた行が 1 つの箇条書き）。
//   - 行頭が「## 」の行は小見出しになる（護符の効果の階級別の見出しなど。2026-12-13）。
//   - {{decoyDuration}} のような {{名前}} は、ゲームの設定値（src/config.js）がその場に入る（CODEX_VALUE_INFO）。
//     設定値は文章からは変えられない。
//   - 任意の項目を空欄にすると、ゲームでは見出しごと表示しない。
//   - 文章は文字として表示する（HTML として解釈しない。<b> などを書いてもそのまま文字で出る）。
import { CONFIG } from './config.js?v=0.9.2-beta';

/**
 * データの形式の名前と版（形式を変えたら版を上げる）。
 * 版 1（特徴・主な能力・生態の欄がある形）は自動変換しない: 文章の統合は人が決めるため。版 1 のバックアップは編集ツールからは戻せない
 */
export const CODEX_TEXT_FORMAT = 'shinkoku-hibuntan/codex-text';
export const CODEX_TEXT_VERSION = 2; // 2: 怪異の説明を本文（description）に統合し、心得の見出しを分類ごとにした（2026-12-13）
/** 1 つの文章の長さの上限（文字数。誤って巨大な文章を保存しないため） */
export const CODEX_TEXT_MAX = 4000;

/**
 * 言語。今回は日本語だけ実装。中国語は簡体字（zh-Hans）・繁体字（zh-Hant）のどちらにするか未定。
 * 追加するときは content/<code>/codex.json を作り、available を true にする。
 */
export const CODEX_LANGS = [
  { code: 'ja', name: '日本語', available: true },
  { code: 'en', name: 'English', available: false },
  { code: 'zh', name: '中文（簡体字・繁体字は未定）', available: false },
  { code: 'vi', name: 'Tiếng Việt', available: false },
];
export const CODEX_BASE_LANG = 'ja';
/** 言語の文章ファイルの場所（index.html からの相対パス） */
export const codexTextPath = (lang) => `content/${lang}/codex.json`;

const pct = (m) => `${Math.round(m * 100)}%`;

/** {{名前}} に入る設定値（名前 → 説明と、値を作る関数）。値は src/config.js から作るので、調整しても解説はずれない */
export const CODEX_VALUE_INFO = {
  decoyDuration: { desc: 'ヒトガタの効果時間（秒）', get: (C) => C.DECOY_DURATION },
  decoyMaxUses: { desc: 'ヒトガタの使用回数', get: (C) => C.DECOY_MAX_USES },
  decoyMaxPlaced: { desc: 'ヒトガタを同時に置ける数', get: (C) => C.DECOY_MAX_PLACED },
  circleUses: { desc: '円陣の使用回数', get: (C) => C.CIRCLE_USES },
  circleSpeedSteps: { desc: '円陣を使うたびの移動の速さ', get: (C) => C.CIRCLE_SPEED_MULTS.slice(1, C.CIRCLE_USES + 1).map(pct).join(' → ') },
  talismanDuration: { desc: '護符の効果時間（秒）', get: (C) => C.TALISMAN_DURATION },
  talismanWispDuration: { desc: '護符: 下級怪異に触れても傷を負わない時間（秒）', get: (C) => C.TALISMAN_EFFECTS.wisp.duration },
  talismanShikiSpeed: { desc: '護符: 式鬼・式神の速さ', get: (C) => pct(C.TALISMAN_EFFECTS.shiki.mult) },
  talismanShikiDuration: { desc: '護符: 式鬼・式神が遅くなる時間（秒）', get: (C) => C.TALISMAN_EFFECTS.shiki.duration },
  talismanOnryoSpeed: { desc: '護符: 落ち武者・陰陽師・豊雲姫尊の速さ', get: (C) => pct(C.TALISMAN_EFFECTS.onryo.mult) },
  talismanOnryoDuration: { desc: '護符: 落ち武者などが遅くなる時間（秒）', get: (C) => C.TALISMAN_EFFECTS.onryo.duration },
  talismanUses: { desc: '護符の使用回数', get: (C) => C.TALISMAN_USES },
  clearRatio: { desc: 'ステージクリアに必要な浄化率', get: (C) => pct(C.CLEAR_RATIO) },
  playerHp: { desc: '術者の体力', get: (C) => C.PLAYER_HP },
};

/** 現在の設定値（名前 → 文字列） */
export function codexValues(config = CONFIG) {
  const v = {};
  for (const [k, info] of Object.entries(CODEX_VALUE_INFO)) v[k] = String(info.get(config));
  return v;
}

const TOKEN = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
/** 文章の中の {{名前}} を設定値に置き換える（知らない名前はそのまま残す） */
export function fillValues(text, values) {
  return String(text ?? '').replace(TOKEN, (m, k) => (Object.prototype.hasOwnProperty.call(values, k) ? values[k] : m));
}
/** 文章の中の {{名前}} の名前の一覧 */
export function valueNames(text) {
  return [...String(text ?? '').matchAll(TOKEN)].map((m) => m[1]);
}

const SUBHEAD = /^[ \t　]*## *(?=\S)/;
const BULLET = /^[ \t　]*(?:- |・)/;
/**
 * 文章を表示の単位に分ける。DOM を使わない（表示は src/codexView.js の textBlocks）。
 *   改行は段落の中の改行のまま、行頭の「- 」「・」の行は箇条書き、行頭の「## 」の行は小見出し。前後の空行は捨てる。
 * @returns {Array<{ type: 'p', text: string } | { type: 'ul', items: string[] } | { type: 'h', text: string }>}
 */
export function textToBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let p = null;
  let ul = null;
  const endP = () => {
    if (p) {
      while (p.length && !p[p.length - 1].trim()) p.pop();
      if (p.length) out.push({ type: 'p', text: p.join('\n') });
    }
    p = null;
  };
  for (const line of lines) {
    if (SUBHEAD.test(line)) {
      endP();
      ul = null;
      out.push({ type: 'h', text: line.replace(SUBHEAD, '').trim() });
    } else if (BULLET.test(line)) {
      endP();
      if (!ul) { ul = { type: 'ul', items: [] }; out.push(ul); }
      ul.items.push(line.replace(BULLET, ''));
    } else {
      ul = null;
      if (!p && !line.trim()) continue; // 段落の始まりの空行は捨てる
      if (!p) p = [];
      p.push(line);
    }
  }
  endP();
  return out;
}

/** 空欄（空白・改行だけも空欄）か */
export const isBlank = (s) => !String(s ?? '').trim();

// ------------------------------------------------------------------ データの形（編集ツールの入力欄もここから作る）
// 各項目: key / label（編集ツールでの名前）/ required（空欄にできない）/ multiline（長文）/ hint（編集ツールの説明）
const f = (key, label, o = {}) => ({ key, label, multiline: true, required: false, ...o });

/** 怪異 1 体の項目（表示順） */
export const ENEMY_TEXT_FIELDS = [
  f('name', '名称', { required: true, multiline: false }),
  f('category', '分類の表示名', { multiline: false, hint: '本文の名称の上に出る小さな文字。内部の分類（一覧での並び）は変わらない。空欄なら出さない' }),
  f('description', '本文', { hint: '見出しは付かない。改行はそのまま表示する' }),
  f('caution', '心得', { hint: '見出しの文言は分類ごとに「分類の表示名・見出し」で変える。空欄なら見出しごと出さない' }),
];
/**
 * 心得の見出し（分類 ID → labels の項目）。ここに無い分類（神霊）は心得そのものを出さない
 * （ほかの怪異との格の違いを表す意図的な仕様。編集ツールにも心得の入力欄を出さない）
 */
export const ENEMY_CAUTION_LABELS = { lower: 'enemyCautionLower', middle: 'enemyCautionMiddle', upper: 'enemyCautionUpper' };
/** 法具 1 つの項目（表示順） */
export const TOOL_TEXT_FIELDS = [
  f('name', '名称', { required: true, multiline: false }),
  f('intro', '紹介文', { hint: 'イラストの下に出る、世界観を伝える短い文' }),
  f('effect', '効果', { hint: '行頭を「- 」にすると箇条書き、「## 」にすると小見出し（怪異の階級ごとの説明など）' }),
  f('target', '対象', { hint: '2026-12-13 に「効果」へ統合した。空欄のままなら、ゲームでは見出しごと表示しない' }),
  f('duration', '持続時間', { hint: '「効果」に書いているので使っていない。空欄のままなら表示しない' }),
  f('uses', '使用回数'),
  f('pc', '操作方法（PC）'),
  f('mobile', '操作方法（スマホ）'),
  f('opsNote', '操作方法（共通の説明）', { hint: 'PC・スマホの操作の下に出る説明。空欄なら出さない' }),
  f('notes', '注意事項', { hint: '行頭を「- 」にすると箇条書き' }),
  f('unlock', '授かる時（現在ゲーム内では表示しない）', { multiline: false }),
];
/** 見出しなどの共通の文言 */
export const LABEL_TEXT_FIELDS = {
  enemies: [
    f('enemyCautionLower', '心得の見出し（下級: lower）', { multiline: false }),
    f('enemyCautionMiddle', '心得の見出し（中級: middle）', { multiline: false }),
    f('enemyCautionUpper', '心得の見出し（上級: upper）', { multiline: false }),
  ],
  tools: [
    f('toolEffect', '見出し: 効果', { multiline: false }),
    f('toolTarget', '見出し: 対象', { multiline: false }),
    f('toolDuration', '見出し: 持続時間', { multiline: false }),
    f('toolUses', '見出し: 使用回数', { multiline: false }),
    f('toolOps', '見出し: 操作方法', { multiline: false }),
    f('toolPc', '操作の欄: PC', { multiline: false }),
    f('toolMobile', '操作の欄: スマホ', { multiline: false }),
    f('toolNotes', '見出し: 注意事項', { multiline: false }),
    f('guideSubtitle', '一覧: 基本の心得の添え書き', { multiline: false }),
    f('guideControls', '基本の心得: 操作方法の見出し', { multiline: false }),
    f('guidePc', '基本の心得: 操作表の PC', { multiline: false }),
    f('guideMobile', '基本の心得: 操作表のスマホ', { multiline: false }),
  ],
};
/** 怪異の分類 ID（並び順はコード側。表示名は文章データの classes） */
export const ENEMY_CLASS_IDS = ['lower', 'middle', 'upper', 'deity'];
/** 基本の心得の節・操作表の行の ID（表示順） */
export const GUIDE_SECTION_IDS = ['move', 'barrier', 'purify', 'clear', 'danger'];
export const GUIDE_CONTROL_IDS = ['move', 'barrier', 'decoy', 'talisman', 'circle', 'restart'];

/**
 * 文章データの形の見本（すべて空欄）。ids: 怪異・法具の ID（コード側の一覧）
 * @param {{ enemies: string[], tools: string[] }} ids
 */
export function emptyCodexText(ids, lang = CODEX_BASE_LANG) {
  const obj = (keys, mk) => Object.fromEntries(keys.map((k) => [k, mk(k)]));
  const blank = (fields) => obj(fields.map((x) => x.key), () => '');
  return {
    format: CODEX_TEXT_FORMAT,
    version: CODEX_TEXT_VERSION,
    lang,
    labels: blank([...LABEL_TEXT_FIELDS.tools, ...LABEL_TEXT_FIELDS.enemies]),
    classes: obj(ENEMY_CLASS_IDS, () => ''),
    enemies: obj(ids.enemies, () => blank(ENEMY_TEXT_FIELDS)),
    tools: obj(ids.tools, () => blank(TOOL_TEXT_FIELDS)),
    guide: {
      title: '',
      sections: obj(GUIDE_SECTION_IDS, () => ({ head: '', text: '' })),
      controls: obj(GUIDE_CONTROL_IDS, () => ({ label: '', pc: '', mobile: '' })),
      note: '',
    },
  };
}

/**
 * 版 2 の途中（2026-12-13）で加えた項目が無い文章データに、空欄を補う（それより前のバックアップをそのまま使えるように）。
 * 補うのはこの 2 種類だけ: tools.<ID>.opsNote（操作方法の共通の説明）・guide.note（基本の心得の末尾の案内文）。
 * ほかの項目の過不足は、これまでどおり validateCodexText が問題にする。doc は書き換えず、新しいデータを返す
 */
export function fillAddedFields(doc) {
  const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
  if (!isObj(doc) || doc.version !== CODEX_TEXT_VERSION) return doc;
  const out = { ...doc };
  if (isObj(doc.tools)) {
    out.tools = {};
    for (const [id, t] of Object.entries(doc.tools)) {
      if (!isObj(t) || 'opsNote' in t) { out.tools[id] = t; continue; }
      // 項目の順（TOOL_TEXT_FIELDS）に合わせて、注意事項の前に入れる
      const o = {};
      for (const [k, v] of Object.entries(t)) { if (k === 'notes') o.opsNote = ''; o[k] = v; }
      out.tools[id] = { ...o, opsNote: '' };
    }
  }
  if (isObj(doc.guide) && !('note' in doc.guide)) out.guide = { ...doc.guide, note: '' };
  return out;
}

/** 必ず文字が入っている項目（パス） */
const REQUIRED = (ids) => [
  ...ids.enemies.map((id) => `enemies.${id}.name`),
  ...ids.tools.map((id) => `tools.${id}.name`),
  'guide.title',
];

/**
 * 文章データを確かめる（保存の前・読み込みの後）。形（項目の過不足・種類）・必須の項目・{{名前}}・長さ。
 * @returns {string[]} 問題の一覧（空なら問題なし）
 */
export function validateCodexText(doc, ids, { lang = null } = {}) {
  const errs = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['文章データがオブジェクトではない'];
  const shape = emptyCodexText(ids, doc.lang);
  if (doc.format !== CODEX_TEXT_FORMAT) errs.push(`format が ${CODEX_TEXT_FORMAT} ではない`);
  if (doc.version !== CODEX_TEXT_VERSION) errs.push(`version が ${CODEX_TEXT_VERSION} ではない`);
  if (typeof doc.lang !== 'string' || !/^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(doc.lang)) errs.push('lang が言語コードではない');
  else if (lang && doc.lang !== lang) errs.push(`lang が ${lang} ではない`);
  const walk = (a, b, path) => {
    for (const k of Object.keys(b)) {
      const p = path ? `${path}.${k}` : k;
      if (!Object.prototype.hasOwnProperty.call(a, k)) { errs.push(`項目がない: ${p}`); continue; }
      if (typeof b[k] === 'string') {
        if (typeof a[k] !== 'string') errs.push(`文字列ではない: ${p}`);
        else if (!['format', 'lang'].includes(p)) {
          if (a[k].length > CODEX_TEXT_MAX) errs.push(`長すぎる（${CODEX_TEXT_MAX} 文字まで）: ${p}`);
          for (const n of valueNames(a[k])) if (!CODEX_VALUE_INFO[n]) errs.push(`知らない設定値 {{${n}}}: ${p}`);
        }
      } else if (typeof b[k] === 'number') {
        if (typeof a[k] !== 'number') errs.push(`数値ではない: ${p}`);
      } else if (!a[k] || typeof a[k] !== 'object' || Array.isArray(a[k])) errs.push(`まとまり（オブジェクト）ではない: ${p}`);
      else walk(a[k], b[k], p);
    }
    for (const k of Object.keys(a)) if (!Object.prototype.hasOwnProperty.call(b, k)) errs.push(`余分な項目: ${path ? `${path}.${k}` : k}`);
  };
  walk(doc, shape, '');
  if (!errs.length) {
    for (const p of REQUIRED(ids)) {
      const v = p.split('.').reduce((o, k) => o[k], doc);
      if (isBlank(v)) errs.push(`空欄にできない: ${p}`);
    }
  }
  return errs;
}

/**
 * 翻訳の文章を日本語（基準の言語）で補う（未翻訳 = 空欄の項目は基準の言語の文章を使う）。今回は日本語だけなので使わない。
 * 「任意項目を空欄にして隠す」を翻訳でも行いたくなったら、空欄と未翻訳を区別する印を加える。
 */
export function mergeCodexText(base, over) {
  if (!over) return base;
  const m = (a, b) => {
    if (typeof a === 'string') return typeof b === 'string' && !isBlank(b) ? b : a;
    if (!a || typeof a !== 'object') return b ?? a;
    const o = {};
    for (const k of Object.keys(a)) o[k] = m(a[k], b ? b[k] : undefined);
    return o;
  };
  return { ...m(base, over), lang: over.lang || base.lang };
}
