// 表示言語の一覧と、使う言語の決め方（2026-12-14、多言語化 Phase 2A）。文章は content/<言語>/ の JSON（読み込みは src/i18n.js・codexData.js）。
//
// 言語を増やすとき: content/<code>/ に ja と同じ 4 つのファイル（ui・talk・battle・codex）を作り、下の available を true にする。
//   ゲームのロジックは変えない。公開用ファイル一式には available: true の言語だけが入る（tools/build-release.ps1 がこの一覧を読む。1 行に 1 言語の形を保つ）。
// 選べる言語が 1 つだけの間は、タイトル画面に言語の選択肢を出さない。
// 試作（2026-12-15、Phase 2C）: TRIAL_LANGS の言語は、開発環境で ?trial=1 を付けたときだけ選べる（公開版では選べない。公開用ファイルにも入らない）。
import { RELEASE } from './buildInfo.js?v=0.10.0-beta';

/** 基準の言語。翻訳が無い文章はこの言語で表示する */
export const BASE_LANG = 'ja';
export const LANGS = [
  { code: 'ja', name: '日本語', available: true },
  { code: 'en', name: 'English', available: true }, // Phase 6（2026-12-20）: 公開の準備として選べるようにした（公開は制作者の承認の後）
  { code: 'zh-Hans', name: '简体中文', available: false },
  { code: 'zh-Hant', name: '繁體中文', available: false },
  { code: 'vi', name: 'Tiếng Việt', available: false },
];
/** 試作中の言語（準備中のまま、開発環境で ?trial=1 のときだけ選べる） */
export const TRIAL_LANGS = []; // 英語は Phase 6 で正式に選べる言語にした（2026-12-20）。試作の言語は今は無い
/** 選んだ言語の保存先（localStorage。BGM の設定とは別） */
export const LANG_STORAGE_KEY = 'shinkoku.lang';
/** 開発者の確認用: 文章の代わりに文章の ID を出す（?i18n=1&lang=x-id。公開版では使えない） */
export const ID_LANG = 'x-id';

/** ブラウザの言語コードを、一覧の言語コードの候補（優先順）にする。中国語は地域・文字から簡体字・繁体字を選ぶ */
export function langCandidates(tag) {
  const s = String(tag || '').toLowerCase();
  if (/^zh\b/.test(s)) return !/hans/.test(s) && /hant|-(tw|hk|mo)\b/.test(s) ? ['zh-Hant', 'zh-Hans'] : ['zh-Hans', 'zh-Hant'];
  return [s.split('-')[0]];
}

/**
 * 使う言語を決める: URL の指定（?lang=）→ 保存した言語 → ブラウザの言語 → 英語（使えなければ基準の言語）。
 * 使えない言語の指定は無視する。
 * @param {{ param?: string|null, saved?: string|null, browser?: readonly string[], codes: string[] }} o codes: 使える言語コード
 */
export function decideLang({ param = null, saved = null, browser = [], codes }) {
  for (const c of [param, saved]) if (c && codes.includes(c)) return c;
  for (const tag of browser) for (const c of langCandidates(tag)) if (codes.includes(c)) return c;
  return codes.includes('en') ? 'en' : BASE_LANG;
}

const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
/** 試作の言語も選べるか（開発環境で ?trial=1 のときだけ） */
export const TRIAL = !RELEASE && params.get('trial') === '1';
/** 選べる言語（{ code, name } の一覧） */
export const LANG_CHOICES = [
  ...LANGS.filter((l) => l.available || (TRIAL && TRIAL_LANGS.includes(l.code))),
  ...(!RELEASE && params.get('i18n') === '1' ? [{ code: ID_LANG, name: 'ID' }] : []),
];
const savedLang = () => { try { return localStorage.getItem(LANG_STORAGE_KEY); } catch (_) { return null; } };
/** いまの表示言語。起動中は変わらない（切り替えはタイトル画面で選び、読み込み直す） */
export const LANG = decideLang({
  param: params.get('lang'),
  saved: savedLang(),
  browser: typeof navigator === 'undefined' ? [] : navigator.languages || [navigator.language],
  // 編集ツールのプレビュー（?i18n=preview）では、準備中の言語も URL で指定できる（選択肢には出さない）
  codes: (!RELEASE && params.get('i18n') === 'preview' ? LANGS : LANG_CHOICES).map((l) => l.code),
});

/** 言語を保存する（読み込み直すと切り替わる）。選べない言語なら何もしない */
export function saveLang(code) {
  if (!LANG_CHOICES.some((l) => l.code === code)) return false;
  try { localStorage.setItem(LANG_STORAGE_KEY, code); return true; } catch (_) { return false; }
}
/** 切り替えた後に開く URL（?lang= の指定は保存した言語より優先されるので、新しい言語に合わせる） */
export function urlForLang(href, code) {
  const u = new URL(href);
  if (u.searchParams.has('lang')) u.searchParams.set('lang', code);
  return u.href;
}
