// ゲーム全体の進行状態（現在のステージ・神使の救出記録）。DOM 非依存（テスト対象）。
import { STAGES } from './stages.js?v=0.10.0-beta';
import { shouldStartEnding } from './ending/scene.js?v=0.10.0-beta';

export class Progress {
  /** @param {ReturnType<import('./stages.js').buildStages>} [stages] */
  constructor(stages = STAGES) {
    this.stages = stages;
    this.mainCompleted = false; // 本編エンディングを見たか（EXTRA の解放条件。保存はしない）
    this.reset();
  }

  /** 本編の最初から（救出記録も消す） */
  reset() {
    this.stageId = this.stages.main[0].id;
    this.rescued = []; // 救出した神使の ID（救出順・重複なし）
    this.unlockedTools = []; // 解放した法具の ID（解放順・重複なし）。ステージを進んでも維持される
  }

  isToolUnlocked(id) {
    return this.unlockedTools.includes(id);
  }

  /** 法具を解放する。すでに解放済みなら何もしない。新しく解放したら true */
  unlockTool(id) {
    if (!id || this.unlockedTools.includes(id)) return false;
    this.unlockedTools.push(id);
    return true;
  }

  get stage() {
    return this.stages.byId.get(this.stageId);
  }

  goTo(id) {
    if (!this.stages.byId.has(id)) throw new Error(`unknown stage "${id}"`);
    this.stageId = id;
    return this.stage;
  }

  /**
   * 神使を救出記録に加える。すでに記録済みなら何もしない。
   * @returns {boolean} 新しく記録したら true
   */
  rescue(id) {
    if (!id || this.rescued.includes(id)) return false;
    this.rescued.push(id);
    // 法具は対応する神使を救出した時点で解放される
    const def = this.stages.shinshi[id];
    if (def && def.reward) this.unlockTool(def.reward);
    return true;
  }

  isRescued(id) {
    return this.rescued.includes(id);
  }

  /**
   * 現在のステージをクリアした。救出対象がいれば記録する。
   * tool: この救出で新しく解放された法具（なければ null。解放済みの神使を再救出しても null）
   * @returns {{ stage: object, shinshi: object|null, id: string|null, isNew: boolean, tool: object|null }}
   */
  completeStage() {
    const stage = this.stage;
    const id = stage.rescue;
    const before = this.unlockedTools.length;
    const isNew = this.rescue(id);
    const newTool = this.unlockedTools.length > before ? this.unlockedTools[this.unlockedTools.length - 1] : null;
    const tool = newTool ? { id: newTool, ...(this.stages.tools[newTool] || {}) } : null;
    return { stage, id, shinshi: id ? { id, ...this.stages.shinshi[id] } : null, isNew, tool };
  }

  /** 次のステージへ。次がなければ null（現在のステージのまま） */
  advance() {
    const next = this.stage.next;
    if (!next) return null;
    return this.goTo(next);
  }

  /** 本編エンディングに表示する神使（本編の登場順。EXTRA の記録は含めない） */
  get mainRescued() {
    return this.stages.main
      .filter((s) => s.rescue && this.rescued.includes(s.rescue))
      .map((s) => ({ id: s.rescue, ...this.stages.shinshi[s.rescue] }));
  }

  /**
   * 本編エンディングを始めるべきか。
   * 本編の最終ステージで、女神（神霊）の鎮静成功イベントが出たときだけ true。
   */
  shouldStartMainEnding(events) {
    const s = this.stage;
    return !!(s && s.category === 'main' && s.finale && shouldStartEnding(events));
  }

  /** 遊べる EXTRA ステージ（本編クリア後・有効なものだけ） */
  get availableExtra() {
    return this.mainCompleted ? this.stages.extra.filter((e) => e.enabled) : [];
  }
}

/**
 * 救出記録の神使を、エンディングの表示データに変換する。
 * 神使の容姿は未決定のため、画像が未設定なら仮の描画（パレット）を使う。
 * パレットは本編の登場位置で決めるので、同じ神使はいつも同じ見た目になる。
 * @param {object[]} rescued  Progress.mainRescued
 * @param {object[]} palettes ENDING_CONFIG.RESCUED_WOMEN（仮の描画用）
 * @param {object[]} [mainStages]
 */
export function toEndingRescued(rescued, palettes, mainStages = STAGES.main) {
  return rescued.map((r) => {
    const pos = Math.max(0, mainStages.findIndex((s) => s.rescue === r.id));
    const pal = palettes[pos % palettes.length] || {};
    return { ...pal, id: r.id, name: r.name, image: r.endingImage ?? null };
  });
}
