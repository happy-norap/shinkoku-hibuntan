// バージョンと公開用の設定。
// RELEASE: 公開用ファイル一式（tools/build-release.ps1 が作る）では true に書き換わる。
//   true のときは開発者モード（?dev=1）と、タイトル画面を飛ばす ?title=0 を受け付けない。
//   開発環境（このファイルのまま）では false で、開発者向けの機能はすべてそのまま使える。
export const VERSION = '0.10.0-beta';
// タイトル画面の下部の表記「公開β版 v…」は content/<言語>/ui.json の title.version（番号は VERSION から入る）
export const RELEASE = true;
