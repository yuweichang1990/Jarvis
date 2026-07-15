// CanvasHost（T-22）對外型別。獨立一檔，避免 CanvasHost.tsx 與 useBatchDrawing.ts 互引成環。
import type { ReactNode, ComponentType } from "react";
import type { ExcalidrawImperativeAPI } from "../scene-bridge/excalidrawMount";
import type { CursorGesture, ScenePoint, ViewportPoint } from "../scene-bridge/types";
import type { PenOnlyConfig } from "./penOnlyMode";
import type { SchedulerClock } from "./batchScheduler";
import type { Handedness } from "./settingsTypes";
import type { UiTheme } from "./theme";

/**
 * 畫布掛載件的形狀：預設是 scene-bridge 轉出的 ExcalidrawMount，測試可注入假件避免在
 * jsdom 真渲染 Excalidraw。CanvasHost 只透過 scene-bridge 取得畫布元件，不直接 import
 * Excalidraw（架構圈禁規則 b）。uiTheme 是 App 介面的佈景主題（轉交 Excalidraw 的
 * theme 屬性）；命名避開 Mermaid 圖表主題（spec/08 AnchoredGesture 的 theme）。
 */
export type CanvasMountComponent = ComponentType<{
  penModeEnabled?: boolean;
  uiTheme?: UiTheme;
  onExcalidrawAPI?: (api: ExcalidrawImperativeAPI) => void;
  children?: ReactNode;
}>;

/**
 * 一批＝演出腳本的一拍（語意單位落定，或 F2c 的淡出／進場幀）。內容對節奏器不透明；
 * 形狀與 scene-bridge 的 ApplyBatchDescriptor 結構相同（兩層不互相 import 引擎型別，
 * 靠結構相容對接）。cursor＝幽靈游標的手勢（場景座標，F2b）：這批登場前游標先移到
 * 的位置；沒帶就沿用上一個手勢（游標停在原地）。
 */
export interface DrawBatch {
  label?: string;
  cursor?: CursorGesture;
}

/** 一次 AI 上畫工作：要畫哪幾批、每一批怎麼畫、間隔多久。 */
export interface DrawingJob {
  batches: readonly DrawBatch[];
  /** 畫第 index 批（呼叫端在此把該批送進 SceneBridge）。 */
  paintBatch: (batch: DrawBatch, index: number) => void;
  /** 每批間隔毫秒，未給用預設；超出 150–250 帶會被節奏器夾回。 */
  intervalMs?: number;
}

/**
 * 中斷來源：人動筆（筆落墨）、按藥丸「停」，或某批上畫拋錯（error）。
 * error 不是人為中斷，但同樣要停剩餘批次，交同一條通道讓上層依 reason 分流話術
 * （人為→「畫到哪停了」；error→「這張圖這步沒畫成」保底鏈）。
 */
export type InterruptReason = "pen-down" | "stop-button" | "error";

/** 中斷訊號：帶上進度，讓引擎停剩餘批次、對話側能補一句「畫到哪停了」。 */
export interface DrawInterrupt {
  reason: InterruptReason;
  drawnBatches: number;
  totalBatches: number;
  /** reason 為 error 時帶上原始錯誤，供上層記錄與決定保底話術。 */
  error?: unknown;
}

export interface CanvasHostProps {
  /** pen-only 設定（開關＋方案 a/b）；預設開啟＋方案 a。 */
  penOnly?: PenOnlyConfig;
  /** 目前的 AI 上畫工作；null 或未給＝閒置（不上畫、不顯示藥丸）。 */
  drawing?: DrawingJob | null;
  /** 人動筆或按停時觸發，帶進度資訊。 */
  onHumanInterrupt?: (interrupt: DrawInterrupt) => void;
  /** 綁定 excalidrawAPI 控制柄；預設接 scene-bridge 的 bindExcalidrawApi，測試可注入樁。 */
  bindApi?: (api: ExcalidrawImperativeAPI) => void | Promise<void>;
  /** 畫布掛載件；預設 ExcalidrawMount，測試注入假件。 */
  mount?: CanvasMountComponent;
  /** 節奏器時鐘；預設真的 setTimeout，測試注入假時鐘。 */
  clock?: SchedulerClock;
  /**
   * 是否偏好減少動態（prefers-reduced-motion）。開啟時分批動畫改一次到位（單批全量上畫）。
   * 未給時 CanvasHost 讀系統設定（matchMedia）；測試可直接注入布林值免用真 matchMedia。
   */
  reducedMotion?: boolean;
  /** App 介面佈景主題；轉交畫布掛載件（Excalidraw 的 theme 屬性）。未給＝淺色預設。 */
  uiTheme?: UiTheme;
  /**
   * 慣用手（＝握筆手）：left 時「？」鈕與畫圖藥丸整層鏡像到另一側，
   * 讓操作鈕落在非握筆側（決策 2026-07-12 revoke-theme-exemption 第 4 條）。純版面。
   */
  handedness?: Handedness;
  /**
   * 幽靈游標的座標換算（場景 → 畫面，F2b）：預設接 scene-bridge 的 sceneToViewport
   * （換算邏輯留在圈禁層），測試可注入假換算。回 null＝換算不到 → 游標不顯示。
   */
  toScreen?: (point: ScenePoint) => ViewportPoint | null;
}
