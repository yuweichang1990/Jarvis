// 檔案櫃的 markdown 安全渲染（T-23，02-components §3.12「以消毒過方式呈現，不直接 innerHTML」）。
//
// 白話：把解析好的區塊（標題／清單／段落）變成畫面節點。關鍵和 renderSafeText 同一招——
// 一律當文字：React 對文字子節點一律做 HTML 轉義，所以就算內容夾了 `<img onerror=...>`，
// 也只會原樣顯示成字，不會變成真的 HTML 執行。v1 只認標題與清單的安全子集，不引 markdown 消毒器。
import { Fragment, type CSSProperties, type ReactNode } from "react";
import { parseMarkdownBlocks } from "./FileCabinetModel";
import { renderSafeText } from "./renderSafeText";
import { TOKENS } from "./theme";

/** 把 markdown 原文渲染成安全節點（純文字＋標題／清單子集，全程不 innerHTML）。 */
export function FileCabinetMarkdown({ markdown }: { markdown: string }): ReactNode {
  const blocks = parseMarkdownBlocks(markdown);
  return (
    <div style={styles.doc}>
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          const Tag = (`h${block.level}` as "h1" | "h2" | "h3");
          return (
            <Tag key={index} style={styles[`h${block.level}`]}>
              {block.text}
            </Tag>
          );
        }
        if (block.type === "list") {
          return (
            <ul key={index} style={styles.list}>
              {block.items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index} style={styles.paragraph}>
            {renderSafeText(block.text)}
          </p>
        );
      })}
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  doc: { fontFamily: "system-ui, sans-serif", color: TOKENS.text, lineHeight: 1.6, fontSize: 15 },
  h1: { fontSize: 22, fontWeight: 700, margin: "0 0 12px" },
  h2: { fontSize: 18, fontWeight: 700, margin: "18px 0 8px" },
  h3: { fontSize: 16, fontWeight: 600, margin: "14px 0 6px" },
  list: { margin: "0 0 12px", paddingLeft: 22 },
  paragraph: { margin: "0 0 12px", whiteSpace: "pre-wrap", wordBreak: "break-word" },
};
