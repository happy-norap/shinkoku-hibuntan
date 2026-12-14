// 図鑑（法術之巻・怪異之巻）と法具のアンロック画面の解説データ（2026-11-27。2026-12-11 文章を content/ja/codex.json へ分離）。
// 法具のアンロック画面（main.js の openToolUnlock）と法術之巻は、同じ TOOL_CODEX を使う。
//
// ここ（コード側）にあるのは、文章以外の決まり: 怪異・法具の内部 ID、表示順、怪異の分類、法具の画像。
// 文章（名称・説明・見出し・分類の表示名）は content/ja/codex.json（編集ツール tools/content-editor で編集する）。
// 文章の中の {{名前}} には設定値（src/config.js）が入る（src/codexText.js の CODEX_VALUE_INFO）。調整しても解説はずれない。
// 解説は現在の実装に合わせる（未実装の能力は書かない）。内部の確率・細かな AI の数値は載せない。
import { CONFIG } from './config.js?v=0.9.2-beta';
import {
  CODEX_BASE_LANG, codexTextPath, codexValues, fillValues, validateCodexText, emptyCodexText, mergeCodexText, fillAddedFields,
  ENEMY_CLASS_IDS, GUIDE_SECTION_IDS, GUIDE_CONTROL_IDS,
} from './codexText.js?v=0.9.2-beta';

/** 法具の表示順（法術之巻） */
export const TOOL_ORDER = ['decoy', 'circle', 'talisman'];

/** 画像のフォルダ（index.html からの相対パス） */
export const TOOL_IMAGE_DIR = 'assets/images/tools';
/** 法具のイラスト（文章ではないので文章データには置かない） */
export const TOOL_IMAGES = {
  decoy: `${TOOL_IMAGE_DIR}/decoy.webp`,
  circle: `${TOOL_IMAGE_DIR}/circle.webp`,
  talisman: `${TOOL_IMAGE_DIR}/talisman.webp`,
};

/** 怪異の分類 ID（怪異之巻の見出しの順）。表示名は文章データの classes（CLASS_LABELS） */
export const ENEMY_CLASSES = ENEMY_CLASS_IDS;

/** 怪異之巻に載せる怪異（現在の実装に登場する 10 種類）と内部の分類。type = 敵の種類（アイコンは既存のゲーム内の描画で作る） */
export const ENEMY_ENTRIES = [
  { type: 'wisp', class: 'lower' },
  { type: 'fish', class: 'lower' },
  { type: 'bug', class: 'lower' },
  { type: 'shiki', class: 'middle' },
  { type: 'cat', class: 'middle' },
  { type: 'leech', class: 'middle' },
  { type: 'toad', class: 'middle' },
  { type: 'ochimusha', class: 'upper' },
  { type: 'onmyoji', class: 'upper' },
  { type: 'goddess', class: 'deity' },
];

/** 文章データの ID（形を確かめるとき・編集ツールで使う） */
export const CODEX_IDS = { enemies: ENEMY_ENTRIES.map((e) => e.type), tools: TOOL_ORDER };

// ------------------------------------------------------------------ 表示用のデータ（文章 + コード側の決まり）
// 文章を差し替えても（編集ツールのプレビュー）同じオブジェクトのまま中身を作り直すので、import した先からそのまま使える。

/**
 * 法具の解説（ID → 解説）。
 *   name: 名称 / image: イラスト / intro: 導入文 / effect: 効果 / target: 対象 / duration: 持続時間 / uses: 使用回数
 *   target・duration は空欄（効果に統合。表示しない） / pc・mobile: 操作方法 / opsNote: 操作方法の共通の説明 / notes: 注意事項 / unlock: 授かる時（現在は表示しない）
 *   文章は {{名前}} を設定値に置き換えた後のもの。effect・notes の行頭「- 」は箇条書き、「## 」は小見出し（src/codexText.js の textToBlocks）
 */
export const TOOL_CODEX = {};
/** 法術之巻の冒頭: 基本の心得。sections: [{ id, head, text }]、controls: [[名前, PC, スマホ]]、note: 末尾の案内文 */
export const BASIC_GUIDE = { title: '', subtitle: '', sections: [], controls: [], note: '' };
/** 怪異之巻（表示順）。{ type, class（内部の分類）, name, category（分類の表示名）, description（本文）, caution（心得。神霊は出さない） } */
export const ENEMY_CODEX = [];
/** 怪異の分類の表示名（分類 ID → 表示名。一覧の見出し） */
export const CLASS_LABELS = {};
/** 見出しなどの共通の文言（効果・対象・心得の見出し など） */
export const CODEX_LABELS = {};
/** いま使っている文章データ（{{名前}} を置き換える前。編集ツール用） */
export let CODEX_TEXT = null;

/**
 * 文章データを表示用のデータへ反映する（読み込みの後・編集ツールのプレビュー）。
 * @param {object} doc 文章データ（content/<言語>/codex.json の中身）
 */
export function applyCodexText(doc, { config = CONFIG } = {}) {
  CODEX_TEXT = doc;
  const v = codexValues(config);
  const fill = (s) => fillValues(s, v);
  for (const k of Object.keys(TOOL_CODEX)) delete TOOL_CODEX[k];
  for (const id of TOOL_ORDER) {
    const t = doc.tools[id];
    TOOL_CODEX[id] = {
      id,
      image: TOOL_IMAGES[id],
      name: fill(t.name),
      intro: fill(t.intro),
      effect: fill(t.effect),
      target: fill(t.target),
      duration: fill(t.duration),
      uses: fill(t.uses),
      pc: fill(t.pc),
      mobile: fill(t.mobile),
      opsNote: fill(t.opsNote),
      notes: fill(t.notes),
      unlock: fill(t.unlock),
    };
  }
  for (const k of Object.keys(CODEX_LABELS)) delete CODEX_LABELS[k];
  for (const [k, s] of Object.entries(doc.labels)) CODEX_LABELS[k] = fill(s);
  for (const k of ENEMY_CLASSES) CLASS_LABELS[k] = fill(doc.classes[k]);
  BASIC_GUIDE.title = fill(doc.guide.title);
  BASIC_GUIDE.subtitle = CODEX_LABELS.guideSubtitle;
  BASIC_GUIDE.sections = GUIDE_SECTION_IDS.map((id) => ({ id, head: fill(doc.guide.sections[id].head), text: fill(doc.guide.sections[id].text) }));
  BASIC_GUIDE.controls = GUIDE_CONTROL_IDS.map((id) => {
    const c = doc.guide.controls[id];
    return [fill(c.label), fill(c.pc), fill(c.mobile)];
  });
  BASIC_GUIDE.note = fill(doc.guide.note);
  ENEMY_CODEX.length = 0;
  for (const e of ENEMY_ENTRIES) {
    const t = doc.enemies[e.type];
    const o = { type: e.type, class: e.class };
    for (const k of ['name', 'category', 'description', 'caution']) o[k] = fill(t[k]);
    ENEMY_CODEX.push(o);
  }
}

/** 文章データを待つ上限（ミリ秒）。通信が途中で止まっても、ゲームの起動を止めない */
export const CODEX_LOAD_TIMEOUT = 10000;

/**
 * 文章データを読む。読めない・待つ上限（CODEX_LOAD_TIMEOUT）を過ぎた・形が違うときは、見出しも本文もない（名称だけ ID の）データにして、ゲームは止めない。
 * 基準の言語（日本語）以外は、空欄を日本語の文章で補う（将来の翻訳用。今回は日本語だけ）。
 */
export async function loadCodexText(lang = CODEX_BASE_LANG, { timeout = CODEX_LOAD_TIMEOUT, fetchText = (url, o) => fetch(url, o) } = {}) {
  const get = async (l) => {
    const url = new URL(`../${codexTextPath(l)}`, import.meta.url);
    const ac = new AbortController();
    let timer = 0;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => { reject(new Error(`timeout ${timeout}ms ${url}`)); ac.abort(); }, timeout);
    });
    const read = async () => {
      const res = await fetchText(url, { cache: 'no-cache', signal: ac.signal });
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return fillAddedFields(await res.json());
    };
    try { return await Promise.race([read(), late]); } finally { clearTimeout(timer); }
  };
  try {
    let doc = await get(CODEX_BASE_LANG);
    if (lang !== CODEX_BASE_LANG) doc = mergeCodexText(doc, await get(lang).catch(() => null));
    const errs = validateCodexText(doc, CODEX_IDS);
    if (errs.length) throw new Error(errs.join(' / '));
    return { doc, ok: true, error: null };
  } catch (err) {
    console.error('図鑑の文章を読み込めませんでした', err);
    const doc = emptyCodexText(CODEX_IDS);
    for (const id of CODEX_IDS.enemies) doc.enemies[id].name = id;
    for (const id of CODEX_IDS.tools) doc.tools[id].name = id;
    doc.guide.title = 'guide';
    return { doc, ok: false, error: String(err && err.message || err) };
  }
}

/** 読み込みの結果（ok: false なら文章を読めなかった） */
export const CODEX_LOAD = await loadCodexText();
applyCodexText(CODEX_LOAD.doc);
