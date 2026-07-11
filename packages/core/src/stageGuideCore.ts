// StageGuide 的純資料半（T-25 組裝層拆分）：型別、錯誤類別與純函式，零 Node 依賴。
//
// 白話：stageGuide.ts 用到 Node 的檔案系統（node:fs），瀏覽器 bundle 一碰就炸；
// 但引擎其實只需要「引導文件長什麼樣」（StageGuideDoc）與「保底問句怎麼取」
// （fallbackQuestion）這兩件純的事。拆到這一檔之後，引擎與 app 打包不再牽動
// Node 模組；stageGuide.ts 原路 re-export，既有測試與呼叫端一行不用改。
export interface StageGuideDoc {
  stageId: string;
  version?: string;
  goal: string;
  notGoals: string[];
  referenceQuestions: string[];
  hardRails: string[];
  fallback: string;
}

// stage 不存在，或指定版本不存在（fail-closed，不拿舊 guide 湊合）。
export class StageGuideNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StageGuideNotFoundError";
  }
}

/**
 * 回傳 guide 的第一條 referenceQuestions，作為 FR-2 的 fail-closed 保底問句。
 * 純函式，不碰檔案系統，不判斷現在是哪個階段。
 */
export function fallbackQuestion(guide: StageGuideDoc): string {
  return guide.referenceQuestions[0]!;
}
