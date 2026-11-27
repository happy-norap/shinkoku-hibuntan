// Stage 1〜5 の初期配置と増援イベントの設定データ（仮の数値。プレイテスト後に調整する）。
// - キーはステージ ID（'stage1'〜'stage5'）。ステージ番号ごとの難易度なので、神使の並び順（MAIN_ORDER）とは独立。
// - 第6ステージ（女神）はここでは扱わない。
// - 魚妖の count は「個体数」（群れの数ではない）。FISH_AI.SCHOOL_SIZE（3）ずつの群れに分けて出す。
//
// 増援イベント（events の 1 件）の項目:
//   id          : イベント ID（会話の発動条件 { type:'reinforcement', id } と一致させる）
//   triggers    : 発動条件の配列（どれか 1 つを満たせば発動。同時に満たしたら先に書いたものが理由になる）
//     { type:'purify',   op:'>' | '>=', ratio }                 浄化率
//     { type:'alive',    op:'<=', count, scope:'all'|'initial', types? }  生存数（討伐処理の後に数える）
//                         scope 'initial' = ステージ開始時に配置した敵だけ。types で種類を絞る
//     { type:'defeated', enemy, beforeRatio, revive }           指定の敵が浄化率 beforeRatio 未満で討伐された
//                         revive: true なら、増援と同時にその敵を復活させる（1 ステージ最大 REVIVE_MAX 回）
//   spawns      : 出す敵 [{ type, count }] または [{ typesFrom:'shikigami'|'lower', exclude:[...], count }]
//                 typesFrom は ONMYO_AI.SHIKIGAMI_TYPES / LOWER_TYPES から種類を決める（count は 1 種類あたり）
//   spawnRule   : 'random'（未浄化領域のどこか） | 'sides'（上下左右の四方から。帯の幅は盤面サイズから計算）
//   maxFires    : 発動回数の上限（1 = 一度だけ）
//   dialogueId  : 発動時に流す戦闘中セリフ・口上の ID（null = なし。正式なセリフは未作成）
//   priority    : dialogueId の会話の優先度（null = 会話データの値のまま）
//   note        : 説明（表示には使わない）

export const REINFORCE_CONFIG = {
  PLAYER_MIN_DIST: 20,     // 出現位置をプレイヤーからこのマス数以上離す（足りなければ段階的に緩める）
  TRAIL_MIN_DIST: 8,       // 引いている途中の結界線からこのマス数以上離す（出現直後の接触を防ぐ）
  ENEMY_MIN_DIST: 6,       // 他の敵からこのマス数以上離す
  SIDE_BAND_RATIO: 0.18,   // 'sides' の帯の幅 = 盤面の短辺 × この値（96×128 なら約 17 マス）
  MAX_FIELD_ENEMIES: null, // 盤面全体の敵の上限。null = ONMYO_AI.MAX_FIELD_ENEMIES（40）と同じ値を使う
  PENDING_RETRY: 1.0,      // 上限で出せなかった増援を出し直す間隔（秒）
  PENDING_MAX_WAIT: 20,    // 出し直しを待つ最長時間（秒）。過ぎたら見送ってログに残す
  REVIVE_MAX: 1,           // 1 ステージで復活できる回数
  CUE_TIME: 1.6,           // 出現位置・方向の簡単な予兆表示の時間（秒。描画のみ）
};

export const STAGE_ENEMY_PLANS = {
  stage1: {
    enemies: [{ type: 'wisp', count: 8 }],
    events: [{
      id: 'stage1_reinforce',
      triggers: [
        { type: 'purify', op: '>', ratio: 0.2 },
        { type: 'alive', op: '<=', count: 2, scope: 'initial', types: ['wisp'] },
      ],
      spawns: [{ type: 'fish', count: 6 }, { type: 'bug', count: 6 }],
      spawnRule: 'random',
      maxFires: 1,
      dialogueId: null,
      priority: null,
      note: '神使の介入（演出・セリフは未作成）',
    }],
  },
  stage2: {
    enemies: [{ type: 'wisp', count: 5 }, { type: 'fish', count: 6 }, { type: 'bug', count: 5 }],
    events: [{
      id: 'stage2_reinforce',
      triggers: [
        { type: 'purify', op: '>=', ratio: 0.2 },
        { type: 'alive', op: '<=', count: 2, scope: 'all' },
      ],
      spawns: [{ type: 'toad', count: 3 }],
      spawnRule: 'random',
      maxFires: 1,
      dialogueId: null,
      priority: null,
    }],
  },
  stage3: {
    enemies: [{ type: 'cat', count: 2 }, { type: 'wisp', count: 4 }, { type: 'fish', count: 5 }, { type: 'bug', count: 4 }],
    events: [{
      id: 'stage3_reinforce',
      triggers: [
        { type: 'purify', op: '>=', ratio: 0.2 },
        { type: 'alive', op: '<=', count: 2, scope: 'all' },
      ],
      // 黒猫以外の式神すべて（ONMYO_AI.SHIKIGAMI_TYPES から決める。現在は蛭・ガマガエル）を 2 体ずつ
      spawns: [{ typesFrom: 'shikigami', exclude: ['cat'], count: 2 }],
      spawnRule: 'random',
      maxFires: 1,
      dialogueId: null,
      priority: null,
    }],
  },
  stage4: {
    enemies: [{ type: 'ochimusha', count: 1 }],
    events: [{
      id: 'stage4_reinforce',
      triggers: [
        { type: 'defeated', enemy: 'ochimusha', beforeRatio: 0.3, revive: true }, // B: 30% 前に討伐 → 復活 + 増援
        { type: 'purify', op: '>', ratio: 0.3 },                                   // A: 浄化率 30% 超 → 増援
      ],
      spawns: [{ type: 'cat', count: 2 }, { type: 'toad', count: 2 }, { type: 'wisp', count: 4 }, { type: 'bug', count: 4 }],
      spawnRule: 'random',
      maxFires: 1,
      dialogueId: null,
      priority: null,
    }],
  },
  stage5: {
    enemies: [{ type: 'onmyoji', count: 1 }, { type: 'cat', count: 3 }],
    events: [{
      id: 'stage5_reinforce',
      triggers: [
        { type: 'defeated', enemy: 'onmyoji', beforeRatio: 0.3, revive: true },   // B
        { type: 'purify', op: '>', ratio: 0.3 },                                   // A
      ],
      spawns: [{ type: 'wisp', count: 8 }, { type: 'fish', count: 8 }, { type: 'bug', count: 8 }],
      spawnRule: 'sides',
      maxFires: 1,
      dialogueId: null,
      priority: null,
    }],
  },
};
