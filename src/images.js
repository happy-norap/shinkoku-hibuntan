// 画像の読み込みと描画の共通処理（ゲーム・会話・図鑑・救出演出・エンディングで共用）。
// - 同じパスの画像は 1 回だけ読み込む（先読みした画像をそのまま使える）
// - 優先順位つきの待ち行列で読む（同時に読むのは少しだけ。優先度の高い画像・BGM の通信を妨げない）
// - 「準備できた」= 読み込みとデコードが終わった。失敗・時間切れは 'failed'（呼び出し側は代わりの表示にする）
// - 縦横比を保って描く（cover = 枠を埋めてはみ出しを切る / contain = 枠に収める）

/** 優先順位（小さいほど先） */
export const IMAGE_PRIORITY = {
  OPEN: -1,      // 画面を開いた人が待っている 1 枚（法術之巻の図・法具解放）。先読みの枠とは別に 1 枚だけ、新しく頼んだものから読む
  NOW: 0,        // いま表示する・戦闘前の会話の立ち絵
  BACKGROUND: 1, // 戦闘の背景
  POST: 2,       // 浄化演出・戦闘後の会話の立ち絵
  LATER: 3,      // 救出演出・法具の解放・鎮静後の背景・エンディング
  NEXT: 4,       // 次のステージの戦闘前の会話の立ち絵
  NEXT_BG: 5,    // 次のステージの背景
  STALE: 8,      // 前の場面で頼まれた、まだ始めていない読み込み
};
export const IMAGE_LOADING = {
  MAX: 2,              // 同時に読む枚数
  MAX_BACKGROUND: 1,   // 次のステージの先読み（NEXT 以降）は 1 枚ずつ
  ATTEMPT_TIMEOUT: 90, // 1 回の通信の上限（秒）。超えたら中断して失敗とみなす
  STALL: 30,           // これより長くかかっている読み込みは、優先度の低い画像の開始を妨げない（秒）
  RETRY: 1,            // 失敗したときの自動の再試行の回数
  RETRY_DELAY: 0.8,    // 再試行までの間（秒）
  REQUEST_AGAIN: 10,   // 失敗してからこの時間（秒）がたてば、次に必要になったときにもう一度読む
  DECODE_TIMEOUT: 3,   // デコードの完了を待つ上限（秒。decode() が返らないブラウザへの保険）
};

const cache = new Map(); // src → entry
const active = new Set();
let seq = 0;
let pumpTimer = 0;
const nowSec = () => performance.now() / 1000;

class ImageEntry {
  constructor(src) {
    this.src = src;
    this.state = 'queued'; // 'queued' | 'loading' | 'ready' | 'failed'
    this.priority = IMAGE_PRIORITY.STALE;
    this.seq = seq++;
    this.tries = 0;
    this.startedAt = 0;
    this.failedAt = 0;
    this.listeners = [];
    const img = new Image();
    img.decoding = 'async';
    this.img = img;
    img.addEventListener('load', () => this.onLoad());
    img.addEventListener('error', () => this.onError());
  }

  get ok() { return this.state === 'ready'; }
  get done() { return this.state === 'ready' || this.state === 'failed'; }

  /** 終わったら（成功・失敗とも）呼ぶ。もう終わっていればすぐ呼ぶ */
  whenDone(fn) {
    if (this.done) fn(this);
    else this.listeners.push(fn);
  }

  start() {
    this.state = 'loading';
    this.tries++;
    this.startedAt = nowSec();
    active.add(this);
    const token = this.tries;
    this.timer = setTimeout(() => {
      if (this.state !== 'loading' || this.tries !== token) return;
      this.img.removeAttribute('src'); // 通信を中断する
      this.onError('timeout');
    }, IMAGE_LOADING.ATTEMPT_TIMEOUT * 1000);
    if ('fetchPriority' in this.img) {
      this.img.fetchPriority = this.priority <= IMAGE_PRIORITY.NOW ? 'high' : this.priority >= IMAGE_PRIORITY.LATER ? 'low' : 'auto';
    }
    this.img.src = this.src;
  }

  onLoad() {
    if (this.state !== 'loading') return;
    clearTimeout(this.timer);
    this.loaded = true;
    active.delete(this); // 通信は終わった（デコードの間に次の画像を始めてよい）
    pump();
    const finish = () => {
      if (this.state !== 'loading') return;
      this.state = 'ready';
      this.settle();
    };
    if (!this.img.decode) { finish(); return; }
    const t = setTimeout(finish, IMAGE_LOADING.DECODE_TIMEOUT * 1000);
    this.img.decode().catch(() => {}).then(() => { clearTimeout(t); finish(); });
  }

  onError(reason = 'error') {
    if (this.state !== 'loading') return;
    clearTimeout(this.timer);
    active.delete(this);
    if (this.tries <= IMAGE_LOADING.RETRY) {
      this.state = 'retry';
      setTimeout(() => {
        if (this.state !== 'retry') return;
        this.img.removeAttribute('src');
        this.state = 'queued';
        pump();
      }, IMAGE_LOADING.RETRY_DELAY * 1000);
      pump();
      return;
    }
    this.state = 'failed';
    this.failedAt = nowSec();
    this.img.failed = true;
    console.warn(`[images] 読み込み失敗（${reason}）: ${this.src}（代わりの表示を使います）`);
    this.settle();
    pump();
  }

  settle() {
    const ls = this.listeners;
    this.listeners = [];
    for (const f of ls) { try { f(this); } catch (e) { console.error(e); } }
  }
}

/** 待ち行列から始められるものを始める。優先度の高い画像を読んでいる間は、それより低い画像を始めない */
function pump() {
  clearTimeout(pumpTimer);
  for (;;) {
    let best = null;
    for (const e of cache.values()) {
      if (e.state !== 'queued') continue;
      if (!best || e.priority < best.priority) best = e;
      else if (e.priority === best.priority && (e.priority === IMAGE_PRIORITY.OPEN ? e.seq > best.seq : e.seq < best.seq)) best = e;
    }
    if (!best) return;
    const t = nowSec();
    const live = [...active].filter((e) => t - e.startedAt < IMAGE_LOADING.STALL);
    const limit = best.priority >= IMAGE_PRIORITY.NEXT ? IMAGE_LOADING.MAX_BACKGROUND : IMAGE_LOADING.MAX;
    if (best.priority === IMAGE_PRIORITY.OPEN) {
      // 先読みで枠が埋まっていても待たせない
      if (live.filter((e) => e.priority === IMAGE_PRIORITY.OPEN).length < 1) { best.start(); continue; }
    }
    if (live.length >= limit || live.some((e) => e.priority < best.priority)) {
      // 滞った通信があっても止まらないように、しばらくしたら見直す
      pumpTimer = setTimeout(pump, 5000);
      return;
    }
    best.start();
  }
}

/** 画像を頼む（パスが無ければ null）。同じパスは同じ entry。待っているものは優先度を上げられる */
export function requestImage(src, priority = IMAGE_PRIORITY.NOW) {
  if (!src || typeof Image === 'undefined') return null;
  let e = cache.get(src);
  if (!e) {
    e = new ImageEntry(src);
    cache.set(src, e);
    e.priority = priority;
    pump();
    return e;
  }
  if (e.state === 'failed' && nowSec() - e.failedAt >= IMAGE_LOADING.REQUEST_AGAIN) {
    e.state = 'queued';
    e.tries = 0;
    e.img.failed = false;
    e.img.removeAttribute('src');
    e.priority = priority;
    e.seq = seq++;
    pump();
  } else if (!e.done && priority < e.priority) {
    e.priority = priority;
    e.seq = seq++;
    if (e.state === 'queued') pump();
  }
  return e;
}

/** 場面が変わった: 前の場面で頼まれて、まだ始めていない読み込みを後回しにする（新しい場面で必要なら頼み直す） */
export function demoteQueuedImages() {
  for (const e of cache.values()) {
    if (!e.done && e.state !== 'loading') e.priority = IMAGE_PRIORITY.STALE;
  }
}

/** 画像を読み込む（パスが無ければ null）。同じパスは同じ Image を返す */
export function loadImage(src, priority = IMAGE_PRIORITY.NOW) {
  const e = requestImage(src, priority);
  return e ? e.img : null;
}

/** 先読み（複数可） */
export function preloadImages(srcs, priority = IMAGE_PRIORITY.LATER) {
  for (const s of [srcs].flat(2)) requestImage(s, priority);
}

/** 確認用: 待ち行列の状態 */
export function imageQueueState() {
  return [...cache.values()].map((e) => ({ src: e.src, state: e.state, priority: e.priority, tries: e.tries }));
}

/**
 * <img> に読み込み済みの画像を出す前の待ち: その img の読み込みとデコードが終わったら done(true)、だめなら done(false)。
 * （ブラウザが img のためにもう一度取り直しても、途中までの画像は見せない。decode() が返らないときは読み込みの完了で判断）
 */
export function whenDecoded(img, done) {
  let ended = false;
  let timer = 0;
  const end = (ok) => {
    if (ended) return;
    ended = true;
    clearInterval(timer);
    done(ok);
  };
  const full = () => img.complete && img.naturalWidth > 0;
  if (!img.decode) {
    if (full()) { end(true); return; }
    img.addEventListener('load', () => end(true), { once: true });
    img.addEventListener('error', () => end(false), { once: true });
    return;
  }
  let t = 0;
  timer = setInterval(() => {
    t++;
    if (t >= IMAGE_LOADING.DECODE_TIMEOUT && full()) end(true);
    else if (t >= IMAGE_LOADING.ATTEMPT_TIMEOUT) end(false);
  }, 1000);
  img.decode().then(() => end(true), () => end(full()));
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
