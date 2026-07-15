// 匯出可讀物（T-17）：包官方 exportToSvg／exportToBlob，供卷宗落盤與分享。
// 匯出器可注入（單元測試用假件；真件形狀由合約測試與 e2e 鎖住）。
import type { ExcalidrawElementLike } from "./types";

export interface ExportDeps {
  exportToSvg: (opts: Record<string, unknown>) => Promise<{ outerHTML: string }>;
  exportToBlob: (opts: Record<string, unknown>) => Promise<Blob>;
}

export interface ExportableScene {
  elements: readonly ExcalidrawElementLike[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}

/**
 * 匯出一律鎖淺色底（決策 2026-07-12 revoke-theme-exemption 第 2 條）：就算 app 介面
 * 切了深色、或場景 appState 帶著 exportWithDarkMode，圖檔匯出物與檔案櫃縮圖都要在
 * 任何環境可讀。回傳新物件、不動原 appState。
 */
function lightExportAppState(appState: Record<string, unknown>): Record<string, unknown> {
  return { ...appState, exportWithDarkMode: false, theme: "light" };
}

export function exportSceneWith(deps: ExportDeps) {
  return async function exportSceneImpl(fmt: "svg" | "png", scene: ExportableScene): Promise<Blob> {
    if (fmt === "svg") {
      const svg = await deps.exportToSvg({
        elements: scene.elements,
        appState: lightExportAppState(scene.appState),
        files: scene.files,
      });
      return new Blob([svg.outerHTML], { type: "image/svg+xml" });
    }
    return deps.exportToBlob({
      elements: scene.elements,
      appState: lightExportAppState(scene.appState),
      files: scene.files,
      mimeType: "image/png",
    });
  };
}
