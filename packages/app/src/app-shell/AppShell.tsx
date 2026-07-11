// 組裝層（T-25）：jarvis app 的主殼——把引擎、對話面板、畫布、檔案櫃、設定頁、
// 語音鍵、斷線橫幅與空狀態，用各卡留好的注入介面拼成一個可跑的 app。
// 各卡驗收證據裡標「組裝層／T-25 待辦」的接線都收在這裡。
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  CanvasHost,
  ChatPanel,
  ConnectionBanner,
  EmptyState,
  FileCabinet,
  Settings,
  useConnectionStatus,
  DEFAULT_PREFERENCES,
  EMPTY_STATE_COPY,
  VOICE_UNAVAILABLE_HINT,
  type ChatPanelHandle,
  type OpenDiagramRequest,
  type Preferences,
  type PreferencesStore,
} from "../ui";
import { createKeyVault, createKeyProvider, createDefaultProbe } from "../key-vault";
import { createApiClient, createUsageLedger } from "../api-client";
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
      const raw = window.localStorage.getItem(PREFS_KEY);
      if (raw === null) return null;
      try {
        return JSON.parse(raw) as Partial<Preferences>;
      } catch {
        return null; // 壞資料當沒存過，套預設（fail-closed 不拿壞值湊合）
      }
    },
    async save(prefs: Preferences): Promise<void> {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    },
  };
}

interface ShellWiring {
  driver: TurnDriver;
  services: PlatformServices;
  vault: ReturnType<typeof createKeyVault>;
  prefsStore: PreferencesStore;
  insecureKeyStorage: boolean;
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
function buildWiring(onDiagramName: (name: string | null) => void): Omit<ShellWiring, "setDiagramName"> {
  // 平台差異全部收在移植層（X-01，規劃 §4.1）：web 拿 browserFs＋WebCrypto，
  // ios/android/windows 由 Wave B 接真件；接線前 fail-closed 拋錯、不裝正常。
  const services = resolvePlatformServices();
  const fs = services.fs;
  const ledger = createUsageLedger();

  const vault = createKeyVault({ storage: services.keyStorage, probe: createDefaultProbe({ ledger }) });
  const apiClient = createApiClient({ keyProvider: createKeyProvider(vault), ledger });

  const api = e2eSeamActive() ? createScriptedApiPort() : apiClient;

  const driver = createTurnDriver({
    api,
    scene: createScenePort(),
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
  };
}

export function AppShell(): JSX.Element {
  const [diagramName, setDiagramName] = useState<string | null>(null);
  const [cabinetOpen, setCabinetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);

  const diagramNameRef = useRef(setDiagramName);
  diagramNameRef.current = setDiagramName;
  const wiring = useMemo(() => buildWiring((name) => diagramNameRef.current(name)), []);
  const chatRef = useRef<ChatPanelHandle>(null);
  const status = useConnectionStatus();

  // 偏好：開頁載一次；關掉設定頁時重載（設定頁自己存，殼跟著讀最新值）。
  useEffect(() => {
    let alive = true;
    void wiring.prefsStore.load().then((stored) => {
      if (alive && stored !== null) setPrefs({ ...DEFAULT_PREFERENCES, ...stored });
    });
    return () => {
      alive = false;
    };
  }, [settingsOpen, wiring.prefsStore]);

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
    } catch {
      setNotice("畫布還沒準備好，稍等一下再點一次。");
    }
  };

  if (settingsOpen) {
    return (
      <div style={styles.page} data-testid="settings-view">
        <ConnectionBanner status={status} />
        <Settings
          vault={wiring.vault}
          store={wiring.prefsStore}
          insecureKeyStorage={wiring.insecureKeyStorage}
          platform={wiring.services.platform}
          caps={wiring.services.caps}
          onBack={() => setSettingsOpen(false)}
        />
      </div>
    );
  }

  return (
    <div style={styles.page} data-testid="app-shell">
      <ConnectionBanner status={status} />
      <header style={styles.topbar}>
        <span style={styles.brand}>jarvis</span>
        <span data-testid="topbar-diagram-name" style={styles.diagramName}>
          {diagramName ?? "（還沒有圖）"}
        </span>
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
          <ChatPanel ref={chatRef} runTurn={wiring.driver.runner} />
          <div style={styles.voiceRow}>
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
          </div>
        </section>

        <section style={styles.canvasColumn} data-testid="canvas-column">
          <CanvasHost
            penOnly={{ enabled: prefs.penOnly, approach: "builtin" }}
            onHumanInterrupt={() => setNotice("你動筆了，jarvis 先停手。")}
          />
          {diagramName === null && (
            <div style={styles.emptyOverlay}>
              <EmptyState message={EMPTY_STATE_COPY.noScene} />
            </div>
          )}
        </section>
      </div>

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
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  page: { display: "flex", flexDirection: "column", height: "100vh", fontFamily: "system-ui, sans-serif" },
  topbar: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "8px 12px",
    borderBottom: "1px solid #ddd",
  },
  brand: { fontWeight: 700 },
  diagramName: { flex: 1, textAlign: "center", color: "#555" },
  topbarButtons: { display: "flex", gap: 8 },
  split: { display: "flex", flex: 1, minHeight: 0 },
  chatColumn: { width: "38%", minWidth: 320, display: "flex", flexDirection: "column", borderRight: "1px solid #ddd" },
  voiceRow: { display: "flex", alignItems: "center", gap: 8, padding: 8 },
  voiceDraft: { color: "#777", fontStyle: "italic" },
  voiceHint: { color: "#777", fontSize: 13 },
  notice: { color: "#8a5a00" },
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
    background: "#fff",
    borderLeft: "1px solid #ccc",
    boxShadow: "-4px 0 12px rgba(0,0,0,0.15)",
    overflow: "auto",
    zIndex: 20,
  },
};
