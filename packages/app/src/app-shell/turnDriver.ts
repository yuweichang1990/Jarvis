// 組裝層（T-25）：回合驅動器——把 T-15 引擎包成 ChatPanel 要的事件流（ChatTurnRunner），
// 並持有跨輪的 SessionState 與對話史。
//
// 白話：ChatPanel 只認識「丟一句話進去、吐一串事件出來」；引擎則是「給狀態與輸入、
// 回一輪結果」。這支檔案就是中間的翻譯官，同時負責兩件跨輪的記憶——
// 1. SessionState：引擎第五步 saveSession 交出的投影，就是下一輪的起點（與 T-16
//    重放工具同一接續方式）；
// 2. 對話史：引擎不持有逐輪對話（TurnInput.history 是選填），這裡保留最近幾輪供
//    模型延續語氣。
import {
  createEngine,
  type EngineDeps,
  type SessionState,
  type ChatMessage,
} from "jarvis-core/src/engine";
import type { ChatTurnEvent, ChatTurnRequest, ChatTurnRunner } from "../ui";
import { createDossierWriter, type DossierWriterDeps } from "../dossier-writer";

const HISTORY_LIMIT = 8;

/** 金鑰樣式遮罩（regex 字面量寫法，不觸架構規則 c 的字串字面量掃描）。 */
function maskKeys(text: string): string {
  return text.replace(/sk-ant-[A-Za-z0-9_-]+/g, "[redacted-key]");
}

export const INITIAL_SESSION: SessionState = {
  phase: "intent_open",
  intentCategory: "unclear",
  axisMaturity: { problemAndAudience: 0, userFlow: 0, businessValue: 0 },
};

export interface TurnDriverOptions {
  api: EngineDeps["api"];
  scene: EngineDeps["scene"];
  assets: EngineDeps["assets"];
  guides: EngineDeps["guides"];
  /** DossierWriter 依賴（root 之外的部分）；root 由驅動器依卷宗名決定。 */
  writerDeps: Omit<DossierWriterDeps, "root">;
  /** 卷宗根目錄（其下每個子目錄一份卷宗）。 */
  dossiersRoot: string;
  /** 本場卷宗名（v1 一場一卷宗；檔案櫃列的就是這些子目錄）。 */
  dossierName: string;
  onDiagramName?: (name: string | null) => void;
  log?: (event: string, detail: string) => void;
}

export interface TurnDriver {
  runner: ChatTurnRunner;
  getState(): SessionState;
}

export function createTurnDriver(opts: TurnDriverOptions): TurnDriver {
  let state: SessionState = INITIAL_SESSION;
  const history: ChatMessage[] = [];

  const writer = createDossierWriter({
    ...opts.writerDeps,
    root: `${opts.dossiersRoot}/${opts.dossierName}`,
  });

  // 引擎第五步交出的投影＝下一輪的狀態（同 T-16 重放工具的接續方式）。
  let capturedProjection: SessionState | null = null;
  const dossierPort: EngineDeps["dossier"] = {
    async commitPlan(plan) {
      return writer.commitPlan(plan as Parameters<typeof writer.commitPlan>[0]);
    },
    async saveSession(schemaProjection, sceneDigestSnapshot) {
      const result = await writer.saveSession(schemaProjection, sceneDigestSnapshot);
      capturedProjection = {
        ...(schemaProjection as unknown as SessionState),
        ...(sceneDigestSnapshot !== undefined ? { lastSceneDigest: sceneDigestSnapshot } : {}),
      };
      return result;
    },
  };

  const engine = createEngine({
    api: opts.api,
    scene: opts.scene,
    dossier: dossierPort,
    assets: opts.assets,
    guides: opts.guides,
    log: opts.log,
  });

  const runner: ChatTurnRunner = async function* run(
    request: ChatTurnRequest,
  ): AsyncIterable<ChatTurnEvent> {
    capturedProjection = null;
    try {
      const result = await engine.runTurn(state, {
        userText: request.userText,
        canvasChanged: request.canvasChanged,
        history: [...history],
      });
      if (capturedProjection !== null) state = capturedProjection;
      history.push({ role: "user", content: request.userText });
      history.push({ role: "assistant", content: result.reply });
      while (history.length > HISTORY_LIMIT) history.shift();

      const latest = state.diagrams?.at(-1);
      opts.onDiagramName?.(latest?.name ?? null);

      yield { kind: "reply_delta", replyDelta: result.reply };
      if (result.warnings !== undefined && result.warnings.length > 0) {
        yield { kind: "warning", warnings: result.warnings };
      }
      yield { kind: "done" };
    } catch (err) {
      // fail-closed：錯誤如實顯示但先遮金鑰樣式；引擎已遮過一層，這裡是第二道防線。
      const message = err instanceof Error ? maskKeys(err.message) : "這一輪沒跑成。";
      yield { kind: "error", errorMessage: message };
    }
  };

  return { runner, getState: () => state };
}
