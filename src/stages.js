// ステージ設定データから、実際に使うステージ一覧を組み立てる。DOM 非依存（テスト対象）。
import * as STAGE_DATA from './stageConfig.js?v=0.10.0-beta';
import { STAGE_ENEMY_PLANS } from './reinforcementConfig.js?v=0.10.0-beta';

const DEFAULT_DATA = { ...STAGE_DATA, STAGE_ENEMY_PLANS };

/**
 * @param {object} [data] stageConfig.js と同じ形のデータ（テストで差し替え可能）
 * @returns {{ main: object[], extra: object[], byId: Map<string, object>, shinshi: object }}
 *
 * 各ステージは次の項目を持つ:
 *   id, number, name, motif, rescue（救出対象の識別子 or null）, enemies, clear,
 *   background, rescuedImage, bgm, next（次ステージID or null）, category（'main' | 'extra'）,
 *   finale（本編エンディングにつながるステージか）, boss, enabled
 */
export function buildStages(data = DEFAULT_DATA) {
  const D = data.STAGE_DEFAULTS;
  const make = (base, over) => ({
    enemies: D.enemies,
    clear: D.clear,
    background: D.background,
    rescuedImage: D.rescuedImage,
    bgm: D.bgm,
    bugSpawn: D.bugSpawn ?? null, // 虫怪の自然発生の上書き（null = CONFIG.BUG_SPAWN のまま）
    boss: null,
    reinforcements: null, // 増援イベント（Stage 1〜5 のみ）
    finale: false,
    enabled: true,
    ...base,
    ...(over || {}),
  });

  // Stage 1〜5 の初期配置と増援（ステージ番号ごと。src/reinforcementConfig.js）。
  // reinforcements.enemies は配置と同じ配列を指す（配置を差し替えたステージでは増援を使わない目印）
  const plans = data.STAGE_ENEMY_PLANS || {};
  const planFor = (id) => {
    const p = plans[id];
    if (!p) return {};
    const enemies = p.enemies || D.enemies;
    return { enemies, reinforcements: { enemies, events: p.events || [] } };
  };
  // 本編の戦闘の曲（ステージ番号の順。未指定は既定値）
  const stageBgm = (i) => (data.MAIN_STAGE_BGM && data.MAIN_STAGE_BGM[i]) || D.bgm;
  const main = [];
  data.MAIN_ORDER.forEach((key, i) => {
    const s = data.SHINSHI[key];
    if (!s) throw new Error(`MAIN_ORDER: unknown shinshi "${key}"`);
    const id = `stage${i + 1}`;
    main.push(make({
      id, number: i + 1, name: s.name, motif: s.motif, rescue: key, reward: s.reward ?? null, category: 'main',
      bgm: stageBgm(i), ...planFor(id),
    }, s.stage));
  });
  const F = data.FINAL_STAGE;
  main.push(make({
    id: `stage${main.length + 1}`, number: main.length + 1, rescue: null, category: 'main', finale: true,
    bgm: stageBgm(main.length),
  }, F));
  for (let i = 0; i < main.length; i++) main[i].next = i + 1 < main.length ? main[i + 1].id : null;

  const extra = (data.EXTRA_STAGES || []).map((e, i, arr) => make({
    number: i + 1, category: 'extra', next: null, finale: false, ...e,
  }));
  // EXTRA の next は EXTRA の中だけでつなぐ（本編には戻らない）
  const enabledExtra = extra.filter((e) => e.enabled);
  enabledExtra.forEach((e, i) => { if (e.next == null) e.next = enabledExtra[i + 1]?.id ?? null; });
  for (const e of extra) e.finale = false; // EXTRA は本編エンディングの条件にならない

  const byId = new Map();
  for (const s of [...main, ...extra]) {
    if (byId.has(s.id)) throw new Error(`duplicate stage id "${s.id}"`);
    byId.set(s.id, s);
  }
  return { main, extra, byId, shinshi: data.SHINSHI, tools: data.TOOLS || {} };
}

export const STAGES = buildStages();
