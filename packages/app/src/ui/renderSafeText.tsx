// 純文字安全渲染（T-21，02-components §3.12「以消毒過方式呈現，不直接 innerHTML」）。
//
// 白話：把一段純文字變成畫面節點，保留換行。關鍵是「一律當文字」——React 對文字子節點
// 一律做 HTML 轉義，所以就算內容夾了 `<img onerror=...>` 之類，也只會原樣顯示成字，不會
// 變成真的 HTML 標籤執行。v1 不引入 markdown 消毒器（不加新依賴），純文字＋換行即可。
import { Fragment, type ReactNode } from "react";

/** 把純文字轉成保留換行的 React 節點：每行是一個文字節點，行間插 <br/>。 */
export function renderSafeText(text: string): ReactNode {
  const lines = text.split("\n");
  return lines.map((line, index) => (
    <Fragment key={index}>
      {index > 0 && <br />}
      {line}
    </Fragment>
  ));
}
