// 描画担当。ゲームの状態（Game）を読むだけで、状態は変更しない。
import { CLAIMED } from './territory.js?v=0.10.0-beta';
import { createArt } from './art.js?v=0.10.0-beta';
import { tr, DISPLAY_FONT } from './i18n.js?v=0.10.0-beta'; // 戦闘中の文字は content/<言語>/battle.json
import { mulberry32, CURSE_NAMES } from './game.js?v=0.10.0-beta';
import { REINFORCE_CONFIG } from './reinforcementConfig.js?v=0.10.0-beta';

/** 呪詛の状態異常ごとの色（プレイヤーの周りの渦・文字） */
const CURSE_COLORS = {
  slow: '180,80,240',
  flipV: '255,120,200',
  flipH: '255,120,200',
  flipAll: '255,90,150',
  seal: '255,200,90',
};
/** 操作混乱の向きの記号（プレイヤーの頭上に出す） */
const CURSE_MARKS = { flipV: '⇅', flipH: '⇄', flipAll: '✣', seal: tr('mark.seal'), slow: tr('mark.slow') };
import { angleDiff as angleDiffR, enemyDrawScale } from './enemies.js?v=0.10.0-beta';
import { loadImage, preloadImages, imageReady, drawImageFit, IMAGE_PRIORITY } from './images.js?v=0.10.0-beta';
import { toadPose, stepToad, stepLeech, leechOutline } from './enemyAnim.js?v=0.10.0-beta';
import { ENDING_CONFIG } from './ending/config.js?v=0.10.0-beta';
import { SHINSHI } from './stageConfig.js?v=0.10.0-beta';
import { drawFoxOnmyoji, drawAngryGoddess } from './charArt.js?v=0.10.0-beta';

/** 見た目の倍率を、描画全体（発光・目・揺れを含む）に丸ごと掛ける敵。予告などの表示を持たない敵だけ */
const WHOLE_SCALE_TYPES = new Set(['wisp', 'fish', 'bug', 'shiki', 'cat']);

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** 上下左右につなぎ目のない霊障テクスチャ */
function createFogTexture(W, H, seed, { base, blobs }) {
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const rnd = mulberry32(seed);
  if (base) {
    g.fillStyle = base;
    g.fillRect(0, 0, W, H);
  }
  for (const b of blobs) {
    for (let i = 0; i < b.count; i++) {
      const x = rnd() * W;
      const y = rnd() * H;
      const r = b.rMin + rnd() * (b.rMax - b.rMin);
      for (const ox of [-W, 0, W]) {
        for (const oy of [-H, 0, H]) {
          const cx = x + ox, cy = y + oy;
          if (cx + r < 0 || cx - r > W || cy + r < 0 || cy - r > H) continue;
          const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
          gr.addColorStop(0, b.color);
          gr.addColorStop(1, 'rgba(0,0,0,0)');
          g.fillStyle = gr;
          g.fillRect(cx - r, cy - r, r * 2, r * 2);
        }
      }
    }
  }
  return c;
}

// 画像は共通の読み込み（同じパスは 1 回だけ・失敗したら既存の表示に戻す）を使う
const imgReady = imageReady;

function drawTiled(ctx, img, ox, oy, W, H) {
  const x = ((ox % W) + W) % W;
  const y = ((oy % H) + H) % H;
  ctx.drawImage(img, x - W, y - H);
  ctx.drawImage(img, x, y - H);
  ctx.drawImage(img, x - W, y);
  ctx.drawImage(img, x, y);
}

export class Renderer {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.game = game;
    const cfg = game.cfg;
    this.C = cfg.CELL;
    this.W = cfg.GRID_W * cfg.CELL;
    this.H = cfg.GRID_H * cfg.CELL;

    this.art = createArt(this.W, this.H);
    this.fogBase = createFogTexture(this.W, this.H, 11, {
      base: '#0b0510',
      blobs: [
        { count: 90, rMin: 40, rMax: 110, color: 'rgba(48,14,64,0.55)' },
        { count: 60, rMin: 20, rMax: 60, color: 'rgba(24,6,34,0.8)' },
        { count: 40, rMin: 15, rMax: 45, color: 'rgba(90,24,80,0.22)' },
      ],
    });
    this.fogWisps = createFogTexture(this.W, this.H, 23, {
      base: null,
      blobs: [
        { count: 45, rMin: 25, rMax: 80, color: 'rgba(120,60,160,0.16)' },
        { count: 30, rMin: 10, rMax: 30, color: 'rgba(160,80,170,0.12)' },
      ],
    });
    this.scratch = makeCanvas(this.W, this.H);
    this.sctx = this.scratch.getContext('2d');
    this.mask = makeCanvas(cfg.GRID_W, cfg.GRID_H);
    this.mctx = this.mask.getContext('2d');
    this.maskData = this.mctx.createImageData(cfg.GRID_W, cfg.GRID_H);
    this.edge = makeCanvas(this.W, this.H);
    this.ectx = this.edge.getContext('2d');

    this.version = -1;
    this.scale = 1;
    this.time = 0;
    this.stageBg = null;     // ステージ設定の背景画像（未設定なら this.art）
    this.stageArt = this.art;
    this.banner = null;      // ステージ開始時の表示
    this.rescue = null;      // 神使の救出演出
    this.enemyAnim = new WeakMap(); // 敵ごとの見た目のアニメーション（描画だけ。src/enemyAnim.js）
    this.frameDt = 0;
    this.resetEffects();
  }

  /** ステージ切り替え時の背景・演出の準備 */
  setStage(stage) {
    this.stageBg = loadImage(stage && stage.background, IMAGE_PRIORITY.BACKGROUND);
    this.stageBgPrev = null; // 切り替え前の背景（鎮静後の差し替えで重ねて消す）
    this.stageBgFade = 1;
    this.pacifiedBg = stage && stage.pacifiedBackground ? stage.pacifiedBackground : null;
    // 救出演出・鎮静後の画像は先に読み込んでおく（出た瞬間に仮表示が挟まらないように）
    if (stage) preloadImages([stage.rescuedImage, stage.pacifiedBackground], IMAGE_PRIORITY.LATER);
    if (stage && stage.finale) {
      // 最終ステージではエンディングの画像も先読みする
      preloadImages([ENDING_CONFIG.DEITY.ragingImage, ENDING_CONFIG.DEITY.calmImage,
        Object.values(SHINSHI).map((s) => s.endingImage)], IMAGE_PRIORITY.LATER);
    }
    if (stage && !stage.rescue) {
      // 救出対象がいないステージ（女神など）では、背景中央の囚われた人影を描かない
      if (!this.artNoWoman) this.artNoWoman = createArt(this.W, this.H, { woman: false });
      this.stageArt = this.artNoWoman;
    } else {
      this.stageArt = this.art;
    }
    this.rescue = null;
  }

  /** 神霊の鎮静後: 背景を正常状態の画像へ重ねて切り替える */
  showPacifiedBackground() {
    if (!this.pacifiedBg) return false;
    const next = loadImage(this.pacifiedBg);
    if (!next || next.failed || next === this.stageBg) return false;
    this.stageBgPrev = this.stageBg;
    this.stageBg = next;
    this.stageBgFade = 0;
    return true;
  }

  /** ステージ開始時の「STAGE n / 名前」表示 */
  showBanner(top, title) {
    this.banner = { top, title, t: 0, life: 2.6 };
  }

  /** ステージクリア時の神使の救出演出（神使の姿は未決定のため、光とモチーフの文字で仮表示） */
  startRescue({ name, motif, image }) {
    this.rescue = { name, motif, img: loadImage(image), t: 0 };
  }

  resetEffects() {
    this.flashes = [];
    this.particles = [];
    this.rings = [];
    this.texts = [];      // 一時的な文字表示
    this.fading = [];     // 消えていくヒトガタ
    this.burns = [];      // 燃え尽きた護符（灰になって崩れる演出）
    this.circleFx = [];   // 円陣の成功・失敗・引きずり出しの演出
    this.edgeCues = [];   // 増援が来る方向（盤面の端の帯が明滅する簡単な予兆）
    this.scars = [];      // 落ち武者の突進で壊された場所の赤黒い残光（見た目だけ。マスは通常の未浄化）
    this.circleOpen = 0;  // 詠唱開始からの経過（模様が浮かび上がる）
    this.talismanOpen = 0; // 護符の結界が広がる演出の経過
    this.hurtFlash = 0;
    this.shake = 0;
  }

  /** 表示サイズ（CSSピクセル）を設定。内部座標は固定のまま拡大縮小する */
  resize(cssW, cssH) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.canvas.width = Math.max(1, Math.round(cssW * dpr));
    this.canvas.height = Math.max(1, Math.round(cssH * dpr));
    this.scale = this.canvas.width / this.W;
  }

  // --------------------------------------------------------------
  // 盤面が変わった時だけ作り直すレイヤー
  // --------------------------------------------------------------
  rebuildLayers() {
    const { w, h, cells } = this.game.grid;
    const d = this.maskData.data;
    for (let i = 0; i < cells.length; i++) {
      d[i * 4 + 3] = cells[i] === CLAIMED ? 0 : 255;
    }
    this.mctx.putImageData(this.maskData, 0, 0);

    // 浄化済みと未浄化の境界線
    const C = this.C;
    const e = this.ectx;
    e.clearRect(0, 0, this.W, this.H);
    e.beginPath();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (cells[i] !== CLAIMED) continue;
        if (x + 1 < w && cells[i + 1] !== CLAIMED) { e.moveTo((x + 1) * C, y * C); e.lineTo((x + 1) * C, (y + 1) * C); }
        if (x > 0 && cells[i - 1] !== CLAIMED) { e.moveTo(x * C, y * C); e.lineTo(x * C, (y + 1) * C); }
        if (y + 1 < h && cells[i + w] !== CLAIMED) { e.moveTo(x * C, (y + 1) * C); e.lineTo((x + 1) * C, (y + 1) * C); }
        if (y > 0 && cells[i - w] !== CLAIMED) { e.moveTo(x * C, y * C); e.lineTo((x + 1) * C, y * C); }
      }
    }
    e.save();
    e.strokeStyle = 'rgba(255,214,140,0.9)';
    e.lineWidth = 1.4;
    e.shadowColor = 'rgba(255,190,90,0.9)';
    e.shadowBlur = 6;
    e.stroke();
    e.restore();
    this.version = this.game.gridVersion;
  }

  // --------------------------------------------------------------
  // 演出イベント
  // --------------------------------------------------------------
  handleEvents(events) {
    const C = this.C;
    for (const ev of events) {
      switch (ev.type) {
        case 'reset':
          this.resetEffects();
          break;
        case 'fill': {
          const { w, h } = this.game.grid;
          const fc = makeCanvas(w, h);
          const fx = fc.getContext('2d');
          const img = fx.createImageData(w, h);
          for (const i of [...ev.cells, ...ev.trail]) {
            img.data[i * 4] = 255; img.data[i * 4 + 1] = 250; img.data[i * 4 + 2] = 220; img.data[i * 4 + 3] = 255;
          }
          fx.putImageData(img, 0, 0);
          this.flashes.push({ canvas: fc, t: 0, life: 0.7 });
          break;
        }
        // --- 増援（簡単な予兆: 出現位置の輪・来た方向の端の明滅・短い文字） ---
        case 'reinforcement':
        case 'reinforcementLate': {
          const life = REINFORCE_CONFIG.CUE_TIME;
          for (const s of ev.spawned || []) {
            this.rings.push({ x: s.x * C, y: s.y * C, t: 0, life: life * 0.6, color: '255,120,90', max: 14 });
          }
          for (const side of ev.sides || []) this.edgeCues.push({ side, t: 0, life });
          if (ev.type === 'reinforcement') {
            const label = ev.revived ? tr('popup.reinforceRevived') : tr('popup.reinforce');
            this.texts.push({ text: label, x: this.W / 2, y: 40, t: 0, life: life + 0.4 });
          }
          break;
        }
        case 'leechShift':
          // 地形が変わって別の境界線へ移った蛭（移動の軌跡を一瞬表示）
          this.circleFx.push({ kind: 'drag', x: ev.from.x * C, y: ev.from.y * C, x2: ev.to.x * C, y2: ev.to.y * C, t: 0, life: 0.5 });
          break;
        // --- 落ち武者の怨霊 ---
        case 'ochiStomp':
          // 足元の土ぼこり
          this.rings.push({ x: ev.x * C, y: (ev.y + this.visR(ev.enemy) * 0.6) * C, t: 0, life: 0.35, color: '170,150,130', max: this.visR(ev.enemy) * C * 0.9 });
          break;
        case 'ochiRoar':
          this.shake = Math.max(this.shake, 0.25);
          this.texts.push({ text: tr('popup.roar'), x: ev.enemy.x * C, y: (ev.enemy.y - this.visR(ev.enemy) - 2) * C, t: 0, life: 1.3 });
          break;
        case 'ochiSummon': {
          // 式鬼の召集: 地面の魔法陣から赤い火の粉が上がる
          const x = ev.x * C, y = ev.y * C;
          this.rings.push({ x, y, t: 0, life: 0.6, color: '255,90,70', max: 16 });
          this.rings.push({ x, y, t: 0, life: 0.9, color: '255,160,120', max: 26 });
          for (let k = 0; k < 18; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 15 + Math.random() * 40;
            this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 25, t: 0, life: 0.5 + Math.random() * 0.5, r: 0.8 + Math.random() * 1.4, color: '255,120,90' });
          }
          this.circleFx.push({ kind: 'drag', x: ev.enemy.x * C, y: ev.enemy.y * C, x2: x, y2: y, t: 0, life: 0.45 });
          break;
        }
        case 'ochiSweepCharge':
          this.texts.push({ text: tr('popup.sweep'), x: ev.enemy.x * C, y: (ev.enemy.y - this.visR(ev.enemy) - 2) * C, t: 0, life: 1.6 });
          break;
        case 'ochiSweep':
          this.shake = Math.max(this.shake, 0.2);
          break;
        case 'ochiSqueeze':
          this.rings.push({ x: ev.enemy.x * C, y: ev.enemy.y * C, t: 0, life: 0.35, color: ev.on ? '160,170,255' : '255,200,160', max: 12 });
          break;
        // --- 陰陽師の怨霊 ---
        case 'onmyoChant':
          this.texts.push({ text: tr('popup.summon'), x: ev.enemy.x * C, y: (ev.enemy.y - this.visR(ev.enemy) - 2.5) * C, t: 0, life: 1.4 });
          break;
        case 'onmyoSummon': {
          const x = ev.x * C, y = ev.y * C;
          this.rings.push({ x, y, t: 0, life: 0.6, color: '255,110,190', max: 18 });
          for (let k = 0; k < 14; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 15 + Math.random() * 35;
            this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 20, t: 0, life: 0.5 + Math.random() * 0.4, r: 0.8 + Math.random() * 1.2, color: '240,130,220' });
          }
          break;
        }
        case 'onmyoRoar':
          this.texts.push({ text: tr('popup.curse'), x: ev.enemy.x * C, y: (ev.enemy.y - this.visR(ev.enemy) - 2.5) * C, t: 0, life: 1.3 });
          break;
        case 'curseHit': {
          const x = ev.x * C, y = ev.y * C;
          this.rings.push({ x, y, t: 0, life: 0.5, color: CURSE_COLORS[ev.kind] || '190,90,250', max: 16 });
          this.texts.push({ text: tr('curse.shout', { name: CURSE_NAMES[ev.kind] || tr('curse.other') }), x, y: y - 16, t: 0, life: 1.4 });
          break;
        }
        case 'toolSealed': {
          const p = this.game.player;
          this.texts.push({ text: tr('popup.sealed'), x: (p.x + 0.5) * C, y: (p.y + 0.5) * C - 16, t: 0, life: 1.0 });
          break;
        }
        case 'curseBlocked':
          this.rings.push({ x: ev.x * C, y: ev.y * C, t: 0, life: 0.3, color: '255,236,170', max: 10 });
          break;
        case 'fishHuntStart':
          // 魚妖の群れが獲物に気づいて殺到する: 獲物の上に赤い輪
          this.rings.push({ x: ev.x * C, y: ev.y * C, t: 0, life: 0.45, color: '255,110,130', max: 14 });
          break;
        case 'fishEat': {
          // 食べ終わり: 赤と水色のしぶき（討伐ではないので控えめ）
          const x = ev.x * C, y = ev.y * C;
          this.rings.push({ x, y, t: 0, life: 0.5, color: '255,140,160', max: 18 });
          for (let k = 0; k < 16; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 15 + Math.random() * 45;
            this.particles.push({
              x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
              t: 0, life: 0.35 + Math.random() * 0.35, r: 0.8 + Math.random() * 1.4, color: Math.random() < 0.5 ? '255,120,140' : '150,215,255',
            });
          }
          break;
        }
        case 'bugSpawn': {
          // 虫怪の自然発生: 小さな霊気の輪（姿は drawBugSpawning で浮かび上がる）
          const x = ev.x * C, y = ev.y * C;
          this.rings.push({ x, y, t: 0, life: Math.max(0.3, ev.dur || 0.5), color: '170,225,255', max: 12 });
          break;
        }
        case 'kill': {
          const x = ev.x * C, y = ev.y * C;
          this.rings.push({ x, y, t: 0, life: 0.8 });
          for (let k = 0; k < 28; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 20 + Math.random() * 70;
            this.particles.push({
              x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 20,
              t: 0, life: 0.6 + Math.random() * 0.6, r: 1 + Math.random() * 2,
            });
          }
          break;
        }
        case 'hurt':
          this.hurtFlash = ev.lethal ? 0.8 : 0.45;
          this.shake = ev.lethal ? 0.5 : 0.3;
          if (ev.cause === 'pitfall') {
            const p = this.game.player;
            this.texts.push({ text: tr('popup.pitfall'), x: (p.x + 0.5) * C, y: (p.y + 0.5) * C - 16, t: 0, life: 1.6 });
          }
          break;
        // --- 落ち武者の怨霊: 怨霊突進 ---
        case 'ochiChargeWindup':
          this.texts.push({ text: tr('popup.charge'), x: ev.enemy.x * C, y: (ev.enemy.y - this.visR(ev.enemy) - 2) * C, t: 0, life: 1.3 });
          break;
        case 'ochiCharge':
          this.rings.push({ x: ev.enemy.x * C, y: ev.enemy.y * C, t: 0, life: 0.4, color: '200,30,40', max: 20 * enemyDrawScale(this.game.cfg, 'ochimusha') });
          break;
        case 'claimBreak': {
          const { w } = this.game.grid;
          if (ev.kind === 'thunder') {
            // 落雷の破砕: 焼け焦げた跡（黄白の残光）と少しの火花。画面の揺れは落雷そのものの演出に任せる
            this.scars.push({ cells: ev.cells, t: 0, life: 2.0, rgb: '255,230,150' });
            const n = Math.min(24, ev.cells.length);
            for (let k = 0; k < n; k++) {
              const i = ev.cells[Math.floor(Math.random() * ev.cells.length)];
              const px = ((i % w) + 0.5) * C, py = (Math.floor(i / w) + 0.5) * C;
              const a = Math.random() * Math.PI * 2;
              const sp = 20 + Math.random() * 50;
              this.particles.push({
                x: px, y: py, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
                t: 0, life: 0.3 + Math.random() * 0.4, r: 0.8 + Math.random() * 1.2, color: Math.random() < 0.6 ? '255,240,190' : '120,100,60',
              });
            }
            break;
          }
          if (ev.kind === 'sweep') {
            // 薙ぎ払いの破砕: 刀の軌跡に沿って黒い霊障が広がる（毎フレーム少しずつ来るので、粒は少なめ・画面は揺らさない）
            this.scars.push({ cells: ev.cells, t: 0, life: 2.0, rgb: '30,8,40' });
            const n = Math.min(6, ev.cells.length);
            for (let k = 0; k < n; k++) {
              const i = ev.cells[Math.floor(Math.random() * ev.cells.length)];
              const px = ((i % w) + 0.5) * C, py = (Math.floor(i / w) + 0.5) * C;
              const a = Math.random() * Math.PI * 2;
              const sp = 15 + Math.random() * 40;
              this.particles.push({
                x: px, y: py, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
                t: 0, life: 0.4 + Math.random() * 0.4, r: 1 + Math.random() * 1.6, color: Math.random() < 0.6 ? '20,6,30' : '120,60,150',
              });
            }
            break;
          }
          // 突進の破砕: 壊れたマスから破片が飛び散る。壊れた場所に赤黒い残光をしばらく残す
          this.scars.push({ cells: ev.cells, t: 0, life: 2.4 });
          const n = Math.min(40, ev.cells.length);
          for (let k = 0; k < n; k++) {
            const i = ev.cells[Math.floor(Math.random() * ev.cells.length)];
            const px = ((i % w) + 0.5) * C, py = (Math.floor(i / w) + 0.5) * C;
            const a = Math.random() * Math.PI * 2;
            const sp = 30 + Math.random() * 80;
            this.particles.push({
              x: px, y: py, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
              t: 0, life: 0.4 + Math.random() * 0.5, r: 1 + Math.random() * 1.8, color: Math.random() < 0.5 ? '255,214,140' : '170,40,50',
            });
          }
          this.shake = Math.max(this.shake, 0.15);
          break;
        }
        case 'ochiChargeEnd':
          // 刀を地面に突き立てる（衝撃の輪）
          this.rings.push({ x: ev.x * C, y: ev.y * C, t: 0, life: 0.6, color: '150,20,40', max: 22 });
          if (ev.reason === 'blocked') this.shake = Math.max(this.shake, 0.2);
          break;
        case 'trailCut': {
          // 連携の薙ぎ払いの間に結界線が断ち切られた: 線のあった所に紫の残光と、少しの破片
          const { w } = this.game.grid;
          this.scars.push({ cells: ev.cells, t: 0, life: 0.8, rgb: '170,90,230' });
          for (let k = 0; k < Math.min(10, ev.cells.length); k++) {
            const i = ev.cells[Math.floor(Math.random() * ev.cells.length)];
            const a = Math.random() * Math.PI * 2, sp = 20 + Math.random() * 40;
            this.particles.push({ x: ((i % w) + 0.5) * C, y: (Math.floor(i / w) + 0.5) * C, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0, life: 0.3 + Math.random() * 0.3, r: 0.8 + Math.random(), color: '200,140,255' });
          }
          this.texts.push({ text: tr('popup.lineCut'), x: (ev.x + 0.5) * C, y: (ev.y - 2) * C, t: 0, life: 1.0 });
          break;
        }
        case 'chargeKnock': {
          // 突進に巻き込まれた: プレイヤーの位置で霊気が弾ける
          const x = (ev.x + 0.5) * C, y = (ev.y + 0.5) * C;
          this.rings.push({ x, y, t: 0, life: 0.4, color: '255,120,110', max: 14 });
          for (let k = 0; k < 14; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 40 + Math.random() * 70;
            this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0, life: 0.3 + Math.random() * 0.3, r: 0.8 + Math.random() * 1.2, color: Math.random() < 0.5 ? '255,200,190' : '200,60,70' });
          }
          this.shake = Math.max(this.shake, 0.25);
          break;
        }
        // --- 神霊戦 ---
        case 'deitySweep':
          // 神霊の登場: 他の敵が光に溶けて消える
          for (const s of ev.enemies || []) this.rings.push({ x: s.x * C, y: s.y * C, t: 0, life: 0.7, color: '220,190,255', max: 14 });
          break;
        case 'deityAppear': {
          const x = ev.x * C, y = ev.y * C;
          if (ev.shaved && ev.shaved.length) this.scars.push({ cells: ev.shaved, t: 0, life: 2.0, rgb: '90,30,120' });
          this.rings.push({ x, y, t: 0, life: 1.2, color: '220,190,255', max: 60 });
          this.rings.push({ x, y, t: 0, life: 1.8, color: '160,90,220', max: 110 });
          this.texts.push({ text: tr('popup.deityAppear'), x: this.W / 2, y: 40, t: 0, life: 2.4 }); // 神霊の正式名称（2026-11-27）
          this.shake = Math.max(this.shake, 0.3);
          break;
        }
        case 'deityMinions':
          for (const s of ev.spawned || []) this.rings.push({ x: s.x * C, y: s.y * C, t: 0, life: 0.6, color: '255,120,90', max: 12 });
          break;
        case 'goddessMistOut':
        case 'goddessMistIn':
          this.rings.push({ x: ev.enemy.x * C, y: ev.enemy.y * C, t: 0, life: 0.6, color: '200,185,230', max: 16 * enemyDrawScale(this.game.cfg, 'goddess') });
          break;
        case 'goddessThunder':
          this.texts.push({ text: tr('popup.thunder'), x: ev.enemy.x * C, y: (ev.enemy.y - this.visR(ev.enemy) - 2.5) * C, t: 0, life: 2.0 });
          break;
        case 'goddessThunderStrike':
          this.shake = Math.max(this.shake, 0.2);
          this.rings.push({ x: ev.x * C, y: ev.y * C, t: 0, life: 0.5, color: '255,245,190', max: ev.r * C + 8 });
          for (let k = 0; k < 16; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 30 + Math.random() * 60;
            this.particles.push({ x: ev.x * C, y: ev.y * C, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0, life: 0.3 + Math.random() * 0.3, r: 0.8 + Math.random() * 1.2, color: '255,245,190' });
          }
          break;
        case 'goddessPitfall':
          this.texts.push({ text: tr('popup.pitfallWarn'), x: ev.x * C, y: (ev.y - 4) * C, t: 0, life: 1.0 });
          break;
        case 'goddessPitOpen':
          this.rings.push({ x: ev.x * C, y: ev.y * C, t: 0, life: 0.4, color: '200,40,60', max: ev.r * C + 6 });
          break;
        case 'goddessFog':
          this.texts.push({ text: tr('popup.mist'), x: this.W / 2, y: 40, t: 0, life: 1.8 });
          break;
        case 'goddessPreserve': {
          const x = ev.x * C, y = ev.y * C;
          this.scars.push({ cells: ev.cells, t: 0, life: 1.8, rgb: '150,70,210' });
          this.rings.push({ x, y, t: 0, life: 0.9, color: '210,150,255', max: ev.r * C });
          // 文字は輪の上。輪が盤面より大きく広がったときは画面の上端に収める
          const ty = y - (ev.r + 2) * C;
          this.texts.push({ text: tr('popup.preserve'), x, y: ev.count > 1 ? Math.max(16, ty) : ty, t: 0, life: 1.6 });
          this.shake = Math.max(this.shake, 0.15);
          break;
        }
        case 'pacify':
          // 神霊の鎮静（通常勝利・圧勝・開発者用）: 背景を正常状態の画像へ切り替える（読み込めなければそのまま）
          if (ev.deity) this.showPacifiedBackground();
          if (ev.deity && ev.victory) {
            const label = ev.victory === 'overwhelming' ? tr('popup.perfectVictory') : tr('popup.pacified');
            this.texts.push({ text: label, x: this.W / 2, y: this.H / 2, t: 0, life: 2.5 });
          }
          break;
        case 'playerShift':
          this.rings.push({ x: (ev.to.x + 0.5) * C, y: (ev.to.y + 0.5) * C, t: 0, life: 0.5, color: '255,255,255', max: 10 });
          break;
        case 'decoyPlace':
          this.rings.push({ x: ev.decoy.x * C, y: ev.decoy.y * C, t: 0, life: 0.4, color: '255,255,255', max: 12 });
          break;
        case 'decoyActivate':
          this.rings.push({ x: ev.decoy.x * C, y: ev.decoy.y * C, t: 0, life: 0.7, color: '200,160,255', max: 46 });
          break;
        case 'decoyExpire': {
          const x = ev.decoy.x * C, y = ev.decoy.y * C;
          this.fading.push({ x, y, t: 0, life: 0.9 });
          for (let k = 0; k < 18; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 10 + Math.random() * 30;
            this.particles.push({
              x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 15,
              t: 0, life: 0.6 + Math.random() * 0.6, r: 0.8 + Math.random() * 1.4, color: '235,220,255',
            });
          }
          break;
        }
        case 'talismanActivate': {
          const p = this.game.player;
          this.talismanOpen = 0;
          this.rings.push({ x: (p.x + 0.5) * C, y: (p.y + 0.5) * C, t: 0, life: 0.5, color: '255,226,150', max: 20 });
          break;
        }
        case 'talismanRepel': {
          const x = ev.x * C, y = ev.y * C;
          this.rings.push({ x, y, t: 0, life: 0.35, color: '255,240,190', max: 14 });
          for (let k = 0; k < 10; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 30 + Math.random() * 40;
            this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0, life: 0.3 + Math.random() * 0.2, r: 0.8 + Math.random(), color: '255,236,170' });
          }
          break;
        }
        case 'circleStart':
          this.circleOpen = 0;
          break;
        case 'circleSuccess':
          this.circleFx.push({ kind: 'success', x: ev.x * C, y: ev.y * C, r: ev.r * C, t: 0, life: 0.9 });
          break;
        case 'circleFizzle':
          this.circleFx.push({ kind: 'fizzle', x: ev.x * C, y: ev.y * C, r: ev.r * C, t: 0, life: 0.6 });
          this.texts.push({ text: tr('popup.circle.tooSmall'), x: ev.x * C, y: ev.y * C - 16, t: 0, life: 1.4 });
          break;
        case 'circleFail': {
          const shards = [];
          for (let k = 0; k < 16; k++) {
            const a = (k / 16) * Math.PI * 2 + Math.random() * 0.3;
            shards.push({ a, sp: 30 + Math.random() * 50, rot: Math.random() * 6 });
          }
          const cracks = [];
          for (let k = 0; k < 7; k++) cracks.push({ a: Math.random() * Math.PI * 2, jag: [Math.random(), Math.random(), Math.random()] });
          this.circleFx.push({ kind: 'fail', x: ev.x * C, y: ev.y * C, r: ev.r * C, t: 0, life: 0.9, shards, cracks,
            ex: ev.enemy ? ev.enemy.x * C : null, ey: ev.enemy ? ev.enemy.y * C : null });
          this.hurtFlash = Math.max(this.hurtFlash, 0.25);
          this.shake = 0.25;
          this.texts.push({ text: ev.dragged ? tr('popup.circle.dragged') : tr('popup.circle.broken'), x: ev.x * C, y: ev.y * C - 18, t: 0, life: 1.4 });
          break;
        }
        case 'circleInterrupt':
          // 薙ぎ払いを受けて詠唱が途切れた（不発と同じく円がしぼんで消える）
          this.circleFx.push({ kind: 'fizzle', x: ev.x * C, y: ev.y * C, r: ev.r * C, t: 0, life: 0.6 });
          this.texts.push({ text: tr('popup.circle.interrupted'), x: ev.x * C, y: ev.y * C - 16, t: 0, life: 1.4 });
          break;
        case 'circleDrag':
          this.circleFx.push({ kind: 'drag', x: ev.from.x * C, y: ev.from.y * C, x2: ev.to.x * C, y2: ev.to.y * C, t: 0, life: 0.6 });
          break;
        case 'circleReject': {
          const p = this.game.player;
          const msg = { locked: tr('popup.circle.locked'), noUses: tr('popup.circle.noUses'), invalidPlace: tr('popup.circle.invalidPlace') }[ev.reason];
          if (msg) this.texts.push({ text: msg, x: (p.x + 0.5) * C, y: (p.y + 0.5) * C - 14, t: 0, life: 1.2 });
          break;
        }
        case 'talismanExpire':
          this.burns.push({ x: ev.x * C, y: ev.y * C, t: 0, life: 1.6, ash: this.makeAsh() });
          break;
        case 'talismanFail': {
          const p = this.game.player;
          const msg = { locked: tr('popup.talisman.locked'), noUses: tr('popup.talisman.noUses'), busy: tr('popup.talisman.busy') }[ev.reason];
          if (msg) this.texts.push({ text: msg, x: (p.x + 0.5) * C, y: (p.y + 0.5) * C - 14, t: 0, life: 1.2 });
          break;
        }
        case 'decoyFail': {
          const p = this.game.player;
          const msg = { invalidPlace: tr('popup.decoy.invalidPlace'), noUses: tr('popup.decoy.noUses'), busy: tr('popup.decoy.busy'), locked: tr('popup.decoy.locked') }[ev.reason];
          if (msg) this.texts.push({ text: msg, x: (p.x + 0.5) * C, y: (p.y + 0.5) * C - 14, t: 0, life: 1.2 });
          break;
        }
        default:
          break;
      }
    }
  }

  // --------------------------------------------------------------
  // 毎フレームの描画
  // --------------------------------------------------------------
  draw(dt) {
    this.time += dt;
    this.frameDt = Math.min(0.1, dt); // タブ復帰などで大きな dt が来ても、見た目の補間が飛ばないように
    const game = this.game;
    if (this.version !== game.gridVersion) this.rebuildLayers();

    const ctx = this.ctx;
    const { W, H, C } = this;
    let sx = 0, sy = 0;
    if (this.shake > 0) {
      this.shake -= dt;
      sx = (Math.random() - 0.5) * 6;
      sy = (Math.random() - 0.5) * 6;
    }
    ctx.setTransform(this.scale, 0, 0, this.scale, sx * this.scale, sy * this.scale);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(-10, -10, W + 20, H + 20);

    // 背景イラスト（ステージ設定の画像があればそれを使う。縦横比を保って枠を埋める。読み込めなければ仮の絵）
    if (imgReady(this.stageBg)) {
      if (this.stageBgFade < 1) {
        this.stageBgFade = Math.min(1, this.stageBgFade + dt / 1.2);
        if (imgReady(this.stageBgPrev)) drawImageFit(ctx, this.stageBgPrev, 0, 0, W, H, 'cover');
        else ctx.drawImage(this.stageArt, 0, 0);
        ctx.globalAlpha = this.stageBgFade;
      }
      drawImageFit(ctx, this.stageBg, 0, 0, W, H, 'cover');
      ctx.globalAlpha = 1;
    } else {
      ctx.drawImage(this.stageArt, 0, 0);
    }

    // 霊障（未浄化部分だけに残す）
    const s = this.sctx;
    s.globalCompositeOperation = 'source-over';
    s.globalAlpha = 1;
    s.clearRect(0, 0, W, H);
    drawTiled(s, this.fogBase, this.time * 4, this.time * 2.5, W, H);
    s.globalAlpha = 0.8;
    drawTiled(s, this.fogWisps, -this.time * 9, this.time * 5, W, H);
    s.globalAlpha = 1;
    s.globalCompositeOperation = 'destination-in';
    s.imageSmoothingEnabled = false;
    s.drawImage(this.mask, 0, 0, W, H);
    s.imageSmoothingEnabled = true;
    ctx.drawImage(this.scratch, 0, 0);

    // 境界線
    ctx.drawImage(this.edge, 0, 0);

    // 浄化の発光
    ctx.globalCompositeOperation = 'lighter';
    for (const f of this.flashes) {
      f.t += dt;
      const k = 1 - f.t / f.life;
      if (k <= 0) continue;
      ctx.globalAlpha = 0.85 * k * k;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(f.canvas, 0, 0, W, H);
      ctx.imageSmoothingEnabled = true;
    }
    this.flashes = this.flashes.filter((f) => f.t < f.life);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    this.drawTrail(ctx);
    this.drawCircleCast(ctx, dt);
    this.drawTalismanField(ctx, dt);
    this.drawDecoys(ctx, dt);
    this.updateDeityFogK(dt);
    this.updateWispFogBlend(dt);
    for (const e of game.enemies) if (e.alive) this.drawEnemy(ctx, e);
    // 神霊戦: 幽世狭霧は敵の上に重ねる（結界線・攻撃の予兆・プレイヤーは霧の上に描いて隠さない）
    if (this.drawDeityFog(ctx)) {
      ctx.globalAlpha = 0.7 * this.fogK;
      this.drawTrail(ctx);
      ctx.globalAlpha = 1;
    }
    // 霧に同化した浮遊霊は目だけが霧の上に浮かぶ（体は drawWisp で薄くしている）
    this.drawWispEyesOverFog(ctx);
    this.drawGoddessAttacks(ctx);
    this.drawSlowMarks(ctx);
    this.drawPlayer(ctx);
    this.drawCurses(ctx);
    this.drawTalismanPaper(ctx);
    this.drawBurns(ctx, dt);
    this.drawCircleFx(ctx, dt);
    this.drawEffects(ctx, dt);

    // 被弾時の赤い明滅
    if (this.hurtFlash > 0) {
      this.hurtFlash -= dt;
      ctx.fillStyle = `rgba(200,20,40,${Math.max(0, this.hurtFlash)})`;
      ctx.fillRect(0, 0, W, H);
    }

    if (this.rescue) this.drawRescue(ctx, dt);
    if (!game.deity && game.awaitingDeity && game.state === 'playing') this.drawNotice(ctx, tr('popup.deityPending'));
    if (this.banner) this.drawBanner(ctx, dt);
  }

  // --------------------------------------------------------------
  // 護符
  // --------------------------------------------------------------
  // --------------------------------------------------------------
  // 円陣
  // --------------------------------------------------------------
  /**
   * 詠唱中の法陣。未確定の範囲は青白い半透明＋破線の外周で示し、
   * 確定済みの浄化領域（霧のない部分・金色の境界）と区別する。
   */
  drawCircleCast(ctx, dt) {
    const c = this.game.circle;
    if (!c) return;
    this.circleOpen += dt;
    const C = this.C;
    const x = c.cx * C, y = c.cy * C, r = c.r * C;
    const appear = Math.min(1, this.circleOpen / 0.4);
    const rot = this.time * 0.8;
    ctx.save();
    ctx.globalAlpha = appear;
    // 未確定の範囲
    const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(127,233,255,0.05)');
    gr.addColorStop(0.8, 'rgba(127,233,255,0.12)');
    gr.addColorStop(1, 'rgba(160,240,255,0.22)');
    ctx.fillStyle = gr;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowColor = 'rgba(127,233,255,0.9)';
    ctx.shadowBlur = 8;
    ctx.strokeStyle = 'rgba(190,245,255,0.9)';
    // 外周（未確定なので破線）と内周
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = -this.time * 20;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, r * 0.78, 0, Math.PI * 2); ctx.stroke();
    // 内側の模様（六芒の線）
    ctx.globalAlpha = appear * 0.7;
    ctx.beginPath();
    for (let k = 0; k < 2; k++) {
      for (let i = 0; i <= 3; i++) {
        const a = -rot * 0.6 + k * Math.PI / 3 + (i * Math.PI * 2) / 3;
        const px = x + Math.cos(a) * r * 0.74, py = y + Math.sin(a) * r * 0.74;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
    // 円周に沿って回る文字
    ctx.globalAlpha = appear;
    const glyphs = '浄祓鎮封結界';
    const n = Math.max(6, Math.min(18, Math.floor((2 * Math.PI * r * 0.89) / 22)));
    ctx.fillStyle = 'rgba(220,250,255,0.95)';
    ctx.font = `bold ${Math.max(8, Math.min(12, r * 0.18))}px "Hiragino Mincho ProN", "Yu Mincho", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < n; i++) {
      const a = rot + (i / n) * Math.PI * 2;
      ctx.save();
      ctx.translate(x + Math.cos(a) * r * 0.89, y + Math.sin(a) * r * 0.89);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillText(glyphs[i % glyphs.length], 0, 0);
      ctx.restore();
    }
    // 最小発動半径に届いていない間は内側に目安の輪
    const minR = this.game.cfg.CIRCLE_MIN_RADIUS * C;
    if (r < minR) {
      ctx.globalAlpha = 0.5;
      ctx.setLineDash([2, 3]);
      ctx.beginPath(); ctx.arc(x, y, minR, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  /** 円陣の成功（発光して模様が消える）・不発・失敗（亀裂と破片）・引きずり出し */
  drawCircleFx(ctx, dt) {
    if (this.circleFx.length === 0) return;
    ctx.save();
    for (const f of this.circleFx) {
      f.t += dt;
      const k = f.t / f.life;
      if (k >= 1) continue;
      if (f.kind === 'success') {
        ctx.globalCompositeOperation = 'lighter';
        const gr = ctx.createRadialGradient(f.x, f.y, f.r * 0.2, f.x, f.y, f.r * (1 + k * 0.1));
        gr.addColorStop(0, `rgba(255,255,240,${0.45 * (1 - k)})`);
        gr.addColorStop(1, `rgba(160,240,255,${0.3 * (1 - k)})`);
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (1 + k * 0.1), 0, Math.PI * 2); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = `rgba(230,252,255,${1 - k})`;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (1 + k * 0.15), 0, Math.PI * 2); ctx.stroke();
      } else if (f.kind === 'fizzle') {
        ctx.strokeStyle = `rgba(190,245,255,${0.7 * (1 - k)})`;
        ctx.setLineDash([2, 4]);
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (1 - k * 0.5), 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      } else if (f.kind === 'fail') {
        const a = 1 - k;
        // 亀裂の入った輪
        ctx.strokeStyle = `rgba(200,120,255,${a})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = `rgba(255,220,255,${a})`;
        for (const cr of f.cracks) {
          ctx.beginPath();
          let px = f.x + Math.cos(cr.a) * f.r, py = f.y + Math.sin(cr.a) * f.r;
          ctx.moveTo(px, py);
          for (let s = 0; s < 3; s++) {
            const rr = f.r * (0.8 - s * 0.22);
            const aa = cr.a + (cr.jag[s] - 0.5) * 0.35;
            px = f.x + Math.cos(aa) * rr; py = f.y + Math.sin(aa) * rr;
            ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
        // 引き裂かれて飛び散る破片（妨害した敵の方へ引かれる）
        ctx.fillStyle = `rgba(190,245,255,${a})`;
        for (const s of f.shards) {
          let sx = f.x + Math.cos(s.a) * (f.r + s.sp * f.t);
          let sy = f.y + Math.sin(s.a) * (f.r + s.sp * f.t);
          if (f.ex !== null) { sx += (f.ex - sx) * k * 0.5; sy += (f.ey - sy) * k * 0.5; }
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(s.rot + f.t * 8);
          ctx.fillRect(-2.5, -1, 5, 2);
          ctx.restore();
        }
        if (f.ex !== null) {
          // 妨害した敵の暗い閃光
          ctx.fillStyle = `rgba(120,20,140,${0.5 * a})`;
          ctx.beginPath(); ctx.arc(f.ex, f.ey, 16 * (1 + k), 0, Math.PI * 2); ctx.fill();
        }
      } else if (f.kind === 'drag') {
        // 引きずり出された軌跡
        ctx.strokeStyle = `rgba(200,120,255,${0.9 * (1 - k)})`;
        ctx.lineWidth = 3 * (1 - k) + 1;
        ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x2, f.y2); ctx.stroke();
      }
    }
    this.circleFx = this.circleFx.filter((f) => f.t < f.life);
    ctx.restore();
  }

  /** 護符の紙片の中心（プレイヤーの右上に浮かぶ） */
  paperPos() {
    const p = this.game.player;
    return { x: (p.x + 0.5) * this.C + 13, y: (p.y + 0.5) * this.C - 20 };
  }

  /** プレイヤーに追従する円形の結界と、残り時間の弧 */
  drawTalismanField(ctx, dt) {
    const g = this.game;
    if (!g.talismanActive) return;
    this.talismanOpen += dt;
    const C = this.C;
    const c = g.talismanCenter;
    const cx = c.x * C, cy = c.y * C;
    const open = Math.min(1, this.talismanOpen / 0.35);
    const ease = 1 - (1 - open) ** 3;
    const R = g.cfg.TALISMAN_RADIUS * C * ease;
    const rem = g.talismanRemaining / g.cfg.TALISMAN_DURATION;
    const fadeOut = Math.min(1, g.talismanRemaining / 0.3);
    ctx.save();
    ctx.globalAlpha = fadeOut;
    // 内側の淡い光
    const gr = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R);
    gr.addColorStop(0, 'rgba(255,236,180,0.04)');
    gr.addColorStop(0.85, 'rgba(255,226,150,0.10)');
    gr.addColorStop(1, 'rgba(255,214,120,0.22)');
    ctx.fillStyle = gr;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    // 境界線（ゆっくり回る破線）
    ctx.strokeStyle = 'rgba(255,230,160,0.85)';
    ctx.lineWidth = 1.4;
    ctx.shadowColor = 'rgba(255,200,100,0.9)';
    ctx.shadowBlur = 8;
    ctx.setLineDash([6, 4]);
    ctx.lineDashOffset = -this.time * 12;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    // 残り時間（外側の弧が減っていく）
    ctx.strokeStyle = 'rgba(255,246,210,0.95)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx, cy, R + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * rem);
    ctx.stroke();
    ctx.restore();
  }

  /** 減速されている敵の印（青白い輪と流れる線） */
  drawSlowMarks(ctx) {
    const g = this.game;
    if (!g.talismanActive) return;
    const C = this.C;
    ctx.save();
    for (const e of g.enemies) {
      if (!e.alive || g.enemySpeedMultiplier(e) >= 1) continue;
      // 見た目の大きさ（ENEMY_DRAW_SCALE）に合わせて、体を囲む輪にする
      const x = e.x * C, y = e.y * C, r = (e.radius || 2) * C * enemyDrawScale(g.cfg, e.type) + 3;
      ctx.strokeStyle = 'rgba(170,220,255,0.85)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.lineDashOffset = this.time * 6;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(200,235,255,0.9)';
      ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(tr('mark.slowed'), x, y - r - 3);
    }
    ctx.restore();
  }

  /** 発動中の護符の紙片。終了前の TALISMAN_BURN_TIME 秒は端（下）から燃えていく */
  drawTalismanPaper(ctx) {
    const g = this.game;
    if (!g.talismanActive) return;
    const { x, y } = this.paperPos();
    const burnT = g.cfg.TALISMAN_BURN_TIME;
    const burn = Math.max(0, Math.min(1, 1 - g.talismanRemaining / burnT)); // 0 = 無傷, 1 = 燃え尽き
    const w = 9, h = 20;
    const top = y - h / 2;
    const left = h * (1 - burn); // 残っている紙の長さ
    const bob = Math.sin(this.time * 3) * 1.2;
    ctx.save();
    ctx.translate(0, bob);
    ctx.shadowColor = 'rgba(255,210,120,0.9)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#f6eed6';
    ctx.fillRect(x - w / 2, top, w, left);
    ctx.shadowBlur = 0;
    // 朱の文様（仮）
    ctx.strokeStyle = 'rgba(190,40,40,0.9)';
    ctx.lineWidth = 1;
    const lines = [0.2, 0.45, 0.7];
    for (const k of lines) {
      if (k * h > left) continue;
      ctx.beginPath();
      ctx.moveTo(x - 2.5, top + k * h); ctx.lineTo(x + 2.5, top + k * h);
      ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(x, top + 2); ctx.lineTo(x, top + Math.min(left, h) - 2); ctx.stroke();
    if (burn > 0) {
      // 燃えている縁
      const by = top + left;
      ctx.globalCompositeOperation = 'lighter';
      const fg = ctx.createRadialGradient(x, by, 0, x, by, 9);
      fg.addColorStop(0, 'rgba(255,170,60,0.95)');
      fg.addColorStop(1, 'rgba(255,90,20,0)');
      ctx.fillStyle = fg;
      ctx.fillRect(x - 10, by - 9, 20, 18);
      ctx.fillStyle = 'rgba(255,200,90,1)';
      ctx.fillRect(x - w / 2, by - 1, w, 1.6);
      if (Math.random() < 0.6) {
        this.particles.push({
          x: x + (Math.random() - 0.5) * w, y: by, vx: (Math.random() - 0.5) * 20, vy: -10 - Math.random() * 20,
          t: 0, life: 0.4 + Math.random() * 0.3, r: 0.6 + Math.random() * 0.8, color: '255,170,70',
        });
      }
    }
    // 残り秒数
    ctx.globalCompositeOperation = 'source-over';
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillText(String(Math.ceil(g.talismanRemaining)), x + 1, top - 3);
    ctx.fillStyle = '#ffe9b8';
    ctx.fillText(String(Math.ceil(g.talismanRemaining)), x, top - 4);
    ctx.restore();
  }

  makeAsh() {
    const ash = [];
    for (let i = 0; i < 26; i++) {
      ash.push({
        dx: 13 + (Math.random() - 0.5) * 10, dy: -20 + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 16, vy: 6 + Math.random() * 18, s: 0.8 + Math.random() * 1.6,
        rot: Math.random() * Math.PI,
      });
    }
    return ash;
  }

  /** 護符が燃え尽きた後: 灰が崩れ落ち、結界が薄れて消える */
  drawBurns(ctx, dt) {
    if (this.burns.length === 0) return;
    const R = this.game.cfg.TALISMAN_RADIUS * this.C;
    ctx.save();
    for (const b of this.burns) {
      b.t += dt;
      const k = b.t / b.life;
      if (k >= 1) continue;
      // 結界の消滅（少し広がりながら薄れる）
      const ra = Math.max(0, 1 - k * 2.2);
      if (ra > 0) {
        ctx.globalAlpha = ra * 0.8;
        ctx.strokeStyle = 'rgba(255,226,160,1)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 6]);
        ctx.beginPath(); ctx.arc(b.x, b.y, R * (1 + k * 0.25), 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      // 灰
      for (const a of b.ash) {
        const t = b.t;
        const ax = b.x + a.dx + a.vx * t;
        const ay = b.y + a.dy + a.vy * t + 14 * t * t;
        ctx.globalAlpha = Math.max(0, 1 - k) * 0.9;
        ctx.fillStyle = k < 0.15 ? 'rgba(255,160,70,1)' : 'rgba(120,112,108,1)';
        ctx.save();
        ctx.translate(ax, ay);
        ctx.rotate(a.rot + t * 3);
        ctx.fillRect(-a.s / 2, -a.s / 2, a.s, a.s * 0.7);
        ctx.restore();
      }
    }
    this.burns = this.burns.filter((b) => b.t < b.life);
    ctx.restore();
  }

  drawBanner(ctx, dt) {
    const b = this.banner;
    b.t += dt;
    if (b.t >= b.life) { this.banner = null; return; }
    const a = Math.min(1, b.t / 0.3, (b.life - b.t) / 0.6);
    const y = this.H * 0.4;
    ctx.save();
    ctx.globalAlpha = a;
    const g = ctx.createLinearGradient(0, 0, this.W, 0);
    g.addColorStop(0, 'rgba(10,4,16,0)');
    g.addColorStop(0.5, 'rgba(10,4,16,0.75)');
    g.addColorStop(1, 'rgba(10,4,16,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y - 44, this.W, 80);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#d8c6ea';
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.fillText(b.top, this.W / 2, y - 16);
    ctx.fillStyle = '#ffe9b8';
    ctx.shadowColor = 'rgba(255,190,90,0.8)';
    ctx.shadowBlur = 10;
    // ステージ名。英語などで盤面の幅に収まらないときだけ字を小さくする（日本語は今までと同じ 30px）
    ctx.font = `bold 30px ${DISPLAY_FONT}`;
    const tw = ctx.measureText(b.title).width, maxW = this.W * 0.92;
    if (tw > maxW) ctx.font = `bold ${Math.max(16, Math.floor(30 * maxW / tw))}px ${DISPLAY_FONT}`;
    ctx.fillText(b.title, this.W / 2, y + 22);
    ctx.restore();
  }

  drawNotice(ctx, text) {
    ctx.save();
    ctx.font = '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const w = ctx.measureText(text).width + 24;
    ctx.fillStyle = 'rgba(10,4,16,0.7)';
    ctx.fillRect(this.W / 2 - w / 2, 14, w, 24);
    ctx.fillStyle = '#ffe2a8';
    ctx.fillText(text, this.W / 2, 31);
    ctx.restore();
  }

  /** 囚われていた場所（背景中央）に光が差し、神使のモチーフが浮かぶ */
  drawRescue(ctx, dt) {
    const r = this.rescue;
    r.t += dt;
    const W = this.W, H = this.H;
    const cx = W / 2, cy = H * 0.62;
    const k = Math.min(1, r.t / 1.2);
    ctx.save();
    // 光の柱
    ctx.globalCompositeOperation = 'lighter';
    const col = ctx.createLinearGradient(0, 0, 0, H);
    col.addColorStop(0, `rgba(255,240,200,${0.05 * k})`);
    col.addColorStop(0.7, `rgba(255,236,190,${0.35 * k})`);
    col.addColorStop(1, `rgba(255,236,190,${0.1 * k})`);
    ctx.fillStyle = col;
    const bw = 40 + 50 * k;
    ctx.fillRect(cx - bw / 2, 0, bw, H);
    const gl = ctx.createRadialGradient(cx, cy, 0, cx, cy, 170 * k + 1);
    gl.addColorStop(0, `rgba(255,248,225,${0.7 * k})`);
    gl.addColorStop(1, 'rgba(255,248,225,0)');
    ctx.fillStyle = gl;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    // 救出後の画像（設定されていれば）
    if (imgReady(r.img)) {
      const a = Math.min(1, Math.max(0, (r.t - 0.4) / 1.0));
      ctx.globalAlpha = a;
      drawImageFit(ctx, r.img, 0, 0, W, H, 'cover'); // 縦横比を保って枠を埋める（はみ出しは切る）
      ctx.globalAlpha = 1;
    } else {
      // 仮表示: 光の輪とモチーフの文字
      const a = Math.min(1, Math.max(0, (r.t - 0.3) / 0.8));
      const rise = (1 - a) * 16;
      const my = H * 0.33;
      ctx.globalAlpha = a;
      ctx.strokeStyle = 'rgba(255,226,160,0.9)';
      ctx.lineWidth = 2;
      ctx.shadowColor = 'rgba(255,200,110,1)';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(cx, my + rise, 46, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#fff6dc';
      ctx.font = `bold ${r.motif.length > 2 ? 22 : 40}px "Hiragino Mincho ProN", "Yu Mincho", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(r.motif, cx, my + rise);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  drawTrail(ctx) {
    const p = this.game.player;
    if (!p.drawing || p.trail.length === 0) return;
    const C = this.C;
    const w = this.game.grid.w;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo((p.startX + 0.5) * C, (p.startY + 0.5) * C);
    for (const i of p.trail) {
      const x = i % w;
      const y = (i - x) / w;
      ctx.lineTo((x + 0.5) * C, (y + 0.5) * C);
    }
    const flicker = 0.75 + 0.25 * Math.sin(this.time * 30);
    ctx.strokeStyle = `rgba(110,220,255,${0.45 * flicker})`;
    ctx.lineWidth = 6;
    ctx.shadowColor = '#5ff';
    ctx.shadowBlur = 14;
    ctx.stroke();
    ctx.strokeStyle = '#effffd';
    ctx.lineWidth = 2;
    ctx.shadowBlur = 6;
    ctx.stroke();
    ctx.restore();
  }

  /** 敵の見た目の半径（マス）= 壁判定の半径 × 見た目の倍率（ENEMY_DRAW_SCALE）。演出の文字・輪の位置合わせ用 */
  visR(e) {
    return (e.radius || 0) * enemyDrawScale(this.game.cfg, e.type);
  }

  /** 敵の種類ごとの仮の描画（大きさは当たり判定の既存値に合わせる） */
  drawEnemy(ctx, e) {
    // 魚妖の群れに食べられている途中のガマガエル・蛭（FISH_AI.PREDATION）: 小刻みに震えながら縮んで薄れる。
    // 虫怪は共食いと同じ feastScale で縮む（drawBug）
    if (e.type !== 'bug' && e.fishBite !== undefined && e.fishBite < 1 && e.fishHunt) {
      const k = Math.max(0, e.fishBite);
      const x = e.x * this.C + Math.sin(this.time * 60) * 0.8, y = e.y * this.C;
      ctx.save();
      ctx.globalAlpha *= 0.35 + 0.65 * k;
      ctx.translate(x, y);
      ctx.scale(0.25 + 0.75 * k, 0.25 + 0.75 * k);
      ctx.translate(-e.x * this.C, -y);
      this.drawEnemyScaled(ctx, e);
      ctx.restore();
      return;
    }
    // 自然発生した虫怪の出現演出（CONFIG.BUG_SPAWN.EFFECT_TIME）: 小さな霊気が渦を巻いて縮み、虫怪が浮かび上がる
    if (e.type === 'bug' && e.spawnTime > 0 && e.spawnDur > 0) {
      this.drawBugSpawning(ctx, e);
      return;
    }
    this.drawEnemyScaled(ctx, e);
  }

  drawBugSpawning(ctx, e) {
    const C = this.C;
    const k = Math.max(0, Math.min(1, 1 - e.spawnTime / e.spawnDur)); // 0 → 1
    const x = e.x * C, y = e.y * C;
    const vr = this.visR(e) * C;
    // 霊気（渦を巻きながら縮んで薄れる小さな光）
    ctx.save();
    const orbR = vr * (0.75 - 0.45 * k);
    const a = 0.85 * (1 - k * 0.8);
    const g = ctx.createRadialGradient(x, y, 0, x, y, orbR * 1.9);
    g.addColorStop(0, `rgba(225,245,255,${a})`);
    g.addColorStop(0.45, `rgba(150,215,255,${a * 0.55})`);
    g.addColorStop(1, 'rgba(120,190,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, orbR * 1.9, 0, Math.PI * 2);
    ctx.fill();
    // 渦の粒（3 つ）
    ctx.fillStyle = `rgba(210,240,255,${0.9 * (1 - k)})`;
    for (let i = 0; i < 3; i++) {
      const ang = this.time * 9 + (i * Math.PI * 2) / 3;
      const rr = vr * (1.3 - 0.9 * k);
      ctx.beginPath();
      ctx.arc(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr, Math.max(0.8, C * 0.28), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    // 虫怪の姿（薄い・小さい → 通常）
    ctx.save();
    ctx.globalAlpha *= k * k;
    const s = 0.6 + 0.4 * k;
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.translate(-x, -y);
    this.drawEnemyScaled(ctx, e);
    ctx.restore();
  }

  drawEnemyScaled(ctx, e) {
    // 見た目の大きさの倍率（ENEMY_DRAW_SCALE。描画だけ）。予告などを描かない敵は、体の中心を基準に丸ごと拡大縮小する。
    // ガマガエル・蛭は予告・判定と同じ大きさの表示があるので、各描画の中で体の部分だけに掛ける
    const s = enemyDrawScale(this.game.cfg, e.type);
    if (s !== 1 && WHOLE_SCALE_TYPES.has(e.type)) {
      const x = e.x * this.C, y = e.y * this.C;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(s, s);
      ctx.translate(-x, -y);
      this.drawEnemyBody(ctx, e);
      ctx.restore();
      return;
    }
    this.drawEnemyBody(ctx, e);
  }

  drawEnemyBody(ctx, e) {
    if (e.type === 'fish') this.drawFish(ctx, e);
    else if (e.type === 'bug') this.drawBug(ctx, e);
    else if (e.type === 'shiki') this.drawShiki(ctx, e);
    else if (e.type === 'cat') this.drawCat(ctx, e);
    else if (e.type === 'toad') this.drawToad(ctx, e);
    else if (e.type === 'leech') this.drawLeech(ctx, e);
    else if (e.type === 'ochimusha') this.drawOchimusha(ctx, e);
    else if (e.type === 'onmyoji') this.drawOnmyoji(ctx, e);
    else if (e.type === 'goddess') this.drawGoddess(ctx, e);
    else this.drawWisp(ctx, e);
  }

  // --------------------------------------------------------------
  // 神霊（女神）
  // --------------------------------------------------------------
  /**
   * 神霊（2026-11-22 試作: 怒れる女神の腰から上。charArt.drawAngryGoddess）。
   * 霧化（mistOut / mist / mistIn）は薄い霧の渦、登場は光が集まって濃くなる、攻撃の詠唱（cast）は光輪が強く光る。
   */
  drawGoddess(ctx, e) {
    const C = this.C;
    const ai = e.ai;
    const st = e.state;
    const t = this.time;
    const x = e.x * C;
    // 見た目の倍率（ENEMY_DRAW_SCALE.goddess）。光の核・霊障のオーラ・光輪・霧・登場の光の輪・文字に掛ける。
    // 領域保全の神域の輪（実際の半径。連続発動で広がる）と、落雷・落とし穴（drawGoddessAttacks）は判定と同じ大きさのまま
    const ds = enemyDrawScale(this.game.cfg, 'goddess');
    const y = e.y * C + (st === 'idle' || st === 'walk' ? Math.sin(e.phase * 1.6) * 1.0 * ds : 0);
    const R = e.radius * C * ds;
    let solid = 1; // 実体の濃さ（霧化で薄れ、実体化で濃くなる）
    if (st === 'appear') solid = Math.min(1, e.stateTime / ai.APPEAR_TIME);
    else if (st === 'mistOut') solid = Math.max(0, 1 - e.stateTime / ai.MIST_OUT);
    else if (st === 'mist') solid = 0;
    else if (st === 'mistIn') solid = Math.min(1, e.stateTime / ai.MIST_IN);
    ctx.save();
    // 霧の渦（霧化の前後と移動中）
    if (solid < 1) {
      for (let i = 0; i < 8; i++) {
        const a = t * 2.2 + i * 0.8;
        const rr = R * (0.5 + 0.08 * i);
        ctx.fillStyle = `rgba(200,180,230,${0.2 * (1 - solid) + 0.05})`;
        ctx.beginPath(); ctx.arc(x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.7, R * 0.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (st === 'appear') {
      // 登場: 光が集まる
      const k = Math.min(1, e.stateTime / ai.APPEAR_TIME);
      ctx.strokeStyle = `rgba(230,200,255,${0.8 * (1 - k)})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, R * (4 - 3 * k), 0, Math.PI * 2); ctx.stroke();
    }
    if (e.preserveTimer > 0) {
      // 領域保全の間: 足元に円形の神域が浮かぶ
      const k = 1 - e.preserveTimer / ai.PRESERVE_TIME;
      ctx.strokeStyle = `rgba(210,150,255,${0.9 * (1 - k)})`;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.lineDashOffset = -t * 20;
      // 半径は実際に戻した円と同じ（連続発動で広がる。e.preserveR は deityBattle.preserve が設定）
      ctx.beginPath(); ctx.arc(x, y, (e.preserveR || ai.PRESERVE_RADIUS) * C * (0.4 + 0.6 * k), 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (solid > 0) {
      ctx.globalAlpha = solid;
      // 怒れる女神（2026-11-22 試作。charArt.js）: 逆立つ黒髪・紫に光る目・白い神衣・紫の霊気・背後の光の輪。
      // 本体（GODDESS_DRAW.BODY）とオーラ（GODDESS_DRAW.AURA）の大きさは別々に変えられる。攻撃の詠唱中は光の輪と目が強く光る
      const gdraw = this.game.cfg.GODDESS_DRAW || {};
      drawAngryGoddess(ctx, x, y, {
        R: R * (gdraw.BODY ?? 1),
        auraR: R * (gdraw.AURA ?? 1),
        t,
        casting: st === 'cast',
      });
    }
    ctx.restore();
  }

  /** 幽世狭霧の濃さ（fogK: 展開・解除でなめらかに 0 ↔ 1）を進める。敵を描く前に呼ぶ（浮遊霊の同化もこの値に合わせる） */
  updateDeityFogK(dt) {
    const g = this.game.deity && this.game.deity.goddess;
    const fog = g && g.alive && this.game.state === 'playing' ? g.fog : null;
    let want = 0;
    if (fog) want = Math.max(0, Math.min(1, fog.t / 1.0, (fog.life - fog.t) / 1.2));
    this.fogK = this.fogK ?? 0;
    this.fogK += (want - this.fogK) * Math.min(1, dt * 6);
    if (this.fogK < 0.01) this.fogK = 0;
  }

  /** 神霊の幽世狭霧（画面全体の霧。プレイヤーの周りは薄くする）。描いたら true。濃さは updateDeityFogK で進めた fogK */
  drawDeityFog(ctx) {
    const g = this.game.deity && this.game.deity.goddess;
    if (!g || !(this.fogK > 0)) return false;
    const { W, H, C } = this;
    if (!this.deityFog) {
      this.deityFog = createFogTexture(W, H, 37, {
        base: null,
        blobs: [
          { count: 80, rMin: 40, rMax: 120, color: 'rgba(175,165,195,0.42)' },
          { count: 60, rMin: 20, rMax: 60, color: 'rgba(125,115,155,0.45)' },
        ],
      });
      this.fogCanvas = makeCanvas(W, H);
    }
    const f = this.fogCanvas.getContext('2d');
    f.globalCompositeOperation = 'source-over';
    f.globalAlpha = 1;
    f.clearRect(0, 0, W, H);
    drawTiled(f, this.deityFog, this.time * 6, -this.time * 3, W, H);
    f.globalAlpha = 0.7;
    drawTiled(f, this.deityFog, -this.time * 10 + W / 3, this.time * 4 + H / 2, W, H);
    // プレイヤーの周りは霧を薄くする（自分の位置と足元の線は見える）
    const p = this.game.player;
    const px = (p.x + 0.5) * C, py = (p.y + 0.5) * C;
    const r = g.ai.FOG_CLEAR_RADIUS * C;
    f.globalAlpha = 1;
    f.globalCompositeOperation = 'destination-out';
    const gr = f.createRadialGradient(px, py, r * 0.35, px, py, r);
    gr.addColorStop(0, 'rgba(0,0,0,1)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    f.fillStyle = gr;
    f.fillRect(px - r, py - r, r * 2, r * 2);
    f.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.globalAlpha = g.ai.FOG_ALPHA * this.fogK;
    ctx.drawImage(this.fogCanvas, 0, 0);
    ctx.restore();
    return true;
  }

  /** 落雷の範囲のうち、未浄化のマス（＝当たる場所）だけを塗る */
  fillThunderDanger(ctx, a, color) {
    const grid = this.game.grid;
    const C = this.C;
    const { w, h, cells } = grid;
    const r2 = a.r * a.r;
    const x0 = Math.max(0, Math.floor(a.x - a.r)), x1 = Math.min(w - 1, Math.ceil(a.x + a.r));
    const y0 = Math.max(0, Math.floor(a.y - a.r)), y1 = Math.min(h - 1, Math.ceil(a.y + a.r));
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let cy = y0; cy <= y1; cy++) {
      const dy = cy + 0.5 - a.y;
      for (let cx = x0; cx <= x1; cx++) {
        if (cells[cy * w + cx] === CLAIMED) continue;
        const dx = cx + 0.5 - a.x;
        if (dx * dx + dy * dy > r2) continue;
        ctx.rect(cx * C, cy * C, C, C);
      }
    }
    ctx.fill();
  }

  /** 落雷・落とし穴の予兆と発動（霧の上に描く。落とし穴の警告は霧の中でもはっきり見える太い赤の縁） */
  drawGoddessAttacks(ctx) {
    const g = this.game.deity && this.game.deity.goddess;
    const a = g && g.alive ? g.attack : null;
    if (!a) return;
    const C = this.C;
    const ai = g.ai;
    const t = this.time;
    const x = a.x * C, y = a.y * C, r = a.r * C;
    ctx.save();
    if (a.kind === 'thunder') {
      if (a.phase === 'warn') {
        const k = Math.min(1, a.t / ai.THUNDER_WARN);
        const blink = 0.5 + 0.5 * Math.abs(Math.sin(t * (a.locked ? 18 : 8)));
        // 範囲の中でも、当たるのは未浄化領域だけ（安全地帯には当たらない）。
        // 未浄化のマスだけを黄色く塗り、安全地帯は薄い色のままにして「どこに逃げればよいか」を見せる
        ctx.fillStyle = `rgba(255,255,220,${0.05 + 0.05 * k})`;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        this.fillThunderDanger(ctx, a, `rgba(255,220,80,${0.16 + 0.26 * k + (a.locked ? 0.12 * blink : 0)})`);
        // 太い外周（固定後は実線で速く明滅）
        ctx.strokeStyle = a.locked ? `rgba(255,255,200,${0.75 + 0.25 * blink})` : `rgba(255,225,100,${0.55 + 0.35 * blink})`;
        ctx.lineWidth = a.locked ? 3.5 : 2.4;
        if (!a.locked) ctx.setLineDash([8, 5]);
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        // 落ちるまでの残り時間（外周から中心へ縮む輪）
        ctx.strokeStyle = 'rgba(255,250,200,0.9)';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(x, y, Math.max(1, r * (1 - k)), 0, Math.PI * 2); ctx.stroke();
        // 雷の印（範囲に合わせて大きめ）
        const s = 2.2;
        ctx.fillStyle = `rgba(255,245,170,${0.6 + 0.4 * blink})`;
        ctx.beginPath();
        ctx.moveTo(x + 1.5 * s, y - 7 * s); ctx.lineTo(x - 3 * s, y + 1 * s); ctx.lineTo(x, y + 1 * s); ctx.lineTo(x - 1.5 * s, y + 7 * s);
        ctx.lineTo(x + 3 * s, y - 1 * s); ctx.lineTo(x, y - 1 * s); ctx.closePath(); ctx.fill();
      } else if (a.phase === 'strike') {
        // 天から落ちる稲妻（形は位置から決める）
        const rnd = mulberry32(Math.floor(a.x * 131 + a.y * 17));
        ctx.strokeStyle = 'rgba(255,255,235,0.95)';
        ctx.lineWidth = 3;
        ctx.shadowColor = 'rgb(255,240,160)';
        ctx.shadowBlur = 16;
        ctx.beginPath();
        let bx = x + (rnd() - 0.5) * 40, by = -10;
        ctx.moveTo(bx, by);
        const n = 9;
        for (let i = 1; i <= n; i++) {
          const k = i / n;
          bx = x + (rnd() - 0.5) * 26 * (1 - k) + (bx - x) * (1 - k) * 0.3;
          by = -10 + (y + 10) * k;
          ctx.lineTo(i === n ? x : bx, by);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255,250,215,0.2)';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        this.fillThunderDanger(ctx, a, 'rgba(255,250,215,0.6)');
      } else {
        const k = Math.max(0, 1 - a.t / ai.THUNDER_END);
        ctx.fillStyle = `rgba(255,230,150,${0.25 * k})`;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = `rgba(255,240,180,${0.6 * k})`;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, r * (1 + 0.4 * (1 - k)), 0, Math.PI * 2); ctx.stroke();
      }
    } else if (a.phase === 'warn') {
      // 落とし穴の予兆: 黒い影が濃くなり、亀裂が広がる。赤い縁は太く明滅（霧の中でも見える）
      const k = Math.min(1, a.t / ai.PIT_WARN);
      const blink = 0.5 + 0.5 * Math.abs(Math.sin(t * 14));
      ctx.fillStyle = `rgba(0,0,0,${0.25 + 0.45 * k})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(255,60,60,${0.65 + 0.35 * blink})`;
      ctx.lineWidth = 2.4;
      ctx.shadowColor = 'rgb(255,40,40)';
      ctx.shadowBlur = 8;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = `rgba(255,130,130,${0.7 * blink})`;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.arc(x, y, r + 4, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(255,90,90,${0.5 + 0.4 * k})`;
      ctx.lineWidth = 1;
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + 0.4;
        const len = r * (0.3 + 0.9 * k);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang + 0.25) * len * 0.5, y + Math.sin(ang + 0.25) * len * 0.5);
        ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        ctx.stroke();
      }
    } else {
      // 開いた穴（閉じるときは縮む）
      const k = a.phase === 'open' ? 1 : Math.max(0, 1 - a.t / ai.PIT_END);
      const rr = r * k;
      if (rr > 0.5) {
        const gr = ctx.createRadialGradient(x, y, 0, x, y, rr);
        gr.addColorStop(0, 'rgba(0,0,0,1)');
        gr.addColorStop(0.75, 'rgba(10,0,5,0.95)');
        gr.addColorStop(1, 'rgba(60,0,15,0.9)');
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(220,50,70,0.9)';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * 陰陽師の怨霊（仮）: 烏帽子と白い狩衣の人型。待機・移動・召喚の詠唱・召喚円陣・呪詛の詠唱を描き分ける。
   * 召喚円陣はプレイヤーの円陣（浄化）とは別の、赤紫の五芒星の陣。
   */
  drawOnmyoji(ctx, e) {
    const C = this.C;
    const ai = e.ai;
    const st = e.state;
    const t = this.time;
    const x = e.x * C;
    // 見た目の倍率（ENEMY_DRAW_SCALE.onmyoji）。体・発光・周りを回る呪符・呪詛の詠唱の扇と波紋（体の外に見える大きさ）に掛ける。
    // 召喚円陣（出現位置）と呪詛弾（drawCurses。判定の大きさ）は変えない
    const ds = enemyDrawScale(this.game.cfg, 'onmyoji');
    const y = e.y * C + (st === 'idle' || st === 'search' ? Math.sin(e.phase * 2) * 1.2 * ds : 0);
    const R = e.radius * C * ds;
    ctx.save();

    // --- 召喚円陣（地面） ---
    if ((st === 'summonPrep' || st === 'summon') && e.plan) {
      const k = st === 'summonPrep' ? Math.min(1, e.stateTime / ai.SUMMON_CHANT) : 1;
      const fade = st === 'summon' ? Math.max(0, e.timer / ai.SUMMON_CAST) : 1;
      if (e.plan.cat === 'shikigami') {
        this.drawSummonCircle(ctx, e.plan.circle.x * C, e.plan.circle.y * C, 3.2 * C * (0.3 + 0.7 * k), k, fade, t);
      } else {
        this.drawSummonCircle(ctx, x, y, (ai.SUMMON_DIST_MAX + 1) * C * (0.3 + 0.7 * k), k, fade * 0.7, t);
        for (const p of e.plan.points) this.drawSummonCircle(ctx, p.x * C, p.y * C, 1.8 * C * k, k, fade, -t);
      }
    }
    // --- 呪詛の詠唱: 撃つ方向の予告（おおよその扇） ---
    if (st === 'curseWindup') {
      const p = this.game.player;
      const a = Math.atan2(p.y + 0.5 - e.y, p.x + 0.5 - e.x);
      const sp = (ai.BULLET_SPREAD * Math.PI) / 180;
      const k = Math.min(1, e.stateTime / ai.CURSE_WINDUP);
      ctx.fillStyle = `rgba(150,60,200,${0.08 + 0.12 * k})`;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, R * (2 + 4 * k), a - sp / 2, a + sp / 2); ctx.closePath(); ctx.fill();
      for (let i = 0; i < 2; i++) {
        const kk = (e.stateTime * 2.2 + i / 2) % 1;
        ctx.strokeStyle = `rgba(190,110,255,${0.7 * (1 - kk)})`;
        ctx.lineWidth = 2 * (1 - kk) + 0.5;
        ctx.beginPath(); ctx.arc(x, y, R * (1 + kk * 2), 0, Math.PI * 2); ctx.stroke();
      }
    }

    this.enemyGlow(ctx, x, y, R, st === 'curseWindup' || st === 'curseFire' ? '170,70,230' : '150,120,230', e, 0.4);

    ctx.translate(x, y);
    const lean = (st === 'move' && (e.vx || e.vy)) ? Math.cos(e.facing) * 0.12 : 0;
    ctx.rotate(lean);
    const raise = st === 'summonPrep' || st === 'summon' ? 1 : 0;           // 詠唱: 袖を上げる
    const roar = st === 'curseWindup' || st === 'curseFire' ? 1 : 0;        // 呪詛の詠唱: 胸を反らす（変数名は従来のまま）
    // 袴（紫）
    ctx.fillStyle = 'rgba(70,40,95,0.96)';
    ctx.beginPath();
    ctx.moveTo(-R * 0.45, R * 0.15); ctx.lineTo(R * 0.45, R * 0.15);
    ctx.lineTo(R * 0.6, R * 0.95); ctx.lineTo(-R * 0.6, R * 0.95); ctx.closePath(); ctx.fill();
    // 狩衣（白）と袖
    ctx.fillStyle = e.lured ? 'rgba(235,220,255,0.97)' : 'rgba(236,232,244,0.96)';
    ctx.strokeStyle = 'rgba(150,120,220,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(0, 0, R * 0.48, R * 0.5, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    const flutter = Math.sin(e.phase * (st === 'move' ? 9 : 3)) * 0.08;
    for (const s of [-1, 1]) {
      ctx.save();
      ctx.rotate(s * (0.5 + flutter - raise * 1.25 - roar * 0.5));
      ctx.beginPath(); ctx.ellipse(s * R * 0.62, R * 0.1, R * 0.26, R * 0.48, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    // 顔と烏帽子
    const headY = -R * (0.55 + roar * 0.08);
    ctx.fillStyle = 'rgba(225,225,235,0.97)';
    ctx.beginPath(); ctx.arc(0, headY, R * 0.24, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#121014';
    ctx.beginPath();
    ctx.moveTo(-R * 0.2, headY - R * 0.12); ctx.lineTo(R * 0.2, headY - R * 0.12);
    ctx.lineTo(R * 0.1, headY - R * 0.7); ctx.lineTo(-R * 0.18, headY - R * 0.62); ctx.closePath(); ctx.fill();
    // 目と口
    ctx.fillStyle = roar ? '#d070ff' : '#4a2a6a';
    ctx.shadowColor = '#b060ff';
    ctx.shadowBlur = roar ? 6 : 0;
    for (const s of [-1, 1]) ctx.fillRect(s * R * 0.1 - ds, headY - 0.5 * ds, 2 * ds, 1.2 * ds);
    if (roar) {
      ctx.fillStyle = '#2a0838';
      ctx.beginPath(); ctx.ellipse(0, headY + R * 0.12, R * 0.07, R * 0.06 + R * 0.04 * Math.abs(Math.sin(t * 20)), 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.shadowBlur = 0;
    // 詠唱中: 周りを回る呪符
    if (raise) {
      for (let i = 0; i < 4; i++) {
        const a = t * 2.5 + (i * Math.PI) / 2;
        ctx.save();
        ctx.translate(Math.cos(a) * R * 1.05, Math.sin(a) * R * 0.75 - R * 0.2);
        ctx.rotate(a);
        ctx.scale(ds, ds); // 呪符の紙の大きさも体に合わせる（飾り。攻撃の判定ではない）
        ctx.fillStyle = 'rgba(250,240,210,0.95)';
        ctx.fillRect(-1.5, -3, 3, 6);
        ctx.fillStyle = 'rgba(200,40,60,0.9)';
        ctx.fillRect(-0.6, -2, 1.2, 4);
        ctx.restore();
      }
    }
    ctx.restore();
    // 進路を妨害されている（脅威）: 「!」
    if (e.threatened && !e.acting) {
      ctx.fillStyle = '#ffd36a';
      ctx.font = `bold ${Math.round(R * 0.9)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('!', x + R * 0.8, y - R * 1.1);
    }
  }

  /** 召喚円陣（赤紫の二重円と五芒星）。k は現れ具合 0〜1、fade は消え具合 */
  drawSummonCircle(ctx, x, y, r, k, fade, t) {
    if (r <= 0.5 || fade <= 0) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = fade;
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, `rgba(200,60,140,${0.25 * k})`);
    g.addColorStop(1, 'rgba(200,60,140,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = `rgba(255,110,190,${0.5 + 0.4 * k})`;
    ctx.shadowColor = 'rgba(255,90,170,0.9)';
    ctx.shadowBlur = 6;
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2); ctx.stroke();
    ctx.rotate(t * 0.8);
    ctx.beginPath();
    for (let i = 0; i <= 5; i++) {
      const a = -Math.PI / 2 + (i * 4 * Math.PI) / 5;
      const px = Math.cos(a) * r * 0.8, py = Math.sin(a) * r * 0.8;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** 呪詛弾（浄化済み領域も通る）と、呪詛を受けているプレイヤーの印 */
  drawCurses(ctx) {
    const C = this.C;
    const game = this.game;
    ctx.save();
    for (const e of game.enemies) {
      if (!e.alive || !e.bullets || !e.bullets.length) continue;
      const br = e.ai.BULLET_RADIUS * C;
      for (const b of e.bullets) {
        const bx = b.x * C, by = b.y * C;
        // 尾
        ctx.strokeStyle = 'rgba(150,60,210,0.45)';
        ctx.lineWidth = br * 1.4;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx - b.vx * 0.12 * C, by - b.vy * 0.12 * C); ctx.stroke();
        const g = ctx.createRadialGradient(bx, by, 0, bx, by, br * 2.2);
        g.addColorStop(0, 'rgba(255,220,255,1)');
        g.addColorStop(0.35, 'rgba(170,70,230,0.95)');
        g.addColorStop(1, 'rgba(90,20,140,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(bx, by, br * 2.2, 0, Math.PI * 2); ctx.fill();
        // 明るい浄化済みの背景でも見えるように、暗い縁取りの芯（当たり判定の大きさ）
        ctx.fillStyle = 'rgba(120,30,180,0.95)';
        ctx.strokeStyle = 'rgba(30,0,50,0.9)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    const p = game.player;
    const kind = game.activeCurse;
    if (kind) {
      const px = (p.x + 0.5) * C, py = (p.y + 0.5) * C;
      const k = Math.min(1, p.curseTime);
      const col = CURSE_COLORS[kind] || '180,80,240';
      ctx.strokeStyle = `rgba(${col},${0.75 * k})`;
      ctx.lineWidth = 1.2;
      // 操作混乱は逆回り
      const dirSign = kind.startsWith('flip') ? -1 : 1;
      for (let i = 0; i < 3; i++) {
        const a = dirSign * this.time * 4 + (i * Math.PI * 2) / 3;
        ctx.beginPath(); ctx.arc(px, py, C * 1.6, a, a + 1.2); ctx.stroke();
      }
      // 頭上の記号（⇅ 上下反転 / ⇄ 左右反転 / ✣ 全方向反転 / 封 / 鈍）
      const mark = CURSE_MARKS[kind];
      if (mark) {
        const fy = py - C * 3.2 + Math.sin(this.time * 6) * 1.2;
        ctx.font = `bold ${Math.round(C * 2.4)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.strokeStyle = `rgba(20,0,30,${0.85 * k})`;
        ctx.strokeText(mark, px, fy);
        ctx.fillStyle = `rgba(${col},${k})`;
        ctx.fillText(mark, px, fy);
      }
    }
    ctx.restore();
  }

  /**
   * 落ち武者の怨霊（仮）: 鎧兜の大柄な武者。刀は肩に担ぎ、攻撃の向き・刃の位置が見えるように描く。
   * 攻撃の当たり判定と同じ長さ・太さで刃を描く（振り下ろし・薙ぎ払い）。
   */
  drawOchimusha(ctx, e) {
    const C = this.C;
    const ai = e.ai;
    const st = e.state;
    const x = e.x * C;
    // 歩くときは一歩ごとに沈み込む（どすどす）
    const walking = (st === 'chase' || st === 'squeeze') && (e.vx || e.vy);
    // 見た目の倍率（ENEMY_DRAW_SCALE.ochimusha）。体・発光・残像・担いだ刀・沈み込みに掛ける。
    // 振り下ろし・薙ぎ払いの予告と刃、突進の帯（体の判定の幅）は判定と同じ大きさのまま（R0）
    const ds = enemyDrawScale(this.game.cfg, 'ochimusha');
    const bob = walking ? -Math.abs(Math.sin(Math.PI * e.stepT / ai.STEP_TIME)) * 1.6 * ds : 0;
    const y = e.y * C + bob;
    const R0 = e.radius * C;
    const R = R0 * ds;
    const face = e.facing ?? -Math.PI / 2;
    const blink = 0.45 + 0.4 * Math.abs(Math.sin(this.time * 14));
    ctx.save();

    // --- 予告（地面に描く） ---
    if (st === 'slashWindup') {
      // 振り下ろしの範囲（刃が通る扇形）
      ctx.fillStyle = `rgba(255,60,60,${0.12 + 0.18 * blink})`;
      ctx.strokeStyle = `rgba(255,90,90,${blink})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, ai.SWORD_LENGTH * C, e.aim - ai.SLASH_ARC / 2, e.aim + ai.SLASH_ARC / 2);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
    }
    const cutR = e.comboCutActive ? e.comboCutActive() : 0;
    if (cutR > 0) {
      // 連携の薙ぎ払いの間: この円の中に入った結界線は断ち切られる（紫の点線の円）
      ctx.strokeStyle = `rgba(200,120,255,${0.45 + 0.35 * blink})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.arc(x, y, cutR * C, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (st === 'sweepCharge') {
      // 薙ぎ払いの範囲（円）と溜めの進み具合（連携の溜めは SWEEP_COMBO_CHARGE の長さ）
      const k = 1 - e.timer / ((e.sweepCombo && ai.SWEEP_COMBO_CHARGE > 0) ? ai.SWEEP_COMBO_CHARGE : ai.SWEEP_CHARGE);
      const rr = ai.SWEEP_RADIUS * C;
      ctx.fillStyle = `rgba(255,40,40,${0.08 + 0.14 * k})`;
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(255,80,80,${0.5 + 0.4 * blink})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(255,220,120,0.9)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(x, y, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k); ctx.stroke();
    }
    if (st === 'chargeWindup') {
      // 突進の向きと届く距離の予告（体の幅の帯）。向きが固定されたら濃くなる
      const k = Math.min(1, 1 - e.timer / ai.CHARGE_WINDUP);
      const locked = e.timer <= ai.CHARGE_AIM_LOCK;
      const len = (ai.CHARGE_MAX_DIST + e.radius) * C;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(e.aim);
      ctx.fillStyle = `rgba(150,10,30,${(locked ? 0.3 : 0.12) + 0.12 * k})`;
      ctx.fillRect(0, -R0, len, R0 * 2);
      ctx.strokeStyle = `rgba(255,70,80,${locked ? 0.95 : 0.4 + 0.3 * blink})`;
      ctx.lineWidth = locked ? 1.6 : 1;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(0, -R0, len, R0 * 2);
      ctx.setLineDash([]);
      // 矢じり
      ctx.fillStyle = `rgba(255,90,90,${locked ? 0.9 : 0.5})`;
      ctx.beginPath(); ctx.moveTo(len, 0); ctx.lineTo(len - R0 * 0.9, -R0 * 0.7); ctx.lineTo(len - R0 * 0.9, R0 * 0.7); ctx.closePath(); ctx.fill();
      ctx.restore();
      // 赤黒い霊気が渦を巻いて集まる
      for (let i = 0; i < 6; i++) {
        const a = this.time * 5 + (i * Math.PI) / 3;
        const rr = R * (1.9 - 0.8 * k);
        ctx.fillStyle = `rgba(120,10,30,${0.35 + 0.4 * k})`;
        ctx.beginPath(); ctx.arc(x + Math.cos(a) * rr, y + Math.sin(a) * rr, 1.6 + 1.6 * k, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (st === 'charge') {
      // 残像（来た方向に薄く並ぶ）と霊気の尾
      const dx = Math.cos(face), dy = Math.sin(face);
      const tail = ctx.createLinearGradient(x, y, x - dx * R * 5, y - dy * R * 5);
      tail.addColorStop(0, 'rgba(160,15,35,0.55)');
      tail.addColorStop(1, 'rgba(160,15,35,0)');
      ctx.strokeStyle = tail;
      ctx.lineWidth = R * 1.6;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - dx * R * 5, y - dy * R * 5); ctx.stroke();
      ctx.lineCap = 'butt';
      for (let i = 1; i <= 4; i++) {
        ctx.fillStyle = `rgba(70,20,30,${0.42 - i * 0.09})`;
        ctx.beginPath(); ctx.ellipse(x - dx * R * 0.9 * i, y - dy * R * 0.9 * i, R * 0.8, R * 0.7, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (st === 'roar') {
      // 雄たけびの衝撃波（広がる波紋）
      for (let i = 0; i < 3; i++) {
        const k = ((e.stateTime * 1.6 + i / 3) % 1);
        ctx.strokeStyle = `rgba(255,150,110,${0.7 * (1 - k)})`;
        ctx.lineWidth = 2.5 * (1 - k) + 0.5;
        ctx.beginPath(); ctx.arc(x, y, R * (1 + k * 2.6), 0, Math.PI * 2); ctx.stroke();
      }
    }

    // --- 鬼火のような光 ---
    const chargeGlow = st === 'chargeWindup' || st === 'charge';
    this.enemyGlow(ctx, x, y, R, st === 'squeeze' ? '140,150,255' : chargeGlow ? '170,10,40' : '255,70,40', e, chargeGlow ? 0.6 : 0.42);

    // --- 刀（体の後ろに来る構えは先に描く） ---
    const sword = this.ochiSwordPose(e);
    if (sword.behind) this.drawOchiSword(ctx, e, x, y, sword);

    // --- 体（鎧） ---
    const chest = st === 'roar' ? 1.12 : 1; // 雄たけび: 胸を張る
    const alpha = st === 'squeeze' ? 0.7 : 0.97;
    ctx.translate(x, y);
    // 足（踏みしめる）
    ctx.fillStyle = `rgba(40,30,30,${alpha})`;
    const stepK = walking ? Math.sin(Math.PI * 2 * e.stepT / ai.STEP_TIME) : 0;
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(s * R * 0.35, R * 0.7 + s * stepK * R * 0.08, R * 0.2, R * 0.14, 0, 0, Math.PI * 2); ctx.fill();
    }
    // 胴と草摺り
    ctx.fillStyle = `rgba(52,44,48,${alpha})`;
    ctx.strokeStyle = 'rgba(200,60,50,0.9)'; // 赤い縅（おどし）
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(0, R * 0.15, R * 0.78 * chest, R * 0.62 * chest, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    for (let k = 0; k < 3; k++) {
      const yy = R * (0.05 + k * 0.2);
      ctx.beginPath(); ctx.moveTo(-R * 0.6 * chest, yy); ctx.lineTo(R * 0.6 * chest, yy); ctx.stroke();
    }
    // 大袖（肩当て）
    ctx.fillStyle = `rgba(70,58,60,${alpha})`;
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(s * R * 0.72 * chest, -R * 0.05, R * 0.24, R * 0.34, s * 0.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    // 兜（頭）と鍬形（前立て）
    const headY = st === 'roar' ? -R * 0.5 : -R * 0.42;
    ctx.fillStyle = `rgba(30,26,30,${alpha})`;
    ctx.strokeStyle = 'rgba(220,190,110,0.9)';
    ctx.beginPath(); ctx.arc(0, headY, R * 0.34, Math.PI, 0); ctx.lineTo(R * 0.42, headY + R * 0.08); ctx.lineTo(-R * 0.42, headY + R * 0.08); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(235,200,100,0.95)';
    ctx.lineWidth = 1.4;
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(s * R * 0.08, headY - R * 0.25); ctx.quadraticCurveTo(s * R * 0.45, headY - R * 0.45, s * R * 0.38, headY - R * 0.8); ctx.stroke();
    }
    // 顔（面頬の奥の光る目。体の向きへ少し寄る）
    const ex = Math.cos(face) * R * 0.08, ey = Math.sin(face) * R * 0.05;
    ctx.fillStyle = st === 'squeeze' ? '#a8b0ff' : '#ff4a30';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 6;
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(s * R * 0.13 + ex, headY + R * 0.14 + ey, R * 0.07, R * 0.045, 0, 0, Math.PI * 2); ctx.fill();
    }
    if (st === 'roar') {
      // 開いた口
      ctx.fillStyle = '#ffb090';
      ctx.beginPath(); ctx.ellipse(0, headY + R * 0.3, R * 0.1, R * 0.07, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.translate(-x, -y);

    if (!sword.behind) this.drawOchiSword(ctx, e, x, y, sword);

    // 状態の文字（硬直・通路）
    if (st === 'slashRecover' || st === 'sweepRecover' || st === 'chargeRecover') {
      ctx.fillStyle = 'rgba(230,220,200,0.75)';
      ctx.font = `${Math.round(R * 0.55)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('…', x, y - R * 1.15);
    }
    ctx.restore();
  }

  /** 状態ごとの刀の向きと長さ（描画用） */
  ochiSwordPose(e) {
    const ai = e.ai;
    const face = e.facing ?? -Math.PI / 2;
    // 攻撃していない間の刀の長さは体の見た目に合わせる（ENEMY_DRAW_SCALE.ochimusha）。攻撃中は判定の長さ（SWORD_LENGTH）
    const body = e.radius * enemyDrawScale(this.game.cfg, 'ochimusha');
    const shoulder = { a: face + Math.PI * 0.78, len: body * 1.9, behind: true, kind: 'shoulder' }; // 右肩に担ぐ
    switch (e.state) {
      case 'slashWindup': {
        // 振り上げる（肩から、振り下ろし始めの角度へ）
        const k = Math.min(1, 1 - e.timer / ai.SLASH_WINDUP);
        const a0 = shoulder.a, a1 = e.aim - ai.SLASH_ARC / 2 - 0.5;
        return { a: a0 + angleDiffR(a1, a0) * k, len: shoulder.len + (ai.SWORD_LENGTH * 0.75 - shoulder.len) * k, behind: k < 0.5, kind: 'raise' };
      }
      case 'slash':
        return { a: e.blade.a, len: ai.SWORD_LENGTH, behind: false, kind: 'slash' };
      case 'slashRecover': {
        // 振り下ろした位置から、肩へ戻す
        const k = Math.min(1, 1 - e.timer / ai.SLASH_RECOVER);
        const a0 = e.aim + ai.SLASH_ARC / 2;
        const kk = Math.max(0, (k - 0.4) / 0.6);
        return { a: a0 + angleDiffR(shoulder.a, a0) * kk, len: ai.SWORD_LENGTH + (shoulder.len - ai.SWORD_LENGTH) * kk, behind: kk > 0.5, kind: 'recover' };
      }
      case 'sweepCharge':
        // 刀を横に構えて溜める
        return { a: face + Math.PI * 0.5, len: ai.SWORD_LENGTH * 0.9, behind: false, kind: 'charge' };
      case 'sweep':
        return { a: e.blade.a, len: ai.SWORD_LENGTH, behind: false, kind: 'sweep', start: e.blade.start };
      case 'sweepRecover': {
        const k = Math.min(1, 1 - e.timer / ai.SWEEP_RECOVER);
        const a0 = face + Math.PI * 2;
        return { a: a0 + angleDiffR(shoulder.a, a0) * k, len: ai.SWORD_LENGTH + (shoulder.len - ai.SWORD_LENGTH) * k, behind: k > 0.5, kind: 'recover' };
      }
      case 'squeeze':
        // 縮んで通るときは刀を体に沿わせる
        return { a: face + Math.PI, len: body * 1.8, behind: true, kind: 'squeeze' };
      case 'chargeWindup':
        // 突進の構え: 切っ先を狙う向きへ低く構える
        return { a: e.aim, len: ai.SWORD_LENGTH * 0.7, behind: false, kind: 'raise' };
      case 'charge':
        // 突進中: 切っ先を前へ突き出す
        return { a: face, len: ai.SWORD_LENGTH * 0.85, behind: false, kind: 'raise' };
      case 'chargeRecover':
        // 硬直: 刀を地面に突き立てる（画面の下向き、体の前）
        return { a: Math.PI / 2, len: body * 1.7, behind: false, kind: 'planted' };
      default:
        return shoulder; // 追跡・雄たけびは肩に担いだまま
    }
  }

  drawOchiSword(ctx, e, x, y, s) {
    const C = this.C;
    const ai = e.ai;
    const h = (ai.HILT ?? 1) * C;
    const ca = Math.cos(s.a), sa = Math.sin(s.a);
    const attacking = s.kind === 'slash' || s.kind === 'sweep';
    // 刃の通った跡（振り下ろし・薙ぎ払い）
    if (s.kind === 'slash') {
      const a0 = e.aim - ai.SLASH_ARC / 2;
      ctx.fillStyle = 'rgba(255,240,220,0.28)';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, ai.SWORD_LENGTH * C, a0, s.a); ctx.closePath(); ctx.fill();
    }
    if (s.kind === 'sweep') {
      // 刀の先の剣風（判定は SWEEP_RADIUS まで）
      const back = Math.min(1.6, s.a - s.start);
      ctx.fillStyle = 'rgba(255,90,70,0.25)';
      ctx.beginPath(); ctx.arc(x, y, ai.SWEEP_RADIUS * C, s.a - back, s.a); ctx.arc(x, y, h, s.a, s.a - back, true); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,200,170,0.85)';
      ctx.lineWidth = ai.SWORD_WIDTH * C;
      ctx.beginPath(); ctx.moveTo(x + ca * ai.SWORD_LENGTH * C, y + sa * ai.SWORD_LENGTH * C); ctx.lineTo(x + ca * ai.SWEEP_RADIUS * C, y + sa * ai.SWEEP_RADIUS * C); ctx.stroke();
    }
    // 柄
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#3a2418';
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(x + ca * h * 0.2, y + sa * h * 0.2); ctx.lineTo(x + ca * h * 1.6, y + sa * h * 1.6); ctx.stroke();
    // 鍔
    ctx.fillStyle = '#c9a14a';
    ctx.beginPath(); ctx.arc(x + ca * h * 1.6, y + sa * h * 1.6, 1.8, 0, Math.PI * 2); ctx.fill();
    // 刃（攻撃中は当たり判定と同じ太さ）
    ctx.strokeStyle = attacking ? 'rgba(255,250,240,1)' : 'rgba(215,225,235,0.95)';
    ctx.shadowColor = attacking ? 'rgba(255,120,90,1)' : 'rgba(180,200,255,0.6)';
    ctx.shadowBlur = attacking ? 8 : 3;
    ctx.lineWidth = attacking ? ai.SWORD_WIDTH * 2 * C : 1.8;
    ctx.beginPath(); ctx.moveTo(x + ca * h * 1.7, y + sa * h * 1.7); ctx.lineTo(x + ca * s.len * C, y + sa * s.len * C); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.lineCap = 'butt';
  }

  /** 敵の下に敷く淡い光（ヒトガタに引き寄せられている間は紫） */
  enemyGlow(ctx, x, y, R, rgb, e, a = 0.38) {
    const glow = e.lured ? '200,150,255' : rgb;
    const gr = ctx.createRadialGradient(x, y, 0, x, y, R * 1.8);
    gr.addColorStop(0, `rgba(${glow},${a})`);
    gr.addColorStop(1, `rgba(${glow},0)`);
    ctx.fillStyle = gr;
    ctx.fillRect(x - R * 2, y - R * 2, R * 4, R * 4);
  }

  /** 式鬼（仮）: 赤い小鬼。角が2本、向かう方向を見る */
  drawShiki(ctx, e) {
    const C = this.C;
    const x = e.x * C, y = e.y * C + Math.sin(e.phase * 8) * 0.8;
    const R = e.radius * C;
    ctx.save();
    this.enemyGlow(ctx, x, y, R, '255,90,70', e);
    ctx.fillStyle = e.lured ? 'rgba(240,215,255,0.95)' : 'rgba(235,85,70,0.95)';
    ctx.shadowColor = 'rgba(255,80,60,0.8)';
    ctx.shadowBlur = 6;
    ctx.beginPath(); ctx.arc(x, y, R * 0.6, 0, Math.PI * 2); ctx.fill();
    // 角
    ctx.fillStyle = '#f3e6c8';
    ctx.shadowBlur = 0;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + s * R * 0.25, y - R * 0.45);
      ctx.lineTo(x + s * R * 0.45, y - R * 0.95);
      ctx.lineTo(x + s * R * 0.5, y - R * 0.38);
      ctx.closePath();
      ctx.fill();
    }
    // 目（進む向きを見る）
    const a = e.heading ?? 0;
    const ex = Math.cos(a) * R * 0.15, ey = Math.sin(a) * R * 0.12;
    ctx.fillStyle = '#ffe060';
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.arc(x + s * R * 0.22 + ex, y - R * 0.05 + ey, 1.4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  /** 黒猫（仮）: 黒い体と光る目。休憩中は横になって「z」、興味を持つと「!」、追跡中は目が赤く光る */
  drawCat(ctx, e) {
    const C = this.C;
    const x = e.x * C, y = e.y * C;
    const R = e.radius * C;
    const st = e.state;
    ctx.save();
    this.enemyGlow(ctx, x, y, R, st === 'chase' ? '255,80,120' : '190,160,255', e, st === 'chase' ? 0.5 : 0.32);
    ctx.translate(x, y);
    if (st === 'rest') {
      // 横になって丸くなる（寝転ぶ）
      ctx.fillStyle = '#16121c';
      ctx.strokeStyle = 'rgba(200,180,255,0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(0, R * 0.2, R * 0.85, R * 0.45, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(R * 0.6, 0, R * 0.32, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      // 閉じた目
      ctx.strokeStyle = 'rgba(255,230,140,0.9)';
      ctx.beginPath(); ctx.moveTo(R * 0.5, -R * 0.02); ctx.lineTo(R * 0.72, -R * 0.02); ctx.stroke();
      ctx.fillStyle = 'rgba(230,220,255,0.85)';
      ctx.font = `bold ${Math.round(R * 0.7)}px sans-serif`;
      ctx.textAlign = 'center';
      const zy = -R * 0.8 - (e.phase % 1.2) * 4;
      ctx.fillText(e.restKind === 'flop' ? tr('mark.flop') : 'z', R * 0.7, zy);
      ctx.restore();
      return;
    }
    const a = e.heading ?? 0;
    ctx.fillStyle = '#16121c';
    ctx.strokeStyle = 'rgba(200,180,255,0.75)';
    ctx.lineWidth = 1;
    // 体と尻尾
    ctx.beginPath(); ctx.ellipse(-Math.cos(a) * R * 0.2, R * 0.25 - Math.sin(a) * R * 0.2, R * 0.55, R * 0.42, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-Math.cos(a) * R * 0.7, R * 0.3 - Math.sin(a) * R * 0.5);
    ctx.quadraticCurveTo(-Math.cos(a) * R * 1.1, -R * 0.4 + Math.sin(e.phase * 4) * 2, -Math.cos(a) * R * 0.9, -R * 0.7);
    ctx.stroke();
    // 頭と耳
    ctx.beginPath(); ctx.arc(0, -R * 0.2, R * 0.42, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(s * R * 0.12, -R * 0.55);
      ctx.lineTo(s * R * 0.38, -R * 0.82);
      ctx.lineTo(s * R * 0.42, -R * 0.35);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    // 目
    ctx.fillStyle = st === 'chase' ? '#ff4060' : '#ffe27a';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 5;
    const ex = Math.cos(a) * R * 0.08, ey = Math.sin(a) * R * 0.06;
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(s * R * 0.16 + ex, -R * 0.22 + ey, 1.3, st === 'interested' ? 2.2 : 1.6, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.shadowBlur = 0;
    if (st === 'interested') {
      ctx.fillStyle = '#ffe27a';
      ctx.font = `bold ${Math.round(R * 0.9)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('!', 0, -R * 1.0);
    }
    ctx.restore();
  }

  /** ガマガエル（仮）: 緑褐色の大きな蛙。射程の輪・予備動作中の狙いの線・伸びる舌を表示 */
  drawToad(ctx, e) {
    const C = this.C;
    const x = e.x * C, y = e.y * C;
    // 体の描画の大きさ（ENEMY_DRAW_SCALE.toad を掛ける。体・発光・影・跳ねる高さ・捕食の舌の太さ）。
    // 射程の輪・狙いの線・攻撃の舌は当たり判定と同じ大きさのまま
    const ds = enemyDrawScale(this.game.cfg, 'toad');
    const R = e.radius * C * ds;
    const ai = e.ai;
    const p = this.game.player;
    ctx.save();
    // 射程（結界線を引いている間だけ、攻撃できる距離を淡く示す）
    if (p.drawing && (e.state === 'observe' || e.state === 'windup')) {
      ctx.strokeStyle = 'rgba(255,120,150,0.22)';
      ctx.setLineDash([3, 5]);
      ctx.beginPath(); ctx.arc(x, y, ai.TONGUE_RANGE * C, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    // 予備動作: 狙いの線（射程いっぱい）
    if (e.state === 'windup' && e.aim) {
      const blink = 0.4 + 0.4 * Math.abs(Math.sin(this.time * 18));
      ctx.strokeStyle = `rgba(255,70,110,${blink})`;
      ctx.lineWidth = ai.TONGUE_WIDTH * 2 * C;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + e.aim.ax * ai.TONGUE_RANGE * C, y + e.aim.ay * ai.TONGUE_RANGE * C);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    this.enemyGlow(ctx, x, y, R, '150,200,90', e);
    // 舌（当たり判定の太さで描く。根元は実際の位置）
    if (e.tongue) {
      const tip = e.tongueTip;
      ctx.strokeStyle = 'rgba(235,80,120,0.95)';
      ctx.lineCap = 'round';
      ctx.lineWidth = ai.TONGUE_WIDTH * 2 * C;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tip.x * C, tip.y * C); ctx.stroke();
      ctx.fillStyle = '#ff6f9a';
      ctx.beginPath(); ctx.arc(tip.x * C, tip.y * C, ai.TONGUE_WIDTH * C * 1.6, 0, Math.PI * 2); ctx.fill();
    }
    // 姿勢（跳躍の段階から。描画だけ）
    const A = this.game.cfg.ENEMY_ANIM.TOAD;
    const st = stepToad(this.animState(e), e, this.frameDt, A);
    const pose = toadPose(e, A, this.time);
    const puff = e.state === 'windup' ? 1.12 : 1;
    const lift = pose.lift * C * ds;
    // 影（実際の位置。浮くほど小さく薄く）
    ctx.fillStyle = `rgba(0,0,0,${0.35 - 0.15 * (pose.lift / (A.LIFT || 1))})`;
    ctx.beginPath(); ctx.ellipse(x, y + R * 0.15, R * 0.7 * (1 - 0.2 * pose.lift / (A.LIFT || 1)), R * 0.35, 0, 0, Math.PI * 2); ctx.fill();
    // 虫怪を捕まえる舌（口元から伸びる細い曲線。プレイヤーへの攻撃判定はない）
    const mt = e.mealTongueTip;
    if (mt) {
      const a = e.heading;
      const mx = x + Math.cos(a) * e.mouthDist * C, my = y - lift + Math.sin(a) * e.mouthDist * C;
      const tx = mt.x * C, ty = mt.y * C;
      const len = Math.hypot(tx - mx, ty - my);
      const sag = (e.meal.stage === 'pull' ? 0.18 : 0.08) * len * Math.sin(this.time * 40) * 0.5 + 0.06 * len;
      const nx = -Math.sin(a), ny = Math.cos(a);
      ctx.strokeStyle = 'rgba(235,90,125,0.95)';
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(1.5, R * 0.16);
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.quadraticCurveTo((mx + tx) / 2 + nx * sag, (my + ty) / 2 + ny * sag, tx, ty);
      ctx.stroke();
      ctx.fillStyle = '#ff7aa0';
      ctx.beginPath(); ctx.arc(tx, ty, Math.max(1.5, R * 0.17), 0, Math.PI * 2); ctx.fill();
    }
    ctx.translate(x, y - lift);
    ctx.rotate(st.angle); // 体の向き = 移動・狙いの向き（x 軸が前）
    this.drawToadBody(ctx, R, pose, puff, e.lured, e.bellyScale || 1);
    ctx.rotate(-st.angle);
    ctx.translate(-x, -(y - lift));
    if (e.state === 'cooldown') {
      ctx.fillStyle = 'rgba(220,230,180,0.7)';
      ctx.font = `${Math.round(R * 0.6)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('…', x, y - R * 0.9);
    }
    ctx.restore();
  }

  /** 見た目のアニメーション用の値（敵ごと。描画だけに使う。敵が作り直されれば新しくなる） */
  animState(e) {
    let st = this.enemyAnim.get(e);
    if (!st) { st = {}; this.enemyAnim.set(e, st); }
    return st;
  }

  /**
   * ガマガエルの体（上から見た姿。原点 = 体の中心、x 軸 = 前）。
   * 横に広いずんぐりした胴体・張り出した大きな目・短い前脚・発達した後ろ脚・口のライン。
   */
  drawToadBody(ctx, R, pose, puff, lured, belly = 1) {
    const bl = R * 0.62 * pose.sx * puff;  // 前後の半径
    const bw = R * 0.8 * pose.sy * puff;   // 横の半径（横に広い）
    const skin = lured ? 'rgba(230,220,255,0.97)' : 'rgb(112,132,58)';
    const dark = lured ? 'rgba(170,150,210,0.95)' : 'rgb(72,88,34)';
    const rim = 'rgba(214,234,146,0.85)';
    ctx.lineWidth = 1;
    // 後ろ脚（発達した太もも。畳んでいる → 空中で後ろへ伸びる）
    // お腹が膨らんでいる間は、脚の大きさはそのままで、膨らんだお腹の外側へ位置だけずらす
    const bb = belly - 1;
    const lx = -bl * 0.45 * bb, ly = bw * 1.6 * bb;
    const ext = pose.legs;
    for (const s of [-1, 1]) {
      ctx.fillStyle = dark;
      ctx.strokeStyle = rim;
      ctx.beginPath();
      // 太もも（体の後ろ脇）
      ctx.ellipse(lx - bl * 0.45 - ext * R * 0.25, s * (bw * 0.78 + ly), R * (0.36 + 0.1 * ext), R * 0.2, s * (0.5 - ext * 0.35), 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
      // 足先（水かき）
      const fx = lx - bl * 0.7 - ext * R * 0.75, fy = s * (bw * 0.62 + ly + R * 0.15 * (1 - ext));
      ctx.beginPath();
      ctx.moveTo(fx + R * 0.15, fy);
      ctx.lineTo(fx - R * 0.22, fy - s * R * 0.16);
      ctx.lineTo(fx - R * 0.26, fy + s * R * 0.04);
      ctx.lineTo(fx - R * 0.16, fy + s * R * 0.18);
      ctx.closePath();
      ctx.fill();
    }
    // 短い前脚
    ctx.fillStyle = dark;
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(bl * 0.55, s * (bw * 0.72 + bw * 1.4 * bb), R * 0.16, R * 0.1, s * 0.6, 0, Math.PI * 2); ctx.fill();
    }
    // 胴体（虫怪を食べた後はお腹が膨らむ: 胴体の後ろ寄りだけを広げる。目・脚の大きさと位置は変えない。描画だけ）
    const tcx = -bl * 0.7 * bb;             // 後ろへ広がる（前端 = 口の位置はそのまま）
    const tl = bl - tcx, tw = bw * (1 + bb);
    ctx.fillStyle = skin;
    ctx.strokeStyle = rim;
    ctx.beginPath(); ctx.ellipse(tcx, 0, tl, tw, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (bb > 0.01) {
      // 張ったお腹のつや
      const k = Math.min(1, bb / 0.3);
      ctx.fillStyle = `rgba(225,235,170,${0.35 * k})`;
      ctx.beginPath(); ctx.ellipse(tcx - tl * 0.1, 0, tl * 0.55, tw * 0.6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = `rgba(255,255,230,${0.45 * k})`;
      ctx.beginPath(); ctx.ellipse(tcx - tl * 0.25, -tw * 0.35, tl * 0.18, tw * 0.1, -0.4, 0, Math.PI * 2); ctx.fill();
    }
    // 背中のいぼ（体に合わせて伸び縮み）
    ctx.fillStyle = 'rgba(70,85,35,0.9)';
    for (const [ox, oy] of [[-0.35, 0.25], [-0.1, -0.35], [-0.45, -0.15], [0.05, 0.4], [-0.2, 0.05]]) {
      ctx.beginPath(); ctx.arc(tcx + ox * tl, oy * tw, Math.max(0.8, R * 0.07), 0, Math.PI * 2); ctx.fill();
    }
    // 喉の膨らみ（止まっている間の呼吸・予備動作）
    const throat = puff > 1 ? 0.6 : pose.breath * 0.35;
    if (throat > 0.02) {
      ctx.fillStyle = `rgba(230,220,160,${0.25 + 0.35 * throat})`;
      ctx.beginPath(); ctx.ellipse(bl * 0.7, 0, R * 0.14 * (1 + throat), R * 0.22 * (1 + throat), 0, 0, Math.PI * 2); ctx.fill();
    }
    // 口のライン（前端に沿った大きな口）
    ctx.strokeStyle = 'rgba(40,50,18,0.95)';
    ctx.lineWidth = Math.max(1, R * 0.07);
    ctx.beginPath(); ctx.ellipse(0, 0, bl * 0.97, bw * 0.78, 0, -0.95, 0.95); ctx.stroke();
    // 大きく張り出した目（前寄りの左右。瞳は前を見る）
    for (const s of [-1, 1]) {
      const ex = bl * 0.42, ey = s * bw * 0.5;
      ctx.fillStyle = skin;
      ctx.strokeStyle = rim;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(ex, ey, R * 0.26, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffd34d';
      ctx.beginPath(); ctx.arc(ex + R * 0.03, ey, R * 0.19, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#1a1206';
      ctx.beginPath(); ctx.ellipse(ex + R * 0.07, ey, R * 0.06, R * 0.13, 0, 0, Math.PI * 2); ctx.fill();
    }
  }

  /**
   * 蛭: 境界線の上を這う、細長く柔らかい体（くすんだ青灰色）。
   * 前方が伸び → 胴体が追従 → 後端が縮んでついてくる。体の中心 = 実際の位置で、長さは当たり判定の円の直径に収める。
   * いる境界マスを枠で示す。
   */
  drawLeech(ctx, e) {
    const C = this.C;
    const x = e.x * C, y = e.y * C;
    const R = e.radius * C;
    const A = this.game.cfg.ENEMY_ANIM.LEECH;
    const st = stepLeech(this.animState(e), e, this.frameDt, A);
    ctx.save();
    // いる境界マス（移動位置が分かるように）
    if (e.cell >= 0) {
      const w = this.game.grid.w;
      const cx = (e.cell % w) * C, cy = Math.floor(e.cell / w) * C;
      ctx.strokeStyle = 'rgba(150,200,225,0.75)';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx + 0.5, cy + 0.5, C - 1, C - 1);
    }
    // 体の描画の大きさ（ENEMY_DRAW_SCALE.leech）。いるマスの枠（上）はマスの大きさのまま
    const ds = enemyDrawScale(this.game.cfg, 'leech');
    if (ds !== 1) {
      ctx.translate(x, y);
      ctx.scale(ds, ds);
      ctx.translate(-x, -y);
    }
    this.enemyGlow(ctx, x, y, R, '120,170,200', e, 0.3);
    ctx.translate(x, y);
    ctx.rotate(st.angle);
    const hr = e.hitRadius * C;
    const { top, bot, front, thick } = leechOutline(st, hr * A.LENGTH / 2, hr * A.WIDTH, A);
    // 輪郭（中心線に沿った滑らかな形。後端は丸く、前方は細い）
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(top[0][0], top[0][1]);
      for (let i = 1; i < top.length - 1; i++) {
        const mx = (top[i][0] + top[i + 1][0]) / 2, my = (top[i][1] + top[i + 1][1]) / 2;
        ctx.quadraticCurveTo(top[i][0], top[i][1], mx, my);
      }
      const ht = top[top.length - 1], hb = bot[bot.length - 1];
      ctx.quadraticCurveTo(ht[0] + thick * 0.18, (ht[1] + hb[1]) / 2, hb[0], hb[1]); // 先端（細く丸い）
      for (let i = bot.length - 2; i > 0; i--) {
        const mx = (bot[i][0] + bot[i - 1][0]) / 2, my = (bot[i][1] + bot[i - 1][1]) / 2;
        ctx.quadraticCurveTo(bot[i][0], bot[i][1], mx, my);
      }
      const t0 = top[0], b0 = bot[0];
      // 後端（丸み）
      const cap = Math.abs(b0[1] - t0[1]) * 0.7;
      ctx.bezierCurveTo(b0[0] - cap, b0[1], t0[0] - cap, t0[1], t0[0], t0[1]);
      ctx.closePath();
    };
    path();
    ctx.fillStyle = 'rgb(98,116,132)';     // くすんだ青灰色（未浄化の黒紫から明度差を取る）
    ctx.fill();
    ctx.strokeStyle = 'rgba(196,214,228,0.9)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // 体の陰（下側）・うっすらした体節の輪・湿った控えめなハイライト
    ctx.save();
    path();
    ctx.clip();
    ctx.fillStyle = 'rgba(40,50,62,0.45)';
    ctx.beginPath();
    ctx.moveTo(bot[0][0], bot[0][1]);
    for (let i = 1; i < bot.length; i++) ctx.lineTo(bot[i][0], bot[i][1]);
    for (let i = bot.length - 1; i >= 0; i--) ctx.lineTo(bot[i][0], (top[i][1] + bot[i][1]) / 2 + thick * 0.12);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(56,68,82,0.4)';
    ctx.lineWidth = Math.max(0.6, thick * 0.05);
    for (let i = 3; i < top.length - 2; i += 2) {
      const mx = (top[i][0] + bot[i][0]) / 2, my = (top[i][1] + bot[i][1]) / 2;
      const hh = (bot[i][1] - top[i][1]) / 2;
      ctx.beginPath(); ctx.ellipse(mx, my, thick * 0.08, hh, 0, -Math.PI / 2, Math.PI / 2); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(235,245,255,0.45)';
    ctx.lineWidth = Math.max(0.8, thick * 0.12);
    ctx.beginPath();
    const i0 = Math.round(top.length * 0.3), i1 = Math.round(top.length * 0.75);
    for (let i = i0; i <= i1; i++) {
      const hx = top[i][0], hy = top[i][1] * 0.55 + bot[i][1] * 0.45 - thick * 0.18;
      if (i === i0) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy);
    }
    ctx.stroke();
    ctx.restore();
    // 吸盤の口（先端）
    ctx.fillStyle = 'rgba(40,46,56,0.95)';
    const tip = top[top.length - 1];
    const tipY = (tip[1] + bot[bot.length - 1][1]) / 2;
    ctx.beginPath(); ctx.arc(front - Math.max(1, thick * 0.12), tipY, Math.max(0.9, thick * 0.12), 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /** 魚妖（仮）: 青白く光る魚の形。止まっている間は尾だけゆっくり揺れる */
  drawFish(ctx, e) {
    const C = this.C;
    const x = e.x * C, y = e.y * C;
    const R = e.radius * C;
    const resting = e.school && e.school.state === 'rest' && !e.lured;
    const a = e.lured && (e.vx || e.vy) ? Math.atan2(e.vy, e.vx) : e.facing;
    const hunting = !!(e.school && e.school.hunt); // 群れで捕食中（FISH_AI.PREDATION）: 赤く光り、尾を激しく振る
    ctx.save();
    const glow = e.lured ? '200,150,255' : hunting ? '255,110,130' : '120,200,255';
    const gr = ctx.createRadialGradient(x, y, 0, x, y, R * 1.8);
    gr.addColorStop(0, `rgba(${glow},0.4)`);
    gr.addColorStop(1, `rgba(${glow},0)`);
    ctx.fillStyle = gr;
    ctx.fillRect(x - R * 2, y - R * 2, R * 4, R * 4);
    ctx.translate(x, y);
    ctx.rotate(a);
    const tail = hunting ? Math.sin(e.phase * 24) * 0.45 : Math.sin(e.phase * (resting ? 3 : 12)) * (resting ? 0.15 : 0.35);
    ctx.fillStyle = e.lured ? 'rgba(235,225,255,0.95)' : hunting ? 'rgba(255,215,220,0.95)' : 'rgba(205,235,255,0.92)';
    ctx.shadowColor = e.lured ? 'rgba(190,130,255,0.9)' : hunting ? 'rgba(255,80,110,0.95)' : 'rgba(110,190,255,0.9)';
    ctx.shadowBlur = 7;
    ctx.beginPath();
    ctx.ellipse(R * 0.1, 0, R * 0.75, R * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    // 尾びれ
    ctx.save();
    ctx.translate(-R * 0.6, 0);
    ctx.rotate(tail);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-R * 0.55, -R * 0.45);
    ctx.lineTo(-R * 0.4, 0);
    ctx.lineTo(-R * 0.55, R * 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#10122a';
    ctx.beginPath(); ctx.arc(R * 0.5, -R * 0.1, 1.3, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /** 虫怪（仮）: 黄緑に光る甲虫の形。頭が向いている方向へ進む */
  drawBug(ctx, e) {
    const C = this.C;
    const x = e.x * C, y = e.y * C;
    const R = e.radius * C;
    const moving = e.state === 'move' || e.lured;
    const a = e.lured && (e.vx || e.vy) ? Math.atan2(e.vy, e.vx) : e.heading;
    ctx.save();
    const glow = e.lured ? '200,150,255' : '200,255,120';
    const gr = ctx.createRadialGradient(x, y, 0, x, y, R * 1.7);
    gr.addColorStop(0, `rgba(${glow},0.38)`);
    gr.addColorStop(1, `rgba(${glow},0)`);
    ctx.fillStyle = gr;
    ctx.fillRect(x - R * 2, y - R * 2, R * 4, R * 4);
    ctx.translate(x, y);
    ctx.rotate(a);
    // 共食い: 食べられている獲物は縮む / 捕食者は口を開き、飲み込んだ後に一瞬膨らむ（BUG_AI.CANNIBAL）
    const pose = e.feastPose;
    const shrink = e.eatenBy ? Math.max(0, e.feastScale) : 1;
    const bulge = pose ? pose.bulge : 0;
    if (shrink !== 1 || bulge) ctx.scale(shrink * (1 + 0.28 * bulge), shrink * (1 + 0.38 * bulge));
    if (e.eatenBy) ctx.globalAlpha *= 0.4 + 0.6 * shrink;
    // 脚（動いている間だけ動かす）
    const leg = moving ? Math.sin(e.phase * 22) * 0.35 : 0;
    ctx.strokeStyle = e.lured ? 'rgba(220,200,255,0.9)' : 'rgba(220,255,170,0.9)';
    ctx.lineWidth = 1;
    for (const sx of [-0.35, 0, 0.35]) {
      for (const side of [-1, 1]) {
        const w = side * (sx === 0 ? leg : -leg);
        ctx.beginPath();
        ctx.moveTo(R * sx, 0);
        ctx.lineTo(R * (sx + w * 0.4), side * R * 0.8);
        ctx.stroke();
      }
    }
    ctx.fillStyle = e.lured ? 'rgba(235,225,255,0.95)' : 'rgba(225,255,190,0.95)';
    ctx.shadowColor = e.lured ? 'rgba(190,130,255,0.9)' : 'rgba(170,255,90,0.9)';
    ctx.shadowBlur = 6;
    ctx.beginPath(); ctx.ellipse(-R * 0.15, 0, R * 0.55, R * 0.42, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(R * 0.5, 0, R * 0.25, 0, Math.PI * 2); ctx.fill();
    // 触角
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.moveTo(R * 0.65, -R * 0.1); ctx.lineTo(R * 0.95, -R * 0.4);
    ctx.moveTo(R * 0.65, R * 0.1); ctx.lineTo(R * 0.95, R * 0.4);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(30,40,10,0.7)';
    ctx.beginPath(); ctx.moveTo(-R * 0.7, 0); ctx.lineTo(R * 0.35, 0); ctx.stroke();
    // 大あご（捕食中だけ大きく開く）
    const mouth = pose ? pose.mouth : 0;
    if (mouth > 0) {
      const open = mouth * R * 0.42;
      ctx.fillStyle = `rgba(90,20,30,${0.85 * mouth})`;
      ctx.beginPath(); ctx.ellipse(R * 0.7, 0, R * 0.12 + mouth * R * 0.1, R * 0.05 + open * 0.45, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(240,255,200,0.95)';
      ctx.lineWidth = 1.4;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(R * 0.62, side * R * 0.12);
        ctx.quadraticCurveTo(R * 0.95, side * (R * 0.14 + open), R * 1.12, side * open * 0.35);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 浮遊霊の描画位置（体と目で共通。上下の揺れを含む） */
  wispPose(e) {
    const C = this.C;
    const R = e.radius * C;
    return { x: e.x * C, y: e.y * C + Math.sin(e.phase * 3) * 1.5, R, hr: R * 0.75 };
  }

  /**
   * 浮遊霊 = 体（光・体の輪郭）＋ 目。幽世狭霧に溶け込んでいる間（wispFogBlend > 0）は体だけを薄くする
   * （GODDESS_AI.FOG_WISP_BLEND）。目はここでは通常どおり描き、霧の上にも drawWispEyesOverFog で重ねる
   */
  drawWisp(ctx, e) {
    const bodyA = this.wispBodyAlpha(e);
    if (bodyA > 0) {
      ctx.save();
      if (bodyA < 1) ctx.globalAlpha *= bodyA;
      this.drawWispBody(ctx, e);
      ctx.restore();
    }
    this.drawWispEyes(ctx, e);
  }

  /** 浮遊霊の体（周りの光 + 頭 + 揺れる裾） */
  drawWispBody(ctx, e) {
    const { x, y, R, hr } = this.wispPose(e);
    ctx.save();
    // ヒトガタに引き寄せられている間は紫がかった光をまとう
    const glow = e.lured ? '200,150,255' : '160,255,230';
    const gr = ctx.createRadialGradient(x, y, 0, x, y, R * 1.9);
    gr.addColorStop(0, `rgba(${glow},${e.lured ? 0.6 : 0.45})`);
    gr.addColorStop(1, `rgba(${glow},0)`);
    ctx.fillStyle = gr;
    ctx.fillRect(x - R * 2, y - R * 2, R * 4, R * 4);

    // 体（頭 + 揺れる裾）
    ctx.fillStyle = e.lured ? 'rgba(240,228,255,0.95)' : 'rgba(225,255,245,0.92)';
    ctx.shadowColor = e.lured ? 'rgba(190,130,255,0.95)' : 'rgba(120,255,210,0.9)';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(x, y - hr * 0.2, hr, Math.PI, 0);
    const bottom = y + hr * 1.1;
    const t = e.phase * 6;
    ctx.lineTo(x + hr, bottom);
    for (let k = 1; k <= 4; k++) {
      const px = x + hr - (hr * 2 * k) / 4;
      const py = bottom + (k % 2 ? -3 : 0) + Math.sin(t + k) * 1.5;
      ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** 浮遊霊の目（デザインは従来のまま） */
  drawWispEyes(ctx, e) {
    const { x, y, hr } = this.wispPose(e);
    ctx.save();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#1a0a24';
    ctx.beginPath(); ctx.ellipse(x - hr * 0.35, y - hr * 0.25, 1.4, 2.2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x + hr * 0.35, y - hr * 0.25, 1.4, 2.2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /** 浮遊霊の狭霧への同化の設定（無効なら null） */
  wispFogSettings() {
    const s = this.game.cfg.GODDESS_AI && this.game.cfg.GODDESS_AI.FOG_WISP_BLEND;
    return s && s.ENABLED ? s : null;
  }

  /** 浮遊霊の同化の度合い（0 = 通常 〜 1 = 完全に同化） */
  wispFogBlend(e) {
    return (this.wispBlend && this.wispBlend.get(e)) || 0;
  }

  /** 浮遊霊の体の不透明度（1 = 通常。完全に同化すると BODY_ALPHA） */
  wispBodyAlpha(e) {
    const b = this.wispFogBlend(e);
    if (b <= 0) return 1;
    const s = this.wispFogSettings();
    const body = s ? s.BODY_ALPHA : 1;
    return 1 - b * (1 - body);
  }

  /**
   * 浮遊霊がいる場所の霧の濃さ（0〜1）。drawDeityFog と同じ式:
   * 霧全体の濃さ（fogK。展開・解除の透明度の変化）× その場所の霧（プレイヤーの周りの薄い部分は小さい）
   */
  wispFogTarget(e) {
    const k = this.fogK || 0;
    if (k <= 0) return 0;
    const g = this.game.deity && this.game.deity.goddess;
    if (!g) return 0;
    const C = this.C;
    const p = this.game.player;
    const r = g.ai.FOG_CLEAR_RADIUS * C;
    const d = Math.hypot(e.x * C - (p.x + 0.5) * C, e.y * C - (p.y + 0.5) * C);
    const local = r > 0 ? Math.max(0, Math.min(1, (d - r * 0.35) / (r * 0.65))) : 1;
    // fogK は 1 へ漸近するだけなので、ほぼ濃くなりきったら完全な同化（体 0%）として扱う
    const t = k * local;
    return t > 0.99 ? 1 : t;
  }

  /** 浮遊霊ごとの同化の度合いを霧の濃さへ近づける（同化は BLEND_TIME 秒、復帰は RESTORE_TIME 秒で 0 ↔ 1） */
  updateWispFogBlend(dt) {
    const s = this.wispFogSettings();
    const next = new WeakMap();
    if (s) {
      for (const e of this.game.enemies) {
        if (!e.alive || e.type !== 'wisp') continue;
        const target = this.wispFogTarget(e);
        let b = this.wispFogBlend(e);
        if (target > b) b = s.BLEND_TIME > 0 ? Math.min(target, b + dt / s.BLEND_TIME) : target;
        else if (target < b) b = s.RESTORE_TIME > 0 ? Math.max(target, b - dt / s.RESTORE_TIME) : target;
        if (b > 0) next.set(e, b);
      }
    }
    this.wispBlend = next;
  }

  /** 霧の上に、同化している浮遊霊の目だけを重ねる（目は霧に隠れない。不透明度 = EYE_ALPHA × 同化の度合い） */
  drawWispEyesOverFog(ctx) {
    const s = this.wispFogSettings();
    if (!s || !this.wispBlend) return;
    const scale = enemyDrawScale(this.game.cfg, 'wisp');
    for (const e of this.game.enemies) {
      if (!e.alive || e.type !== 'wisp') continue;
      const b = this.wispFogBlend(e);
      if (b <= 0) continue;
      const x = e.x * this.C, y = e.y * this.C;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, s.EYE_ALPHA * b));
      if (scale !== 1) { ctx.translate(x, y); ctx.scale(scale, scale); ctx.translate(-x, -y); }
      this.drawWispEyes(ctx, e);
      ctx.restore();
    }
  }

  /** 紙人形の形（中心が原点、高さ約14px） */
  dollPath(ctx) {
    ctx.beginPath();
    ctx.arc(0, -4.6, 2.6, 0, Math.PI * 2);
    ctx.moveTo(-6.4, -1.4);
    ctx.lineTo(-2, -2.2);
    ctx.lineTo(2, -2.2);
    ctx.lineTo(6.4, -1.4);
    ctx.lineTo(6.4, 0.8);
    ctx.lineTo(2.3, 0.8);
    ctx.lineTo(2.9, 7);
    ctx.lineTo(0.7, 7);
    ctx.lineTo(0, 3);
    ctx.lineTo(-0.7, 7);
    ctx.lineTo(-2.9, 7);
    ctx.lineTo(-2.3, 0.8);
    ctx.lineTo(-6.4, 0.8);
    ctx.closePath();
  }

  drawDecoys(ctx) {
    const C = this.C;
    const t = this.time;
    for (const d of this.game.decoys) {
      const x = d.x * C;
      const y = d.y * C;
      ctx.save();
      if (d.state === 'active') {
        // 霊的な波紋（外へ広がる紫の輪）
        for (let k = 0; k < 3; k++) {
          const ph = ((t * 0.9 + k / 3) % 1);
          ctx.strokeStyle = `rgba(200,160,255,${0.55 * (1 - ph)})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(x, y, 6 + ph * 48, 0, Math.PI * 2); ctx.stroke();
        }
        // 残り時間の輪
        const frac = Math.max(0, d.timer / this.game.cfg.DECOY_DURATION);
        ctx.strokeStyle = 'rgba(230,210,255,0.9)';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(x, y, 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); ctx.stroke();
        // 発光
        const gr = ctx.createRadialGradient(x, y, 0, x, y, 16);
        gr.addColorStop(0, 'rgba(200,160,255,0.7)');
        gr.addColorStop(1, 'rgba(200,160,255,0)');
        ctx.fillStyle = gr;
        ctx.fillRect(x - 16, y - 16, 32, 32);
        ctx.translate(x, y + Math.sin(t * 4) * 1.2);
        ctx.shadowColor = '#c9a0ff';
        ctx.shadowBlur = 10;
        ctx.fillStyle = '#efe3ff';
        this.dollPath(ctx);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#a77cf0';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      } else {
        // 未起動: 白い紙人形（足元に小さな影）
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath(); ctx.ellipse(x, y + 7.5, 5, 1.6, 0, 0, Math.PI * 2); ctx.fill();
        ctx.translate(x, y);
        ctx.fillStyle = '#fbf8f0';
        this.dollPath(ctx);
        ctx.fill();
        ctx.strokeStyle = 'rgba(90,70,60,0.9)';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
      // 胸の朱印
      ctx.fillStyle = '#d0283a';
      ctx.fillRect(-0.9, -1.4, 1.8, 2.4);
      ctx.restore();
    }

    // 消えていく紙人形（効果終了）
    for (const f of this.fading) {
      const k = f.t / f.life;
      if (k >= 1) continue;
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.translate(f.x, f.y - k * 8);
      ctx.scale(1 - k * 0.5, 1 - k * 0.5);
      ctx.rotate(k * 0.6);
      ctx.fillStyle = '#efe3ff';
      this.dollPath(ctx);
      ctx.fill();
      ctx.restore();
    }
  }

  drawPlayer(ctx) {
    if (this.hidePlayer) return; // タイトル画面の背景（プレイヤーはいない）
    const game = this.game;
    const p = game.player;
    const C = this.C;
    const x = (p.x + 0.5) * C;
    const y = (p.y + 0.5) * C;
    ctx.save();
    if (p.invuln > 0 && Math.floor(this.time * 14) % 2 === 0) ctx.globalAlpha = 0.3;

    // 光輪（安全地帯は金、線を引いている間は水色。従来どおり）
    const size = (game.cfg.PLAYER_DRAW && game.cfg.PLAYER_DRAW.SIZE) || 22;
    const k = size / 22;
    const aura = p.drawing ? 'rgba(110,230,255,' : 'rgba(255,215,120,';
    const gr = ctx.createRadialGradient(x, y, 0, x, y, 13 * k);
    gr.addColorStop(0, `${aura}0.55)`);
    gr.addColorStop(1, `${aura}0)`);
    ctx.fillStyle = gr;
    ctx.fillRect(x - 14 * k, y - 14 * k, 28 * k, 28 * k);

    // 狐面の陰陽師（2026-11-22 試作。charArt.js）。動いている間は小さく弾み、足を交互に出す
    const pm = this.playerMotion || (this.playerMotion = { x: p.x, y: p.y, until: 0 });
    if (pm.x !== p.x || pm.y !== p.y) { pm.x = p.x; pm.y = p.y; pm.until = this.time + 0.15; }
    const moving = this.time < pm.until;
    const ph = this.time * 16;
    drawFoxOnmyoji(ctx, x, y, {
      size,
      facing: p.facing,
      bob: moving ? -Math.abs(Math.sin(ph)) * 1.0 * k : 0,
      step: moving ? Math.sin(ph) : 0,
      drawing: p.drawing,
    });
    ctx.restore();
  }

  drawEffects(ctx, dt) {
    ctx.save();
    // 突進で壊された場所の赤黒い残光（再び浄化されたマスには出さない）
    if (this.scars.length) {
      const { w, cells } = this.game.grid;
      const C = this.C;
      for (const s of this.scars) {
        s.t += dt;
        const k = s.t / s.life;
        if (k >= 1) continue;
        const a = 0.55 * (1 - k) * (0.75 + 0.25 * Math.sin(s.t * 9));
        ctx.fillStyle = `rgba(${s.rgb || '110,8,32'},${a})`;
        for (const i of s.cells) {
          if (cells[i] === CLAIMED) continue;
          ctx.fillRect((i % w) * C, Math.floor(i / w) * C, C, C);
        }
      }
      this.scars = this.scars.filter((s) => s.t < s.life);
    }
    for (const r of this.rings) {
      r.t += dt;
      const k = r.t / r.life;
      if (k >= 1) continue;
      const col = r.color || '200,255,240';
      ctx.strokeStyle = `rgba(${col},${1 - k})`;
      ctx.lineWidth = 3 * (1 - k) + 0.5;
      ctx.shadowColor = `rgb(${col})`;
      ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.arc(r.x, r.y, 4 + k * (r.max || 30), 0, Math.PI * 2); ctx.stroke();
    }
    this.rings = this.rings.filter((r) => r.t < r.life);
    // 増援の方向: 端の帯を赤く明滅させる
    ctx.shadowBlur = 0;
    for (const c of this.edgeCues) {
      c.t += dt;
      const k = c.t / c.life;
      if (k >= 1) continue;
      const a = (1 - k) * (0.35 + 0.25 * Math.sin(c.t * 18));
      const d = 26;
      let g;
      if (c.side === 'top') g = ctx.createLinearGradient(0, 0, 0, d);
      else if (c.side === 'bottom') g = ctx.createLinearGradient(0, this.H, 0, this.H - d);
      else if (c.side === 'left') g = ctx.createLinearGradient(0, 0, d, 0);
      else g = ctx.createLinearGradient(this.W, 0, this.W - d, 0);
      g.addColorStop(0, `rgba(255,70,60,${a})`);
      g.addColorStop(1, 'rgba(255,70,60,0)');
      ctx.fillStyle = g;
      if (c.side === 'top') ctx.fillRect(0, 0, this.W, d);
      else if (c.side === 'bottom') ctx.fillRect(0, this.H - d, this.W, d);
      else if (c.side === 'left') ctx.fillRect(0, 0, d, this.H);
      else ctx.fillRect(this.W - d, 0, d, this.H);
    }
    this.edgeCues = this.edgeCues.filter((c) => c.t < c.life);
    for (const f of this.fading) f.t += dt;
    this.fading = this.fading.filter((f) => f.t < f.life);

    // 一時的な文字
    ctx.shadowBlur = 0;
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const tx of this.texts) {
      tx.t += dt;
      const k = tx.t / tx.life;
      if (k >= 1) continue;
      const y = Math.max(14, tx.y - k * 10);
      const x = Math.min(this.W - 60, Math.max(60, tx.x));
      ctx.fillStyle = `rgba(0,0,0,${0.6 * (1 - k)})`;
      ctx.fillText(tx.text, x + 1, y + 1);
      ctx.fillStyle = `rgba(255,230,240,${1 - k})`;
      ctx.fillText(tx.text, x, y);
    }
    this.texts = this.texts.filter((tx) => tx.t < tx.life);

    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.particles) {
      p.t += dt;
      if (p.t >= p.life) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy = p.vy * 0.96 - 25 * dt; // ふわりと上へ
      ctx.fillStyle = `rgba(${p.color || '190,255,235'},${1 - p.t / p.life})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    this.particles = this.particles.filter((p) => p.t < p.life);
    ctx.restore();
  }
}
