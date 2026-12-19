// 場面ごとに鳴らす BGM を決める（DOM 非依存・テスト対象）。
// main.js が毎フレーム desiredBgm() を呼び、結果を BgmPlayer.play に渡す。同じ曲なら再生位置はそのまま。
// 状態から決めるので、スキップ・やり直し・続けての画面の切り替えでも古い曲が残らない。
//
//   通常ステージ: ステージタイトル・戦闘前の会話 = dialogue → 戦闘 = ステージの曲（battle_01 / battle_02）
//                → クリア: 浄化演出・戦闘後の会話・法具のアンロック・救出・クリア画面 = dialogue
//   Stage 6    : 戦闘前の会話 = dialogue → 落ち武者・陰陽師 = battle_02 → 神霊の登場の演出・口上 = 無音
//                → 神霊戦 = goddess_battle → 鎮静: 1.5 秒で消して浄化演出の間は無音 → エンドの会話 = dialogue
//                → エンディング = ending
//   ゲームオーバー = continue
import { BGM_SETTINGS } from './bgmConfig.js?v=0.10.0-beta';

/**
 * @param {object} s
 * @param {'game'|'ending'} s.mode
 * @param {object} s.game   Game（state・deity）
 * @param {object} s.stage  ステージ（bgm・bossBgm・finale）
 * @param {{ active: boolean, fx: object|null }} [s.talk] 戦闘前・戦闘後の会話（TalkDirector）
 * @returns {{ track: string|null, fadeOut?: number }} track = null で無音
 */
export function desiredBgm({ mode, game, stage, talk = null, leaving = false }) {
  const S = BGM_SETTINGS;
  // タイトル画面・図鑑 = title（図鑑とタイトルの行き来では同じ曲なので最初からにならない）。
  // 「勅命を受け出立する」を選んだ後の暗転の間から dialogue（ステージタイトル・戦闘前の会話へつながる）
  if (mode === 'title') return { track: leaving ? 'dialogue' : 'title' };
  if (mode === 'ending') return { track: 'ending' };
  const finale = !!(stage && stage.finale);
  const pacified = game.state === 'pacified' || !!(game.deity && game.deity.phase === 'done');
  if (talk && talk.active) {
    // 神霊の鎮静後の浄化演出の間は無音（神霊戦の曲をゆっくり消す）。演出の後のエンドの会話から dialogue
    if (finale && pacified && talk.fx) return { track: null, fadeOut: S.PACIFY_FADE_OUT };
    return { track: 'dialogue' };
  }
  if (game.state === 'gameover') return { track: 'continue' };
  if (game.state === 'clear') return { track: 'dialogue' };
  if (pacified) return { track: null, fadeOut: S.PACIFY_FADE_OUT };
  if (finale && game.deity && game.deity.phase === 'deity') {
    // 神霊の登場（一掃・浄化率の巻き戻し・登場の演出・口上の間は神霊の AI が止まり 'appear' のまま）は無音
    const g = game.deity.goddess;
    if (g && g.alive && g.state === 'appear') return { track: null };
    return { track: stage.bossBgm || stage.bgm || null };
  }
  return { track: (stage && stage.bgm) || null };
}
