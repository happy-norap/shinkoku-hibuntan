// エンディング「鎮まりし神」の描画（仮の Canvas 描画）。
// 進行は EndingScene が決め、ここはその値を絵にするだけ。
// 画像が設定されていれば（ending/config.js）、仮描画の代わりに画像を使う。
import { tr } from '../i18n.js?v=0.10.0-beta';
import { drawWoman, createArt } from '../art.js?v=0.10.0-beta';
import { loadImage, imageReady as ready, softEdgeImage, drawImageFit } from '../images.js?v=0.10.0-beta';

const W = 480;
const H = 640;
const DEITY_X = 240;
const DEITY_FEET = 400;

export class EndingRenderer {
  /**
   * @param canvas        ゲームと共用のキャンバス
   * @param baseRenderer  ゲームの Renderer（表示倍率・背景イラスト・霊障テクスチャを借りる）
   */
  constructor(canvas, baseRenderer) {
    this.ctx = canvas.getContext('2d');
    this.base = baseRenderer;
    this.images = null;
    this.background = null; // 初回のエンディング開始時に作る
    this.reset();
  }

  reset(scene) {
    this.time = 0;
    this.shards = [];
    this.motes = [];
    if (scene) {
      const cfg = scene.cfg;
      this.images = {
        raging: loadImage(cfg.DEITY.ragingImage),
        calm: loadImage(cfg.DEITY.calmImage),
        women: scene.rescued.map((w) => loadImage(w.image)),
        background: loadImage(cfg.BACKGROUND_IMAGE),
      };
      // 仮の背景: ゲームと同じ神社の絵から、中央の女性だけを除いたもの
      if (!this.background) this.background = createArt(W, H, { woman: false });
    }
  }

  draw(scene, dt) {
    this.time += dt;
    const ctx = this.ctx;
    const b = this.base;
    const id = scene.sceneId;
    const shroud = scene.shroud;

    // 激しさの名残（シーン1の序盤だけ画面が揺れる）
    const quake = id === 'lastBarrier' ? shroud * shroud : 0;
    const sx = (Math.random() - 0.5) * 6 * quake;
    const sy = (Math.random() - 0.5) * 6 * quake;
    ctx.setTransform(b.scale, 0, 0, b.scale, sx * b.scale, sy * b.scale);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(-10, -10, W + 20, H + 20);

    // 背景（解放された土地）と、残っている霊障
    const bgImg = this.images && this.images.background;
    if (ready(bgImg)) drawImageFit(ctx, bgImg, 0, 0, W, H, 'cover');
    else ctx.drawImage(this.background || b.art, 0, 0);
    if (scene.fog > 0) {
      ctx.globalAlpha = scene.fog;
      const ox = this.time * 6;
      const x = ((ox % W) + W) % W;
      ctx.drawImage(b.fogBase, x - W, 0);
      ctx.drawImage(b.fogBase, x, 0);
      ctx.globalAlpha = 1;
    }

    this.drawLight(ctx, scene);

    // 救出された女性たち（神霊の背後・周囲）
    this.drawWomen(ctx, scene);

    // 神霊
    this.drawDeity(ctx, scene);

    // 神霊を覆う黒紫の霊障（崩れていく）
    if (shroud > 0) this.drawShroud(ctx, shroud);
    this.updateParticles(ctx, scene, dt);

    // 主人公（画面手前・後ろ姿）
    this.drawHero(ctx, scene);

    // 地鎮の光（画面全体に広がる）
    if (id === 'jichin' || id === 'end') {
      const k = Math.max(0, (scene.light - 0.45) / 0.55);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgba(255,236,200,${0.28 * k})`;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }

    // 戦いの名残の閃光（シーン1序盤）
    if (quake > 0.2 && Math.random() < quake * 0.12) {
      ctx.fillStyle = `rgba(150,60,200,${0.25 * quake})`;
      ctx.fillRect(0, 0, W, H);
    }

    this.drawDialogue(ctx, scene);
    this.drawCenterText(ctx, scene);

    if (id !== 'end') {
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillText(tr('ending.advance'), W - 10, H - 10);
    }
  }

  // ------------------------------------------------------------------

  drawLight(ctx, scene) {
    const l = scene.light;
    if (l <= 0) return;
    const r = 70 + 260 * l;
    const gr = ctx.createRadialGradient(DEITY_X, 250, 0, DEITY_X, 250, r);
    gr.addColorStop(0, `rgba(255,248,225,${0.55 * l})`);
    gr.addColorStop(0.5, `rgba(255,220,150,${0.25 * l})`);
    gr.addColorStop(1, 'rgba(255,220,150,0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, W, H);
    // 上から差す柔らかな光の筋
    const rays = Math.max(0, (l - 0.25) / 0.75);
    if (rays > 0) {
      for (let i = 0; i < 5; i++) {
        const a = -0.5 + i * 0.25 + Math.sin(this.time * 0.3 + i) * 0.03;
        ctx.save();
        ctx.translate(DEITY_X, -40);
        ctx.rotate(a);
        const g2 = ctx.createLinearGradient(0, 0, 0, 520);
        g2.addColorStop(0, `rgba(255,240,200,${0.16 * rays})`);
        g2.addColorStop(1, 'rgba(255,240,200,0)');
        ctx.fillStyle = g2;
        ctx.beginPath();
        ctx.moveTo(-8, 0); ctx.lineTo(8, 0); ctx.lineTo(46, 520); ctx.lineTo(-46, 520);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /** 人数に応じて神霊の左右・背後へ並べる（最大5人で画面内に収まる配置） */
  womanSlot(i) {
    const side = i % 2 === 0 ? -1 : 1;
    const row = Math.floor(i / 2);
    const OFF = [108, 162, 206];
    return {
      x: DEITY_X + side * OFF[Math.min(row, OFF.length - 1)],
      y: DEITY_FEET + 8 - row * 22,
      s: 0.56 - row * 0.07,
    };
  }

  drawWomen(ctx, scene) {
    const n = scene.rescuedCount;
    // 後ろの列から描く
    const order = [...Array(n).keys()].sort((a, b) => Math.floor(b / 2) - Math.floor(a / 2));
    for (const i of order) {
      const a = scene.womanAlpha(i);
      if (a <= 0) continue;
      const { x, y, s } = this.womanSlot(i);
      const rise = (1 - a) * 10;
      ctx.save();
      ctx.globalAlpha = a;
      // 現れるときの光
      const gr = ctx.createRadialGradient(x, y - 60 * s, 0, x, y - 60 * s, 90 * s);
      gr.addColorStop(0, `rgba(255,245,220,${0.5 * a})`);
      gr.addColorStop(1, 'rgba(255,245,220,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(x - 100, y - 200, 200, 220);
      const img = this.images && this.images.women[i];
      const soft = softEdgeImage(img, 360);
      if (soft) {
        // 縦横比はそのまま（背景つきの一枚絵なので縁をぼかす）
        const h = 190 * s;
        const w = (soft.width / soft.height) * h;
        ctx.drawImage(soft, x - w / 2, y - h + rise, w, h);
      } else {
        drawWoman(ctx, x, y + rise, s, scene.rescued[i], { footGlow: false });
      }
      ctx.restore();
    }
  }

  drawDeity(ctx, scene) {
    const calm = scene.calm;
    const p = { bow: scene.bow, gaze: scene.gaze, t: this.time };
    const imgs = this.images || {};
    // 穏やかな姿の後光・光輪
    if (calm > 0) {
      ctx.save();
      ctx.globalAlpha = calm;
      const gr = ctx.createRadialGradient(DEITY_X, 205, 10, DEITY_X, 205, 120);
      gr.addColorStop(0, 'rgba(255,240,200,0.6)');
      gr.addColorStop(1, 'rgba(255,240,200,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(DEITY_X - 130, 80, 260, 260);
      ctx.strokeStyle = 'rgba(240,200,110,0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(DEITY_X, 196 + p.bow * 6, 36, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.arc(DEITY_X, 196 + p.bow * 6, 42, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    for (const [form, a] of [['raging', 1 - calm], ['calm', calm]]) {
      if (a <= 0.001) continue;
      ctx.save();
      ctx.globalAlpha = a;
      const soft = softEdgeImage(imgs[form], 480);
      if (soft) {
        const h = scene.cfg.DEITY.height;
        const w = (soft.width / soft.height) * h;
        ctx.translate(0, p.bow * 6);
        ctx.drawImage(soft, DEITY_X - w / 2, DEITY_FEET - h, w, h);
      } else {
        ctx.translate(DEITY_X, DEITY_FEET);
        drawDeityFigure(ctx, form, p);
      }
      ctx.restore();
    }
  }

  drawShroud(ctx, shroud) {
    ctx.save();
    // 黒紫のもや（縁がぎざぎざに揺らぐ）
    const cx = DEITY_X;
    const cy = 270;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      const n = 28;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const r = (95 + k * 22) * (0.6 + 0.4 * shroud)
          + Math.sin(a * 5 + this.time * (3 + k)) * 10
          + Math.sin(a * 11 - this.time * 4) * 6 * shroud;
        const x = cx + Math.cos(a) * r * 0.85;
        const y = cy + Math.sin(a) * r * 1.25;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = `rgba(${28 + k * 14},8,${42 + k * 10},${0.3 * shroud})`;
      ctx.fill();
    }
    // 走る稲妻のような亀裂（崩れ始め）
    ctx.strokeStyle = `rgba(200,120,255,${0.6 * shroud})`;
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 4; i++) {
      if (Math.random() > 0.5) continue;
      let x = cx + (Math.random() - 0.5) * 120;
      let y = cy - 100 + Math.random() * 60;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let s = 0; s < 5; s++) {
        x += (Math.random() - 0.5) * 30;
        y += 20 + Math.random() * 15;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  updateParticles(ctx, scene, dt) {
    // 崩れ落ちる霊障のかけら
    const shardRate = scene.sceneId === 'lastBarrier' ? 50 * (0.3 + (1 - scene.shroud)) * (scene.shroud > 0.02 ? 1 : 0) : 0;
    let n = shardRate * dt;
    while (n > 0) {
      if (n < 1 && Math.random() > n) break;
      n -= 1;
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 110;
      this.shards.push({
        x: DEITY_X + Math.cos(a) * r * 0.85, y: 270 + Math.sin(a) * r * 1.2,
        vx: Math.cos(a) * 12, vy: 10 + Math.random() * 20,
        rot: Math.random() * 6, vr: (Math.random() - 0.5) * 4,
        s: 2 + Math.random() * 4, t: 0, life: 1 + Math.random() * 1.2,
      });
    }
    // 立ちのぼる光の粒
    let m = 22 * scene.light * dt;
    while (m > 0) {
      if (m < 1 && Math.random() > m) break;
      m -= 1;
      this.motes.push({
        x: Math.random() * W, y: H * (0.45 + Math.random() * 0.55),
        vy: -(10 + Math.random() * 18), sw: Math.random() * 6,
        r: 0.8 + Math.random() * 1.6, t: 0, life: 2.5 + Math.random() * 2,
      });
    }

    ctx.save();
    for (const p of this.shards) {
      p.t += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 30 * dt;
      p.rot += p.vr * dt;
      const k = 1 - p.t / p.life;
      if (k <= 0) continue;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = `rgba(40,12,60,${0.85 * k})`;
      ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * 0.6);
      ctx.restore();
    }
    this.shards = this.shards.filter((p) => p.t < p.life);

    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.motes) {
      p.t += dt;
      p.y += p.vy * dt;
      const k = Math.sin(Math.PI * Math.min(1, p.t / p.life));
      ctx.fillStyle = `rgba(255,230,160,${0.7 * k})`;
      ctx.beginPath();
      ctx.arc(p.x + Math.sin(p.t * 2 + p.sw) * 4, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    this.motes = this.motes.filter((p) => p.t < p.life);
    ctx.restore();
  }

  drawHero(ctx, scene) {
    // 退魔師（後ろ姿）。神霊を見上げている
    const x = DEITY_X;
    const y = 612;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(0, 4, 20, 5, 0, 0, Math.PI * 2); ctx.fill();
    // 袴
    ctx.fillStyle = '#9e1f2c';
    ctx.beginPath(); ctx.moveTo(-13, -22); ctx.lineTo(13, -22); ctx.lineTo(17, 2); ctx.lineTo(-17, 2); ctx.closePath(); ctx.fill();
    // 白衣
    ctx.fillStyle = '#f4f1ea';
    ctx.beginPath(); ctx.moveTo(-12, -46); ctx.lineTo(12, -46); ctx.lineTo(19, -20); ctx.lineTo(-19, -20); ctx.closePath(); ctx.fill();
    ctx.fillRect(-20, -42, 7, 18);
    ctx.fillRect(13, -42, 7, 18);
    // 頭（後頭部）
    ctx.fillStyle = '#1a1218';
    ctx.beginPath(); ctx.arc(0, -55, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(-3, -48, 6, 4);
    // 光に照らされる縁
    const l = scene.light;
    if (l > 0) {
      ctx.strokeStyle = `rgba(255,225,160,${0.6 * l})`;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(0, -55, 9, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
    }
    ctx.restore();
  }

  drawDialogue(ctx, scene) {
    const d = scene.dialogue;
    if (!d) return;
    const x = 22;
    const y = 446;
    const w = W - 44;
    const h = 92;
    ctx.save();
    ctx.fillStyle = 'rgba(12,8,20,0.74)';
    roundRect(ctx, x, y, w, h, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(232,200,130,0.85)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.font = 'bold 14px "Hiragino Mincho ProN", "Yu Mincho", serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f0cf86';
    ctx.fillText(d.speaker, x + 14, y + 24);
    ctx.font = '19px "Hiragino Mincho ProN", "Yu Mincho", serif';
    ctx.fillStyle = '#fbf6ea';
    const lines = wrapText(ctx, d.visible, w - 28);
    lines.forEach((ln, i) => ctx.fillText(ln, x + 14, y + 54 + i * 26));
    if (d.complete) {
      ctx.fillStyle = `rgba(240,207,134,${0.5 + 0.5 * Math.sin(this.time * 4)})`;
      ctx.beginPath();
      ctx.moveTo(x + w - 18, y + h - 16); ctx.lineTo(x + w - 10, y + h - 16); ctx.lineTo(x + w - 14, y + h - 10);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  drawCenterText(ctx, scene) {
    const c = scene.centerText;
    if (!c || c.alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = c.alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 38px "Hiragino Mincho ProN", "Yu Mincho", serif';
    const chars = [...c.text];
    const spacing = 6;
    const widths = chars.map((ch) => ctx.measureText(ch).width);
    const total = widths.reduce((s, v) => s + v, 0) + spacing * (chars.length - 1);
    let x = W / 2 - total / 2;
    const y = 300;
    // 文字の下に柔らかな帯
    const gr = ctx.createLinearGradient(0, y - 40, 0, y + 40);
    gr.addColorStop(0, 'rgba(255,250,235,0)');
    gr.addColorStop(0.5, 'rgba(255,250,235,0.45)');
    gr.addColorStop(1, 'rgba(255,250,235,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, y - 40, W, 80);
    ctx.shadowColor = 'rgba(255,200,90,0.95)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#8a5a12';
    chars.forEach((ch, i) => {
      ctx.fillText(ch, x + widths[i] / 2, y);
      x += widths[i] + spacing;
    });
    ctx.restore();
  }
}

// ----------------------------------------------------------------------
// 神霊（仮描画）。足元が原点、高さ約230。
//   raging: 黒紫の衣、逆立つ髪、赤く光る目、揺らめく闇の気配
//   calm  : 白と金の衣、流れ落ちる髪、穏やかな目
// ----------------------------------------------------------------------
function drawDeityFigure(ctx, form, { bow, gaze, t }) {
  const raging = form === 'raging';
  const robe = raging ? ['#1a0c24', '#2c1640', '#140a1c'] : ['#e9e2d2', '#fbf8f0', '#ddd3bf'];
  const trim = raging ? '#5a1d6e' : '#d8b25a';
  const hair = raging ? '#0c0610' : '#1d1622';

  // 闇の気配（怒りの姿のみ）
  if (raging) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const len = 40 + Math.sin(t * 6 + i * 1.7) * 18;
      ctx.fillStyle = 'rgba(80,20,110,0.35)';
      ctx.beginPath();
      ctx.moveTo(Math.cos(a - 0.15) * 50, -120 + Math.sin(a - 0.15) * 110);
      ctx.lineTo(Math.cos(a) * (50 + len), -120 + Math.sin(a) * (110 + len));
      ctx.lineTo(Math.cos(a + 0.15) * 50, -120 + Math.sin(a + 0.15) * 110);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  const headDrop = bow * 12;
  const hx = gaze.x * 3;

  // 後ろ髪
  ctx.fillStyle = hair;
  ctx.beginPath();
  if (raging) {
    // 逆立つ髪
    ctx.moveTo(-20 + hx, -200 + headDrop);
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI + (i / 8) * Math.PI;
      const r = 34 + (i % 2) * 16 + Math.sin(t * 8 + i) * 4;
      ctx.lineTo(hx + Math.cos(a) * r, -205 + headDrop + Math.sin(a) * r);
    }
    ctx.lineTo(24 + hx, -170);
    ctx.lineTo(-24 + hx, -170);
  } else {
    ctx.moveTo(-16 + hx, -222 + headDrop);
    ctx.quadraticCurveTo(-34, -190, -34, -110);
    ctx.quadraticCurveTo(-20, -96, 0, -100);
    ctx.quadraticCurveTo(20, -96, 34, -110);
    ctx.quadraticCurveTo(34, -190, 16 + hx, -222 + headDrop);
  }
  ctx.closePath();
  ctx.fill();

  // 袖
  let gr = ctx.createLinearGradient(0, -176, 0, -60);
  gr.addColorStop(0, robe[1]);
  gr.addColorStop(1, robe[0]);
  ctx.fillStyle = gr;
  for (const sd of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(sd * 26, -172);
    ctx.quadraticCurveTo(sd * 70, -160, sd * 74, -110);
    ctx.lineTo(sd * 70, -62);
    ctx.quadraticCurveTo(sd * 44, -54, sd * 26, -80);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = trim;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(sd * 70, -62); ctx.quadraticCurveTo(sd * 44, -54, sd * 26, -80); ctx.stroke();
  }

  // 衣の本体
  gr = ctx.createLinearGradient(-60, 0, 60, 0);
  gr.addColorStop(0, robe[0]);
  gr.addColorStop(0.5, robe[1]);
  gr.addColorStop(1, robe[2]);
  ctx.fillStyle = gr;
  ctx.beginPath();
  ctx.moveTo(-26, -176);
  ctx.lineTo(26, -176);
  ctx.quadraticCurveTo(44, -90, 64, 0);
  if (raging) {
    // 裾が乱れて裂けている
    for (let i = 1; i < 10; i++) {
      const x = 64 - (128 * i) / 10;
      ctx.lineTo(x, i % 2 ? -10 - Math.sin(t * 5 + i) * 4 : 2);
    }
  }
  ctx.lineTo(-64, 0);
  ctx.quadraticCurveTo(-44, -90, -26, -176);
  ctx.closePath();
  ctx.fill();
  // 前合わせと縁取り
  ctx.strokeStyle = trim;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-12, -176); ctx.lineTo(4, -120); ctx.lineTo(10, 0); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(12, -176); ctx.lineTo(4, -120); ctx.stroke();
  // 帯
  ctx.fillStyle = trim;
  ctx.fillRect(-30, -126, 60, 9);

  // 手（穏やかな姿では胸の前で重ねる）
  if (!raging) {
    ctx.fillStyle = '#f2e2d4';
    ctx.beginPath(); ctx.ellipse(0, -100 + bow * 4, 9, 6, 0, 0, Math.PI * 2); ctx.fill();
  } else {
    ctx.fillStyle = '#3a2a40';
    for (const sd of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(sd * 66, -60, 5, 7, 0, 0, Math.PI * 2); ctx.fill();
    }
  }

  // 頭（お辞儀で下がる・視線で少し動く）
  ctx.save();
  ctx.translate(hx, headDrop);
  // 首
  ctx.fillStyle = raging ? '#4a3a52' : '#f2e2d4';
  ctx.fillRect(-5, -186, 10, 12);
  // 顔
  ctx.save();
  ctx.translate(0, -202);
  ctx.scale(1, 1 - bow * 0.14); // うつむく
  ctx.fillStyle = raging ? '#4f3d58' : '#f6e8dc';
  ctx.beginPath(); ctx.ellipse(0, 0, 15, 18, 0, 0, Math.PI * 2); ctx.fill();
  // 目
  const ex = gaze.x * 2.5;
  const ey = 1 + gaze.down * 2;
  if (raging) {
    ctx.fillStyle = '#ff3a4a';
    ctx.shadowColor = '#ff2030';
    ctx.shadowBlur = 8;
    for (const sd of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sd * 3 + ex, ey - 1);
      ctx.lineTo(sd * 10 + ex, ey - 4);
      ctx.lineTo(sd * 9 + ex, ey + 1);
      ctx.closePath(); ctx.fill();
    }
    ctx.shadowBlur = 0;
  } else if (bow > 0.35) {
    // 目を閉じて頭を下げる
    ctx.strokeStyle = '#4a3440';
    ctx.lineWidth = 1.2;
    for (const sd of [-1, 1]) {
      ctx.beginPath(); ctx.arc(sd * 6, ey + 1, 3, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    }
  } else {
    // 穏やかに見つめる目
    for (const sd of [-1, 1]) {
      ctx.fillStyle = '#2a1e28';
      ctx.beginPath(); ctx.ellipse(sd * 6 + ex, ey + 1, 1.8, 1.6 + (1 - gaze.down) * 0.6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#4a3440';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(sd * 6, ey + 2.5, 3.6, 1.15 * Math.PI, 1.85 * Math.PI); ctx.stroke();
    }
    // 口元（かすかな微笑み）
    ctx.strokeStyle = '#b4646e';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 8, 3, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
  }
  // 前髪
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.moveTo(-16, -2);
  ctx.quadraticCurveTo(-17, -22, 0, -21);
  ctx.quadraticCurveTo(17, -22, 16, -2);
  ctx.quadraticCurveTo(8, -14, 0, -12);
  ctx.quadraticCurveTo(-8, -14, -16, -2);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** 1文字ずつ幅を測って折り返す（日本語向け） */
function wrapText(ctx, text, maxW) {
  const lines = [];
  let cur = '';
  for (const ch of text) {
    if (ctx.measureText(cur + ch).width > maxW && cur) {
      lines.push(cur);
      cur = ch;
    } else {
      cur += ch;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}
