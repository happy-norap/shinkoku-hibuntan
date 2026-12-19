// 戦闘前・戦闘後の会話の表示（DOM）。進行は TalkDirector / TalkScene が持ち、ここは表示と入力の受け付けだけ。
// プレイエリア（#frame）の中に重ねる: 背景は実際の戦闘フィールド（canvas）のまま。
//   左: 主人公の立ち絵 / 右: 神使・神霊の立ち絵（下端は会話ウインドウの背後）/ 下: 会話ウインドウ
// 会話中はこの層が入力を受け取る（クリック・タップで次へ）。方向パッド・法具ボタン（#controls）は覆わない。
// スマートフォン横画面（setLayoutMode('landscape')）: 層は #frame の中のまま、CSS で画面全体（セーフエリアの内側）に広げ、
//   立ち絵の位置・大きさは TALK_CONFIG.LANDSCAPE（画面全体に対する割合）で決める。会話の進行・演出の状態には触れない。
import { tr } from '../i18n.js?v=0.10.0-beta';
import { TALK_CONFIG } from './talkData.js?v=0.10.0-beta';
import { requestImage, whenDecoded, IMAGE_PRIORITY } from '../images.js?v=0.10.0-beta';

export class TalkView {
  /**
   * @param {HTMLElement} frame プレイエリア（#frame）
   * @param {import('./talk.js').TalkDirector} director
   */
  constructor(frame, director, config = TALK_CONFIG) {
    this.director = director;
    this.cfg = config;
    this.root = el('div', 'talk-root');
    this.root.hidden = true;
    const C = config.COLORS;
    this.root.style.setProperty('--talk-bg', C.BG);
    this.root.style.setProperty('--talk-border', C.BORDER);
    this.root.style.setProperty('--talk-name', C.NAME);
    this.root.style.setProperty('--talk-text', C.TEXT);
    this.root.style.setProperty('--talk-speaker-fade', `${config.SPEAKER_FADE}s`);

    this.sides = {};
    for (const side of ['left', 'right']) {
      const box = el('div', `talk-portrait talk-${side}`);
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      const ph = el('div', 'talk-ph'); // 画像が読み込めないときの仮表示
      box.append(img, ph);
      this.root.appendChild(box);
      this.sides[side] = { box, img, ph, src: null, failed: false, key: '', token: 0, shownSrc: null, fallback: false };
      img.addEventListener('load', () => {
        this.applyAspect(side);
        // 横画面は縦横比で位置・大きさが変わるので、次の update で置き直す
        if (this.mode === 'landscape') { this.sides[side].key = ''; this.key = ''; }
      });
      img.hidden = true;
      ph.hidden = true;
    }

    this.win = el('div', 'talk-window');
    this.win.setAttribute('role', 'dialog');
    this.nameEl = el('div', 'talk-name');
    this.textEl = el('div', 'talk-text');
    const foot = el('div', 'talk-foot');
    this.progEl = el('span', 'talk-progress');
    this.nextBtn = el('button', 'talk-next');
    this.nextBtn.type = 'button';
    this.nextBtn.tabIndex = -1;
    this.skipBtn = el('button', 'talk-skip');
    this.skipBtn.type = 'button';
    this.skipBtn.tabIndex = -1;
    this.skipBtn.textContent = tr('talk.skip');
    foot.append(this.progEl, this.nextBtn);
    this.win.append(this.skipBtn, this.nameEl, this.textEl, foot);
    this.root.appendChild(this.win);

    // 戦闘後の浄化演出の層（会話の層の下: 右へ移動した立ち絵の下端は会話ウインドウの背後になる）
    this.fxRoot = el('div', 'talk-fx');
    this.fxRoot.hidden = true;
    this.fxBox = el('div', 'talk-portrait talk-fx-portrait');
    this.fxImg = document.createElement('img');
    this.fxImg.alt = '';
    this.fxImg.draggable = false;
    this.fxPh = el('div', 'talk-ph');
    this.fxPh.hidden = true;
    this.fxBox.append(this.fxImg, this.fxPh);
    this.fxLight = el('div', 'talk-fx-light');
    this.fxRoot.append(this.fxBox, this.fxLight);
    this.fxImg.hidden = true;
    this.fx = { src: null, failed: false, key: '', token: 0, shownSrc: null, fallback: false, img: this.fxImg, ph: this.fxPh };
    this.fxImg.addEventListener('load', () => {
      const { naturalWidth: w, naturalHeight: h } = this.fxImg;
      if (w > 0 && h > 0) this.fxBox.style.aspectRatio = `${w} / ${h}`;
    });
    // 戦闘後の背景の暗転（半透明の黒）。重なり順: 戦闘フィールド < 暗転 < 立ち絵 < 浄化の光 < 会話ウインドウ
    // 立ち絵・光・会話ウインドウはこの層より手前なので暗くならない
    this.dimEl = el('div', 'talk-dim');
    this.dimEl.hidden = true;
    if (config.DIM && config.DIM.COLOR) this.dimEl.style.background = config.DIM.COLOR;
    frame.appendChild(this.dimEl);
    frame.appendChild(this.fxRoot);
    frame.appendChild(this.root);

    // 画像の読み込み待ちの表示（控えめ。待ちが長いときだけ）
    this.loadEl = el('div', 'img-loading');
    this.loadEl.hidden = true;
    this.loadEl.setAttribute('role', 'status');
    this.loadEl.textContent = (config.LOAD && config.LOAD.NOTE) || '';
    frame.appendChild(this.loadEl);

    // 頼んだ立ち絵（src → images.js の entry。画像の実体は images.js のキャッシュ）。読み込みの失敗も「終わった」とみなす（進行を止めない）
    this.cache = new Map();

    this.onAdvance = () => director.advance();
    this.onSkip = () => director.skip();
    // セリフの文字の入れ方（main.js が異聞之巻の用語リンク付きに差し替える。既定は文字だけ）
    this.renderText = (target, v) => { target.textContent = v.text; };
    // 会話の層のどこをクリック・タップしても次へ（SKIP は別）。下の canvas・ゲームへは伝えない
    this.root.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!this.director.active) return;
      if (e.target === this.skipBtn) this.onSkip();
      else this.onAdvance();
    });
    this.key = '';
    this.sceneRef = null;
    this.mode = 'default'; // 'default'（PC・縦画面: フィールドの枠の中）| 'landscape'
  }

  /**
   * 画面の種類・大きさが変わったとき（main.js の layout から）。
   * 表示の位置だけを次の update で計算し直す（会話の行・フェード・浄化演出の進行はそのまま）
   * @param {string} mode 'landscape' なら横画面の配置。それ以外は従来の配置
   */
  setLayoutMode(mode) {
    const m = mode === 'landscape' ? 'landscape' : 'default';
    this.mode = m;
    for (const n of [this.root, this.fxRoot, this.dimEl]) n.dataset.layout = m;
    this.key = '';
    for (const side of ['left', 'right']) this.sides[side].key = '';
  }

  /**
   * 立ち絵の高さ・横位置・下端（いずれも層の大きさに対する割合）と浄化演出の中心。
   * 横画面: 縦横比を保ったまま、幅が MAX_W を超えるときは高さを縮め、画面の左右の端からはみ出さないように横位置を寄せる
   * @param {'left'|'right'} side
   * @param {object} L layout（描画側の設定）
   * @param {number} aspect 画像の幅 / 高さ
   * @param {HTMLElement} layer 立ち絵を置く層
   */
  geometry(side, L, aspect, layer) {
    const cfg = this.cfg;
    const LS = this.mode === 'landscape' ? cfg.LANDSCAPE : null;
    if (!LS) {
      const P = cfg.PURIFY || {};
      return { h: cfg.PORTRAIT_HEIGHT * L.scale, x: cfg.BASE_X[side] + L.x, b: cfg.BASELINE + L.y, cx: P.CENTER_X, cy: P.CENTER_Y };
    }
    let h = LS.PORTRAIT_HEIGHT * L.scale;
    let x = LS.BASE_X[side] + L.x;
    const W = layer.clientWidth || window.innerWidth || 1;
    const H = layer.clientHeight || window.innerHeight || 1;
    const r = (H / W) * (aspect > 0 ? aspect : 0.75); // 高さ 1（層の高さと同じ）のときの幅（層の幅に対する割合）
    if (LS.MAX_W > 0 && h * r > LS.MAX_W) h = LS.MAX_W / r;
    const w = h * r;
    const edge = LS.EDGE || 0;
    const lo = edge + L.anchorX * w;
    const hi = 1 - edge - (1 - L.anchorX) * w;
    x = lo <= hi ? Math.min(hi, Math.max(lo, x)) : 0.5;
    const P = LS.PURIFY || cfg.PURIFY || {};
    return { h, x, b: LS.BASELINE + L.y, cx: P.CENTER_X, cy: P.CENTER_Y };
  }

  /** 画像の縦横比を保つ（幅 = 高さ × 縦横比） */
  applyAspect(side) {
    const s = this.sides[side];
    const { naturalWidth: w, naturalHeight: h } = s.img;
    if (w > 0 && h > 0) s.box.style.aspectRatio = `${w} / ${h}`;
  }

  /** 立ち絵を先読みする（ステージの開始時）。読み込めなくても何もしない */
  preload(srcs, priority = IMAGE_PRIORITY.POST) {
    for (const src of srcs) {
      const e = requestImage(src, priority);
      if (e) this.cache.set(src, e);
    }
  }

  /**
   * その画像を表示できるか（読み込みとデコードが終わった。失敗で終わったものも true）。先読みしていなければ今から読み込む。
   * 浄化演出の切り替え先は、演出の img への反映（デコード）まで終わってから true
   */
  imageReady(src) {
    if (!src) return true;
    const e = this.cache.get(src);
    if (!e || !e.done) {
      if (!e || e.priority > IMAGE_PRIORITY.NOW) this.preload([src], IMAGE_PRIORITY.NOW);
      return !!(this.cache.get(src) || {}).done;
    }
    const fx = this.fx;
    if (e.ok && fx.src === src && !this.fxRoot.hidden && fx.shownSrc !== src && !fx.failed) return false;
    return true;
  }

  /**
   * img に画像を出す。読み込みとデコードが終わるまでは出さない（途中までの画像を見せない）。
   * 待つ間は前の画像も出さない。失敗・待ちきれなかったとき（fallback）は仮の枠。後から届いたら差し替える
   * @param {object} s { img, ph, token, shownSrc, failed, fallback }
   */
  showImage(s, src) {
    const token = ++s.token; // 古い読み込みの結果を今の表示に反映しない
    s.failed = false;
    s.shownSrc = null;
    s.img.hidden = true;
    s.ph.hidden = !!src && !s.fallback;
    if (!src) {
      s.img.removeAttribute('src');
      return;
    }
    const e = requestImage(src, IMAGE_PRIORITY.NOW);
    this.cache.set(src, e);
    e.whenDone(() => {
      if (token !== s.token) return;
      if (!e.ok) {
        s.failed = true;
        s.ph.hidden = false;
        return;
      }
      if (s.img.getAttribute('src') !== src) s.img.src = src;
      whenDecoded(s.img, (ok) => {
        if (token !== s.token) return;
        if (!ok) { s.failed = true; s.ph.hidden = false; return; }
        s.shownSrc = src;
        s.img.hidden = false;
        s.ph.hidden = true;
      });
    });
  }

  /** 毎フレーム呼ぶ。表示内容が変わったときだけ DOM を書き換える */
  update() {
    const v = this.director.view;
    const scene = this.director.scene;
    const fv = this.director.fxView;
    const dim = this.director.dim || 0;
    this.dimEl.hidden = !(dim > 0);
    if (dim > 0) this.dimEl.style.opacity = dim.toFixed(4);
    this.updateFx(fv, v);
    const L = this.cfg.LOAD;
    this.loadEl.hidden = !(L && this.director.loadingT > L.NOTE_DELAY);
    if (!v || v.state === 'waiting') {
      // 会話が無い・ステージタイトルの終了待ち: 立ち絵も会話ウインドウも出さない
      if (!this.root.hidden) {
        this.root.hidden = true;
        this.key = '';
        this.sceneRef = null;
        for (const side of ['left', 'right']) this.setPortrait(side, null);
      }
      return;
    }
    if (scene !== this.sceneRef) {
      // 新しい会話: 前の会話の立ち絵・文章を残さない
      this.sceneRef = scene;
      this.key = '';
    }
    // 浄化演出から会話へ移る間（G）は、右の立ち絵は演出の層の立ち絵が受け持つ（同じ画像が中央から右へ移動する）
    this.sides.right.box.classList.toggle('fx-hold', !!fv);
    this.root.hidden = false;
    this.root.style.opacity = String(v.fade);
    this.root.classList.toggle('closing', v.state !== 'open');
    const key = `${v.id}|${v.index}|${v.state === 'open'}`;
    if (key === this.key) return;
    this.key = key;
    this.root.dataset.phase = v.phase;
    this.nameEl.textContent = v.name;
    this.nameEl.hidden = !v.name;
    this.renderText(this.textEl, v);
    this.progEl.textContent = `${v.index + 1} / ${v.total}`;
    this.nextBtn.textContent = v.last ? tr('talk.close') : tr('talk.next');
    this.skipBtn.hidden = v.state !== 'open';
    this.setPortrait('left', v.left);
    this.setPortrait('right', v.right);
  }

  /** 立ち絵: 位置・倍率・反転は layout（描画側の設定）で決める。読み込めなければ仮の枠 */
  setPortrait(side, p) {
    const s = this.sides[side];
    if (!p) {
      s.box.hidden = true;
      s.key = '';
      return;
    }
    s.fallback = !!(this.director.scene && this.director.scene.timedOut);
    if (s.fallback && !s.shownSrc) s.ph.hidden = false;
    s.box.hidden = false;
    s.box.style.opacity = String(p.alpha);
    s.box.classList.toggle('speaking', p.speaking);
    const L = p.layout;
    const key = `${p.id}|${p.src}|${L.scale}|${L.x}|${L.y}|${L.flip}|${L.anchorX}|${L.anchorY}`;
    if (key === s.key) return;
    s.key = key;
    s.box.style.setProperty('--pc', p.color);
    s.ph.textContent = p.glyph;
    if (p.src !== s.src) {
      s.src = p.src;
      s.box.style.aspectRatio = '3 / 4';
      this.showImage(s, p.src);
      if (p.src && s.img.getAttribute('src') === p.src && s.img.complete && s.img.naturalWidth) this.applyAspect(side);
    } else if (s.failed && requestImage(p.src).state !== 'failed') {
      this.showImage(s, p.src); // 失敗した画像の読み直しが始まった
    }
    const nw = s.img.naturalWidth;
    const nh = s.img.naturalHeight;
    const aspect = p.src && !s.failed && s.img.complete && nw > 0 && nh > 0 ? nw / nh : 0.75;
    const g = this.geometry(side, L, aspect, this.root);
    s.box.style.height = `${g.h * 100}%`;
    s.box.style.left = `${g.x * 100}%`;
    s.box.style.bottom = `${g.b * 100}%`;
    s.box.style.transform = `translate(${-L.anchorX * 100}%, ${(1 - L.anchorY) * 100}%)${L.flip ? ' scaleX(-1)' : ''}`;
    s.box.dataset.id = p.id;
    s.box.dataset.expression = p.expression;
  }

  /**
   * 浄化演出の表示: 中央の立ち絵（穢れた姿 → 白い光の中で正気に戻った姿）と白い光。
   * G では立ち絵が中央から会話の右の位置へ移動し、不透明度も会話の右の立ち絵（話者 / 聞き手）に合わせる
   */
  updateFx(fv, v) {
    if (!fv) {
      if (!this.fxRoot.hidden) {
        this.fxRoot.hidden = true;
        this.fx.key = '';
        this.fx.fallback = false;
        this.fxRoot.dataset.phase = '';
      }
      return;
    }
    const P = this.cfg.PURIFY;
    this.fxRoot.hidden = false;
    this.fxRoot.dataset.phase = fv.phase;
    const L = fv.layout;
    const fw = this.fxImg.naturalWidth;
    const fh = this.fxImg.naturalHeight;
    const aspect = fv.src && !this.fx.failed && fv.src === this.fx.src && fw > 0 && fh > 0 ? fw / fh : 0.75;
    const g = this.geometry('right', L, aspect, this.fxRoot);
    const h = g.h;
    // 中央（立ち絵の中心が CENTER_X, CENTER_Y）→ 会話の右の位置
    const cx = g.cx;
    const cb = 1 - g.cy - h / 2 + (1 - L.anchorY) * h;
    const rx = g.x;
    const rb = g.b;
    const s = fv.slide;
    const left = cx + (rx - cx) * s;
    const bottom = cb + (rb - cb) * s;
    const target = v && v.right ? v.right.alpha : 1;
    const alpha = fv.alpha * (1 + (target - 1) * s);
    const box = this.fxBox;
    box.style.opacity = String(alpha);
    box.style.height = `${h * 100}%`;
    box.style.left = `${left * 100}%`;
    box.style.bottom = `${bottom * 100}%`;
    box.style.transform = `translate(${-L.anchorX * 100}%, ${(1 - L.anchorY) * 100}%)${L.flip ? ' scaleX(-1)' : ''}`;
    box.style.filter = fv.glow > 0 ? `brightness(${(1 + fv.glow).toFixed(3)})` : '';
    box.style.setProperty('--pc', fv.color);
    this.fxPh.textContent = fv.glyph;
    this.fx.fallback = !!fv.timedOut;
    if (this.fx.fallback && !this.fx.shownSrc) this.fxPh.hidden = false;
    if (fv.src !== this.fx.src) {
      this.fx.src = fv.src;
      this.showImage(this.fx, fv.src);
      const { naturalWidth: w, naturalHeight: hh } = this.fxImg;
      if (this.fxImg.getAttribute('src') === fv.src && this.fxImg.complete && w > 0) box.style.aspectRatio = `${w} / ${hh}`;
    } else if (this.fx.failed && requestImage(fv.src).state !== 'failed') {
      this.showImage(this.fx, fv.src);
    }
    box.dataset.expression = fv.expression;
    // 白い光: 立ち絵の中心から広がる（spread 1 で画面の最も遠い隅まで真っ白）
    const soft = Math.max(0.01, P.SOFT || 0);
    const outer = fv.spread * (1 + soft);
    const inner = outer - soft;
    const lx = left * 100;
    const ly = (1 - (bottom - (1 - L.anchorY) * h) - h / 2) * 100; // 立ち絵の見た目の中心（上から）
    this.fxLight.style.opacity = String(fv.white);
    this.fxLight.style.background = fv.white > 0
      ? `radial-gradient(circle farthest-corner at ${lx.toFixed(2)}% ${ly.toFixed(2)}%, #fff ${(inner * 100).toFixed(2)}%, rgba(255,255,255,0) ${(outer * 100).toFixed(2)}%)`
      : 'none';
  }

  /** テスト・開発用: 浄化演出の表示内容 */
  get fxShown() {
    if (this.fxRoot.hidden) return null;
    return {
      phase: this.fxRoot.dataset.phase,
      src: this.fx.src,
      failed: this.fx.failed,
      expression: this.fxBox.dataset.expression,
      opacity: +this.fxBox.style.opacity,
      white: +this.fxLight.style.opacity,
      left: parseFloat(this.fxBox.style.left),
      bottom: parseFloat(this.fxBox.style.bottom),
      height: parseFloat(this.fxBox.style.height),
    };
  }

  /** テスト・開発用: いま表示している内容 */
  /** テスト・開発用: 背景の暗転の不透明度（表示していなければ 0） */
  get dimShown() {
    return this.dimEl.hidden ? 0 : +this.dimEl.style.opacity;
  }

  get shown() {
    const side = (k) => {
      const s = this.sides[k];
      return s.box.hidden ? null : { src: s.src, opacity: +s.box.style.opacity, failed: s.failed, id: s.box.dataset.id, expression: s.box.dataset.expression };
    };
    return { visible: !this.root.hidden, name: this.nameEl.textContent, text: this.textEl.textContent, progress: this.progEl.textContent, left: side('left'), right: side('right') };
  }
}

function el(tag, cls) {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}
