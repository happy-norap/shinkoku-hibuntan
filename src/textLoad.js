// 文章データ（content/<言語>/*.json）の読み込み。待つ上限つき（通信が途中で止まっても、ゲームの起動を止めない）。
import { RELEASE, VERSION } from './buildInfo.js?v=0.10.0-beta';

/** 文章データを待つ上限（ミリ秒） */
export const TEXT_LOAD_TIMEOUT = 10000;

/**
 * 編集ツール（tools/content-editor）のプレビュー用: 親の画面が持っている、保存していない文章。
 * 開発環境で、編集ツールの中に ?i18n=preview で開かれたときだけ。公開版では使わない
 */
function previewDoc(path) {
  if (RELEASE || typeof window === 'undefined' || window.parent === window) return null;
  try {
    if (new URLSearchParams(location.search).get('i18n') !== 'preview') return null;
    const doc = window.parent.__previewText ? window.parent.__previewText(path) : null;
    return doc ? JSON.parse(JSON.stringify(doc)) : null;
  } catch (_) { return null; } // 別のサイトの中など
}

/**
 * JSON を読む。読めない・上限を過ぎたときは例外。
 * URL に公開のバージョンを付ける（更新の直後に、新しいプログラムと古い文章が混ざらないように）
 * @param {string} path index.html からの相対パス
 */
export async function loadTextJson(path, { timeout = TEXT_LOAD_TIMEOUT, fetchText = (url, o) => fetch(url, o) } = {}) {
  const draft = previewDoc(path);
  if (draft) return draft;
  const url = new URL(`../${path}?v=${VERSION}`, import.meta.url);
  const ac = new AbortController();
  let timer = 0;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => { reject(new Error(`timeout ${timeout}ms ${url}`)); ac.abort(); }, timeout);
  });
  const read = async () => {
    const res = await fetchText(url, { cache: 'no-cache', signal: ac.signal });
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    return res.json();
  };
  try { return await Promise.race([read(), late]); } finally { clearTimeout(timer); }
}
