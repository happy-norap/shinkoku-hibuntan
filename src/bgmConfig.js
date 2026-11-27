// BGM の設定。src は index.html からの相対パス（GitHub Pages のサブディレクトリでも読める。先頭に / を付けない）。
// src が null の曲・読み込めない曲は無音のまま動作する（ゲームは止まらない）。
//   volume: 曲ごとの音量（0〜1。曲ごとの音量補正はここ）。未指定は BGM_SETTINGS.DEFAULT_VOLUME
//   loop  : ループ再生（ending だけ false）
//   fadeIn / fadeOut: この曲の既定のフェード秒数（場面の切り替えでは BGM_SETTINGS の値を使う）

/** 場面の切り替えのフェード（秒）と既定の音量 */
export const BGM_SETTINGS = {
  DEFAULT_VOLUME: 0.5,   // 既定の音量（暫定 50%）
  FADE_IN: 0.6,          // 通常のフェードイン（暫定）
  FADE_OUT: 0.6,         // 通常のフェードアウト（暫定）
  PACIFY_FADE_OUT: 1.5,  // 神霊の鎮静で神霊戦の曲を消すフェードアウト（暫定）
  MUTE_STORAGE_KEY: 'kekkaishi.bgmMuted', // BGM オン・オフの保存先（localStorage）
};

const V = BGM_SETTINGS.DEFAULT_VOLUME;
const track = (file, o = {}) => ({
  src: `assets/bgm/${file}`,
  volume: V,
  loop: true,
  fadeIn: BGM_SETTINGS.FADE_IN,
  fadeOut: BGM_SETTINGS.FADE_OUT,
  ...o,
});

export const BGM_TRACKS = {
  title: track('title.mp3'),                    // タイトル・ステージ選択（今のゲームには画面がない。開発者の試聴のみ）
  dialogue: track('dialogue.mp3'),              // ステージタイトル・戦闘前後の会話・浄化演出・法具のアンロック・救出・クリア画面
  battle_01: track('battle_01.mp3'),            // Stage 1〜3 の戦闘
  battle_02: track('battle_02.mp3'),            // Stage 4〜5 の戦闘・Stage 6 の神霊の登場前
  goddess_battle: track('goddess_battle.mp3'),  // Stage 6 の神霊戦
  continue: track('continue.mp3'),              // ゲームオーバー（もう一度）
  ending: track('ending.mp3', { loop: false, volume: 0.6 }), // エンディング「鎮まりし神」（ループしない。音量は以前の設定のまま）
};
