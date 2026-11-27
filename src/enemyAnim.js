// 敵の見た目のアニメーション（ガマガエル・蛭）。描画だけに使い、移動・当たり判定・AI には触れない。
// - 姿勢は敵の状態（位置・向き・ガマガエルの跳躍の経過時間）から計算する
// - 見た目の向きを滑らかにするための値などは AnimState に持つ（敵ごと。描画側が保持する）
// DOM 非依存（単体テスト対象）。数値は CONFIG.ENEMY_ANIM。

const TAU = Math.PI * 2;

/** 角度の差（-π〜π） */
function angDiff(a, b) {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/** 見た目の向きを、実際の向きへ滑らかに寄せる（大きく離れていたらすぐ合わせる） */
export function smoothAngle(cur, target, rate, dt) {
  if (cur === undefined || !Number.isFinite(cur)) return target;
  const d = angDiff(target, cur);
  if (Math.abs(d) > 2.6) return target; // ほぼ反対向き（ワープ・初回）はそのまま
  return cur + d * Math.min(1, rate * dt);
}

const ease = (k) => k * k * (3 - 2 * k);

/**
 * ガマガエルの姿勢。e.hopPhase（構え・空中・着地・静止）から決める。
 * @returns {{ lift: number, sx: number, sy: number, legs: number, breath: number }}
 *   lift: 体を浮かせる高さ（マス。画面の上方向）/ sx: 前後の伸び（1 = そのまま）/ sy: 横幅の倍率
 *   legs: 後ろ脚の伸び（0 = 畳む、1 = 伸ばしきる）/ breath: 喉の膨らみ（0〜1）
 */
export function toadPose(e, A, time = 0) {
  const ph = e.hopPhase || { name: 'idle', k: 0 };
  const k = Math.max(0, Math.min(1, ph.k));
  let lift = 0, sx = 1, sy = 1, legs = 0;
  if (ph.name === 'crouch') {
    const s = A.CROUCH_SQUASH * ease(k);
    sx = 1 - s; sy = 1 + s * 0.7;
  } else if (ph.name === 'air') {
    lift = A.LIFT * Math.sin(Math.PI * k);
    // 跳び出しで伸び、降りてくると戻る
    const s = A.AIR_STRETCH * Math.sin(Math.PI * Math.min(1, k * 1.4));
    sx = 1 + s; sy = 1 - s * 0.6;
    legs = Math.sin(Math.PI * Math.min(1, k * 1.25));
  } else if (ph.name === 'land') {
    const s = A.LAND_SQUASH * Math.sin(Math.PI * k);
    sx = 1 - s * 0.6; sy = 1 + s;
  }
  const breath = ph.name === 'idle' || ph.name === 'rest' ? 0.5 + 0.5 * Math.sin(time * A.BREATH_SPEED * TAU * 0.5) : 0;
  return { lift, sx, sy, legs, breath };
}

/**
 * 蛭の体の形（体の向きを x 軸とした座標。原点 = 実際の位置）。
 * 胴体の中心線に沿って太さを決め、輪郭の点列を返す（円をつないだ形にしない）。
 * @param {object} st  AnimState（crawl: 進んだ距離に応じた位相）
 * @param {number} L   体の長さの半分（px）
 * @param {number} W   いちばん太い所の太さ（px）
 */
export function leechOutline(st, L, W, A, n = 14) {
  const ph = st.crawl;
  // 前方が伸びる → 胴体が追従 → 後端が縮んでついてくる（位相をずらした伸縮）
  const front = L * (1 + A.STRETCH * Math.sin(ph));
  const back = L * (1 - A.STRETCH * 0.8 * Math.sin(ph - Math.PI * 0.6));
  // 伸びている間は細く、縮んでいる間は太く（体積がほぼ一定に見える）
  const thick = W * (1 - A.STRETCH * 0.5 * Math.sin(ph - Math.PI * 0.3));
  const top = [];
  const bot = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n; // 0 = 後端, 1 = 先端
    const x = -back + (front + back) * u;
    const half = (thick / 2) * leechProfile(u);
    // 小さなうねり（後ろへ伝わる波）
    const wave = Math.sin(ph * 1.0 - u * Math.PI * 1.6) * W * A.UNDULATE * (0.3 + 0.7 * (1 - u));
    top.push([x, wave - half]);
    bot.push([x, wave + half]);
  }
  return { top, bot, front, back, thick };
}

/**
 * 蛭の太さの形（0 = 後端 〜 1 = 先端。最大 1）: 後端は丸く（円弧）、胴体の中央より少し後ろがふくらみ、前方は細くなる
 */
export function leechProfile(u) {
  const r = Math.min(1, u / 0.2);
  const rear = Math.sqrt(Math.max(0, 1 - (1 - r) * (1 - r)));          // 後端の丸み
  const bulge = 0.78 + 0.22 * Math.sin(Math.PI * Math.min(1, Math.max(0, (u - 0.05) / 0.8))); // 中央のふくらみ
  const t = Math.max(0, (u - 0.55) / 0.45);
  const taper = 1 - 0.62 * Math.pow(t, 1.4);                            // 前方を細く
  return Math.max(0.04, rear * bulge * taper);
}

/** 蛭の AnimState を進める（移動した距離で伸縮が進む。止まっていればゆっくり） */
export function stepLeech(st, e, dt, A) {
  if (st.px === undefined) { st.px = e.x; st.py = e.y; st.crawl = 0; }
  const moved = Math.hypot(e.x - st.px, e.y - st.py);
  st.px = e.x; st.py = e.y;
  // ワープ（境界線の移り替わり）では位相を進めない
  if (moved < 3) st.crawl += (moved / A.WAVE_LENGTH) * TAU;
  if (moved < 1e-6) st.crawl += dt * A.IDLE_SPEED * 0.6;
  st.angle = smoothAngle(st.angle, e.heading ?? 0, A.TURN_SMOOTH, dt);
  return st;
}

/** ガマガエルの AnimState を進める（向きの補間だけ） */
export function stepToad(st, e, dt, A) {
  st.angle = smoothAngle(st.angle, e.heading ?? 0, A.TURN_SMOOTH, dt);
  return st;
}
