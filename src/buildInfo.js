// バージョンと公開用の設定。
// RELEASE: 公開用ファイル一式（tools/build-release.ps1 が作る）では true に書き換わる。
//   true のときは開発者モード（?dev=1）と、タイトル画面を飛ばす ?title=0 を受け付けない。
//   開発環境（このファイルのまま）では false で、開発者向けの機能はすべてそのまま使える。
export const VERSION = '0.9.0-beta';
export const VERSION_LABEL = '公開β版 v0.9.0'; // タイトル画面の下部に控えめに出す
export const RELEASE = true;
