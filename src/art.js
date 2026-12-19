// 仮の背景イラスト（Canvas で描いたオリジナル画）。
// 夜明けの神社と、解放された女性。本番イラストに差し替える場合は
// createArt() が同じサイズの画像（canvas / img）を返すようにすればよい。
import { mulberry32 } from './game.js?v=0.10.0-beta';

/**
 * @param {object} [opts]
 * @param {boolean} [opts.woman=true] 中央の女性を描くか（エンディングでは神霊を中央に置くので描かない）
 */
export function createArt(W, H, opts = {}) {
  const withWoman = opts.woman !== false;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const rnd = mulberry32(20261107);

  // 空
  let gr = g.createLinearGradient(0, 0, 0, H * 0.66);
  gr.addColorStop(0, '#141034');
  gr.addColorStop(0.4, '#3a2560');
  gr.addColorStop(0.75, '#a65a7e');
  gr.addColorStop(1, '#f4b98f');
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H);

  // 星
  for (let i = 0; i < 140; i++) {
    const x = rnd() * W;
    const y = rnd() * H * 0.45;
    g.fillStyle = `rgba(255,255,240,${0.25 + rnd() * 0.6 * (1 - y / (H * 0.45))})`;
    const s = rnd() < 0.1 ? 2 : 1;
    g.fillRect(x, y, s, s);
  }

  // 月
  const mx = W * 0.74, my = H * 0.15, mr = 40;
  gr = g.createRadialGradient(mx, my, mr * 0.6, mx, my, mr * 3.2);
  gr.addColorStop(0, 'rgba(255,240,210,0.5)');
  gr.addColorStop(1, 'rgba(255,240,210,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H * 0.5);
  g.fillStyle = '#fff3da';
  g.beginPath(); g.arc(mx, my, mr, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(214,196,170,0.35)';
  for (const [dx, dy, r] of [[-12, -8, 9], [10, 6, 7], [-4, 16, 5], [16, -14, 4]]) {
    g.beginPath(); g.arc(mx + dx, my + dy, r, 0, Math.PI * 2); g.fill();
  }

  // 山並み
  mountains(g, W, H, H * 0.5, 46, '#45305f', rnd);
  mountains(g, W, H, H * 0.57, 30, '#2e2043', rnd);

  // 地面
  gr = g.createLinearGradient(0, H * 0.6, 0, H);
  gr.addColorStop(0, '#2c1d38');
  gr.addColorStop(1, '#110a17');
  g.fillStyle = gr;
  g.fillRect(0, H * 0.6, W, H * 0.4);

  // 参道
  g.fillStyle = '#3b2d44';
  g.beginPath();
  g.moveTo(W * 0.45, H * 0.62); g.lineTo(W * 0.55, H * 0.62);
  g.lineTo(W * 0.82, H); g.lineTo(W * 0.18, H);
  g.closePath(); g.fill();
  g.strokeStyle = 'rgba(20,12,26,0.6)';
  g.lineWidth = 1;
  for (let i = 1; i < 9; i++) {
    const t = i / 9;
    const y = H * 0.62 + (H * 0.38) * t * t;
    const half = W * 0.05 + W * 0.27 * t * t;
    g.beginPath(); g.moveTo(W / 2 - half, y); g.lineTo(W / 2 + half, y); g.stroke();
  }

  // 鳥居
  torii(g, W / 2, H * 0.33, H * 0.66);

  // 灯籠
  lantern(g, W * 0.16, H * 0.86, 1.1);
  lantern(g, W * 0.84, H * 0.86, 1.1);

  // 桜
  sakura(g, W, H, rnd);

  // 女性
  if (withWoman) woman(g, W / 2, H * 0.79, 1);

  // 花びら
  for (let i = 0; i < 90; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    g.save();
    g.translate(x, y);
    g.rotate(rnd() * Math.PI);
    g.fillStyle = `rgba(255,${190 + Math.floor(rnd() * 30)},${210 + Math.floor(rnd() * 30)},${0.5 + rnd() * 0.4})`;
    g.beginPath(); g.ellipse(0, 0, 3, 1.6, 0, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  // 周辺減光
  gr = g.createRadialGradient(W / 2, H * 0.55, H * 0.25, W / 2, H * 0.55, H * 0.75);
  gr.addColorStop(0, 'rgba(0,0,0,0)');
  gr.addColorStop(1, 'rgba(0,0,0,0.45)');
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H);

  return c;
}

function mountains(g, W, H, base, amp, color, rnd) {
  const p1 = rnd() * 6, p2 = rnd() * 6;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(0, H);
  for (let x = 0; x <= W; x += 6) {
    const y = base - amp * (0.55 + 0.3 * Math.sin(x * 0.012 + p1) + 0.15 * Math.sin(x * 0.037 + p2));
    g.lineTo(x, y);
  }
  g.lineTo(W, H);
  g.closePath();
  g.fill();
}

function torii(g, cx, top, bottom) {
  const red = '#c23a2e';
  const dark = '#7b1f1a';
  const span = 84;
  // 柱
  for (const s of [-1, 1]) {
    const x = cx + s * span;
    const gr = g.createLinearGradient(x - 8, 0, x + 8, 0);
    gr.addColorStop(0, dark); gr.addColorStop(0.4, red); gr.addColorStop(1, dark);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(x - 6, top + 14); g.lineTo(x + 6, top + 14);
    g.lineTo(x + 8, bottom); g.lineTo(x - 8, bottom);
    g.closePath(); g.fill();
    g.fillStyle = '#1b1218';
    g.fillRect(x - 10, bottom - 10, 20, 10);
  }
  // 貫
  g.fillStyle = red;
  g.fillRect(cx - span - 22, top + 46, (span + 22) * 2, 9);
  g.fillStyle = dark;
  g.fillRect(cx - span - 22, top + 53, (span + 22) * 2, 2);
  // 額束
  g.fillStyle = red;
  g.fillRect(cx - 5, top + 16, 10, 32);
  g.fillStyle = '#1b1218';
  g.fillRect(cx - 9, top + 22, 18, 18);
  g.strokeStyle = '#d9b45a'; g.lineWidth = 1;
  g.strokeRect(cx - 8, top + 23, 16, 16);
  // 島木・笠木（反り）
  g.fillStyle = red;
  g.beginPath();
  g.moveTo(cx - span - 30, top + 6);
  g.quadraticCurveTo(cx, top + 16, cx + span + 30, top + 6);
  g.lineTo(cx + span + 30, top + 16);
  g.quadraticCurveTo(cx, top + 26, cx - span - 30, top + 16);
  g.closePath(); g.fill();
  g.fillStyle = '#1d1219';
  g.beginPath();
  g.moveTo(cx - span - 44, top - 8);
  g.quadraticCurveTo(cx, top + 8, cx + span + 44, top - 8);
  g.lineTo(cx + span + 38, top + 4);
  g.quadraticCurveTo(cx, top + 16, cx - span - 38, top + 4);
  g.closePath(); g.fill();
  // しめ縄と紙垂
  g.strokeStyle = '#d8c48e'; g.lineWidth = 4;
  g.beginPath();
  g.moveTo(cx - span + 6, top + 62);
  g.quadraticCurveTo(cx, top + 78, cx + span - 6, top + 62);
  g.stroke();
  g.fillStyle = '#f5f2ea';
  for (const t of [0.2, 0.4, 0.6, 0.8]) {
    const x = cx - span + 6 + (span * 2 - 12) * t;
    const y = top + 62 + 16 * 4 * t * (1 - t);
    g.beginPath();
    g.moveTo(x, y); g.lineTo(x + 5, y); g.lineTo(x + 1, y + 7); g.lineTo(x + 6, y + 7);
    g.lineTo(x + 2, y + 14); g.lineTo(x - 2, y + 14); g.lineTo(x + 1, y + 8); g.lineTo(x - 3, y + 8);
    g.closePath(); g.fill();
  }
}

function lantern(g, x, base, s) {
  g.save();
  g.translate(x, base);
  g.scale(s, s);
  g.fillStyle = '#5b5560';
  g.fillRect(-12, -6, 24, 6);
  g.fillRect(-4, -34, 8, 28);
  g.fillRect(-11, -40, 22, 6);
  g.fillStyle = '#ffcf7a';
  g.fillRect(-8, -54, 16, 14);
  g.fillStyle = '#5b5560';
  g.fillRect(-6, -52, 3, 10); g.fillRect(3, -52, 3, 10);
  g.beginPath();
  g.moveTo(-16, -54); g.lineTo(16, -54); g.lineTo(6, -64); g.lineTo(-6, -64);
  g.closePath(); g.fill();
  g.fillRect(-2, -70, 4, 6);
  const gr = g.createRadialGradient(0, -47, 2, 0, -47, 34);
  gr.addColorStop(0, 'rgba(255,200,120,0.45)');
  gr.addColorStop(1, 'rgba(255,200,120,0)');
  g.fillStyle = gr;
  g.fillRect(-40, -85, 80, 80);
  g.restore();
}

function sakura(g, W, H, rnd) {
  // 左上から伸びる枝
  g.strokeStyle = '#24161f';
  g.lineCap = 'round';
  const branches = [
    [[-10, H * 0.30], [60, H * 0.26], [130, H * 0.20], 9],
    [[60, H * 0.26], [100, H * 0.33], [150, H * 0.36], 5],
    [[30, H * 0.28], [50, H * 0.18], [80, H * 0.10], 5],
    [[W + 10, H * 0.40], [W - 50, H * 0.37], [W - 110, H * 0.42], 7],
  ];
  const tips = [];
  for (const [a, b, e, w] of branches) {
    g.lineWidth = w;
    g.beginPath(); g.moveTo(a[0], a[1]); g.quadraticCurveTo(b[0], b[1], e[0], e[1]); g.stroke();
    tips.push(a, b, e);
  }
  for (const [tx, ty] of tips) {
    for (let i = 0; i < 9; i++) {
      const x = tx + (rnd() - 0.5) * 60;
      const y = ty + (rnd() - 0.5) * 34;
      const r = 6 + rnd() * 12;
      g.fillStyle = `rgba(255,${170 + Math.floor(rnd() * 40)},${200 + Math.floor(rnd() * 30)},${0.45 + rnd() * 0.35})`;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
  }
}

const DEFAULT_WOMAN_PALETTE = {
  kimono: ['#d9cdea', '#f7f2fb', '#c9b8e0'],
  sleeve: ['#efe6f6', '#b9a5d6'],
  obi: '#b8233a',
};

/**
 * 着物の女性（仮イラスト）。足元 (cx, fy) を基準に、高さ約190px × s で描く。
 * palette で着物・袖・帯の色を変えられる（エンディングの救出された女性たちでも使う）。
 */
export function drawWoman(g, cx, fy, s, palette = DEFAULT_WOMAN_PALETTE, { footGlow = true } = {}) {
  woman(g, cx, fy, s, { ...DEFAULT_WOMAN_PALETTE, ...palette }, footGlow);
}

function woman(g, cx, fy, s, pal = DEFAULT_WOMAN_PALETTE, footGlow = true) {
  g.save();
  g.translate(cx, fy);
  g.scale(s, s);

  // 足元の光
  let gr;
  if (footGlow) {
    gr = g.createRadialGradient(0, -80, 10, 0, -80, 130);
    gr.addColorStop(0, 'rgba(255,240,220,0.35)');
    gr.addColorStop(1, 'rgba(255,240,220,0)');
    g.fillStyle = gr;
    g.fillRect(-140, -220, 280, 240);
  }

  // 振袖（後ろ側の袖）
  gr = g.createLinearGradient(0, -140, 0, -40);
  gr.addColorStop(0, pal.sleeve[0]);
  gr.addColorStop(1, pal.sleeve[1]);
  g.fillStyle = gr;
  for (const sd of [-1, 1]) {
    g.beginPath();
    g.moveTo(sd * 18, -132);
    g.quadraticCurveTo(sd * 52, -128, sd * 50, -96);
    g.lineTo(sd * 46, -46);
    g.quadraticCurveTo(sd * 30, -40, sd * 20, -52);
    g.closePath(); g.fill();
  }

  // 着物の本体
  gr = g.createLinearGradient(-30, 0, 30, 0);
  gr.addColorStop(0, pal.kimono[0]);
  gr.addColorStop(0.5, pal.kimono[1]);
  gr.addColorStop(1, pal.kimono[2]);
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(-20, -136);
  g.lineTo(20, -136);
  g.quadraticCurveTo(26, -70, 30, 0);
  g.lineTo(-30, 0);
  g.quadraticCurveTo(-26, -70, -20, -136);
  g.closePath(); g.fill();

  // 裾の柄（桜）
  g.fillStyle = 'rgba(226,120,160,0.7)';
  for (const [x, y] of [[-20, -10], [-8, -22], [10, -8], [22, -26], [-18, -40], [4, -36], [16, -50]]) {
    flower(g, x, y, 3.2);
  }
  // 前合わせ
  g.strokeStyle = 'rgba(120,90,150,0.6)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, -112); g.quadraticCurveTo(6, -60, 10, 0); g.stroke();

  // 帯
  g.fillStyle = pal.obi;
  g.beginPath();
  g.moveTo(-22, -114); g.lineTo(22, -114); g.lineTo(23, -94); g.lineTo(-23, -94);
  g.closePath(); g.fill();
  g.fillStyle = '#e3b552';
  g.fillRect(-23, -106, 46, 3);

  // 襟
  g.fillStyle = '#c0283c';
  g.beginPath(); g.moveTo(-9, -138); g.lineTo(0, -116); g.lineTo(9, -138); g.lineTo(5, -138); g.lineTo(0, -124); g.lineTo(-5, -138); g.closePath(); g.fill();
  g.fillStyle = '#fbf7ff';
  g.beginPath(); g.moveTo(-6, -138); g.lineTo(0, -125); g.lineTo(6, -138); g.closePath(); g.fill();

  // 手（胸元で合わせる）
  g.fillStyle = '#f3dccf';
  g.beginPath(); g.ellipse(0, -122, 4, 7, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#e8e0f2';
  for (const sd of [-1, 1]) {
    g.beginPath();
    g.moveTo(sd * 20, -134); g.quadraticCurveTo(sd * 14, -118, sd * 3, -116);
    g.lineTo(sd * 4, -126); g.quadraticCurveTo(sd * 12, -128, sd * 14, -138);
    g.closePath(); g.fill();
  }

  // 首・顔
  g.fillStyle = '#f3dccf';
  g.fillRect(-4, -146, 8, 10);
  g.beginPath(); g.ellipse(0, -156, 10, 12, 0, 0, Math.PI * 2); g.fill();
  // 閉じた目と口
  g.strokeStyle = '#3a2430'; g.lineWidth = 1;
  g.beginPath(); g.arc(-4, -157, 2.2, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();
  g.beginPath(); g.arc(4, -157, 2.2, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();
  g.fillStyle = '#c43c52';
  g.fillRect(-1.5, -150, 3, 1.4);

  // 髪
  g.fillStyle = '#16101a';
  g.beginPath();
  g.moveTo(-11, -152);
  g.quadraticCurveTo(-13, -172, 0, -170);
  g.quadraticCurveTo(13, -172, 11, -152);
  g.quadraticCurveTo(8, -164, 0, -163);
  g.quadraticCurveTo(-8, -164, -11, -152);
  g.closePath(); g.fill();
  g.beginPath(); g.ellipse(0, -176, 9, 7, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.moveTo(-11, -154); g.quadraticCurveTo(-14, -140, -10, -136); g.lineTo(-9, -150); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(11, -154); g.quadraticCurveTo(14, -140, 10, -136); g.lineTo(9, -150); g.closePath(); g.fill();
  // かんざし
  g.strokeStyle = '#e3b552'; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(4, -178); g.lineTo(16, -184); g.stroke();
  g.fillStyle = '#f08aa8';
  flower(g, 16, -184, 3);
  g.strokeStyle = 'rgba(227,181,82,0.8)'; g.lineWidth = 0.8;
  g.beginPath(); g.moveTo(16, -184); g.lineTo(18, -172); g.stroke();

  g.restore();
}

function flower(g, x, y, r) {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    g.beginPath(); g.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, r * 0.7, 0, Math.PI * 2); g.fill();
  }
}
