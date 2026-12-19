// 攻略記録（Phase 3・2026-12-16）: 異聞之巻・神霊之記・秘聞之巻の解放に使う、端末に残る記録。DOM 非依存（テスト対象）。
//
// - 残すもの: クリアしたステージ・救出した神使・会話（始めた会話・最後まで進めた会話・実際に表示されたセリフ）・通常エンド到達・完勝エンド到達。
//   どれも「一度起きたら消えない」記録で、
//   後から通常エンドを見ても完勝エンドの記録は消えない（秘聞之巻は封印し直さない）。
// - ゲームの進行（src/progress.js の Progress。エンディングの後に最初からやり直す）とは別。クリア・エンディングの判定には使わない。
// - 言語に関係なく 1 つ（言語を変えても同じ記録）。BGM のオン・オフ（kekkaishi.bgmMuted）・言語（shinkoku.lang）の保存とは別の場所。
// - 保存先: 通常のプレイ = localStorage の RECORD_KEY / 開発者モード（?dev=1）と自動テスト = RECORD_DEV_KEY（通常のプレイの記録に混ざらない）。
//   ?record=memory はどこにも保存しない（その場限り）。
// - 記録が無い・壊れている・保存できない（容量・プライベートモードなど）ときも、例外を出さずに空の記録で続ける（ゲームを止めない）。
// - 会話（2026-12-18 最終調整）: talks = 始めた会話（version 1 からの記録。解放条件には使わない）/ talksDone = 最後まで進めた会話（SKIP は含めない）/
//   lines = 実際に表示されたセリフの文章 ID（'stage1.pre.05'。SKIP で飛ばしたセリフは含めない）。version 1 の記録はそのまま読める（talksDone・lines は空で始める）。

export const RECORD_KEY = 'shinkoku.record';
export const RECORD_DEV_KEY = 'shinkoku.record.dev';
export const RECORD_FORMAT = 'shinkoku-hibuntan/record';
export const RECORD_VERSION = 2;

/** 空の記録 */
export const emptyRecord = () => ({ cleared: [], rescued: [], talks: [], talksDone: [], lines: [], normalEnd: false, completeEnd: false });

const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const ids = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && ID_RE.test(x)))] : []);

/**
 * 保存された文字列を記録にする。読めない・形が違うところは捨てる（例外を出さない）。
 * @returns {{ data: ReturnType<typeof emptyRecord>, broken: boolean }}
 */
export function parseRecord(text) {
  if (text == null || text === '') return { data: emptyRecord(), broken: false };
  try {
    const o = JSON.parse(text);
    if (!o || typeof o !== 'object' || o.format !== RECORD_FORMAT) return { data: emptyRecord(), broken: true };
    const d = o.data && typeof o.data === 'object' ? o.data : {};
    return {
      data: {
        cleared: ids(d.cleared), rescued: ids(d.rescued), talks: ids(d.talks), talksDone: ids(d.talksDone), lines: ids(d.lines),
        // 完勝エンドは通常エンドとは別の記録。完勝エンドを見たら「エンディングを見た」にもなる
        normalEnd: d.normalEnd === true, completeEnd: d.completeEnd === true,
      },
      broken: false,
    };
  } catch (_) {
    return { data: emptyRecord(), broken: true };
  }
}

/** localStorage（使えなければ null） */
function defaultStorage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (_) { return null; }
}

export class PlayRecord {
  /**
   * @param {object} [o]
   * @param {Storage|null} [o.storage] 保存先（null = 保存しない）
   * @param {string} [o.key]
   */
  constructor({ storage = defaultStorage(), key = RECORD_KEY } = {}) {
    this.storage = storage;
    this.key = key;
    this.broken = false;     // 読んだ記録が壊れていた（空の記録で始めた。上書きするまで元の文字列は残す）
    this.saveFailed = false; // 最後の保存に失敗した（記録はこの画面の間だけ有効）
    this.listeners = [];
    this.data = this.read();
  }

  read() {
    let text = null;
    try { text = this.storage ? this.storage.getItem(this.key) : null; } catch (_) { text = null; }
    const r = parseRecord(text);
    this.broken = r.broken;
    return r.data;
  }

  /** 保存（失敗しても例外を出さない）。成功したら true */
  save() {
    if (!this.storage) return false;
    try {
      this.storage.setItem(this.key, JSON.stringify({ format: RECORD_FORMAT, version: RECORD_VERSION, data: this.data }));
      this.saveFailed = false;
      return true;
    } catch (_) {
      this.saveFailed = true;
      return false;
    }
  }

  /** 記録が変わったときに呼ぶ（異聞之巻の表示の更新など） */
  onChange(fn) { this.listeners.push(fn); }
  changed() {
    this.save();
    for (const fn of this.listeners) { try { fn(this); } catch (err) { console.error(err); } }
    return true;
  }
  addTo(list, id) {
    if (typeof id !== 'string' || !ID_RE.test(id) || this.data[list].includes(id)) return false;
    this.data[list].push(id);
    return this.changed();
  }

  /** ステージをクリアした */
  clearStage(id) { return this.addTo('cleared', id); }
  /** 神使を救出した */
  rescue(id) { return this.addTo('rescued', id); }
  /** 会話を始めた（記録だけ。解放条件には使わない）。id: 'stage1:pre' / 'stage1:post' / 'stage6:post:normal' / 'stage6:post:overwhelming' */
  viewTalk(id) { return this.addTo('talks', id); }
  /** 会話を最後まで進めた（SKIP したときは呼ばない） */
  finishTalk(id) { return this.addTo('talksDone', id); }
  /** セリフが実際に表示された（文章 ID 'stage1.pre.05'） */
  seeLine(key) { return this.addTo('lines', key); }
  /**
   * エンディングに着いた。type: 'complete'（完勝エンド）/ それ以外は通常エンド。
   * 完勝エンドの記録は消さない（後から通常エンドを見ても秘聞之巻は封印し直さない）
   */
  reachEnding(type) {
    const key = type === 'complete' ? 'completeEnd' : 'normalEnd';
    if (this.data[key]) return false;
    this.data[key] = true;
    return this.changed();
  }

  get anyEnding() { return this.data.normalEnd || this.data.completeEnd; }

  /**
   * 解放の条件を満たしているか。条件の形は src/ibunData.js の UNLOCK_TYPES。知らない条件は満たさない（見せない側に倒す）
   * @param {{ type: string, id?: string, of?: object[] }|null|undefined} cond 無ければ「いつでも」
   */
  isMet(cond) {
    if (!cond) return true;
    const d = this.data;
    switch (cond.type) {
      case 'always': return true;
      case 'talk': return d.talksDone.includes(cond.id); // 最後まで進めた会話（始めただけ・SKIP は満たさない）
      case 'line': return d.lines.includes(cond.id);     // 表示されたセリフ
      // 代わりの条件: どれか 1 つを満たせばよい（SKIP した人もステージのクリアなどで解放できるように）。入れ子にはしない
      case 'any': return Array.isArray(cond.of) && cond.of.some((c) => c && c.type !== 'any' && this.isMet(c));
      case 'clear': return d.cleared.includes(cond.id);
      case 'rescued': return d.rescued.includes(cond.id);
      case 'ending': return this.anyEnding;
      case 'complete': return d.completeEnd;
      default: return false;
    }
  }

  /** 秘聞之巻の状態: 'hidden'（エンディング前）/ 'sealed'（通常エンドだけ）/ 'open'（完勝エンド。初回でも） */
  get hibunState() {
    if (this.data.completeEnd) return 'open';
    return this.data.normalEnd ? 'sealed' : 'hidden';
  }

  /** 開発者・テスト用: 記録を置き換える（保存もする） */
  replace(data) {
    this.data = parseRecord(JSON.stringify({ format: RECORD_FORMAT, data: { ...emptyRecord(), ...data } })).data;
    return this.changed();
  }
  /** 開発者・テスト用: 記録を消す */
  reset() { return this.replace(emptyRecord()); }
}

/** URL から保存先を決める（開発者モード・テストは別の場所。?record=memory は保存しない） */
export function recordOptionsFor(params, { dev = false, storage = defaultStorage() } = {}) {
  if (params && params.get('record') === 'memory') return { storage: null, key: RECORD_DEV_KEY };
  return { storage, key: dev ? RECORD_DEV_KEY : RECORD_KEY };
}
