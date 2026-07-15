// Thin Excalidraw mount for the T-05 spike.
//
// scene-bridge is the ONLY place under packages/app allowed to import Excalidraw (arch guardrail
// rule b). This file exists so the spike page (packages/app/src/spike/) can host the canvas and
// drive approach (a) pen-only WITHOUT importing Excalidraw itself. It deliberately carries no
// business logic — only a component re-export plus penMode-related prop forwarding. The real
// scene-collaboration layer (importMermaid / applySkeleton / readScene / diffScene / exportScene,
// T-17) lives in this directory's sibling files and is owned separately.

import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ReactNode } from "react";

// Re-export so CanvasHost (T-22) and other hosts obtain the canvas component through scene-bridge
// rather than importing Excalidraw directly (ADR-14: 接觸面收口在單一模組, CanvasHost 需要的畫布
// 元件由 scene-bridge 轉出取得).
export { Excalidraw };
export type { ExcalidrawImperativeAPI };

export interface ExcalidrawMountProps {
  /**
   * Approach (a) of the pen-only spike: seed Excalidraw's built-in penMode via initialData so only
   * the Apple Pencil inks and fingers pan/zoom. penDetected is tied to the same flag so the in-UI
   * pen-mode toggle is only offered in approach (a) — in approach (b) it stays hidden, which keeps
   * the two approaches mutually exclusive (the tester can't accidentally turn built-in penMode on
   * while host interception is running). Applied at mount time; the spike remounts via a React key
   * when the approach switches, so this re-seeds cleanly.
   */
  penModeEnabled?: boolean;
  /**
   * App 介面佈景主題（決策 2026-07-12 revoke-theme-exemption）：轉交 Excalidraw 的
   * theme 屬性換畫布外觀；使用者畫的元素顏色是使用者資料，Excalidraw 的 theme 只換
   * 介面深淺、不改元素資料。命名用 uiTheme 避開 Mermaid 圖表主題（spec/08 的 theme）。
   */
  uiTheme?: "light" | "dark";
  /** Receives the imperative API handle once ready (used by the spike; later by SceneBridge). */
  onExcalidrawAPI?: (api: ExcalidrawImperativeAPI) => void;
  /** Excalidraw children (menus, footer, ...); passed straight through. */
  children?: ReactNode;
}

export function ExcalidrawMount({
  penModeEnabled = false,
  uiTheme,
  onExcalidrawAPI,
  children,
}: ExcalidrawMountProps) {
  return (
    <Excalidraw
      initialData={{ appState: { penMode: penModeEnabled, penDetected: penModeEnabled } }}
      theme={uiTheme}
      excalidrawAPI={onExcalidrawAPI}
    >
      {children}
    </Excalidraw>
  );
}
