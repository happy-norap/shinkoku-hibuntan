// 敵ごとの「ヒトガタへの反応」の定義。
//
// 敵クラスは decoyResponse プロパティにここのキー名を持つ。
// 反応オブジェクトは次の関数を持てる（どれも省略可）:
//   onActivate(enemy, decoy, game)  ヒトガタが起動した瞬間に呼ばれる（慣れ・耐性の記録などに使う）
//   strength(enemy, decoy, game)    いまの引き寄せの強さ 0〜1 を返す（0 なら反応しない）
//   onExpire(enemy, decoy, game)    効果が切れた瞬間に呼ばれる
//
// Phase 2 で実装するのは浮遊霊の反応だけ。将来の敵は、例えば次のように追加できる:
//   式鬼       : onActivate で「途中で戻る時刻」を乱数で決め、それ以降 strength を 0 にする
//   怨霊       : onActivate で enemy.decoyExposures を数え、strength を回数に応じて下げる
//   高位の怪異 : strength を起動からの経過時間が短い間だけ返す、または常に 0
//   神霊       : 原則 0。特殊条件（例: game 側のフラグ）を満たした時だけ値を返す

export const DECOY_RESPONSES = {
  // 浮遊霊: 何度でも、効果時間いっぱい強く引き寄せられる（耐性なし）
  always: {
    strength() {
      return 1;
    },
  },
  // 上級の敵（落ち武者の怨霊）: 下級より弱く引き寄せられる。強さは敵ごとの decoyStrength（0〜1）。
  // decoyStrength が 0 のとき（攻撃・雄たけびの最中など）は反応しない
  weak: {
    strength(enemy) {
      return enemy.decoyStrength ?? 0.4;
    },
  },
};

const IGNORE = {
  strength() {
    return 0;
  },
};

export function getDecoyResponse(name) {
  return DECOY_RESPONSES[name] || IGNORE;
}
