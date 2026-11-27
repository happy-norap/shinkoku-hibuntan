// 画像の読み込みと描画の共通処理（ゲーム・救出演出・エンディングで共用）。
// - 同じパスの画像は 1 回だけ読み込む（先読みした画像をそのまま使える）
// - 縦横比を保って描く（cover = 枠を埋めてはみ出しを切る / contain = 枠に収める）
// - 読み込みに失敗した・まだ読み込み中の画像は「準備できていない」と答えるので、呼び出し側は既存の表示に戻せる

const cache = new Map();

/** 画像を読み込む（パスが無ければ null）。同じパスは同じ Image を返す */
export function loadImage(src) {
  if (!src || typeof Image === 'undefined') return null;
  let img = cache.get(src);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.onerror = () => { img.failed = true; console.warn(`[images] 読み込み失敗: ${src}（既存の表示を使います）`); };
    img.src = src;
    cache.set(src, img);
  }
  return img;
}

/** 先読み（複数可） */
export function preloadImages(...srcs) {
  for (const s of srcs.flat()) loadImage(s);
}

/** 描ける状態か（読み込み済みで、失敗していない） */
export const imageReady = (img) => !!img && !img.failed && img.complete && img.naturalWidth > 0;

/** 縦横比を保ったまま (x, y, w, h) の枠に描く。mode: 'cover'（枠を埋める・はみ出しは切る）/ 'contain'（枠に収める） */
export function drawImageFit(ctx, img, x, y, w, h, mode = 'cover', alignY = 0.5) {
  const iw = img.naturalWidth, ih = img.naturalHeight;
  const s = mode === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
  const dw = iw * s, dh = ih * s;
  if (mode === 'cover') {
    // はみ出した分は元画像の側で切る（枠の外には描かない）
    const sw = w / s, sh = h / s;
    const sx = (iw - sw) / 2, sy = (ih - sh) * alignY;
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  } else {
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) * alignY, dw, dh);
  }
}

const softCache = new Map();
/**
 * 縁をぼかした画像（背景つきの一枚絵を、場面の中に人物として置くとき用）。
 * 縦横比は元画像のまま。読み込み前・失敗時は null。
 */
export function softEdgeImage(img, height = 480) {
  if (!imageReady(img) || typeof document === 'undefined') return null;
  const key = `${img.src}|${height}`;
  let c = softCache.get(key);
  if (c) return c;
  const h = height;
  const w = Math.round((img.naturalWidth / img.naturalHeight) * h);
  c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0, w, h);
  // 楕円の内側を残し、外へ向かって透明にする
  x.globalCompositeOperation = 'destination-in';
  x.save();
  x.translate(w / 2, h * 0.47);
  x.scale(w / 2, h / 2);
  const g = x.createRadialGradient(0, 0, 0.55, 0, 0, 1);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g;
  x.fillRect(-1, -1, 2, 2);
  x.restore();
  softCache.set(key, c);
  return c;
}
