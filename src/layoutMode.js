// 画面のレイアウトの種類（DOM 非依存・単体テスト対象）。
//   'pc'        : マウス操作の環境（キー説明を出し、タッチ用のボタンは出さない。ウィンドウが横長でもこのまま）
//   'portrait'  : タッチ端末の縦画面（従来のスマートフォン表示: 上に HUD、下に方向パッド・結界・法具）
//   'landscape' : タッチ端末の横画面（左に方向パッド、中央に HUD とフィールド、右に結界と法具）
// タッチ端末かどうかは style.css の「操作ボタンを隠す」条件と同じ:
//   (hover: hover) and (pointer: fine) に当てはまらない、または ?touch=1（body.force-touch）

/**
 * @param {{ width: number, height: number, finePointer: boolean, forceTouch?: boolean }} o
 *   width / height: 画面（レイアウトビューポート）の大きさ。finePointer: (hover: hover) and (pointer: fine) に当てはまるか
 * @returns {'pc'|'portrait'|'landscape'}
 */
export function decideLayoutMode({ width, height, finePointer, forceTouch = false }) {
  const touch = forceTouch || !finePointer;
  if (!touch) return 'pc';
  return width > height ? 'landscape' : 'portrait';
}

/**
 * 横画面でのフィールドの表示の大きさ（CSS ピクセル）。縦横比（aspect = 幅 / 高さ）を保ち、
 * 高さを最大限使う。左右に操作部の最小幅（sideMin）を残す。
 * @param {{ availW: number, availH: number, sideMin: number, aspect: number }} o
 *   availW: 画面の横幅（セーフエリアを除く）、availH: フィールドに使える高さ
 * @returns {{ w: number, h: number }}
 */
export function fitLandscapeField({ availW, availH, sideMin, aspect }) {
  const maxW = Math.max(1, availW - sideMin * 2);
  let h = Math.max(1, availH);
  let w = h * aspect;
  if (w > maxW) {
    w = maxW;
    h = w / aspect;
  }
  return { w: Math.max(1, Math.floor(w)), h: Math.max(1, Math.floor(h)) };
}
