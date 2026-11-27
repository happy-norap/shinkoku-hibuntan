// プレイヤー（狐面の陰陽師）と神霊（怒れる女神）の Canvas 描画（2026-11-22 試作）
// 画像スプライトは使わず、図形で描く（他の敵と同じ方式。向き・歩き・髪のゆらぎを毎フレーム動かせ、大きさを設定で変えられる）。
// 描画だけの関数。当たり判定・移動・AI には関わらない。

const TAU = Math.PI * 2;

/**
 * 狐面の陰陽師（約 2 頭身）。(x, y) はプレイヤーのマスの中心（体の中ほどに来る）。
 * opts: { size: 全体の高さ（内部 px）, facing: 'up'|'down'|'left'|'right', bob: 上下のゆれ（px）, step: 歩きの位相（-1〜1）, drawing: 線を引いている最中 }
 * 単位: 高さ 24 の格子で描き、size / 24 倍する。烏帽子の先が -15、足元が +9
 */
export function drawFoxOnmyoji(ctx, x, y, opts) {
  const s = (opts.size || 22) / 24;
  const facing = opts.facing || 'down';
  const side = facing === 'left' ? -1 : facing === 'right' ? 1 : 0;
  const back = facing === 'up';
  const step = opts.step || 0;
  ctx.save();
  ctx.translate(x, y + (opts.bob || 0));
  ctx.scale(s, s);
  const OUT = 'rgba(20,10,25,0.85)';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 足元の影
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(0, 9.3, 5.2, 1.6, 0, 0, TAU); ctx.fill();

  // 足（歩くと交互に出る）
  ctx.fillStyle = '#2a1a14';
  ctx.beginPath(); ctx.ellipse(-1.8 + side * 0.6, 8.9 - Math.max(0, step) * 0.9, 1.3, 0.9, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(1.8 + side * 0.6, 8.9 - Math.max(0, -step) * 0.9, 1.3, 0.9, 0, 0, TAU); ctx.fill();

  // 袴（濃紺）
  ctx.fillStyle = '#1d2450';
  ctx.strokeStyle = OUT;
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(-3.6, 3.6); ctx.lineTo(3.6, 3.6); ctx.lineTo(4.6, 8.6); ctx.lineTo(-4.6, 8.6); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.strokeStyle = 'rgba(120,130,200,0.55)';
  ctx.lineWidth = 0.45;
  ctx.beginPath(); ctx.moveTo(-1.3, 4.4); ctx.lineTo(-1.7, 8.3); ctx.moveTo(1.3, 4.4); ctx.lineTo(1.7, 8.3); ctx.stroke();

  // 狩衣（白）と広い袖
  const sleeve = (sx) => {
    ctx.fillStyle = '#f4f1ea';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(sx * 2.8, 0.2);
    ctx.quadraticCurveTo(sx * 7.0, 1.0, sx * 6.6, 5.6);
    ctx.lineTo(sx * 3.4, 5.0);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    // 袖口の赤い括り紐
    ctx.strokeStyle = '#d42a35';
    ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(sx * 6.6, 5.6); ctx.lineTo(sx * 3.6, 5.0); ctx.stroke();
  };
  if (side === 0) { sleeve(-1); sleeve(1); } else sleeve(-side); // 横向きは後ろの袖を先に
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = OUT;
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(-3.0, -0.4); ctx.lineTo(3.0, -0.4); ctx.lineTo(3.9, 4.6); ctx.lineTo(-3.9, 4.6); ctx.closePath();
  ctx.fill(); ctx.stroke();
  if (!back) {
    // 襟の合わせと胸の赤い紐
    ctx.strokeStyle = '#d42a35';
    ctx.lineWidth = 0.6;
    ctx.beginPath(); ctx.moveTo(-1.6 + side, -0.3); ctx.lineTo(0.6 + side, 2.4); ctx.moveTo(1.6 + side, -0.3); ctx.lineTo(0.2 + side, 1.6); ctx.stroke();
    ctx.fillStyle = '#d42a35';
    ctx.beginPath(); ctx.arc(0.4 + side, 2.6, 0.75, 0, TAU); ctx.fill();
  } else {
    ctx.strokeStyle = 'rgba(160,150,150,0.6)';
    ctx.lineWidth = 0.4;
    ctx.beginPath(); ctx.moveTo(0, 0.2); ctx.lineTo(0, 4.4); ctx.stroke();
  }
  if (side !== 0) sleeve(side); // 横向き: 手前の袖

  // 護符（向いている方向に持つ。移動方向の目印を兼ねる）
  const charm = (cx, cy) => {
    ctx.fillStyle = '#fff3c4';
    ctx.strokeStyle = 'rgba(90,60,20,0.9)';
    ctx.lineWidth = 0.5;
    ctx.fillRect(cx - 1.3, cy - 1.8, 2.6, 3.6);
    ctx.strokeRect(cx - 1.3, cy - 1.8, 2.6, 3.6);
    ctx.fillStyle = '#d42a35';
    ctx.beginPath(); ctx.arc(cx, cy - 0.3, 0.7, 0, TAU); ctx.fill();
  };

  // 頭（髪 → 顔 / 狐面 → 烏帽子）
  const hx = side * 0.5, hy = -4.2;
  ctx.fillStyle = '#16121c';
  ctx.strokeStyle = 'rgba(225,215,245,0.8)'; // 暗い盤面でも頭の輪郭が見えるよう明るい縁
  ctx.lineWidth = 0.7;
  ctx.beginPath(); ctx.arc(hx - side * 0.6, hy, 4.9, 0, TAU); ctx.fill(); ctx.stroke();
  if (back) {
    // 後ろ姿: 黒髪と、狐面の赤い紐
    ctx.strokeStyle = '#d42a35';
    ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.arc(hx, hy + 0.2, 4.2, Math.PI * 0.05, Math.PI * 0.95, true); ctx.stroke();
    ctx.fillStyle = '#d42a35';
    ctx.beginPath(); ctx.arc(hx, hy - 3.9, 0.8, 0, TAU); ctx.fill();
  } else {
    // 狐面（白・赤い隈取り）。横向きは面を前へずらし、鼻先を出す
    const mx = hx + side * 1.4;
    // 耳
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 0.6;
    const ear = (ex, dir) => {
      ctx.beginPath();
      ctx.moveTo(ex - 1.4, hy - 2.4); ctx.lineTo(ex + dir * 0.7, hy - 6.6); ctx.lineTo(ex + 1.4, hy - 2.4); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#e0303c';
      ctx.beginPath();
      ctx.moveTo(ex - 0.6, hy - 3.0); ctx.lineTo(ex + dir * 0.6, hy - 5.4); ctx.lineTo(ex + 0.6, hy - 3.0); ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffffff';
    };
    if (side === 0) { ear(mx - 2.8, -1); ear(mx + 2.8, 1); } else ear(mx - side * 0.8, side);
    // 面
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = OUT;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    if (side === 0) {
      ctx.moveTo(mx - 4.0, hy - 1.6);
      ctx.quadraticCurveTo(mx, hy - 4.4, mx + 4.0, hy - 1.6);
      ctx.quadraticCurveTo(mx + 3.4, hy + 2.6, mx, hy + 4.0);
      ctx.quadraticCurveTo(mx - 3.4, hy + 2.6, mx - 4.0, hy - 1.6);
    } else {
      ctx.moveTo(mx - side * 3.0, hy - 3.0);
      ctx.quadraticCurveTo(mx + side * 1.6, hy - 3.6, mx + side * 3.0, hy - 0.4);
      ctx.lineTo(mx + side * 5.0, hy + 1.6); // 鼻先
      ctx.quadraticCurveTo(mx + side * 2.4, hy + 3.6, mx - side * 1.0, hy + 3.4);
      ctx.quadraticCurveTo(mx - side * 3.4, hy + 1.2, mx - side * 3.0, hy - 3.0);
    }
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    // 隈取り（目の赤い筋・額）と細い目
    ctx.strokeStyle = '#e0303c';
    ctx.lineWidth = 0.9;
    const eyes = side === 0 ? [-1, 1] : [side];
    ctx.beginPath();
    for (const ex of eyes) {
      const cx = side === 0 ? mx + ex * 1.6 : mx + side * 1.6;
      const dir = side === 0 ? ex : side;
      ctx.moveTo(cx - dir * 1.2, hy - 0.2); ctx.lineTo(cx + dir * 1.3, hy - 1.3);
    }
    ctx.stroke();
    ctx.strokeStyle = '#1a1018';
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    for (const ex of eyes) {
      const cx = side === 0 ? mx + ex * 1.6 : mx + side * 1.6;
      const dir = side === 0 ? ex : side;
      ctx.moveTo(cx - dir * 0.8, hy + 0.3); ctx.lineTo(cx + dir * 0.9, hy - 0.4);
    }
    ctx.stroke();
    ctx.fillStyle = '#e0303c';
    ctx.beginPath(); ctx.arc(mx + side * 0.6, hy - 2.4, 0.6, 0, TAU); ctx.fill();
    // 口（小さな笑み）
    ctx.strokeStyle = '#c02030';
    ctx.lineWidth = 0.4;
    ctx.beginPath(); ctx.arc(mx + side * 2.2, hy + 2.0, 0.8, 0.2, Math.PI - 0.2); ctx.stroke();
  }
  // 烏帽子（黒・少し後ろへ傾く）
  const lean = -side * 0.9;
  ctx.fillStyle = '#0d0b12';
  ctx.strokeStyle = 'rgba(225,215,245,0.85)';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(hx - 2.9, hy - 3.6);
  ctx.lineTo(hx - 2.2 + lean, hy - 10.4);
  ctx.quadraticCurveTo(hx + lean, hy - 11.6, hx + 2.2 + lean, hy - 10.2);
  ctx.lineTo(hx + 2.9, hy - 3.6);
  ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.strokeStyle = '#d42a35';
  ctx.lineWidth = 0.7;
  ctx.beginPath(); ctx.moveTo(hx - 2.9, hy - 4.1); ctx.lineTo(hx + 2.9, hy - 4.1); ctx.stroke();

  // 護符は体の手前（後ろ向きは体の横）
  if (facing === 'down') charm(4.8, 3.4);
  else if (facing === 'up') charm(5.4, -0.6);
  else charm(side * 7.4, 2.2);
  ctx.restore();
}

/**
 * 怒れる女神（腰から上）。(x, y) は神霊の中心。
 * opts: { R: 本体の大きさの基準（px）, auraR: オーラの大きさの基準（px）, t: 時刻, casting: 攻撃の詠唱中, solid: 濃さ 0〜1 }
 * 単位 u = R / 10。顔の中心が -2.6u、髪の先が約 -19u、胸元が +9u
 */
export function drawAngryGoddess(ctx, x, y, opts) {
  const R = opts.R, A = opts.auraR;
  const t = opts.t || 0;
  const casting = !!opts.casting;
  const u = R / 10;
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 1. 紫の霊気（オーラ。既存の黒紫の霊障を紫に寄せて使う）
  const g1 = ctx.createRadialGradient(0, -2 * u, A * 0.25, 0, -2 * u, A * 2.3);
  g1.addColorStop(0, 'rgba(150,50,210,0.75)');
  g1.addColorStop(0.55, 'rgba(80,16,120,0.45)');
  g1.addColorStop(1, 'rgba(30,0,50,0)');
  ctx.fillStyle = g1;
  ctx.beginPath(); ctx.arc(0, -2 * u, A * 2.3, 0, TAU); ctx.fill();
  // 揺らめく霊気の炎（周りを回りながら上へ立ちのぼる）
  ctx.fillStyle = 'rgba(150,60,220,0.32)';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + t * 0.5;
    const fl = 0.85 + 0.25 * Math.sin(t * 3 + i * 1.7);
    const bx = Math.cos(a) * A * 1.1 * fl, by = -2 * u + Math.sin(a) * A * 0.95 * fl;
    const h = A * (0.55 + 0.25 * Math.sin(t * 4 + i * 2.3));
    const w = A * 0.26;
    const sway = Math.sin(t * 3.2 + i) * A * 0.12;
    ctx.beginPath();
    ctx.moveTo(bx - w, by);
    ctx.quadraticCurveTo(bx - w * 0.8 + sway * 0.5, by - h * 0.6, bx + sway, by - h);
    ctx.quadraticCurveTo(bx + w * 0.8 + sway * 0.5, by - h * 0.6, bx + w, by);
    ctx.arc(bx, by, w, 0, Math.PI);
    ctx.fill();
  }

  // 2. 背後の光の輪（攻撃の詠唱中は金色に強く光る）
  ctx.strokeStyle = casting ? 'rgba(255,225,150,0.95)' : 'rgba(235,210,255,0.75)';
  ctx.lineWidth = casting ? 2.4 : 1.6;
  ctx.shadowColor = casting ? 'rgb(255,220,140)' : 'rgb(200,140,255)';
  ctx.shadowBlur = casting ? 14 : 8;
  ctx.beginPath(); ctx.arc(0, -6 * u, 8.5 * u, 0, TAU); ctx.stroke();
  ctx.shadowBlur = 0;

  // 3. 逆立つ黒髪（上・左右へ炎のように広がる）
  const strands = [
    // [付け根の角度, 伸びる角度, 長さ, 太さ]（後ろの層: 長く太い房。上と左右へ扇形に広がる）
    [-165, 172, 9, 3.4], [-152, -170, 11, 3.8], [-140, -152, 12.5, 3.8], [-127, -133, 13.5, 3.8],
    [-114, -114, 14.5, 3.8], [-102, -98, 15, 3.6], [-90, -88, 15.5, 3.6], [-78, -78, 15, 3.6],
    [-66, -62, 14.5, 3.8], [-53, -45, 13.5, 3.8], [-40, -28, 12.5, 3.8], [-28, -10, 11, 3.8], [-15, 8, 9, 3.4],
    [-175, 150, 8, 3.2], [-5, 30, 8, 3.2], // 肩へ流れる横の髪
    // 手前の層: 短めの房で隙間を埋めてシルエットを厚くする
    [-145, -140, 8, 3.0], [-120, -108, 9.5, 3.0], [-95, -80, 10, 3.0], [-70, -55, 9.5, 3.0], [-45, -30, 8, 3.0],
  ];
  const hx = 0, hy = -3.2 * u;
  const strand = (i, [b, d, len, w], k = 1) => {
    const ba = (b * Math.PI) / 180;
    const wob = Math.sin(t * 2.4 + i * 1.3) * 0.18 + Math.sin(t * 5.1 + i * 0.7) * 0.06;
    const da = (d * Math.PI) / 180 + wob;
    const L = len * u * k * (1 + 0.06 * Math.sin(t * 3 + i));
    const bx = hx + Math.cos(ba) * 2.6 * u, by = hy + Math.sin(ba) * 2.8 * u;
    const tx = bx + Math.cos(da) * L, ty = by + Math.sin(da) * L;
    const bend = da + 0.5 * Math.sin(t * 1.7 + i * 2.1) * (i % 2 ? 1 : -1);
    const mx = bx + Math.cos(bend) * L * 0.55, my = by + Math.sin(bend) * L * 0.55;
    const nx = -Math.sin(da) * w * u * 0.5, ny = Math.cos(da) * w * u * 0.5;
    ctx.beginPath();
    ctx.moveTo(bx + nx, by + ny);
    ctx.quadraticCurveTo(mx + nx * 0.6, my + ny * 0.6, tx, ty);
    ctx.quadraticCurveTo(mx - nx * 0.6, my - ny * 0.6, bx - nx, by - ny);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
  };
  ctx.fillStyle = '#1c0f2c';
  ctx.strokeStyle = casting ? 'rgba(255,215,150,0.7)' : 'rgba(190,110,255,0.75)';
  ctx.lineWidth = Math.max(0.6, 0.25 * u);
  ctx.shadowColor = 'rgb(170,70,255)';
  ctx.shadowBlur = 6;
  strands.forEach((s, i) => strand(i, s));
  ctx.shadowBlur = 0;
  // 頭の後ろの髪のかたまり
  ctx.beginPath(); ctx.ellipse(hx, hy + 0.4 * u, 3.6 * u, 3.9 * u, 0, 0, TAU); ctx.fill();

  // 4. 白い神衣（腰から上。下は霊気に溶ける）
  const robe = ctx.createLinearGradient(0, 0.5 * u, 0, 9.5 * u);
  robe.addColorStop(0, 'rgba(250,246,255,1)');
  robe.addColorStop(0.7, 'rgba(220,205,245,0.95)');
  robe.addColorStop(1, 'rgba(170,120,230,0)');
  ctx.fillStyle = robe;
  ctx.strokeStyle = 'rgba(80,40,110,0.7)';
  ctx.lineWidth = Math.max(0.5, 0.2 * u);
  ctx.beginPath();
  ctx.moveTo(-1.3 * u, 0.6 * u);
  ctx.quadraticCurveTo(-5.6 * u, 1.6 * u, -7.0 * u, 4.6 * u);
  ctx.lineTo(-7.4 * u, 9.6 * u);
  ctx.lineTo(7.4 * u, 9.6 * u);
  ctx.lineTo(7.0 * u, 4.6 * u);
  ctx.quadraticCurveTo(5.6 * u, 1.6 * u, 1.3 * u, 0.6 * u);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-7.2 * u, 7.5 * u); ctx.lineTo(-7.0 * u, 4.6 * u); ctx.quadraticCurveTo(-5.6 * u, 1.6 * u, -1.3 * u, 0.6 * u);
  ctx.moveTo(7.2 * u, 7.5 * u); ctx.lineTo(7.0 * u, 4.6 * u); ctx.quadraticCurveTo(5.6 * u, 1.6 * u, 1.3 * u, 0.6 * u);
  ctx.stroke();
  // 首
  ctx.fillStyle = '#e6d6f2';
  ctx.fillRect(-1.1 * u, -0.6 * u, 2.2 * u, 2.0 * u);
  // 襟の合わせ（赤い縁）と胸の赤い紐
  ctx.strokeStyle = '#c8283a';
  ctx.lineWidth = Math.max(0.6, 0.35 * u);
  ctx.beginPath();
  ctx.moveTo(-1.5 * u, 0.9 * u); ctx.lineTo(1.2 * u, 5.0 * u);
  ctx.moveTo(1.5 * u, 0.9 * u); ctx.lineTo(0.2 * u, 3.4 * u);
  ctx.moveTo(-4.2 * u, 5.6 * u); ctx.lineTo(4.2 * u, 7.6 * u);
  ctx.moveTo(4.2 * u, 5.6 * u); ctx.lineTo(-4.2 * u, 7.6 * u);
  ctx.stroke();

  // 5. 顔（美しい顔立ち・怒り）
  const fy = -2.6 * u;
  ctx.fillStyle = '#eadcf6';
  ctx.strokeStyle = 'rgba(90,50,120,0.6)';
  ctx.lineWidth = Math.max(0.5, 0.18 * u);
  ctx.beginPath();
  ctx.moveTo(0, fy + 3.4 * u);
  ctx.quadraticCurveTo(2.4 * u, fy + 2.4 * u, 2.5 * u, fy - 0.6 * u);
  ctx.quadraticCurveTo(2.4 * u, fy - 3.4 * u, 0, fy - 3.4 * u);
  ctx.quadraticCurveTo(-2.4 * u, fy - 3.4 * u, -2.5 * u, fy - 0.6 * u);
  ctx.quadraticCurveTo(-2.4 * u, fy + 2.4 * u, 0, fy + 3.4 * u);
  ctx.closePath();
  ctx.fill(); ctx.stroke();
  // 前髪（中央で分ける）
  ctx.fillStyle = '#1c0f2c';
  ctx.beginPath();
  ctx.moveTo(-2.7 * u, fy - 0.2 * u);
  ctx.quadraticCurveTo(-2.6 * u, fy - 3.8 * u, 0, fy - 3.7 * u);
  ctx.quadraticCurveTo(2.6 * u, fy - 3.8 * u, 2.7 * u, fy - 0.2 * u);
  ctx.quadraticCurveTo(2.0 * u, fy - 2.2 * u, 0.1 * u, fy - 2.6 * u);
  ctx.lineTo(-0.1 * u, fy - 2.6 * u);
  ctx.quadraticCurveTo(-2.0 * u, fy - 2.2 * u, -2.7 * u, fy - 0.2 * u);
  ctx.closePath();
  ctx.fill();
  // 額の赤い印
  ctx.fillStyle = '#d0283c';
  ctx.beginPath();
  ctx.moveTo(0, fy - 2.3 * u); ctx.lineTo(0.35 * u, fy - 1.8 * u); ctx.lineTo(0, fy - 1.3 * u); ctx.lineTo(-0.35 * u, fy - 1.8 * u); ctx.closePath();
  ctx.fill();
  // 怒りの眉（内側が下がる）
  ctx.strokeStyle = '#1c0f2c';
  ctx.lineWidth = Math.max(0.6, 0.3 * u);
  ctx.beginPath();
  ctx.moveTo(-2.0 * u, fy - 1.5 * u); ctx.lineTo(-0.5 * u, fy - 0.8 * u);
  ctx.moveTo(2.0 * u, fy - 1.5 * u); ctx.lineTo(0.5 * u, fy - 0.8 * u);
  ctx.stroke();
  // 紫に光る目
  const glow = casting ? 1 : 0.75 + 0.25 * Math.sin(t * 4);
  ctx.fillStyle = `rgba(235,170,255,${glow})`;
  ctx.shadowColor = 'rgb(190,80,255)';
  ctx.shadowBlur = 6 + 6 * glow;
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.ellipse(s * 1.15 * u, fy - 0.15 * u, 0.7 * u, 0.32 * u, s * 0.22, 0, TAU); ctx.fill();
  }
  ctx.shadowBlur = 0;
  // 叫ぶ口
  ctx.fillStyle = '#4a1630';
  ctx.beginPath(); ctx.ellipse(0, fy + 1.9 * u, 0.55 * u, 0.45 * u, 0, 0, TAU); ctx.fill();
  // 髪飾り（金の花）
  ctx.fillStyle = '#f1d9a4';
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.arc(s * 2.9 * u, fy - 2.6 * u, 0.6 * u, 0, TAU); ctx.fill();
  }
  ctx.restore();
}
