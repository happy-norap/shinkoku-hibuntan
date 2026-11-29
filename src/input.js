// 入力（キーボード・タッチ）。どちらも「押している間だけ有効」の方式。
const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
};

/** Pointer Capture を外す（もう外れていれば何もしない） */
function releaseCapture(el, pointerId) {
  if (pointerId === null || pointerId === undefined) return;
  try {
    if (!el.hasPointerCapture || el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
  } catch (_) { /* ignore */ }
}

export class Input {
  constructor() {
    this.held = [];          // 押されている方向キー（後に押したものが優先）
    this.keyBarrier = false;
    this.touchDir = null;
    this.touchBarrier = false;
    this.restartRequested = false;
    this.decoyRequests = 0; // ヒトガタボタンが押された回数（1回の押下 = 1操作）
    this.talismanRequests = 0; // 護符ボタンが押された回数
    this.keyCircle = false;    // 円陣（長押し）
    this.touchCircle = false;
    this.barrierLock = false;  // 会話の終了直後: Space のキーリピートを結界にしない（releaseAfterTalk）
    // 強制解除（画面の回転・pointercancel・フォーカス喪失・ページの非表示）で円陣を離したとき true。
    // メインループが consumeCircleAbort() で取り出し、確定（releaseCircle）ではなく中断（interruptCircle）にする
    this.circleAbort = false;
    this.lastForcedRelease = null; // 最後の強制解除の理由（確認用）
    this.pointerResets = [];       // タッチ部品ごとの「指の記録・Pointer Capture・押下表示」を消す処理
  }

  attachKeyboard(target) {
    target.addEventListener('keydown', (e) => {
      const d = KEYMAP[e.code];
      if (d) {
        e.preventDefault();
        if (!this.held.includes(d)) this.held.push(d);
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        // 会話を閉じた Space を押したまま（キーリピート）では結界にしない。押し直せば有効
        if (this.barrierLock && e.repeat) return;
        this.barrierLock = false;
        this.keyBarrier = true;
        return;
      }
      if (e.code === 'KeyR' && !e.repeat) {
        e.preventDefault();
        this.restartRequested = true;
        return;
      }
      if (e.code === 'KeyZ') {
        e.preventDefault();
        if (!e.repeat) this.decoyRequests++; // 押しっぱなしのキーリピートでは反応しない
        return;
      }
      if (e.code === 'KeyC' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        // 円陣: 押している間だけ詠唱（Shift+C は開発者用の操作なので除外）
        e.preventDefault();
        this.keyCircle = true;
        return;
      }
      if (e.code === 'KeyX') {
        e.preventDefault();
        if (!e.repeat) this.talismanRequests++;
      }
    });
    target.addEventListener('keyup', (e) => {
      const d = KEYMAP[e.code];
      if (d) {
        e.preventDefault();
        this.held = this.held.filter((h) => h !== d);
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        this.keyBarrier = false;
        this.barrierLock = false;
        return;
      }
      if (e.code === 'KeyC') {
        e.preventDefault();
        this.keyCircle = false;
      }
    });
    // フォーカスが外れたら押しっぱなし扱いを解除（意図しない移動を防ぐ）。
    // 強制解除なので、詠唱中の円陣は確定せず中断になる
    window.addEventListener('blur', () => this.forceRelease('blur'));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.forceRelease('hidden');
    });
  }

  /**
   * 強制的な入力解除（画面の回転・レイアウトの切り替え・フォーカス喪失・ページの非表示）。
   * すべてのキー・タッチの押下を離し、指の記録・Pointer Capture・押下表示も消す（同じ指の続きの操作は受け付けない。
   * 押し直せばすぐ操作できる）。詠唱中の円陣は「中断」の印を付ける（離したことによる確定にはしない）。
   * 回転と pointercancel のどちらが先に来ても、最初の解除で印が付き、後の解除は何もしない。
   * @param {string} [reason]
   */
  forceRelease(reason = 'forced') {
    if (this.circleHeld) this.circleAbort = true;
    for (const reset of this.pointerResets) reset();
    this.releaseAll();
    this.lastForcedRelease = reason;
  }

  /** 強制解除で円陣が離されたか（取り出すと false に戻る） */
  consumeCircleAbort() {
    const a = this.circleAbort;
    this.circleAbort = false;
    return a;
  }

  /**
   * 会話の終了時: 押しっぱなしの入力を離し、Space（結界）は一度キーを離すまで無効にする
   * （会話を送った Space のキーリピートで、意図しない結界を作らない）
   */
  releaseAfterTalk() {
    this.releaseAll();
    this.barrierLock = true;
    this.decoyRequests = 0;
    this.talismanRequests = 0;
  }

  releaseAll() {
    this.held = [];
    this.keyBarrier = false;
    this.touchDir = null;
    this.touchBarrier = false;
    this.keyCircle = false;
    this.touchCircle = false;
  }

  /**
   * 方向パッド。1本の指でパッド上をスライドすると方向が切り替わる。
   * 中央付近（遊び）では停止。
   */
  attachDpad(el) {
    let pointerId = null;
    const setDir = (dir) => {
      this.touchDir = dir;
      el.dataset.dir = dir || '';
    };
    const update = (e) => {
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const dead = r.width * 0.12;
      if (Math.hypot(dx, dy) < dead) { setDir(null); return; }
      if (Math.abs(dx) > Math.abs(dy)) setDir(dx > 0 ? 'right' : 'left');
      else setDir(dy > 0 ? 'down' : 'up');
    };
    const end = (e) => {
      if (e.pointerId !== pointerId) return;
      pointerId = null;
      setDir(null);
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (pointerId !== null) return;
      pointerId = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      update(e);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId === pointerId) update(e);
    });
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
    // 強制解除: 指の記録・Pointer Capture・押下表示を消す（以後、その指の移動・離しは無視する）
    this.pointerResets.push(() => {
      const id = pointerId;
      pointerId = null;
      setDir(null);
      releaseCapture(el, id);
    });
  }

  /**
   * 押している間だけ true になるボタン。
   * onChange(v, forced): forced は指を離した（pointerup）のではなく、取り消された（pointercancel・
   * Pointer Capture の喪失）ときに true
   */
  attachHoldButton(el, onChange) {
    let pointerId = null;
    const set = (v, forced = false) => {
      el.classList.toggle('active', v);
      onChange(v, forced);
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (pointerId !== null) return;
      pointerId = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      set(true);
    });
    const end = (e) => {
      if (e.pointerId !== pointerId) return;
      pointerId = null;
      set(false, e.type !== 'pointerup');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
    // 強制解除: 押下表示を消し、指の記録・Pointer Capture を捨てる（状態は forceRelease がまとめて離す）
    this.pointerResets.push(() => {
      const id = pointerId;
      pointerId = null;
      el.classList.remove('active');
      releaseCapture(el, id);
    });
  }

  attachBarrierButton(el) {
    this.attachHoldButton(el, (v) => { this.touchBarrier = v; });
  }

  /**
   * 円陣ボタン（押している間だけ詠唱、指を離すと確定）。
   * 指が取り消された（pointercancel など）ときは確定せず、詠唱の中断にする
   */
  attachCircleButton(el) {
    this.attachHoldButton(el, (v, forced) => {
      if (!v && forced && this.circleHeld) {
        this.circleAbort = true;
        this.lastForcedRelease = 'pointercancel';
      }
      this.touchCircle = v;
    });
  }

  /** 円陣のボタン・キーが押されているか */
  get circleHeld() {
    return this.keyCircle || this.touchCircle;
  }

  /**
   * 道具ボタン（ヒトガタ・護符）。指が触れた瞬間に1回だけ操作する。
   * 長押ししても繰り返さず、指を離すまで同じ指では再度反応しない。
   * @param {'decoy'|'talisman'} [kind]
   */
  attachTapButton(el, kind = 'decoy') {
    let pointerId = null;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (pointerId !== null) return;
      pointerId = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      el.classList.add('pressed');
      if (kind === 'talisman') this.talismanRequests++;
      else this.decoyRequests++;
    });
    const end = (e) => {
      if (e.pointerId !== pointerId) return;
      pointerId = null;
      el.classList.remove('pressed');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
    // 強制解除: 押下表示・指の記録を消す（既に数えた操作は取り消さない。発動済みの法具はそのまま）
    this.pointerResets.push(() => {
      const id = pointerId;
      pointerId = null;
      el.classList.remove('pressed');
      releaseCapture(el, id);
    });
  }

  /** 前回から押された道具ボタンの回数を取り出す（1フレームで最大1回に丸める） */
  consumeDecoy() {
    const n = this.decoyRequests;
    this.decoyRequests = 0;
    return n > 0;
  }

  consumeTalisman() {
    const n = this.talismanRequests;
    this.talismanRequests = 0;
    return n > 0;
  }

  requestRestart() {
    this.restartRequested = true;
  }

  consumeRestart() {
    const r = this.restartRequested;
    this.restartRequested = false;
    return r;
  }

  /** ゲームに渡す入力状態 */
  state() {
    return {
      dir: this.touchDir || this.held[this.held.length - 1] || null,
      barrier: this.keyBarrier || this.touchBarrier,
    };
  }
}
