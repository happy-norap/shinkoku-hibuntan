// 会話・カットイン・イベント口上のデータ（ゲームのロジックには書かない）。
// 新しい演出は DIALOGUES に 1 件足すだけで増やせる（必要なら SPEAKERS / PORTRAITS も足す）。
//
// ■ イベント（DIALOGUES の 1 件）
//   id        : 一意の ID
//   stage     : ステージ ID（stageConfig の ID。null / 省略 = どのステージでも）
//   mode      : 'story'（ストーリー会話。ゲームを止めてクリック・タップ・決定キーで進める）
//               'battle'（戦闘中セリフ。ゲームは止めず、自動で消える）
//               'event'（特殊イベント口上。ゲームは止めず、複数行を自動で進める。終わると完了通知）
//   priority  : 優先度（大きいほど優先。PRIORITY の値を使う）。省略時は mode ごとの既定値
//   trigger   : 発動条件（下記）。省略 = 手動（play(id)）でだけ再生
//   once      : true（既定）= 1 回の挑戦で 1 度だけ。リスタート・ステージ切り替えで履歴は消える
//   persist   : true = リスタートしても発動履歴を残す（本当に一度きりの会話）
//   repeatable: true = 何度でも発動（cooldown 秒の間は再発動しない）
//   cooldown  : 再発動までの秒数（repeatable のとき）
//   maxWait   : 待機キューで待てる秒数（過ぎたら意味がなくなったとして破棄）
//   interruptible: false = より高い優先度でも中断されない（'event' の既定は false）
//   exclusive : true = 終わるまで次のイベントへ進まない（他の戦闘中セリフは待つ。'event' の既定は true）
//   pauseEnemies: 口上の間 AI を止める敵の種類の配列（例 ['goddess']）。'all' で全部。他の敵は動き続ける
//   onComplete: 終わったときに通知するゲームイベント名（例 'goddess_ai_start'）。'dialogue_completed' は常に通知
//   devOnly   : true = 開発者モード（?dev=1）のときだけ有効（本編には出さない）
//   variants  : 口上の候補（lines と同じ形の配列の配列。任意）。pick: 'random'（等確率）| 'count'（通知の count で選ぶ）
//   lines     : セリフの配列
//     speaker   : 話者 ID（SPEAKERS のキー）
//     name      : 表示名（省略時は SPEAKERS の名前）
//     text      : セリフ
//     portrait  : 立ち絵 ID（PORTRAITS のキー。省略時は話者の既定。無い ID でも名前とセリフだけで表示する）
//     expression: 表情差分 ID（任意。PORTRAITS[portrait].expressions のキー）
//     duration  : 表示秒数（戦闘中・口上。省略時は文字数から DIALOGUE_CONFIG で決める）
//     position  : 'left' | 'right'（カットインの位置。省略時は話者の既定）
//
// ■ 発動条件（trigger.type）
//   'stage_start' / 'stage_end'
//   'purification'      { percent }             浄化率が percent% を初めて超えた瞬間
//   'enemy_hp'          { enemyType, below }    敵の HP 割合が below 以下になった（HP を持つ敵だけ）
//   'enemy_defeated'    { enemyType }           その種類の敵が討伐された
//   'group_defeated'    { enemyTypes }          指定した種類の敵が全滅した
//   'enemy_skill'       { enemyType, skill }    敵がスキルを発動した（skill 省略 = どれでも）
//   'reinforcement'     { id }                  増援イベントの開始（id 省略 = どれでも）
//   'phase_changed'     { boss, phase }         ボスのフェーズが切り替わった
//   'game_event'        { name }                任意のゲームイベント
//   'dialogue_completed'{ id }                  別の会話・口上が終わった（連鎖）

import { characterImages } from '../stageConfig.js?v=0.10.0-beta';
import { tr } from '../i18n.js?v=0.10.0-beta'; // 本編のセリフは content/<言語>/battle.json（開発者用のテストの会話はここに直接書く）

export const DIALOGUE_CONFIG = {
  // 戦闘中セリフの既定の表示時間（秒）。文字数で決める（各セリフの duration で個別に指定できる）
  DUR_SHORT: 2.5,      // SHORT_CHARS 文字以下
  DUR_NORMAL: 4,       // LONG_CHARS 文字未満
  DUR_LONG: 5.5,       // それ以上（5〜6 秒）
  SHORT_CHARS: 12,
  LONG_CHARS: 28,
  QUEUE_MAX: 4,        // 戦闘中セリフの待機キューの上限（超えたら優先度の低い古いものから破棄）
  STORY_QUEUE_MAX: 4,  // ストーリー会話の待機の上限
  MAX_WAIT: 8,         // 待機キューで待てる既定の秒数（過ぎたら破棄）
  FADE: 0.25,          // フェードイン・アウト（秒。表示側）
};

/** 優先度: フェーズ移行の口上 > ボスの技の宣言 > 通常の発言・浄化率の反応 */
export const PRIORITY = {
  PHASE: 100,
  SKILL: 50,
  NORMAL: 10,
  STORY: 1000, // ストーリー会話（戦闘中セリフとは別の進行）
};

/** 話者。portrait は既定の立ち絵 ID、side はカットインの既定の位置 */
export const SPEAKERS = {
  player: { name: 'プレイヤー', portrait: 'player', side: 'left' },
  rabbit: { name: tr('name.rabbit'), portrait: 'rabbit', side: 'right' },
  goddess: { name: tr('name.goddess'), portrait: 'goddess', side: 'right' }, // 神霊の正式名称（2026-11-27）
  test_shinshi: { name: '神使（テスト）', portrait: 'test_shinshi', side: 'right' },
  system: { name: '', portrait: null, side: 'left' },
};

/** 神使・神霊の立ち絵: 既定は霊障状態（corrupted）。救出・鎮静後は正常状態（normal）を自動で使う */
const characterPortrait = (id, color, glyph) => {
  const im = characterImages(id);
  return { src: im.corrupted, expressions: { corrupted: im.corrupted, normal: im.normal }, color, glyph };
};

/**
 * 立ち絵。src に画像のパスを入れると画像を表示する（読み込めなければ仮の枠）。
 * expressions: { 表情 ID: 画像パス }（任意）。セリフの expression で指定する。
 * 指定が無ければ DialogueSystem の portraitExpression（救出・鎮静の状態）で corrupted / normal を選ぶ。
 */
export const PORTRAITS = {
  player: { src: null, color: '#3a5a8a', glyph: '結' },
  moth: characterPortrait('moth', '#b8a98a', '蛾'),
  willow: characterPortrait('willow', '#8aa88a', '柳'),
  rabbit: characterPortrait('rabbit', '#c9b8d8', '兎'),
  snake: characterPortrait('snake', '#8a9a7a', '蛇'),
  turtle: characterPortrait('turtle', '#7a9aa8', '亀'),
  goddess: characterPortrait('goddess', '#8a2a3a', '神'),
  test_shinshi: { src: null, color: '#5a7a5a', glyph: '試' },
};

export const DIALOGUES = [
  // ---------------------------------------------------------------- テスト A: 戦闘前会話（開発者モード）
  // 兎の神使は Stage 3 の担当（蛾→柳→兎は確定）で、Stage 1 ではないため本編には組み込まない
  {
    id: 'test_rabbit_prebattle',
    mode: 'story',
    devOnly: true,
    lines: [
      { speaker: 'rabbit', text: '人の子がこの先に何用かな？' },
      { speaker: 'player', text: '勅命により、領域の返還を願いに来た' },
      { speaker: 'rabbit', text: '無理だね、過ちを犯したと思うておるなら大人しくしときな、全ては身から出た錆ってやつさ' },
      { speaker: 'player', text: 'そこをどうにか' },
    ],
  },
  // ---------------------------------------------------------------- テスト B: 浄化率 20% の発言（開発者モード）
  {
    id: 'test_purify20',
    mode: 'battle',
    devOnly: true,
    trigger: { type: 'purification', percent: 20 },
    lines: [{ speaker: 'test_shinshi', text: '【テスト】浄化率20%に到達（戦闘中セリフの確認用）' }],
  },
  // ---------------------------------------------------------------- 神霊戦（Stage 6）の技の口上
  // 技を使った瞬間に流す（ゲームは止めない）。フェーズ移行の口上には割り込まれる。
  // variants: 口上の候補（lines と同じ形の配列の配列）。pick で選び方を決める（lines は省略でき、1 つ目の候補になる）
  //   pick: 'random' = 発動のたびに候補から等確率で 1 つ（連続で同じものも出る）。口上専用の乱数を使う（戦闘 AI の乱数とは別）
  //   pick: 'count'  = 通知の count（領域保全の連続発動回数 = 半径の倍率と同じ値）で選ぶ。1 回目 = 1 つ目、最後の候補以降はずっと最後
  {
    id: 'goddess_thunder',
    stage: 'stage6',
    mode: 'event',
    priority: PRIORITY.SKILL,
    exclusive: false,
    interruptible: true,
    repeatable: true,
    trigger: { type: 'enemy_skill', enemyType: 'goddess', skill: 'thunder' },
    pick: 'random',
    variants: [
      [{ speaker: 'goddess', text: tr('line.goddess_thunder.1') }],
      [{ speaker: 'goddess', text: tr('line.goddess_thunder.2') }],
      [{ speaker: 'goddess', text: tr('line.goddess_thunder.3') }],
    ],
  },
  {
    id: 'goddess_pitfall',
    stage: 'stage6',
    mode: 'event',
    priority: PRIORITY.SKILL,
    exclusive: false,
    interruptible: true,
    repeatable: true,
    trigger: { type: 'enemy_skill', enemyType: 'goddess', skill: 'pitfall' },
    pick: 'random',
    variants: [
      [{ speaker: 'goddess', text: tr('line.goddess_pitfall.1') }],
      [{ speaker: 'goddess', text: tr('line.goddess_pitfall.2') }],
      [{ speaker: 'goddess', text: tr('line.goddess_pitfall.3') }],
      [{ speaker: 'goddess', text: tr('line.goddess_pitfall.4') }],
    ],
  },
  {
    id: 'goddess_mist',
    stage: 'stage6',
    mode: 'event',
    priority: PRIORITY.SKILL,
    exclusive: false,
    interruptible: true,
    repeatable: true,
    trigger: { type: 'enemy_skill', enemyType: 'goddess', skill: 'mist' },
    pick: 'random',
    variants: [
      [{ speaker: 'goddess', text: tr('line.goddess_mist.1') }],
      [{ speaker: 'goddess', text: tr('line.goddess_mist.2') }],
      [{ speaker: 'goddess', text: tr('line.goddess_mist.3') }],
      [{ speaker: 'goddess', text: tr('line.goddess_mist.4') }],
    ],
  },
  // 領域保全: 連続発動の回数（deityBattle の preserveStack.count。半径 25% 拡大と同じカウンター）で口上が変わる。
  // 連続発動が解除されると count は 1 に戻るので、口上も 1 つ目に戻る
  {
    id: 'goddess_preserve',
    stage: 'stage6',
    mode: 'event',
    priority: PRIORITY.SKILL,
    exclusive: false,
    interruptible: true,
    repeatable: true,
    trigger: { type: 'enemy_skill', enemyType: 'goddess', skill: 'territory_preservation' },
    pick: 'count',
    variants: [
      [{ speaker: 'goddess', text: tr('line.goddess_preserve.1') }],
      [{ speaker: 'goddess', text: tr('line.goddess_preserve.2') }],
      [{ speaker: 'goddess', text: tr('line.goddess_preserve.3') }],
      [{ speaker: 'goddess', text: tr('line.goddess_preserve.4') }],
    ],
  },
  // 神霊の登場: 口上の間は神霊の AI を止める（プレイヤーは動ける・結界も引ける）。
  // 登場の口上は暫定の文言（2026-11-27）。表示時間（＝戦闘開始までの猶予）は以前と同じ 3 秒
  {
    id: 'goddess_appear',
    stage: 'stage6',
    mode: 'event',
    priority: PRIORITY.PHASE,
    pauseEnemies: ['goddess'],
    onComplete: 'goddess_ai_start',
    trigger: { type: 'game_event', name: 'goddess_appear' },
    lines: [{ speaker: 'goddess', text: tr('line.goddess_appear.1'), duration: 3 }],
  },
  // ---------------------------------------------------------------- テスト C: 神霊の技の口上（開発者用の再生のみ）
  // 本編では上の goddess_* が技の発動で流れる。こちらは会話の確認メニューから手動で再生するだけ（発動条件なし）
  {
    id: 'test_goddess_thunder',
    mode: 'event',
    devOnly: true,
    priority: PRIORITY.SKILL,
    exclusive: false,
    interruptible: true,
    repeatable: true,
    lines: [{ speaker: 'goddess', text: '古より天罰はイカズチと決まっておる……天文密奏・落雷' }],
  },
  {
    id: 'test_goddess_mist',
    mode: 'event',
    devOnly: true,
    priority: PRIORITY.SKILL,
    exclusive: false,
    interruptible: true,
    repeatable: true,
    lines: [{ speaker: 'goddess', text: '詮無き人の子には見通せまい……招来・幽世狭霧' }],
  },
  {
    id: 'test_goddess_preserve',
    mode: 'event',
    devOnly: true,
    priority: PRIORITY.SKILL,
    exclusive: false,
    interruptible: true,
    repeatable: true,
    lines: [{ speaker: 'goddess', text: '人の子ごときが……神域顕現' }],
  },
  // ---------------------------------------------------------------- 優先度の確認用（開発者モード）
  {
    id: 'test_low_1',
    mode: 'battle',
    devOnly: true,
    priority: PRIORITY.NORMAL,
    lines: [{ speaker: 'test_shinshi', text: '【テスト】低優先度のセリフ 1' }],
  },
  {
    id: 'test_low_2',
    mode: 'battle',
    devOnly: true,
    priority: PRIORITY.NORMAL,
    lines: [{ speaker: 'test_shinshi', text: '【テスト】低優先度のセリフ 2（待機キューで待つ）' }],
  },
  {
    id: 'test_defeat',
    mode: 'battle',
    devOnly: true,
    repeatable: true,
    cooldown: 3,
    trigger: { type: 'game_event', name: 'test_signal' },
    lines: [{ speaker: 'test_shinshi', text: '【テスト】模擬通知 game_event: test_signal を受け取った' }],
  },
  {
    id: 'test_phase',
    mode: 'event',
    devOnly: true,
    priority: PRIORITY.PHASE,
    pauseEnemies: 'all',
    onComplete: 'test_phase_done',
    repeatable: true,
    trigger: { type: 'phase_changed', boss: 'goddess', phase: 2 },
    lines: [
      { speaker: 'goddess', text: '【テスト】フェーズ移行の口上（最優先・敵は停止・プレイヤーは動ける）', duration: 3 },
      { speaker: 'goddess', text: '【テスト】口上の 2 行目。終わると完了通知を出す', duration: 3 },
    ],
  },
];

// 候補（variants）を持つ会話は、lines を 1 つ目の候補にしておく（lines だけを見る既存の処理・確認用）
for (const d of DIALOGUES) {
  if (Array.isArray(d.variants) && d.variants.length && !d.lines) d.lines = d.variants[0];
}
