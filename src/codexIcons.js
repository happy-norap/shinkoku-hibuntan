// 怪異之巻のアイコン: 既存のゲーム内の描画（Renderer.drawEnemy）をそのまま使って小さな canvas に描く。
// 新しい画像は作らない。図鑑のための Game・Renderer は本編・タイトルとは別（本編の状態に触れない）。
// 描くのは図鑑を開いたときに 1 度だけ（毎フレームは描かない = 負荷なし）。
import { Game } from './game.js?v=0.10.0-beta';
import { Renderer } from './renderer.js?v=0.10.0-beta';
import { TITLE_STAGE } from './title.js?v=0.10.0-beta';
import { enemyDrawScale } from './enemies.js?v=0.10.0-beta';

/** 種類ごとの大きさの調整（体の見た目の半径に対する倍率。大きい体・広い光を持つ怪異は小さめに） */
const ICON_FIT = {
  wisp: 0.95, fish: 1.05, bug: 1.05, shiki: 0.95, cat: 0.85, leech: 0.9, toad: 0.85,
  ochimusha: 0.8, onmyoji: 0.75, goddess: 0.55,
};

let shared = null;
function iconRenderer() {
  if (shared) return shared;
  const game = new Game({ stage: TITLE_STAGE, tools: [] });
  game.enemies = [];
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 8;
  const renderer = new Renderer(canvas, game);
  renderer.time = 1.2;
  shared = { game, renderer };
  return shared;
}

/**
 * 怪異のアイコンを描いた canvas を返す（失敗したら名前の頭文字の仮表示）。
 * @param {string} type 敵の種類（ENEMY_TYPES のキー）
 * @param {number} [size] canvas の一辺（px。表示は CSS で決める）
 */
export function drawEnemyIcon(type, size = 112) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  c.className = 'codex-icon';
  c.dataset.type = type;
  const ctx = c.getContext('2d');
  try {
    const { game, renderer } = iconRenderer();
    game.enemies = [];
    const cx = game.grid.w / 2, cy = game.grid.h / 2;
    const e = game.spawnEnemy(type, cx, cy, { angle: 0 });
    if (type === 'goddess') { e.state = 'idle'; e.stateTime = 10; } // 登場の途中（薄い姿）ではなく実体で描く
    e.facing = 0;
    const C = renderer.C;
    const visR = e.radius * C * enemyDrawScale(game.cfg, type);
    const k = (size * 0.32 * (ICON_FIT[type] || 1)) / visR;
    ctx.setTransform(k, 0, 0, k, size / 2 - cx * C * k, size / 2 - cy * C * k);
    renderer.drawEnemy(ctx, e);
    game.enemies = [];
    c.dataset.ok = '1';
  } catch (err) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = 'rgba(200,180,230,0.5)';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.3, 0, Math.PI * 2);
    ctx.fill();
    c.dataset.ok = '0';
    console.warn('[codex] icon failed', type, err);
  }
  return c;
}
