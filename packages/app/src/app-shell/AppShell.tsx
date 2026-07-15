// 組裝層（T-25）：jarvis app 的主殼——把引擎、對話面板、畫布、檔案櫃、設定頁、
// 語音鍵、斷線橫幅與空狀態，用各卡留好的注入介面拼成一個可跑的 app。
// 各卡驗收證據裡標「組裝層／T-25 待辦」的接線都收在這裡。
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { DrawOutcome } from "jarvis-core/src/engine";
import {
  AmbientStatusLine,
  CanvasHost,
  ChatPanel,
  ConnectionBanner,
  CostLamp,
  EmptyState,
  FileCabinet,
  MaturityMeter,
  Settings,
  statusQuiet,
  useConnectionStatus,
  CHAT_COPY,
  DEFAULT_PREFERENCES,
  EMPTY_STATE_COPY,
  VOICE_UNAVAILABLE_HINT,
  type CanvasHostProps,
  type ChatMessageAction,
  type ChatPanelHandle,
  type ChatTurnRunner,
  type DrawInterrupt,
  type DrawingJob,
  type OpenDiagramRequest,
  type Preferences,
  type PreferencesStore,
  prefersDarkScheme,
  resolveTheme,
  sanitizePreferences,
  watchSystemDark,
  TOKENS,
} from "../ui";
import { createKeyVault, createKeyProvider, createDefaultProbe } from "../key-vault";
import {
  costStateStorageKey,
  createApiClient,
  createCostLedgerStore,
  createMemoryCostStateStorage,
  nextSoftLimitUSD,
} from "../api-client";
import type { CostStateStorage, SessionUsage } from "../api-client";
import { createVoiceInput, pickSpeechPort, VoiceInputButton } from "../voice";
import * as bridge from "../scene-bridge";
import { appendUntaggedRects } from "../scene-bridge/testHooks";
import { resolvePlatformServices, type PlatformServices } from "../platform";
import { createAssetsPort, createGuidePort } from "./assetPorts";
import type { BrowserFs } from "./browserFs";
import { createScenePort, createSceneArtifactSource } from "./scenePort";
import { createTurnDriver, type TurnDriver } from "./turnDriver";
import { createScriptedApiPort, e2eSeamActive } from "./e2eSeam";

const DOSSIERS_ROOT = "dossiers";
const DOSSIER_NAME = "design-session";
const PREFS_KEY = "jarvis.preferences";

/** 偏好存 localStorage（與金鑰儲存完全分開；金鑰只歸 KeyVault 管）。 */
function createLocalPreferencesStore(): PreferencesStore {
  return {
    async load(): Promise<Partial<Preferences> | null> {
      let raw: string | null;
      try {
        raw = window.localStorage.getItem(PREFS_KEY);
      } catch {
        return null; // 瀏覽器封鎖網站資料（B2）：當沒存過，套預設——偏好不擋使用
      }
      if (raw === null) return null;
      try {
        // localStorage 是外部資料：逐欄白名單清洗，非法欄位丟棄退預設（邊界輸入驗證）。
        return sanitizePreferences(JSON.parse(raw));
      } catch {
        return null; // 壞資料當沒存過，套預設（fail-closed 不拿壞值湊合）
      }
    },
    async save(prefs: Preferences): Promise<void> {
      try {
        window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      } catch (err) {
        // 存不進去（封鎖網站資料、配額滿）：設定這場照常生效，只是重載後回預設；
        // 留一筆警告不吞錯，也不讓「存偏好」這種小事把設定頁弄當。
        console.warn("[jarvis] 偏好寫入儲存失敗，這次的設定只在本場生效", err);
      }
    },
  };
}

/**
 * 費用儲存件的安全取得（B2 追修，2026-07-15）：瀏覽器封鎖網站資料時，
 * window.localStorage「屬性存取本身」就會拋 SecurityError——ledgerStore 只接得住
 * getItem/setItem 層的失敗，接不住這種「摸屬性就炸」。這裡先試摸一次，摸不到就退
 * 純記憶體儲存件：app 照常可用，費用只記本次、不跨重載；留一筆 console.warn 不吞錯。
 */
function resolveCostStateStorage(): CostStateStorage {
  try {
    return window.localStorage;
  } catch (err) {
    console.warn("[jarvis] 瀏覽器封鎖網站資料，費用累計只記本次（記憶體）", err);
    return createMemoryCostStateStorage();
  }
}

/**
 * 費用窄口（決策 2026-07-12 cost-chip-parameters）：小燈讀值與晶片調高上限的唯一通道，
 * 永遠綁真 ApiClient——e2e 的腳本 port 沒有軟上限方法，而腳本注入的 usage 也是
 * 寫進真帳本再從這裡讀回（見 e2eSeam 的 ScriptedCostBridge），兩種模式走同一條正式路。
 */
interface CostPort {
  getSessionUsage(): SessionUsage;
  getSoftLimitUSD(): number;
  setSoftLimitUSD(usd: number): void;
}

interface ShellWiring {
  driver: TurnDriver;
  services: PlatformServices;
  vault: ReturnType<typeof createKeyVault>;
  prefsStore: PreferencesStore;
  insecureKeyStorage: boolean;
  cost: CostPort;
  setDiagramName: (updater: string | null) => void;
}

/** e2e 掛鉤需要 browserFs 的種子方法；只在 web 插頭上存在，以形狀誠實判斷、不盲轉型。 */
function asBrowserFsForTest(fs: PlatformServices["fs"]): BrowserFs | null {
  const candidate = fs as Partial<BrowserFs>;
  return typeof candidate.seed === "function" && typeof candidate.paths === "function"
    ? (fs as BrowserFs)
    : null;
}

/** 一次性組裝（模組級單例——引擎狀態、卷宗檔案系統與金鑰庫都要跨 render 存活）。 */
function buildWiring(
  onDiagramName: (name: string | null) => void,
  presentDrawing: (job: DrawingJob) => Promise<DrawOutcome>,
): Omit<ShellWiring, "setDiagramName"> {
  // 平台差異全部收在移植層（X-01，規劃 §4.1）：web 拿 browserFs＋WebCrypto，
  // ios/android/windows 由 Wave B 接真件；接線前 fail-closed 拋錯、不裝正常。
  const services = resolvePlatformServices();
  const fs = services.fs;
  // 費用累計跨重載持久化（決策 2026-07-15 cost-ledger-persistence）：帳本改用寫穿版——
  // 每次累計就落盤 localStorage（快照只有五個白名單欄位，絕不含金鑰或請求內容），
  // 重新載入時還原累計與「已同意續跑」加高過的軟上限，答應過的不重問。
  // 壞資料 fail-closed 歸零重計；寫入失敗記憶體照常累計、對談不中斷。
  const costStore = createCostLedgerStore({
    storage: resolveCostStateStorage(),
    key: costStateStorageKey(DOSSIER_NAME),
  });
  const ledger = costStore.ledger;

  const vault = createKeyVault({ storage: services.keyStorage, probe: createDefaultProbe({ ledger }) });
  const apiClient = createApiClient({
    keyProvider: createKeyProvider(vault),
    ledger,
    softLimitUSD: costStore.restoredSoftLimitUSD,
  });

  // ApiClient 直接充當引擎的 ApiPort：StreamEvent 與 EngineStreamEvent 結構同形，
  // 錯誤分類（errorKind）原欄直達 core 的錯誤白話層（describeTurnError），不需轉接層；
  // 兩邊分類值若漂移，這行賦值會直接編譯失敗（turnDriver 測試另有行為佐證）。
  // e2e 模式帶費用橋：腳本注入的 usage 寫進真帳本、exceeded 由真軟上限判定。
  const api = e2eSeamActive()
    ? createScriptedApiPort({ ledger, getSessionUsage: () => apiClient.getSessionUsage() })
    : apiClient;

  // 費用窄口永遠綁真 ApiClient（含 e2e 模式）：腳本 port 沒有 setSoftLimitUSD／getSoftLimitUSD。
  const cost: CostPort = {
    getSessionUsage: () => apiClient.getSessionUsage(),
    getSoftLimitUSD: () => apiClient.getSoftLimitUSD(),
    setSoftLimitUSD: (usd) => {
      apiClient.setSoftLimitUSD(usd); // 先過真驗證（非正數當場拒絕），通過才落盤
      costStore.noteSoftLimitUSD(usd); // 「已同意續跑」的上限跟帳本一起持久化
    },
  };

  const driver = createTurnDriver({
    api,
    scene: createScenePort(presentDrawing),
    assets: createAssetsPort(),
    guides: createGuidePort(),
    writerDeps: {
      fs,
      sceneSource: createSceneArtifactSource(),
      catalog: createAssetsPort().catalog,
    },
    dossiersRoot: DOSSIERS_ROOT,
    dossierName: DOSSIER_NAME,
    onDiagramName,
    // 引擎的保底與非攔截性事件紀錄通道（驗收抽查用）：進 console.debug，
    // 不進畫面也不進卷宗；正式 build 也保留（除錯真機問題靠它）。
    log: (event, detail) => console.debug(`[jarvis-engine] ${event}: ${detail}`),
  });

  return {
    driver,
    services,
    vault,
    prefsStore: createLocalPreferencesStore(),
    insecureKeyStorage: !services.caps.secureKeyStore,
    cost,
  };
}

export interface AppShellProps {
  /**
   * 測試注入（僅測試用）：畫布掛載件與節奏器時鐘，讓 jsdom 整合測試不真渲染
   * Excalidraw、也不真等毫秒。正常組裝不帶——CanvasHost 用真掛載件與真時鐘。
   */
  canvasOverrides?: Pick<CanvasHostProps, "mount" | "clock">;
}

export function AppShell({ canvasOverrides }: AppShellProps = {}): JSX.Element {
  const [diagramName, setDiagramName] = useState<string | null>(null);
  const [cabinetOpen, setCabinetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);

  // 畫布分批上畫（決策 2026-07-12 sceneport-async-batch-draw）：引擎經 scenePort 交來
  // DrawingJob，這裡交給 CanvasHost 節奏器演出。resolver 存 ref——最後一批畫上時
  // resolve completed；人動筆或按「停」resolve interrupted（帶進度）；某批上畫拋錯
  // 則 reject，讓引擎走「這張圖這步沒畫成」保底鏈。
  const [drawing, setDrawing] = useState<DrawingJob | null>(null);
  // 中斷後的「讓它畫完」入口（D8）：人為中斷時亮出來，按下走 scene-bridge 的續畫
  // （ADR-12 軌一整批替換；已完成的批次直接就位、剩餘批次照節奏登場）。
  const [resumeOffer, setResumeOffer] = useState(false);
  // 入口的第二道開關（查證 A3）：bridge 端的續畫狀態還活著才亮按鈕。作廢的路徑
  // 不一定經過這裡的任何回呼（例：下一輪 ≤1 批「一次到位」不經呈現者、0 批中斷
  // 根本不記入口），所以直接訂閱 bridge 的變化——作廢即收，不留誤導按鈕。
  const [pendingResumeAlive, setPendingResumeAlive] = useState(false);
  useEffect(() => bridge.watchPendingResume(setPendingResumeAlive), []);
  const drawResolverRef = useRef<{
    resolve: (outcome: DrawOutcome) => void;
    reject: (error: unknown) => void;
  } | null>(null);

  const presentDrawing = useCallback((job: DrawingJob): Promise<DrawOutcome> => {
    setResumeOffer(false); // 新的上畫開跑：舊的續畫入口收起（scene-bridge 那頭同步作廢）
    return new Promise<DrawOutcome>((resolve, reject) => {
      const total = job.batches.length;
      drawResolverRef.current = { resolve, reject };
      setDrawing({
        ...job,
        // 包一層 paintBatch 數拍子：最後一批畫上（沒拋錯）即整張畫完。
        paintBatch: (batch, index) => {
          job.paintBatch(batch, index);
          if (index === total - 1) {
            drawResolverRef.current = null;
            setDrawing(null);
            resolve({ status: "completed" });
          }
        },
      });
    });
  }, []);

  const handleCanvasInterrupt = useCallback((interrupt: DrawInterrupt): void => {
    // 人為中斷（動筆／按停）才提示讓路並亮「讓它畫完」；error 交給引擎的保底話術，不重複出聲。
    if (interrupt.reason !== "error") {
      setNotice("你動筆了，jarvis 先停手。");
      setResumeOffer(true);
    }
    const pending = drawResolverRef.current;
    drawResolverRef.current = null;
    setDrawing(null);
    if (pending === null) return;
    if (interrupt.reason === "error") {
      pending.reject(interrupt.error);
    } else {
      pending.resolve({
        status: "interrupted",
        drawnBatches: interrupt.drawnBatches,
        totalBatches: interrupt.totalBatches,
      });
    }
  }, []);

  const diagramNameRef = useRef(setDiagramName);
  diagramNameRef.current = setDiagramName;
  const presentRef = useRef(presentDrawing);
  presentRef.current = presentDrawing;
  const wiring = useMemo(
    () =>
      buildWiring(
        (name) => diagramNameRef.current(name),
        (job) => presentRef.current(job),
      ),
    [],
  );
  // 「讓它畫完」按下（D8）：把剩下的批次補完（機制＝ADR-12 軌一整批替換，見
  // scene-bridge resumeInterruptedDrawing）。續畫掛上輪次串鏈（查證 A2）：引擎輪與
  // 續畫共用同一條呈現通道（presentDrawing），並行時後到的會把先到的回報把手蓋掉、
  // 讓先開跑的那邊永遠等不到結果；掛上鏈後永遠一次只有一邊在動畫布——引擎輪進行中
  // 按下＝排隊等該輪結束才開始補畫。再被打斷時 handleCanvasInterrupt 會把提示與入口
  // 擺回來；途中拋錯則 scene-bridge 已把場景還原到續畫前，這裡如實說明。
  const handleResumeDrawing = useCallback(async (): Promise<void> => {
    setResumeOffer(false);
    setNotice(null);
    try {
      const outcome = await wiring.driver.enqueue(() =>
        bridge.resumeInterruptedDrawing((job) =>
          presentRef.current({ batches: [...job.batches], paintBatch: job.paintBatch }),
        ),
      );
      if (outcome.status === "completed") setNotice("補上了，這張圖畫完了。");
    } catch {
      // 誠實分流（查證 A3）：續畫狀態還在＝真的沒畫成、可以再試；已作廢（排隊期間
      // 那一輪畫了新圖等）＝不用再畫，不給「想再試就再按一次」的空頭支票。
      if (bridge.hasPendingResume()) {
        setNotice("剛剛沒接著畫成，畫布保持原樣；想再試就再按一次。");
        setResumeOffer(true);
      } else {
        setNotice("這張圖不用接著畫了——它已經畫完，或已被新的圖取代。");
      }
    }
  }, [wiring]);

  const chatRef = useRef<ChatPanelHandle>(null);
  const status = useConnectionStatus();

  // 費用小燈的畫面快照（決策 2026-07-12 cost-chip-parameters）：開場讀一次，
  // 每輪結束與晶片按下後刷新——小燈安靜待著，不逐秒輪詢。
  const [costView, setCostView] = useState(() => ({
    usage: wiring.cost.getSessionUsage(),
    softLimitUSD: wiring.cost.getSoftLimitUSD(),
  }));
  const refreshCost = useCallback((): void => {
    setCostView({
      usage: wiring.cost.getSessionUsage(),
      softLimitUSD: wiring.cost.getSoftLimitUSD(),
    });
  }, [wiring]);

  // 狀態外化光譜（F1）的畫面快照：只讀引擎每輪落定後的 session 狀態（最新三軸、階段、
  // 質詰清單），不碰引擎內部；開場讀一次，每輪收尾與費用小燈一起刷新（同樣安靜、不輪詢）。
  // 快照是新物件（不可變），quiet 判定交給 statusQuiet 決定性純函式。
  const [statusView, setStatusView] = useState(() => {
    const s = wiring.driver.getState();
    return { axisMaturity: { ...s.axisMaturity }, phase: s.phase, quiet: statusQuiet(s.challenges) };
  });
  const refreshStatus = useCallback((): void => {
    const s = wiring.driver.getState();
    setStatusView({ axisMaturity: { ...s.axisMaturity }, phase: s.phase, quiet: statusQuiet(s.challenges) });
  }, [wiring]);

  // 兩種「被擋那句話」的暫存（各自恰好續送一次）：
  //   stashRef＝缺金鑰引路（決策 2026-07-12 key-onboarding-auto-resume）；
  //   costStashRef＝費用超限攔停（決策 2026-07-12 cost-chip-parameters）。
  //     一顆晶片一格暫存（鍵＝stashKey，值＝它自己那句話＋這顆加過檔沒）——多句話
  //     先後被擋時，按哪顆晶片就續送哪句，彼此獨立（審查修正 2026-07-13）。
  // 包一層 runner 監看事件流——看到 key_missing 錯誤就記下這輪的 userText；看到
  // raise-soft-limit 晶片就發一把身分鍵、把原句存進對應格子。估價失敗（fail-closed）
  // 的超限輪例外：晶片是永遠兌現不了的承諾（上限加多少 exceeded 都是真），
  // 這時不長晶片、改給一句如實說明。每輪收尾（含中斷）刷新費用小燈。
  const stashRef = useRef<string | null>(null);
  const costStashRef = useRef(new Map<string, { text: string; raised: boolean }>());
  const costChipSeqRef = useRef(0);
  const runTurn = useMemo<ChatTurnRunner>(() => {
    const base = wiring.driver.runner;
    return async function* watchTurnEvents(request, signal) {
      try {
        for await (const event of base(request, signal)) {
          if (event.kind === "error" && event.errorCode === "key_missing") {
            stashRef.current = request.userText;
          }
          const chip = event.kind === "action" ? event.action : undefined;
          if (chip !== undefined && chip.id === "raise-soft-limit") {
            if (wiring.cost.getSessionUsage().estimationFailed) {
              yield { kind: "warning", warnings: [CHAT_COPY.costEstimateBroken] };
              continue; // 晶片不出畫面、原句不暫存——這條路只能去設定頁調上限
            }
            const stashKey = `cost-chip-${(costChipSeqRef.current += 1)}`;
            costStashRef.current.set(stashKey, { text: request.userText, raised: false });
            yield { ...event, action: { ...chip, stashKey } };
            continue;
          }
          yield event;
        }
      } finally {
        refreshCost();
        refreshStatus(); // 每輪收尾刷新狀態外化快照（含中斷輪：如實反映引擎目前的狀態）
      }
    };
  }, [wiring, refreshCost, refreshStatus]);

  // 費用晶片按下（永遠是使用者的明確動作，系統絕不自動點頭）。規則（決定性）：
  //   1. 一顆晶片＝最多加一檔 5 美元（raised 旗標；真 ApiClient），續送「它自己那句話」恰好一次；
  //   2. 續送真的開跑才清掉那格暫存（回 true → 晶片失效）；被防重送閘擋下就保留暫存、
  //      回 false 讓晶片維持可按（再按只補續送、不重複加檔），並提示話沒丟；
  //   3. 續送若再被擋（費用又超），會長出「新的一顆」晶片、等下一次明確點頭，不自動連環重試。
  const handleChatAction = useCallback(
    (action: ChatMessageAction): boolean => {
      if (action.id !== "raise-soft-limit") return true;
      const key = action.stashKey;
      const entry = key !== undefined ? costStashRef.current.get(key) : undefined;
      if (key === undefined || entry === undefined) {
        // 沒有對應暫存（不該發生的舊事件形狀）：照約定加一檔，但沒有句子可續送。
        wiring.cost.setSoftLimitUSD(nextSoftLimitUSD(wiring.cost.getSoftLimitUSD()));
        refreshCost();
        return true;
      }
      if (!entry.raised) {
        wiring.cost.setSoftLimitUSD(nextSoftLimitUSD(wiring.cost.getSoftLimitUSD()));
        costStashRef.current.set(key, { ...entry, raised: true });
        refreshCost();
      }
      if (chatRef.current?.sendText(entry.text) === true) {
        costStashRef.current.delete(key);
        return true;
      }
      setNotice(CHAT_COPY.resendBlocked); // 話沒丟：暫存還在、晶片維持可按
      return false;
    },
    [wiring, refreshCost],
  );

  const handleKeyValidated = useCallback((): void => {
    setSettingsOpen(false);
    const stashed = stashRef.current;
    if (stashed === null) return;
    if (chatRef.current?.sendText(stashed) === true) {
      // 真的送出去才清空：這次送出再失敗就走一般錯誤路徑，不自動重來。
      stashRef.current = null;
    } else {
      // 防重送閘擋下（上一輪還在跑）：話留著，下次驗鑰通過再續送——不無聲弄丟。
      setNotice(CHAT_COPY.resendBlocked);
    }
  }, []);

  // 偏好：開頁載一次；關掉設定頁時重載（設定頁自己存，殼跟著讀最新值）。
  // 設定頁開著時的即時生效走 Settings 的 onPrefsChange（不等關頁）。
  useEffect(() => {
    let alive = true;
    void wiring.prefsStore.load().then((stored) => {
      if (alive && stored !== null) setPrefs({ ...DEFAULT_PREFERENCES, ...stored });
    });
    return () => {
      alive = false;
    };
  }, [settingsOpen, wiring.prefsStore]);

  // 佈景主題（決策 2026-07-12 revoke-theme-exemption）：外觀偏好經 resolveTheme
  // 純函式對應主題，蓋到 <html> 的 data-theme 印章上（tokens.css 深色覆寫據此生效）。
  // 印章蓋上前的第一幀由 tokens.css 的 @media 系統跟隨塊保底（系統偏深先給深色，
  // 不閃白）；這裡一蓋上印章（不論淺深），主導權就交回外觀偏好。
  // 只有「跟隨系統」才監看系統喜好變化；換外觀或卸載時解除監看。
  const [systemDark, setSystemDark] = useState(() => prefersDarkScheme());
  useEffect(() => {
    if (prefs.appearance !== "system") return;
    setSystemDark(prefersDarkScheme()); // 切回「跟隨系統」當下先同步一次
    return watchSystemDark(setSystemDark);
  }, [prefs.appearance]);
  const uiTheme = resolveTheme(prefs.appearance, systemDark);
  useEffect(() => {
    document.documentElement.dataset.theme = uiTheme;
  }, [uiTheme]);

  // 慣用手（同決策第 4 條）：慣用手＝握筆手，操作鈕鏡像到非握筆側。最小鏡像三處——
  // 語音鍵列（這裡）、ChatPanel 送出鍵、CanvasHost「？」鈕；純版面，不改任何行為。
  const mirrored = prefs.handedness === "left";

  // e2e 測試掛鉤（僅測試模式；一般使用者的 window 上不存在 __jarvisE2E，整段不啟用）。
  useEffect(() => {
    if (!e2eSeamActive()) return;
    const testFs = asBrowserFsForTest(wiring.services.fs);
    if (testFs === null) return; // e2e 只在 web 插頭上跑；其他插頭沒有種子掛鉤
    window.__jarvisTest = {
      fsSeed: (path: string, data: string) => testFs.seed(path, data),
      fsRemove: (path: string) => testFs.removeSync(path),
      fsDelay: (path: string, ms: number) => testFs.delayRead(path, ms),
      fsPaths: () => testFs.paths(),
      readScene: () => bridge.readScene(),
      applySkeleton: (sk: unknown, mode: "draft" | "replace" | "update") =>
        bridge.applySkeleton(sk as Parameters<typeof bridge.applySkeleton>[0], mode),
      addHumanRects: (labels: string[]) => appendUntaggedRects(labels),
      engineState: () => wiring.driver.getState(),
      // 合約測試掛鉤（scene-bridge 瀏覽器半段，T-17 遺留、T-25 啟用）
      importMermaid: (mmd: string) => bridge.importMermaid(mmd),
      exportSceneSize: async (fmt: "svg" | "png") => (await bridge.exportScene(fmt)).size,
      readSceneDocument: () => bridge.readSceneDocument(),
      loadSceneDocument: (scene: { elements: unknown[] }) => bridge.loadSceneDocument(scene),
    };
  }, [wiring]);

  const voice = useMemo(() => {
    // 語音來源由平台插頭決定：原生外掛（ios/android，Wave B 接真件）優先，
    // 退 Web Speech（web 的 speechWindow），都沒有回 null → 語音鍵整顆不出現。
    const port = pickSpeechPort({
      capacitorPlugin: wiring.services.speechPlugin ?? undefined,
      speechWindow: (wiring.services.speechWindow ?? undefined) as Parameters<
        typeof pickSpeechPort
      >[0]["speechWindow"],
    });
    return port === null ? null : createVoiceInput(port);
  }, [wiring]);

  const openDiagram = (req: OpenDiagramRequest): void => {
    try {
      bridge.loadSceneDocument(req.scene);
      setDiagramName(req.name);
      setCabinetOpen(false);
      setResumeOffer(false); // 整份場景換掉：舊圖的續畫入口收起（bridge 那頭已作廢）
    } catch {
      setNotice("畫布還沒準備好，稍等一下再點一次。");
    }
  };

  return (
    <div style={styles.page} data-testid="app-shell" data-handedness={prefs.handedness}>
      <ConnectionBanner status={status} />
      <header style={styles.topbar}>
        <span style={styles.brand}>jarvis</span>
        <span data-testid="topbar-diagram-name" style={styles.diagramName}>
          {diagramName ?? "（還沒有圖）"}
        </span>
        <CostLamp
          estimatedUSD={costView.usage.estimatedUSD}
          softLimitUSD={costView.softLimitUSD}
          exceeded={costView.usage.exceeded}
        />
        {/* 微儀表（F1 meter 檔）：使用者自選才出現；質詰進行中熄燈讓路、輪後恢復。 */}
        {prefs.statusExternalization === "meter" && (
          <MaturityMeter axisMaturity={statusView.axisMaturity} quiet={statusView.quiet} />
        )}
        <span style={styles.topbarButtons}>
          <button type="button" onClick={() => setCabinetOpen((v) => !v)}>
            檔案櫃
          </button>
          <button type="button" onClick={() => setSettingsOpen(true)}>
            設定
          </button>
        </span>
      </header>

      <div style={styles.split}>
        <section style={styles.chatColumn} data-testid="chat-column">
          <ChatPanel
            ref={chatRef}
            runTurn={runTurn}
            onOpenSettings={() => setSettingsOpen(true)}
            onAction={handleChatAction}
            handedness={prefs.handedness}
          />
          <div
            data-testid="voice-row"
            style={mirrored ? { ...styles.voiceRow, flexDirection: "row-reverse" } : styles.voiceRow}
          >
            {voice !== null && prefs.voicePushToTalk && (
              <VoiceInputButton
                voice={voice}
                onPartial={(text) => setVoiceDraft(text)}
                onFinal={(text) => {
                  setVoiceDraft(null);
                  chatRef.current?.fillPendingText(text);
                }}
                onCancel={() => setVoiceDraft(null)}
                onUnavailable={(message) => setNotice(message)}
                autoSendEnabled={prefs.voiceAutoSend}
              />
            )}
            {voice === null && (
              <span data-testid="voice-unavailable-hint" style={styles.voiceHint}>
                {VOICE_UNAVAILABLE_HINT}
              </span>
            )}
            {voiceDraft !== null && <span style={styles.voiceDraft}>{voiceDraft}</span>}
            {notice !== null && (
              <span role="status" style={styles.notice}>
                {notice}
              </span>
            )}
            {resumeOffer && pendingResumeAlive && (
              // 「畫到哪停了」提示旁的續畫入口（D8）：白話、不宣告模式——按了就把剩下的補完。
              // 兩道開關：resumeOffer＝發生過人為中斷還沒處理；pendingResumeAlive＝bridge 端
              // 的續畫狀態還活著（作廢即收，查證 A3）。
              <button
                type="button"
                data-testid="resume-drawing"
                onClick={() => void handleResumeDrawing()}
              >
                讓它畫完
              </button>
            )}
          </div>
        </section>

        <section style={styles.canvasColumn} data-testid="canvas-column">
          <CanvasHost
            penOnly={{ enabled: prefs.penOnly, approach: "builtin" }}
            drawing={drawing}
            onHumanInterrupt={handleCanvasInterrupt}
            mount={canvasOverrides?.mount}
            clock={canvasOverrides?.clock}
            uiTheme={uiTheme}
            handedness={prefs.handedness}
          />
          {diagramName === null && (
            <div style={styles.emptyOverlay}>
              <EmptyState message={EMPTY_STATE_COPY.noScene} />
            </div>
          )}
        </section>
      </div>

      {/* 白話環境句（F1 ambient 檔）：畫面角落餘光位置一行小字，使用者自選才出現。 */}
      {prefs.statusExternalization === "ambient" && (
        <AmbientStatusLine axisMaturity={statusView.axisMaturity} phase={statusView.phase} />
      )}

      {cabinetOpen && (
        <aside style={styles.cabinetDrawer} data-testid="cabinet-drawer">
          <FileCabinet
            fs={wiring.services.fs}
            root={DOSSIERS_ROOT}
            onOpenDiagram={openDiagram}
            onBackToChat={() => setCabinetOpen(false)}
            share={wiring.services.share ?? undefined}
            revealInFolder={wiring.services.revealInFolder ?? undefined}
            pollMs={800}
          />
        </aside>
      )}

      {settingsOpen && (
        // 設定改走浮層（同檔案櫃抽屜的做法）而不是整頁切換：對話面板保持掛載，
        // 往返設定期間聊天紀錄不消失——缺金鑰引路「回來接著聊」的結構前提。
        <aside style={styles.settingsDrawer} data-testid="settings-view">
          <Settings
            vault={wiring.vault}
            store={wiring.prefsStore}
            insecureKeyStorage={wiring.insecureKeyStorage}
            platform={wiring.services.platform}
            caps={wiring.services.caps}
            onBack={() => setSettingsOpen(false)}
            onKeyValidated={handleKeyValidated}
            onPrefsChange={setPrefs}
          />
        </aside>
      )}
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  page: {
    display: "flex",
    flexDirection: "column",
    height: "100vh",
    fontFamily: "system-ui, sans-serif",
    background: TOKENS.surface,
    color: TOKENS.text,
  },
  topbar: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "8px 12px",
    borderBottom: `1px solid ${TOKENS.borderStrong}`,
  },
  brand: { fontWeight: 700 },
  diagramName: { flex: 1, textAlign: "center", color: TOKENS.textSecondary },
  topbarButtons: { display: "flex", gap: 8 },
  split: { display: "flex", flex: 1, minHeight: 0 },
  chatColumn: {
    width: "38%",
    minWidth: 320,
    display: "flex",
    flexDirection: "column",
    borderRight: `1px solid ${TOKENS.borderStrong}`,
  },
  voiceRow: { display: "flex", alignItems: "center", gap: 8, padding: 8 },
  voiceDraft: { color: TOKENS.textSecondary, fontStyle: "italic" },
  voiceHint: { color: TOKENS.textSecondary, fontSize: 13 },
  notice: { color: TOKENS.warningText },
  canvasColumn: { flex: 1, position: "relative", minWidth: 0 },
  emptyOverlay: {
    position: "absolute",
    inset: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "none",
  },
  cabinetDrawer: {
    position: "fixed",
    top: 0,
    right: 0,
    bottom: 0,
    width: 420,
    background: TOKENS.surface,
    borderLeft: `1px solid ${TOKENS.borderStrong}`,
    boxShadow: TOKENS.shadowDrawer,
    overflow: "auto",
    zIndex: 20,
  },
  settingsDrawer: {
    position: "fixed",
    top: 0,
    right: 0,
    bottom: 0,
    width: 480,
    maxWidth: "100vw",
    background: TOKENS.surface,
    borderLeft: `1px solid ${TOKENS.borderStrong}`,
    boxShadow: TOKENS.shadowDrawer,
    overflow: "auto",
    zIndex: 30,
  },
};
