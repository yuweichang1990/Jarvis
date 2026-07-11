// 檔案櫃 FileCabinet（T-23）對外型別與注入介面。獨立一檔，讓元件、model 與 hook 共用又不互引成環。
//
// 白話：檔案櫃是「設計卷宗的翻閱介面」——左邊列卷宗與檔案、右邊讀內容，圖用匯出的 SVG 呈現、
// 點圖請畫布把場景載回去繼續改。它只讀與轉呼叫，一律不寫入卷宗（O-1，02-components §3.12）。
// 這裡定義它跟外界打交道的四種形狀：讀檔案系統（FileCabinetFs）、分享匯出（SharePort）、
// 請畫布載回一張圖（OpenDiagramPort）、以及輪詢監看文件目錄的注入時鐘（PollFactory）。
import type {
  CanShareResult,
  Directory,
  Encoding,
  ReaddirResult,
  ReadFileResult,
  ShareOptions,
  ShareResult,
  StatResult,
} from "../platform/types";

/**
 * 檔案系統的最小唯讀注入面（型別來源＝platform/types 的 Capacitor 鏡像；測試給假件）。
 * 只列出檔案櫃會用到的三個唯讀操作——它不寫入任何檔案（寫入是 DossierWriter 的事）。
 */
export interface FileCabinetFs {
  readdir(options: { path: string; directory?: Directory }): Promise<ReaddirResult>;
  readFile(options: {
    path: string;
    directory?: Directory;
    encoding?: Encoding;
  }): Promise<ReadFileResult>;
  stat(options: { path: string; directory?: Directory }): Promise<StatResult>;
}

/** 分享匯出的最小注入面（測試給假件；真件 Capacitor Share 結構相容）。 */
export interface SharePort {
  canShare(): Promise<CanShareResult>;
  share(options: ShareOptions): Promise<ShareResult>;
}

/**
 * 點圖請畫布把場景載回去（元件關係表第 19 列）。檔案櫃不自己碰 Excalidraw——它把
 * 「已讀出且過結構驗證的場景」轉呼叫出去，由 app 組裝層接到 SceneBridge 與畫面切換
 * （與 ChatPanel 的 runTurn 注入同一種手法）。scene 是 validateSceneRaw 通過後的物件。
 */
export interface OpenDiagramRequest {
  dossier: string;
  sceneFile: string; // 相對卷宗根，例：diagrams/00-bridge.scene.json
  name: string;
  scene: { elements: unknown[]; [key: string]: unknown };
}
export type OpenDiagramPort = (request: OpenDiagramRequest) => void;

/**
 * 監看文件目錄的注入時鐘（e2e 第 12 條）。回傳一個「取消訂閱」函式。
 * 預設用 setInterval；測試給假件——把 tick 收起來、要更新時手動呼叫一次，不需假計時器。
 */
export type PollFactory = (tick: () => void, intervalMs: number) => () => void;

/**
 * 判斷一個檔案系統錯誤是不是「檔案不存在」（M2、L2）。用途：把「檔案剛好被刪／目錄還沒建」
 * 與「其他讀取失敗」分流——前者是正常空狀態或刪除佔位，後者要誠實報錯。約定用錯誤的形狀
 * （name 或 code），不依賴平台 errno 字串。app 組裝層可以真件 Capacitor 錯誤的形狀覆寫；
 * 預設辨識 name 為 "NotFoundError" 或 code 為 "NOT_FOUND" 的錯誤。
 */
export type NotFoundClassifier = (error: unknown) => boolean;

export const defaultIsFileNotFound: NotFoundClassifier = (error) => {
  if (typeof error !== "object" || error === null) return false;
  const shape = error as { name?: unknown; code?: unknown };
  return shape.name === "NotFoundError" || shape.code === "NOT_FOUND";
};

/** 檔案櫃的固定文案（zh-TW 白話、fail-closed 誠實、不宣告模式切換）。 */
export const CABINET_COPY = {
  /** 空狀態：還沒有任何卷宗（e2e 第 9 條的空狀態引導，純提示不打 API）。 */
  emptyDossiers: "還沒有任何設計卷宗。回到對話，把想做的東西聊清楚，圖與文件就會長出來。",
  /** 尚未選檔的閱讀區提示。 */
  emptyReading: "左邊點一個檔案或一張圖，內容會顯示在這裡。",
  /** 壞場景檔被結構驗證擋下（e2e 第 25 條、FR-26）：留舊景、白話提示一次。 */
  badScene: "這張圖的檔案壞了，我先擋下沒有載入，畫布上原本的圖先留著。檔案修好後再點一次就能開。",
  /** 正在看的檔案被外部刪除（e2e 第 13 條）：明確佔位、不消失不壞版。 */
  deletedPlaceholder: "這個檔案已經不在了（可能在別處被刪掉）。內容沒了，但版面留著，你可以點左邊其他檔案。",
  /** 卷宗目錄讀取失敗（非「還沒有卷宗」的空狀態，L2）：誠實報錯、不冒充空狀態。 */
  listingError: "讀不到卷宗目錄，先擋著沒有亂猜。可能是暫時的權限或儲存問題，稍後會自動再試一次。",
  /** 孤兒圖：manifest 有登記但場景檔不在。 */
  orphanMissingFile: "登記了但找不到場景檔",
  /** 孤兒圖：場景檔在但 manifest 沒登記。 */
  orphanUnlisted: "未登記的場景檔",
  /** 無效登記：diagrams.json 的鍵路徑不合規（可能夾帶 ../），已擋下不當正常圖（H1）。 */
  orphanInvalid: "無效的圖登記（路徑不合規，已略過）",
  /** 近似圖小標（跟著 approxNote 走）。 */
  approxTag: "近似",
} as const;
