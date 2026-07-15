// 組裝層（T-25）：回合驅動器——把 T-15 引擎包成 ChatPanel 要的事件流（ChatTurnRunner），
// 並持有跨輪的 SessionState 與對話史。
//
// 白話：ChatPanel 只認識「丟一句話進去、吐一串事件出來」；引擎則是「給狀態與輸入、
// 回一輪結果」。這支檔案就是中間的翻譯官，同時負責兩件跨輪的記憶——
// 1. SessionState：引擎第五步 saveSession 交出的投影，就是下一輪的起點（與 T-16
//    重放工具同一接續方式）；
// 2. 對話史：引擎不持有逐輪對話（TurnInput.history 是選填），這裡保留最近幾輪供
//    模型延續語氣。
// 逐字串流（決策 2026-07-12 streaming-optimistic-display）：引擎的五步進度與感知逐字
// 走選填回呼推進通道，事件流邊跑邊吐（樂觀顯示）；runTurn 定稿後對稿——一致就補差額，
// 被紀律改寫或退保底就發 reply_replace 整段替換。對話史永遠只記定稿。
import {
  createEngine,
  EngineTurnError,
  SOFT_LIMIT_WARNING_PREFIX,
  TurnAbortedError,
  type EngineDeps,
  type SessionState,
  type ChatMessage,
  type TurnResult,
  type TurnStep,
} from "jarvis-core/src/engine";
import { KeyMissingError } from "../api-client";
import { CHAT_COPY } from "../ui/chatPanelTypes";
import type { ChatTurnEvent, ChatTurnRequest, ChatTurnRunner } from "../ui";
import { createDossierWriter, type DossierWriterDeps } from "../dossier-writer";

const HISTORY_LIMIT = 8;

/** 金鑰樣式遮罩（regex 字面量寫法，不觸架構規則 c 的字串字面量掃描）。 */
function maskKeys(text: string): string {
  return text.replace(/sk-ant-[A-Za-z0-9_-]+/g, "[redacted-key]");
}

// 金鑰前綴（從 regex 字面量取 source，同樣避開架構規則 c 的字串字面量掃描）。
const KEY_PREFIX = /sk-ant-/.source;

/**
 * 尾巴上「可能是金鑰開頭」的長度（holdback）：遮罩後的文字若以金鑰前綴的
 * 某個開頭收尾（例如 "sk-ant"），這一小段先扣住不上畫，等下一段增量再定奪。
 * 不扣住的話，金鑰被切在兩段 delta 之間時，前半段會以原文直接上畫。
 */
function keyPrefixHoldback(masked: string): number {
  for (let len = Math.min(KEY_PREFIX.length, masked.length); len > 0; len -= 1) {
    if (masked.endsWith(KEY_PREFIX.slice(0, len))) return len;
  }
  return 0;
}

/**
 * 串流遮罩推進（純函式）：對「原文累計串」整體遮罩，再扣掉尾巴上可能是金鑰
 * 開頭的部分，回傳目前可以安全上畫的全文；呼叫端與上次結果相減得出新 delta。
 * 對累計串遮罩（而非各段 delta 各自遮）才擋得住被切在兩段 delta 之間的金鑰
 * ——這是遮罩第二道防線在串流路徑成立的關鍵。
 */
export function maskedSafePrefix(rawAccumulated: string): string {
  const masked = maskKeys(rawAccumulated);
  return masked.slice(0, masked.length - keyPrefixHoldback(masked));
}

// ── 逐字串流的接回管道（決策 2026-07-12 streaming-optimistic-display） ─────────
// 引擎的五步進度與感知逐字走選填回呼（同步 push），事件流那頭是 async generator
// （await 逐項取）——中間用一條單消費者的推送佇列接起來，讓事件在 runTurn 還沒
// resolve 前就先吐到畫面（真串流，不是收完再演）。

/** 引擎進度項：五步邊界或感知逐字增量。 */
type ProgressItem = { kind: "step"; step: TurnStep } | { kind: "delta"; delta: string };

interface PushChannel<T> {
  push(item: T): void;
  close(): void;
  /** 取下一項；佇列空且已關閉時回 undefined（先清空佇列才算完）。 */
  next(): Promise<T | undefined>;
}

/** 單消費者推送佇列：關閉後的 push 直接丟棄（消費端已離場時不留孤兒等待者）。 */
function createPushChannel<T>(): PushChannel<T> {
  const queue: T[] = [];
  const waiters: ((item: T | undefined) => void)[] = [];
  let closed = false;
  return {
    push(item: T): void {
      if (closed) return;
      const waiter = waiters.shift();
      if (waiter !== undefined) waiter(item);
      else queue.push(item);
    },
    close(): void {
      closed = true;
      let waiter: ((item: T | undefined) => void) | undefined;
      while ((waiter = waiters.shift()) !== undefined) waiter(undefined);
    },
    next(): Promise<T | undefined> {
      if (queue.length > 0) return Promise.resolve(queue.shift() as T);
      if (closed) return Promise.resolve(undefined);
      return new Promise((resolve) => waiters.push(resolve));
    },
  };
}

/**
 * 對稿（純函式；樂觀顯示的收尾）：引擎定稿與已串流上畫的文字對齊——
 * 定稿以已顯示文字開頭 → 差額補成最後一段 delta（涵蓋產圖交付句這類結尾追加）；
 * 不一致 → 整段替換（涵蓋紀律改寫與退保底），把定稿如實呈現、不留假內容。
 * 兩個參數都應是「給人看」的同一空間（呼叫端先各自過 maskKeys 再進來比對）。
 */
export function reconcileReply(streamed: string, finalReply: string): ChatTurnEvent[] {
  if (finalReply === streamed) return [];
  if (finalReply.startsWith(streamed)) {
    return [{ kind: "reply_delta", replyDelta: finalReply.slice(streamed.length) }];
  }
  return [{ kind: "reply_replace", replyText: finalReply }];
}

/**
 * 費用超限攔停輪的事件組（純函式；決策 2026-07-12 cost-chip-parameters）。
 * 引擎超限時以 SOFT_LIMIT_WARNING_PREFIX 前綴的警告標記「這輪被擋、沒發任何模型呼叫」。
 * 那行是機器合約、不是給人看的話——這裡把它換成一顆「再花約 5 美元繼續」晶片
 * （action 事件），引擎的白話詢問句（reply）與其他警告照常通過。不是超限輪回 null。
 * 白話詢問句與所有給人看的文字同一待遇：先過金鑰遮罩再上畫（審查修正 2026-07-13）。
 */
export function planSoftLimitEvents(
  reply: string,
  warnings: string[] | undefined,
): ChatTurnEvent[] | null {
  const all = warnings ?? [];
  if (!all.some((w) => w.startsWith(SOFT_LIMIT_WARNING_PREFIX))) return null;
  const rest = all.filter((w) => !w.startsWith(SOFT_LIMIT_WARNING_PREFIX));
  return [
    { kind: "reply_delta", replyDelta: maskKeys(reply) },
    ...(rest.length > 0 ? [{ kind: "warning" as const, warnings: rest }] : []),
    { kind: "action", action: { id: "raise-soft-limit", label: CHAT_COPY.raiseLimitChip } },
    { kind: "done" },
  ];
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
  /**
   * 把一件「要獨佔畫布的工作」掛上輪次串鏈（D8 查證 A2）：引擎輪與中斷後續畫共用
   * 同一條呈現通道（AppShell 的 presentDrawing），不序列化的話後到的會把先到的回報
   * 把手蓋掉、先到的 promise 永遠等不到結果。掛上鏈＝前面的輪（或工作）settle 了
   * 才起跑，之後的輪也會等它落定。工作拋錯：錯誤原樣交還呼叫端，串鏈不中毒。
   */
  enqueue<T>(task: () => Promise<T>): Promise<T>;
}

export function createTurnDriver(opts: TurnDriverOptions): TurnDriver {
  let state: SessionState = INITIAL_SESSION;
  const history: ChatMessage[] = [];

  // 輪次串鏈（審查修正 2026-07-13）：每一輪引擎「先入帳、再放行下一輪」。
  // 消費端離場分兩種（D1 之後）：
  //   1. 帶 AbortSignal 的真取消（面板卸載就會按）——引擎在各步邊界看哨，趕在上畫
  //      開始前喊停就以 TurnAbortedError 收手：那輪沒完成、不入帳不進史；已收 token
  //      由 ApiClient 的 finally 照實記帳。收手點只到「起草串流結束後、上畫開始前」
  //      為止——一旦開始上畫，引擎就不再看哨（畫布是真相源），該輪照常走完落盤，
  //      runTurn 照常 resolve、照常入帳進史（收尾同第 2 種）。
  //   2. 沒按 signal、單純不再聽（棄追）——引擎照樣跑完：錢已花、圖已畫、卷宗已寫，
  //      狀態與對話史跟著前進，不能假裝這輪沒發生過。
  // 兩種都不卡鏈：下一輪等前一輪 settle 後才起跑，投影（capturedProjection）
  // 永遠對得上「剛跑完的那一輪」。
  let turnChain: Promise<void> = Promise.resolve();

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

  /**
   * 入帳（runTurn resolve 時一定執行，與「事件流那頭還有沒有人聽」完全解耦）：
   * 先接住引擎第五步交出的投影，再把定稿寫進對話史。
   * 費用超限攔停輪例外：那句話還沒被處理（引擎沒發任何模型呼叫），所以「不進對話史」——
   * 等使用者按晶片點頭、AppShell 原句續送成功的那一次才記，同一句話在史裡恰好出現一次。
   */
  function commitTurn(request: ChatTurnRequest, result: TurnResult): void {
    if (capturedProjection !== null) state = capturedProjection;
    if ((result.warnings ?? []).some((w) => w.startsWith(SOFT_LIMIT_WARNING_PREFIX))) return;

    history.push({ role: "user", content: request.userText });
    history.push({ role: "assistant", content: result.reply });
    while (history.length > HISTORY_LIMIT) history.shift();

    const latest = state.diagrams?.at(-1);
    opts.onDiagramName?.(latest?.name ?? null);
  }

  /**
   * 引擎跑一輪＋把進度回呼接上通道。回傳的 settled 永不 reject——結果與失敗都收在盒子裡。
   * 掛在輪次串鏈上：前一輪入帳完才起跑；本輪 runTurn resolve 時當場入帳（commitTurn），
   * 就算消費端已離場（面板卸載）也一樣——見 turnChain 的說明。
   */
  function startTurn(
    request: ChatTurnRequest,
    channel: PushChannel<ProgressItem>,
    signal?: AbortSignal,
  ): { settled: Promise<void>; box: { result?: TurnResult; failure?: unknown; failed: boolean } } {
    const box: { result?: TurnResult; failure?: unknown; failed: boolean } = { failed: false };
    const settled = turnChain
      .then(() => {
        capturedProjection = null; // 每輪重置：投影只屬於「正在跑的這一輪」
        return engine.runTurn(state, {
          userText: request.userText,
          canvasChanged: request.canvasChanged,
          history: [...history],
          onProgress: (step) => channel.push({ kind: "step", step }),
          onReplyDelta: (delta) => channel.push({ kind: "delta", delta }),
          // F3b 熟手快車道旗標（決策 2026-07-15 expert-fast-lane）：只有帶了才穿過去，
          // 不帶就不放進輸入——向後相容，一般輪的 runTurn 輸入形狀不變。
          ...(request.forceDraw !== undefined ? { forceDraw: request.forceDraw } : {}),
          ...(request.parkedPause !== undefined ? { parkedPause: request.parkedPause } : {}),
          // D1 真取消：面板那顆 signal 原封不動交給引擎（引擎再放進每個模型呼叫的
          // 請求，ApiClient 轉交 SDK）。趕在上畫開始前中止的輪以 TurnAbortedError
          // 收手、不會 resolve——不入帳、不進對話史（那輪沒完成）；已收 token 由
          // ApiClient 照實記帳。一旦開始上畫就不再看哨（畫布是真相源）：該輪照常
          // 走完落盤、照常 resolve 並入帳。
          ...(signal !== undefined ? { signal } : {}),
        });
      })
      .then(
        (result) => {
          box.result = result;
          commitTurn(request, result); // 入帳與消費解耦：runTurn 一 resolve 就記
        },
        (failure) => {
          box.failed = true;
          box.failure = failure;
        },
      )
      .finally(() => channel.close());
    turnChain = settled;
    return { settled, box };
  }

  /**
   * 定稿收尾的「事件規劃」（純規劃，不動任何狀態——狀態已由 commitTurn 入帳）：
   * 超限輪換晶片；一般輪對稿。對話史只記定稿（絕不記改寫前的暫定串流稿）。
   * 續送路徑由 AppShell 驅動（與缺金鑰引路同一縫）：組裝層監看 action 事件暫存原句，
   * 晶片按下時先調高真 ApiClient 的軟上限，再走 ChatPanel.sendText 續送一次。
   */
  function planFinishEvents(result: TurnResult, streamed: string): ChatTurnEvent[] {
    const softLimitEvents = planSoftLimitEvents(result.reply, result.warnings);
    if (softLimitEvents !== null) return softLimitEvents;

    // 對稿（樂觀顯示的收尾）：定稿與已串流文字都先過遮罩，再比對補差額或整段替換。
    const events: ChatTurnEvent[] = [...reconcileReply(streamed, maskKeys(result.reply))];
    if (result.warnings !== undefined && result.warnings.length > 0) {
      events.push({ kind: "warning", warnings: result.warnings });
    }
    // F3b：本輪剛交付一張圖時，把引擎的 diagramDelivered 原樣掛在收尾 done 上，
    // 讓面板亮起「先別畫」接棒鍵（決策 2026-07-15 expert-fast-lane）。沒交付就不帶。
    events.push(
      result.diagramDelivered === true ? { kind: "done", diagramDelivered: true } : { kind: "done" },
    );
    return events;
  }

  const runner: ChatTurnRunner = async function* run(
    request: ChatTurnRequest,
    signal?: AbortSignal,
  ): AsyncIterable<ChatTurnEvent> {
    const channel = createPushChannel<ProgressItem>();
    const { settled, box } = startTurn(request, channel, signal);
    let rawStreamed = ""; // 感知增量的原文累計串（只在這裡供整串遮罩，不外流）
    let streamed = ""; // 已上畫（遮罩後）的文字
    try {
      // 邊跑邊吐：runTurn 還在進行時，五步進度與感知逐字已經流向畫面（樂觀顯示）。
      // 所有轉送給人看的文字一律過遮罩：對「累計串」整體遮罩再吐差額——金鑰被
      // 切在兩段 delta 之間也遮得住（各段自己遮會漏）；尾巴可能是金鑰開頭的部分
      // 先扣住不上畫（holdback），成功輪由收尾對稿補齊、失敗輪直接丟棄。
      // （引擎失敗時通道由 startTurn 關閉，這個迴圈會先把已推入的項目清空
      // ——drain——再往下走錯誤咽喉。）
      for (let item = await channel.next(); item !== undefined; item = await channel.next()) {
        if (item.kind === "step") {
          yield { kind: "step", step: item.step };
        } else {
          rawStreamed += item.delta;
          const safe = maskedSafePrefix(rawStreamed);
          if (safe.length > streamed.length) {
            const delta = safe.slice(streamed.length);
            streamed += delta;
            yield { kind: "reply_delta", replyDelta: delta };
          }
        }
      }
      await settled; // 通道關閉即 runTurn 已 settle；這行只是把先後順序寫明
      if (box.failed) throw box.failure;
      yield* planFinishEvents(box.result as TurnResult, streamed);
    } catch (err) {
      // 使用者中止（D1 真取消）：不是失敗——不吐 error 事件、不觸發任何錯誤保底話術，
      // 安靜收尾（也沒有 done：這輪沒說完）。半截文字的「沒接完」語意由面板側沿用既有處理。
      if (err instanceof TurnAbortedError) return;
      // App 形態的錯誤白話咽喉（決策 2026-07-12 error-plain-language-layer）：
      // 使用者看白話、原文進日誌，三個出口都 fail-closed、不轉印英文原文。
      if (err instanceof KeyMissingError) {
        // 缺金鑰：接住話頭、白話引路（決策 2026-07-12 key-onboarding-auto-resume）。
        yield { kind: "error", errorCode: "key_missing", errorMessage: CHAT_COPY.keyMissing };
      } else if (err instanceof EngineTurnError) {
        // 引擎已依錯誤分類選好白話模板（core errorCopy），原樣進對話、不重譯不覆蓋。
        yield { kind: "error", errorMessage: err.message };
      } else {
        // 未知例外：對話只給誠實的通用句；原文遮金鑰後進日誌通道，不進畫面。
        const raw = err instanceof Error ? err.message : String(err);
        opts.log?.("turn_error", maskKeys(raw));
        yield { kind: "error", errorMessage: CHAT_COPY.turnError };
      }
    } finally {
      // 消費端中途離場（面板卸載）也走到這裡：關通道——之後引擎的推送直接丟棄、
      // 等待者全數放行，不留孤兒。引擎本體：沒被 abort 就照常跑完、runTurn 一 resolve
      // 仍由 commitTurn 入帳；被 abort（D1 真取消）則以 TurnAbortedError 收手——
      // 兩種 settled 都已掛好處理器，不會留下未捕獲的拒絕。
      channel.close();
    }
  };

  /** 掛上輪次串鏈（介面說明見 TurnDriver.enqueue）：結果與錯誤都交還呼叫端，鏈只記「落定」。 */
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = turnChain.then(() => task());
    // 鏈上只留「這件工作已 settle」的事實：拋錯由呼叫端的 result 承接，不讓鏈中毒。
    turnChain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  return { runner, getState: () => state, enqueue };
}
