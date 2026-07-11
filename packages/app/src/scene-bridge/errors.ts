// SceneBridge 的錯誤型別（T-17）。引擎接住後照 03-interfaces §7 錯誤與保底總表走：
// 對話明講「這張圖這步沒畫成」並改貼文字表格，不寫壞場景檔、不留半張圖。

/** Mermaid 轉入失敗（解析或轉換丟例外）。 */
export class SceneImportError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SceneImportError";
  }
}

/** skeleton 草稿套用失敗（結構不合、混用圖別、指涉落空）。 */
export class SceneApplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SceneApplyError";
  }
}

/** 尚未綁定 excalidrawAPI 控制柄就呼叫介面（fail-closed，不默默吞掉）。 */
export class SceneBridgeNotBoundError extends Error {
  constructor() {
    super("SceneBridge 尚未綁定 excalidrawAPI 控制柄（CanvasHost 掛載後應先呼叫 bindExcalidrawApi）");
    this.name = "SceneBridgeNotBoundError";
  }
}
