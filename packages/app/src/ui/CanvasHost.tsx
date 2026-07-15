// 畫布宿主 CanvasHost（T-22）。
//
// 白話：這是右半邊那塊白板的「宿主」。它負責四件事，但一件業務都不自己做：
//   1. 把畫布（Excalidraw）掛上來，並把它的控制柄交給 SceneBridge 去綁（真正操作畫布是
//      SceneBridge 的事，本檔只掛載與轉交，不直接碰畫布 API）。
//   2. 管 pen-only（只有筆能畫、手指只移動縮放）——兩案都接、由設定切換，預設方案 a。
//      T-06 真機擇一結論出來後，於 penOnlyMode 一處收斂。
//   3. AI 上畫時：分批依節奏一筆筆畫、左上角浮「jarvis 畫圖中… 停」藥丸；只要人一動筆
//      （或按藥丸「停」），立刻發出中斷訊號（帶「畫到第幾批」的進度）讓引擎停剩餘批次。
//   4. 右上角「？」小抄，講 pen-only 分工與基本操作，Esc 或點外部收起。
//
// 架構圈禁（規則 b）：本檔只透過 scene-bridge 取得畫布元件與綁定函式，絕不直接 import
// Excalidraw（違者 tools/arch-guardrails 會擋）。
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "../scene-bridge/excalidrawMount";
import { bindExcalidrawApi, sceneToViewport } from "../scene-bridge/index";
import type { ExcalidrawApiLike } from "../scene-bridge/types";
import { attachPenOnlyInterceptor } from "../spike/penOnlyHostInterceptor";
import { DEFAULT_BATCH_INTERVAL_MS } from "./batchScheduler";
import { CheatSheetOverlay } from "./CheatSheetOverlay";
import { activeCursorGesture, GhostCursor } from "./GhostCursor";
import { DEFAULT_PEN_ONLY, isHumanInkStart, resolvePenOnly } from "./penOnlyMode";
import { prefersReducedMotion, TOKENS } from "./theme";
import { useBatchDrawing } from "./useBatchDrawing";
import type { CanvasHostProps } from "./canvasHostTypes";

export type {
  CanvasHostProps,
  CanvasMountComponent,
  DrawBatch,
  DrawingJob,
  DrawInterrupt,
  InterruptReason,
} from "./canvasHostTypes";

// 預設畫布掛載件懶載入：只在「沒注入 mount」的真實 app 路徑才動態載入 scene-bridge 轉出的
// ExcalidrawMount（連帶把 Excalidraw 拉進來）。這讓「import CanvasHost」本身不牽動 Excalidraw，
// 元件測試注入假件即完全不碰它（沿用 App.tsx 對 SpikePage 的懶載入手法）。
const DefaultMount = lazy(() =>
  import("../scene-bridge/excalidrawMount").then((m) => ({ default: m.ExcalidrawMount })),
);

/**
 * 把 excalidrawAPI 控制柄收窄成 SceneBridge 要的 ExcalidrawApiLike。逐格轉、不整包 as any：
 * 每格都先按名字取 api.xxx（欄位被上游改名／移除時 TS 立刻擋下），再對三個真的不同構的介面
 * 各做一次窄轉——updateScene 的參數形狀、getSceneElements 的元素型別（ExcalidrawElementLike
 * 帶索引簽章）、getAppState（AppState 少索引簽章）與本層最小面不同構但執行期相容；getFiles
 * 結構相容、維持 TS 檢查。整包 as any 會連 getFiles 改名都吃掉，逐格轉才守得住換牌收口。
 */
export function toBridgeApi(api: ExcalidrawImperativeAPI): ExcalidrawApiLike {
  return {
    updateScene: api.updateScene as unknown as ExcalidrawApiLike["updateScene"],
    getSceneElements: api.getSceneElements as unknown as ExcalidrawApiLike["getSceneElements"],
    getFiles: api.getFiles,
    getAppState: () => api.getAppState() as unknown as Record<string, unknown>,
  };
}

function defaultBindApi(api: ExcalidrawImperativeAPI): void | Promise<void> {
  return bindExcalidrawApi(toBridgeApi(api));
}

export function CanvasHost({
  penOnly = DEFAULT_PEN_ONLY,
  drawing,
  onHumanInterrupt,
  bindApi = defaultBindApi,
  mount,
  clock,
  reducedMotion = prefersReducedMotion(),
  uiTheme,
  handedness = "right",
  toScreen = sceneToViewport,
}: CanvasHostProps) {
  const InjectedMount = mount;
  const { builtinPenMode, hostInterception } = resolvePenOnly(penOnly);
  // 慣用手鏡像（純版面）：left（左手握筆）時「？」鈕與藥丸整層對調到另一側，
  // 兩顆一起換邊、不會互撞（決策 2026-07-12 revoke-theme-exemption 第 4 條）。
  const mirrored = handedness === "left";
  const { drawState, interrupt } = useBatchDrawing(drawing, clock, onHumanInterrupt, reducedMotion);

  // 幽靈游標（F2b）：AI 上畫中且沒有 reduced-motion 才出；人一動筆（interrupt →
  // drawState.active 熄）立刻消失讓位。目標＝下一批的手勢（游標先到位、元素再登場）。
  const ghostGesture =
    !reducedMotion && drawState.active && drawing
      ? activeCursorGesture(drawing.batches, drawState.drawnBatches)
      : null;

  const surfaceRef = useRef<HTMLDivElement>(null);
  const helpButtonRef = useRef<HTMLButtonElement>(null);
  const [cheatOpen, setCheatOpen] = useState(false);

  // 關閉小抄並把焦點還給「？」觸發鍵（H1：焦點不要掉回 body）。
  const closeCheatSheet = useCallback(() => {
    setCheatOpen(false);
    helpButtonRef.current?.focus();
  }, []);

  // 以 ref 讀最新值，讓事件監聽器只掛一次又不吃到過期的 closure。
  const bindApiRef = useRef(bindApi);
  bindApiRef.current = bindApi;
  const penEnabledRef = useRef(penOnly.enabled);
  penEnabledRef.current = penOnly.enabled;

  const handleApi = useCallback((api: ExcalidrawImperativeAPI) => {
    void bindApiRef.current(api);
  }, []);

  // 「人動筆 AI 停筆」：在 capture 階段聽落墨。是「人要接手畫」的落墨（筆／滑鼠，或 pen-only
  // 關閉時的手指）才發中斷；不 preventDefault——人照樣畫，只是同時叫停 AI。閒置時 interrupt 無副作用。
  //
  // 與方案 b 宿主攔截器同掛 capture 階段，但兩者順序無關：本監聽器從不 stopPropagation，且只在
  // isHumanInkStart 為真時動作——會被攔截器擋掉的單指手指落墨，isHumanInkStart 本就回 false（不中斷）；
  // 筆落墨攔截器一律放行，故無論誰先跑，判斷都正確。
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const onPointerDown = (event: Event): void => {
      const pointerType = (event as PointerEvent).pointerType ?? "";
      if (isHumanInkStart(pointerType, penEnabledRef.current)) interrupt("pen-down");
    };
    surface.addEventListener("pointerdown", onPointerDown, { capture: true });
    return () => surface.removeEventListener("pointerdown", onPointerDown, { capture: true });
  }, [interrupt]);

  // 方案 b：掛宿主攔截器（非筆落墨擋掉、多指手勢放行）。方案 a 或關閉時不掛。
  // 傳固定的 () => true：即時開關由本 effect 依 hostInterception 掛載／卸載處理，攔截器只需在
  // 掛著時一律生效，不必再靠那個回呼做動態切換（避免兩處各管一半的開關狀態）。
  useEffect(() => {
    if (!hostInterception) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const handle = attachPenOnlyInterceptor(surface, () => true);
    return () => handle.detach();
  }, [hostInterception]);

  return (
    <div style={styles.host}>
      <div ref={surfaceRef} data-testid="canvas-host-surface" style={styles.surface}>
        {InjectedMount ? (
          // 注入的假件（測試）：直接渲染，不碰 Excalidraw。
          <InjectedMount penModeEnabled={builtinPenMode} uiTheme={uiTheme} onExcalidrawAPI={handleApi} />
        ) : (
          <Suspense fallback={<div style={styles.loading}>載入畫布中…</div>}>
            <DefaultMount penModeEnabled={builtinPenMode} uiTheme={uiTheme} onExcalidrawAPI={handleApi} />
          </Suspense>
        )}
      </div>

      {ghostGesture !== null && (
        <GhostCursor
          gesture={ghostGesture}
          toScreen={toScreen}
          clock={clock}
          travelMs={drawing?.intervalMs ?? DEFAULT_BATCH_INTERVAL_MS}
        />
      )}

      {drawState.active && (
        <div
          role="status"
          aria-live="polite"
          style={mirrored ? { ...styles.pill, ...styles.pillMirrored } : styles.pill}
        >
          <span>jarvis 畫圖中…</span>
          <button type="button" aria-label="停止畫圖" style={styles.pillStop} onClick={() => interrupt("stop-button")}>
            停
          </button>
        </div>
      )}

      <button
        ref={helpButtonRef}
        type="button"
        aria-label="操作小抄"
        style={mirrored ? { ...styles.help, ...styles.helpMirrored } : styles.help}
        onClick={() => setCheatOpen(true)}
      >
        ？
      </button>

      {cheatOpen && <CheatSheetOverlay onClose={closeCheatSheet} />}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  // touchAction:none 把手勢處理權交給 Excalidraw／宿主攔截器，不讓瀏覽器搶走。
  host: { position: "relative", width: "100%", height: "100%", touchAction: "none" },
  surface: { position: "absolute", inset: 0 },
  loading: { padding: 16, fontFamily: "system-ui, sans-serif", color: TOKENS.textSecondary },
  pill: {
    position: "absolute",
    top: 12,
    left: 12,
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "6px 10px 6px 14px",
    borderRadius: 999,
    background: TOKENS.overlaySurface,
    color: TOKENS.overlayText,
    fontSize: 13,
    fontFamily: "system-ui, sans-serif",
    zIndex: 10,
  },
  // 左手鏡像：藥丸跟「？」鈕整層對調（藥丸去右、鈕去左），兩顆不互撞。
  pillMirrored: { left: "auto", right: 12 },
  pillStop: {
    border: "none",
    borderRadius: 999,
    padding: "2px 10px",
    background: TOKENS.overlayButton,
    color: TOKENS.overlayText,
    fontSize: 13,
    cursor: "pointer",
  },
  help: {
    position: "absolute",
    top: 12,
    right: 12,
    width: 32,
    height: 32,
    borderRadius: "50%",
    border: `1px solid ${TOKENS.borderStrong}`,
    background: TOKENS.surface,
    color: TOKENS.text,
    fontSize: 16,
    lineHeight: 1,
    cursor: "pointer",
    zIndex: 10,
  },
  helpMirrored: { right: "auto", left: 12 },
};
