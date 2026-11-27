// BGM の再生と切り替え（クロスフェード）。
// 曲ファイルは src/bgmConfig.js で指定する。src が null の曲・読み込めない曲は鳴らさない（エラーにもならない）。
// ブラウザの自動再生制限（iOS Safari・Android Chrome）があるため、locked: true のときは
// 最初のユーザー操作（unlock()）まで音を出さない。曲の指定（play）は覚えておき、unlock で鳴らし始める。
// iOS Safari は audio.volume を変えられないので、使えるときは Web Audio の GainNode で音量・フェードを掛ける。

export class BgmPlayer {
  /**
   * @param {object} tracks  { 名前: { src, volume, loop, fadeIn, fadeOut } }
   * @param {object} [opts]
   * @param {(src:string)=>HTMLAudioElement} [opts.createAudio] テスト用に差し替え可能
   * @param {()=>AudioContext|null} [opts.createContext] Web Audio の作成（unlock の中で呼ぶ。null なら audio.volume で鳴らす）
   * @param {boolean} [opts.locked] true = unlock() まで鳴らさない（ブラウザの自動再生制限）
   * @param {boolean} [opts.muted]  ミュートの初期値
   */
  constructor(tracks, opts = {}) {
    this.tracks = tracks;
    this.createAudio = opts.createAudio || ((src) => new Audio(src));
    this.createContext = opts.createContext || null;
    this.ctx = null;
    this.locked = !!opts.locked;
    this.muted = !!opts.muted;
    this.hidden = false;      // ページが非表示（バックグラウンド）の間は止める
    this.channels = new Map();
    this.current = null;
    this.failed = new Set();  // 読み込みに失敗した曲（以後は鳴らさない）
  }

  channel(name) {
    const t = this.tracks[name];
    if (!t || !t.src || this.failed.has(name)) return null;
    let ch = this.channels.get(name);
    if (!ch) {
      let audio;
      try { audio = this.createAudio(t.src); } catch (_) { this.failed.add(name); return null; }
      audio.loop = t.loop !== false;
      if ('preload' in audio) audio.preload = 'auto'; // 鳴らす曲だけを読み込む（7 曲をまとめて読まない）
      audio.volume = 0;
      audio.muted = this.muted;
      ch = { name, audio, track: t, vol: 0, target: 0, fadeTime: 1, playing: false, gain: null };
      if (typeof audio.addEventListener === 'function') {
        // 読み込みの失敗: 無音のまま進める（ゲームは止めない）
        audio.addEventListener('error', () => {
          this.failed.add(name);
          ch.playing = false;
          console.warn(`[bgm] failed to load "${name}" (${t.src})`);
        });
        // ループしない曲（エンディング）が終わったら止まった扱い（次に鳴らすときは最初から）
        audio.addEventListener('ended', () => { if (!audio.loop) ch.playing = false; });
      }
      this.connect(ch);
      this.channels.set(name, ch);
    }
    return ch;
  }

  /** Web Audio があれば GainNode につなぐ（iOS でも音量・フェードが効く） */
  connect(ch) {
    if (!this.ctx || ch.gain) return;
    try {
      const src = this.ctx.createMediaElementSource(ch.audio);
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain).connect(this.ctx.destination);
      ch.gain = gain;
      ch.audio.volume = 1;
    } catch (_) { ch.gain = null; }
  }

  /** 実際に出す音量（ミュート・フェードを反映） */
  apply(ch) {
    const v = this.muted ? 0 : ch.vol;
    if (ch.gain) ch.gain.gain.value = v;
    else ch.audio.volume = Math.max(0, Math.min(1, v));
    ch.audio.muted = this.muted;
  }

  start(ch) {
    if (ch.playing || this.locked || this.hidden) return;
    ch.playing = true;
    try {
      const p = ch.audio.play();
      if (p && typeof p.catch === 'function') p.catch(() => { ch.playing = false; }); // 自動再生の拒否: 次の操作で再挑戦
    } catch (_) {
      ch.playing = false;
    }
  }

  /**
   * 指定の曲へ切り替える（今の曲はフェードアウト、次の曲はフェードイン）。同じ曲なら何もしない（再生位置はそのまま）。
   * name = null で無音へ（stop と同じ）。
   * @param {string|null} name
   * @param {{ fade?: number, fadeIn?: number, fadeOut?: number }} [o]
   */
  play(name, { fade, fadeIn, fadeOut } = {}) {
    if (name == null) { this.stop({ fade: fadeOut ?? fade }); return; }
    if (this.current === name) return;
    for (const ch of this.channels.values()) {
      if (ch.name === name) continue;
      ch.target = 0;
      ch.fadeTime = fadeOut ?? fade ?? ch.track.fadeOut ?? 1.5;
    }
    this.current = name;
    const ch = this.channel(name);
    if (!ch) return;
    ch.target = ch.track.volume ?? 0.5;
    ch.fadeTime = fadeIn ?? fade ?? ch.track.fadeIn ?? 1.5;
    this.start(ch);
  }

  stop({ fade } = {}) {
    this.current = null;
    for (const ch of this.channels.values()) {
      ch.target = 0;
      ch.fadeTime = fade ?? ch.track.fadeOut ?? 1.5;
    }
  }

  /**
   * ユーザー操作（タップ・クリック・キー）の中で呼ぶ。自動再生の許可を得て、いまの曲を鳴らす。
   * 何度呼んでもよい（拒否された再生・中断された Web Audio の再開にも使う）
   */
  unlock() {
    this.locked = false;
    if (!this.ctx && this.createContext) {
      try { this.ctx = this.createContext(); } catch (_) { this.ctx = null; }
      if (this.ctx) for (const ch of this.channels.values()) this.connect(ch);
    }
    if (this.ctx && this.ctx.state !== 'running' && typeof this.ctx.resume === 'function') {
      try { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (_) { /* ignore */ }
    }
    const ch = this.current && this.channel(this.current);
    if (ch && !ch.playing) this.start(ch);
  }

  setMuted(m) {
    this.muted = !!m;
    for (const ch of this.channels.values()) this.apply(ch);
  }

  /** ページの表示・非表示（バックグラウンド）。非表示の間は止め、戻ったら今の曲だけを鳴らす（重複しない） */
  setHidden(h) {
    if (this.hidden === !!h) return;
    this.hidden = !!h;
    if (this.hidden) {
      for (const ch of this.channels.values()) {
        if (!ch.playing) continue;
        ch.playing = false;
        try { ch.audio.pause(); } catch (_) { /* ignore */ }
      }
      if (this.ctx && this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
        try { const p = this.ctx.suspend(); if (p && p.catch) p.catch(() => {}); } catch (_) { /* ignore */ }
      }
    } else {
      // フェードアウト中だった曲は鳴らし直さない（止めたまま）。今の曲だけを再開
      for (const ch of this.channels.values()) {
        if (ch.name !== this.current) { ch.vol = 0; this.apply(ch); }
      }
      if (this.ctx && typeof this.ctx.resume === 'function') {
        try { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (_) { /* ignore */ }
      }
      const ch = this.current && this.channel(this.current);
      if (ch) this.start(ch);
    }
  }

  /** 鳴っている（再生中の）曲の名前（テスト・開発者表示用） */
  get audible() {
    return [...this.channels.values()].filter((ch) => ch.playing).map((ch) => ch.name);
  }

  /** 毎フレーム呼ぶ。音量を目標値へ近づけ、無音になった曲は止める */
  update(dt) {
    if (this.hidden) return;
    for (const ch of this.channels.values()) {
      const full = ch.track.volume ?? 0.5;
      const step = (full / Math.max(0.01, ch.fadeTime)) * dt;
      if (ch.vol < ch.target) ch.vol = Math.min(ch.target, ch.vol + step);
      else if (ch.vol > ch.target) ch.vol = Math.max(ch.target, ch.vol - step);
      this.apply(ch);
      if (ch.vol === 0 && ch.target === 0 && ch.playing) {
        ch.playing = false;
        try { ch.audio.pause(); ch.audio.currentTime = 0; } catch (_) { /* ignore */ }
      }
    }
  }
}
