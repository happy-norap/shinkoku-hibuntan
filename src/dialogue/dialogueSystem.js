// 会話・カットイン・イベント口上の進行（DOM 非依存。テストから直接動かせる）。
//
// - ストーリー会話（story）: ゲームを止める。advance() で次のセリフへ。終わったら次の進行へ戻る
// - 戦闘中セリフ（battle）: ゲームは止めない。一定時間で自動的に消える。優先度と待機キューで重なりを整理
// - 特殊イベント口上（event）: ゲームは止めない。複数行を自動で進め、終わると完了通知。
//   口上の間だけ指定した敵の AI を止められる（pauseEnemies）。終わるまで次のイベントへ進まない（exclusive）
//
// ゲームからは notify(type, payload) で出来事を知らせる（observeGame がゲームのイベントを翻訳する）。
// 出来事の通知: on(type, fn) で受け取る（'dialogue_completed' / 'dialogue_started' / 'dialogue_interrupted' /
// 'dialogue_dropped' / onComplete に書いたイベント名）。drainEvents() でもまとめて取り出せる。
import { DIALOGUES, DIALOGUE_CONFIG, PRIORITY, SPEAKERS, PORTRAITS } from './dialogueData.js?v=0.10.0-beta';

const DEFAULT_PRIORITY = { story: PRIORITY.STORY, battle: PRIORITY.NORMAL, event: PRIORITY.PHASE };

/** ゲームのイベント → 敵のスキル（enemy_skill_used）。新しい敵のスキルはここに 1 行足す */
export const SKILL_EVENTS = {
  ochiSlash: { enemyType: 'ochimusha', skill: 'slash' },
  ochiSweepCharge: { enemyType: 'ochimusha', skill: 'sweep' },
  ochiRoar: { enemyType: 'ochimusha', skill: 'roar' },
  onmyoChant: { enemyType: 'onmyoji', skill: 'summon' },
  onmyoRoar: { enemyType: 'onmyoji', skill: 'curse' },
  goddessThunder: { enemyType: 'goddess', skill: 'thunder' },
  goddessPitfall: { enemyType: 'goddess', skill: 'pitfall' },
  goddessFog: { enemyType: 'goddess', skill: 'mist' },
  goddessPreserve: { enemyType: 'goddess', skill: 'territory_preservation' },
};

/** ゲームのイベント → 任意のゲームイベント（game_event { name }） */
export const GAME_EVENTS = {
  deityAppear: 'goddess_appear',
};

export class DialogueSystem {
  /**
   * @param {object} [opts]
   * @param {object[]} [opts.dialogues] 会話データ（既定は DIALOGUES）
   * @param {object} [opts.config]      DIALOGUE_CONFIG の上書き
   * @param {boolean} [opts.dev]        開発者モード（devOnly の会話も有効）
   */
  constructor(opts = {}) {
    this.cfg = { ...DIALOGUE_CONFIG, ...(opts.config || {}) };
    this.dev = !!opts.dev;
    // 立ち絵の状態（立ち絵 ID → 'corrupted' | 'normal' | null）。表示だけに使う
    this.portraitExpression = opts.portraitExpression || null;
    // 口上の候補を選ぶ乱数（戦闘 AI の game.rng・Math.random とは別。ここで引いても戦闘の乱数の並びは変わらない）
    this.lineRng = typeof opts.lineRng === 'function' ? opts.lineRng : lineRandom(opts.lineSeed ?? Date.now());
    this.defs = new Map();
    for (const d of opts.dialogues || DIALOGUES) this.defs.set(d.id, d);
    this.listeners = new Map();
    this.events = [];
    this.everFired = new Set(); // persist: true の会話（リスタートしても残る）
    this.time = 0;
    this.stageId = null;
    this.resetStage(null);
  }

  // ------------------------------------------------------------ ステージ
  /** ステージの開始・切り替え・リスタート: 表示中・待機中のセリフと発動履歴を捨てる */
  resetStage(stageId) {
    if (this.battle) this.finishEntry(this.battle, 'discarded');
    if (this.story) this.finishEntry(this.story, 'discarded');
    this.stageId = stageId;
    this.story = null;
    this.storyQueue = [];
    this.battle = null;
    this.queue = [];
    this.fired = new Map();        // id → 最後に発動した時刻（この挑戦の中）
    this.lastPercent = 0;          // 浄化率（閾値を跨いだ瞬間の判定用）
    this.countedKills = new WeakSet(); // 同じ敵の討伐を二度数えない
    this.seenTypes = new Set();    // このステージで見た敵の種類（全滅の判定用）
    this.wipedGroups = new Set();
    this.hpSeen = new WeakMap();   // 敵 → 前回の HP 割合
  }

  // ------------------------------------------------------------ 通知
  on(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
    return () => this.off(type, fn);
  }

  off(type, fn) {
    const l = this.listeners.get(type);
    if (l) this.listeners.set(type, l.filter((f) => f !== fn));
  }

  emit(type, payload = {}) {
    const ev = { type, ...payload };
    this.events.push(ev);
    for (const fn of this.listeners.get(type) || []) fn(ev);
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ------------------------------------------------------------ 状態
  /** ストーリー会話中（ゲームを止める） */
  get storyActive() {
    return !!this.story;
  }

  /** 口上で AI を止めている敵か（Game から毎フレーム呼ばれる） */
  isEnemyPaused(enemy) {
    const p = this.battle && this.battle.def.pauseEnemies;
    if (!p) return false;
    if (p === 'all') return true;
    return Array.isArray(p) && p.includes(enemy.type);
  }

  /** 現在の状態（開発者用・テスト用） */
  get state() {
    const view = (e) => e && { id: e.def.id, mode: e.def.mode, line: e.index + 1, lines: e.lines.length, variant: e.variant ?? null, priority: e.priority, t: +e.t.toFixed(2) };
    return {
      stage: this.stageId,
      story: view(this.story),
      storyQueue: this.storyQueue.map((e) => e.def.id),
      battle: view(this.battle),
      queue: this.queue.map((e) => `${e.def.id}(${e.priority})`),
      fired: [...this.fired.keys()],
      percent: this.lastPercent,
    };
  }

  // ------------------------------------------------------------ 再生
  /** 有効な会話か（devOnly は開発者モードだけ。stage が違うものは無効） */
  isAvailable(def) {
    if (!def) return false;
    if (def.devOnly && !this.dev) return false;
    if (def.stage && this.stageId && def.stage !== this.stageId) return false;
    return true;
  }

  /**
   * 会話・口上を始める（手動再生。発動条件の判定を経由しない）。
   * @returns {boolean} 開始または待機に入ったら true
   */
  play(id, { force = false, count, variant } = {}) {
    const def = this.defs.get(id);
    if (!def || (!force && !this.isAvailable(def))) return false;
    return this.enqueue(def, { count, variant });
  }

  /**
   * 口上の候補（variants）から 1 つ選ぶ。候補が無ければ lines をそのまま使う。
   * pick 'count' = p.count（1 始まり。最後の候補以降は最後）、それ以外 = 口上専用の乱数で等確率。
   * p.variant（0 始まり）で直接指定もできる（開発者用）
   * @returns {{ lines: object[], variant: number | null }}
   */
  chooseLines(def, p = {}) {
    const vs = Array.isArray(def.variants) && def.variants.length ? def.variants : null;
    if (!vs) return { lines: def.lines || [], variant: null };
    let i;
    if (Number.isInteger(p.variant)) i = Math.max(0, Math.min(vs.length - 1, p.variant));
    else if (def.pick === 'count') {
      const c = Math.floor(Number(p.count));
      i = c >= 1 ? Math.min(c, vs.length) - 1 : 0;
    } else i = Math.min(vs.length - 1, Math.floor(this.lineRng() * vs.length));
    return { lines: vs[i] || [], variant: i };
  }

  /** 発動条件による再生（一度だけ・再発動の判定あり） */
  fire(def, p = {}) {
    if (!this.isAvailable(def)) return false;
    const last = this.fired.get(def.id);
    if (def.persist && this.everFired.has(def.id)) return false;
    if (last !== undefined) {
      if (!def.repeatable) return false;
      if (this.time - last < (def.cooldown ?? 0)) return false;
    }
    this.fired.set(def.id, this.time);
    if (def.persist) this.everFired.add(def.id);
    return this.enqueue(def, p);
  }

  enqueue(def, p = {}) {
    const pick = this.chooseLines(def, p);
    const lines = pick.lines.filter((l) => l && typeof l.text === 'string');
    if (!lines.length) return false;
    const mode = def.mode || 'battle';
    const entry = {
      def: { ...def, mode },
      lines,
      variant: pick.variant,
      serial: (this.serial = (this.serial || 0) + 1), // 同じ会話が続けて流れても表示を書き換えるための通し番号
      index: 0,
      t: 0,
      created: this.time,
      priority: def.priority ?? DEFAULT_PRIORITY[mode] ?? PRIORITY.NORMAL,
      exclusive: def.exclusive ?? mode === 'event',
      interruptible: def.interruptible ?? mode !== 'event',
    };
    if (mode === 'story') {
      if (this.story) {
        if (this.storyQueue.length >= this.cfg.STORY_QUEUE_MAX) {
          this.emit('dialogue_dropped', { id: def.id, reason: 'queueFull' });
          return false;
        }
        this.storyQueue.push(entry);
        return true;
      }
      this.startStory(entry);
      return true;
    }
    // 戦闘中セリフ・口上
    const cur = this.battle;
    if (!cur) {
      this.startBattle(entry);
      return true;
    }
    if (entry.priority > cur.priority && cur.interruptible && !cur.exclusive) {
      // 高い優先度は、表示中の低い優先度のセリフを中断して割り込む
      this.finishEntry(cur, 'interrupted');
      this.battle = null;
      this.startBattle(entry);
      return true;
    }
    this.pushQueue(entry);
    return true;
  }

  pushQueue(entry) {
    // 優先度の高い順、同じなら先に来た順
    let i = this.queue.findIndex((q) => q.priority < entry.priority);
    if (i < 0) i = this.queue.length;
    this.queue.splice(i, 0, entry);
    while (this.queue.length > this.cfg.QUEUE_MAX) {
      // 上限を超えたら、優先度が最も低い中で最も古いものを捨てる
      let k = this.queue.length - 1;
      const low = this.queue[k].priority;
      while (k > 0 && this.queue[k - 1].priority === low) k--;
      const [drop] = this.queue.splice(k, 1);
      this.emit('dialogue_dropped', { id: drop.def.id, reason: 'queueFull' });
    }
  }

  startStory(entry) {
    this.story = entry;
    // ストーリー会話の間は戦闘中セリフを出さない（表示中のものは消す。待機中のものは古くなれば捨てられる）
    if (this.battle) {
      this.finishEntry(this.battle, 'interrupted');
      this.battle = null;
    }
    this.emit('dialogue_started', { id: entry.def.id, mode: 'story' });
  }

  startBattle(entry) {
    this.battle = entry;
    entry.t = 0;
    this.emit('dialogue_started', { id: entry.def.id, mode: entry.def.mode, variant: entry.variant, text: entry.lines[0].text });
  }

  /** 会話を終える。reason: 'completed' | 'interrupted' | 'skipped' | 'discarded' */
  finishEntry(entry, reason) {
    const id = entry.def.id;
    if (reason === 'completed') {
      this.emit('dialogue_completed', { id, mode: entry.def.mode });
      if (entry.def.onComplete) this.emit(entry.def.onComplete, { id });
      this.notify('dialogue_completed', { id });
    } else {
      this.emit('dialogue_interrupted', { id, mode: entry.def.mode, reason });
    }
  }

  /** ストーリー会話を次のセリフへ（クリック・タップ・決定キー）。終わったら次の待機中の会話へ */
  advance() {
    const s = this.story;
    if (!s) return false;
    s.index++;
    if (s.index < s.lines.length) return true;
    this.story = null;
    this.finishEntry(s, 'completed');
    if (!this.story && this.storyQueue.length) this.startStory(this.storyQueue.shift());
    return true;
  }

  /** 表示中の会話をすべて終える（開発者用。完了通知は出さない） */
  stopAll() {
    if (this.story) this.finishEntry(this.story, 'skipped');
    if (this.battle) this.finishEntry(this.battle, 'skipped');
    for (const e of [...this.storyQueue, ...this.queue]) this.emit('dialogue_dropped', { id: e.def.id, reason: 'stopped' });
    this.story = null;
    this.storyQueue = [];
    this.battle = null;
    this.queue = [];
  }

  /** ゲームオーバー: 戦闘中セリフと待機を捨てる（ストーリー会話は対象外） */
  clearBattle(reason = 'discarded') {
    if (this.battle) this.finishEntry(this.battle, reason);
    this.battle = null;
    for (const e of this.queue) this.emit('dialogue_dropped', { id: e.def.id, reason });
    this.queue = [];
  }

  /** セリフの表示時間（個別指定がなければ文字数で決める） */
  durationOf(line) {
    if (line.duration > 0) return line.duration;
    const n = [...line.text].length;
    if (n <= this.cfg.SHORT_CHARS) return this.cfg.DUR_SHORT;
    if (n < this.cfg.LONG_CHARS) return this.cfg.DUR_NORMAL;
    return this.cfg.DUR_LONG;
  }

  /**
   * 時間を進める（戦闘中セリフ・口上の自動進行と、待機キューの整理）。ストーリー会話は時間では進まない。
   * @param {number} dt 秒
   */
  update(dt) {
    this.time += dt;
    // 古くなった待機を捨てる
    if (this.queue.length) {
      this.queue = this.queue.filter((e) => {
        const stale = this.time - e.created > (e.def.maxWait ?? this.cfg.MAX_WAIT);
        if (stale) this.emit('dialogue_dropped', { id: e.def.id, reason: 'stale' });
        return !stale;
      });
    }
    if (this.story) return; // ストーリー会話の間は戦闘中セリフを進めない
    const b = this.battle;
    if (b) {
      b.t += dt;
      if (b.t >= this.durationOf(b.lines[b.index])) {
        b.index++;
        b.t = 0;
        if (b.index >= b.lines.length) {
          this.battle = null;
          this.finishEntry(b, 'completed');
        }
      }
    }
    if (!this.battle && !this.story && this.queue.length) this.startBattle(this.queue.shift());
  }

  // ------------------------------------------------------------ 発動条件
  /**
   * ゲームからの出来事の通知。発動条件に合う会話を始める。
   * type: 'stage_start' | 'stage_end' | 'purification_changed' {percent} | 'enemy_hp_changed' {enemyType, ratio, enemy}
   *       | 'enemy_defeated' {enemyType, enemy} | 'group_defeated' {enemyTypes} | 'enemy_skill_used' {enemyType, skill}
   *       | 'reinforcement_started' {id, eventId, stage, reason} | 'phase_changed' {boss, phase} | 'game_event' {name} | 'dialogue_completed' {id}
   */
  notify(type, p = {}) {
    let prevPercent = this.lastPercent;
    if (type === 'purification_changed') {
      this.lastPercent = p.percent;
      if (!(p.percent > prevPercent)) return [];
    }
    const started = [];
    for (const def of this.defs.values()) {
      const t = def.trigger;
      if (!t || !this.matches(t, type, p, prevPercent)) continue;
      if (this.fire(def, p)) started.push(def.id);
    }
    return started;
  }

  matches(t, type, p, prevPercent) {
    switch (t.type) {
      case 'stage_start': return type === 'stage_start';
      case 'stage_end': return type === 'stage_end';
      case 'purification':
        return type === 'purification_changed' && prevPercent < t.percent && p.percent >= t.percent;
      case 'enemy_hp':
        return type === 'enemy_hp_changed' && (!t.enemyType || t.enemyType === p.enemyType)
          && p.ratio <= t.below && !(p.prevRatio <= t.below);
      case 'enemy_defeated':
        return type === 'enemy_defeated' && (!t.enemyType || t.enemyType === p.enemyType);
      case 'group_defeated':
        return type === 'group_defeated' && sameSet(t.enemyTypes, p.enemyTypes);
      case 'enemy_skill':
        return type === 'enemy_skill_used' && (!t.enemyType || t.enemyType === p.enemyType) && (!t.skill || t.skill === p.skill);
      case 'reinforcement':
        return type === 'reinforcement_started' && (!t.id || t.id === p.id);
      case 'phase_changed':
        return type === 'phase_changed' && (!t.boss || t.boss === p.boss) && (t.phase === undefined || t.phase === p.phase);
      case 'game_event':
        return type === 'game_event' && t.name === p.name;
      case 'dialogue_completed':
        return type === 'dialogue_completed' && t.id === p.id;
      default:
        return false;
    }
  }

  /**
   * 1 フレーム分のゲームの出来事を翻訳して通知する（ゲーム本体の判定には触れない）。
   * @param {object} game Game
   * @param {object[]} events game.drainEvents() の結果
   */
  observeGame(game, events) {
    for (const ev of events) {
      if (ev.type === 'reset') {
        this.resetStage(game.stage ? game.stage.id : null);
        this.notify('stage_start', { stage: this.stageId });
        continue;
      }
      if (ev.type === 'kill' && ev.enemy) {
        const e = ev.enemy;
        if (this.countedKills.has(e)) continue; // 同じ敵の討伐は一度だけ
        this.countedKills.add(e);
        this.notify('enemy_defeated', { enemyType: e.type, enemy: e });
        continue;
      }
      if (ev.type === 'clear' || ev.type === 'pacify' && ev.deity) {
        this.notify('stage_end', { stage: this.stageId, result: ev.type });
        continue;
      }
      if (ev.type === 'gameover') {
        this.clearBattle('gameover');
        continue;
      }
      const sk = SKILL_EVENTS[ev.type];
      // count: 領域保全の連続発動回数（半径の倍率と同じ plan.count）。口上の選択に使う
      if (sk) this.notify('enemy_skill_used', { ...sk, enemy: ev.enemy, count: ev.count });
      if (GAME_EVENTS[ev.type]) this.notify('game_event', { name: GAME_EVENTS[ev.type] });
      if (ev.type === 'reinforcement') this.notify('reinforcement_started', { id: ev.id, eventId: ev.id, stage: ev.stage, reason: ev.reason });
      if (ev.type === 'phaseChange') this.notify('phase_changed', { boss: ev.boss, phase: ev.phase });
    }
    // 浄化率（閾値を跨いだ瞬間だけ発動する）
    const percent = Math.round(game.ratio * 1000) / 10;
    if (percent !== this.lastPercent) this.notify('purification_changed', { stage: this.stageId, percent });
    // 敵の種類ごとの全滅・HP
    const alive = new Map();
    for (const e of game.enemies) {
      this.seenTypes.add(e.type);
      if (e.alive) alive.set(e.type, (alive.get(e.type) || 0) + 1);
      if (e.alive && typeof e.hp === 'number' && e.maxHp > 0) {
        const ratio = e.hp / e.maxHp;
        const prev = this.hpSeen.get(e);
        if (prev !== ratio) {
          this.hpSeen.set(e, ratio);
          if (prev !== undefined) this.notify('enemy_hp_changed', { enemyType: e.type, ratio, prevRatio: prev, enemy: e });
        }
      }
    }
    for (const def of this.defs.values()) {
      const t = def.trigger;
      if (!t || t.type !== 'group_defeated' || !Array.isArray(t.enemyTypes)) continue;
      const key = t.enemyTypes.slice().sort().join(',');
      if (this.wipedGroups.has(key)) continue;
      if (!t.enemyTypes.some((k) => this.seenTypes.has(k))) continue;
      if (t.enemyTypes.some((k) => alive.get(k))) continue;
      this.wipedGroups.add(key);
      this.notify('group_defeated', { enemyTypes: t.enemyTypes });
    }
  }

  // ------------------------------------------------------------ 表示用
  /** 表示用のセリフ（話者名・立ち絵を解決する。無い立ち絵は null） */
  lineView(entry) {
    if (!entry) return null;
    const line = entry.lines[Math.min(entry.index, entry.lines.length - 1)];
    const sp = SPEAKERS[line.speaker] || {};
    const pid = line.portrait !== undefined ? line.portrait : sp.portrait;
    const pt = pid ? PORTRAITS[pid] : null;
    // 表情: セリフの指定が優先。無ければ状態（救出・鎮静で normal）から選ぶ（portraitExpression は main.js が設定）
    const expr = line.expression || (this.portraitExpression ? this.portraitExpression(pid) : null);
    const portrait = pt ? {
      id: pid,
      src: (expr && pt.expressions && pt.expressions[expr]) || pt.src || null,
      color: pt.color || '#444',
      glyph: pt.glyph || (line.name || sp.name || '?').slice(0, 1),
    } : null;
    return {
      id: entry.def.id,
      mode: entry.def.mode,
      speaker: line.speaker,
      name: line.name ?? sp.name ?? '',
      text: line.text,
      portrait,
      side: line.position || sp.side || 'left',
      index: entry.index,
      variant: entry.variant ?? null,
      serial: entry.serial,
      total: entry.lines.length,
      t: entry.t,
      duration: entry.def.mode === 'story' ? Infinity : this.durationOf(line),
    };
  }

  get storyView() {
    return this.lineView(this.story);
  }

  get battleView() {
    return this.story ? null : this.lineView(this.battle);
  }
}

/** 口上専用の乱数（mulberry32）。0 以上 1 未満 */
function lineRandom(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sameSet(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
}
