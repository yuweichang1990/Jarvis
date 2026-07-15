// T-14：ApiClient 主體——唯一對外連線模組，直接架在官方 @anthropic-ai/sdk 上
// （ADR-13 決定 5：不採用任何 agent framework；迴圈路徑固定、護欄可稽核）。
//
// 費用護欄落點（01-goals 第 6 章）：
//   護欄一：每回合 max_tokens 上限由呼叫端指定直達 SDK；任何失敗吐 error 事件後結束，
//           絕不自動重試——連 SDK 內建的 429/5xx 自動重試也在 buildSdkOptions 關成 0。
//   護欄二：每次呼叫的 usage 累加進本場統計，getSessionUsage 供 UI 常駐顯示。
//   護欄三：超過單場軟上限時 exceeded 為 true，「先問再續」由引擎（T-15）執行。
//   護欄四：system 塊的 cache 旗標對映 prompt caching 的 cache_control。
//
// 待驗證註記（T-07 真機煙霧測試尚未執行）：CapacitorHttp 不得攔截 api.anthropic.com、
// capacitor://localhost origin 下 CORS 行為正常——屬 packages/shell 設定層，不影響本模組單元正確性。
import Anthropic from "@anthropic-ai/sdk";

import { DEFAULT_SOFT_LIMIT_USD, estimateCallUSD, resolveModelId } from "./modelMap";
import { KeyMissingError } from "./types";
import type {
  ApiErrorKind,
  KeyProvider,
  RawStreamEvent,
  SdkClientLike,
  SdkFactory,
  SessionUsage,
  StreamEvent,
  StreamRequest,
  StreamUsage,
} from "./types";

/**
 * 本場用量帳本（護欄二／三；安全複審追補 M1）：可注入共用——主 ApiClient 與驗鑰探測
 * 共用同一本帳，探測呼叫的花費才不會隱形。欄位是內部可變狀態，外部請經 getSessionUsage 讀。
 */
export interface UsageLedger {
  tokens: number;
  usd: number;
  estimationFailed: boolean;
}

export function createUsageLedger(): UsageLedger {
  return { tokens: 0, usd: 0, estimationFailed: false };
}

export interface ApiClientOptions {
  keyProvider: KeyProvider;
  /** 測試以假件注入；正式執行走 defaultSdkFactory。 */
  sdkFactory?: SdkFactory;
  softLimitUSD?: number;
  /** 共用帳本：省略時自建一本（單 client 情境行為不變）。 */
  ledger?: UsageLedger;
}

export interface ApiClient {
  streamMessage(req: StreamRequest): AsyncIterable<StreamEvent>;
  getSessionUsage(): SessionUsage;
  /** 護欄三：單場軟上限「金額可設定」（01-goals 第 6 章）；UI 接線在 T-24 設定頁。 */
  setSoftLimitUSD(usd: number): void;
  getSoftLimitUSD(): number;
}

/** 從 SDK 錯誤物件掏出 API 回應 body 的 error.type（形狀防禦性讀取，讀不到回 undefined）。 */
function bodyErrorType(err: unknown): string | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const body = (err as { error?: unknown }).error;
  if (typeof body !== "object" || body === null) return undefined;
  const inner = (body as { error?: unknown }).error;
  if (typeof inner === "object" && inner !== null) {
    const t = (inner as { type?: unknown }).type;
    if (typeof t === "string") return t;
  }
  const outer = (body as { type?: unknown }).type;
  return typeof outer === "string" ? outer : undefined;
}

/**
 * 錯誤粗分類（純函式，T-20；安全複審追補 429 分流）：依 HTTP 狀態碼與 body 的 error.type
 * 分類，無狀態碼視為連線層失敗（官方 SDK 的 APIConnectionError 沒有 status）。
 * 429 預設歸 rate_limited（分不出型別時「等等再試」比「以為欠費」誤導成本低），
 * 只有 body 明示帳務性（billing／credit）才歸 quota；402 一律 quota。
 */
export function classifyApiError(err: unknown): ApiErrorKind {
  const status =
    typeof err === "object" && err !== null && "status" in err
      ? (err as { status?: unknown }).status
      : undefined;
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "quota";
  if (status === 429) {
    const type = bodyErrorType(err) ?? "";
    return type.includes("billing") || type.includes("credit") ? "quota" : "rate_limited";
  }
  if (typeof status === "number") return "other";
  if (err instanceof Error && err.name !== "ToolStreamError") return "network";
  return "other";
}

/** 金鑰樣式遮罩（regex 字面量，非字串字面量——不觸發 arch-guardrails 規則 c）。 */
const KEY_SHAPE_PATTERN = /sk-ant-[A-Za-z0-9_-]{2,}/g;
const REDACTED = "[redacted-key]";

/** 真 SDK 連線設定（純函式，護欄一的「重試關零」在此可稽核）。 */
export function buildSdkOptions(apiKey: string): {
  apiKey: string;
  dangerouslyAllowBrowser: boolean;
  maxRetries: number;
} {
  return { apiKey, dangerouslyAllowBrowser: true, maxRetries: 0 };
}

function defaultSdkFactory(apiKey: string): SdkClientLike {
  const client = new Anthropic(buildSdkOptions(apiKey));
  return {
    messages: {
      // options 原樣轉交：per-request 的 AbortSignal 由此直達官方 SDK（D1 真取消）。
      create: (params, options) =>
        client.messages.create(
          params as unknown as Anthropic.MessageCreateParamsStreaming,
          options,
        ) as unknown as Promise<AsyncIterable<RawStreamEvent>>,
    },
  };
}

// 假設範圍：只處理 Error.message 字串（toErrorEvent 的入口）；不遞迴處理 .cause、
// .stack 等巢狀欄位——目前沒有任何巢狀欄位會被吐給 UI，SDK 升版時重新檢視此假設。
function maskKeyMaterial(message: string, apiKey: string): string {
  const masked = message.replace(KEY_SHAPE_PATTERN, REDACTED);
  return apiKey === "" ? masked : masked.split(apiKey).join(REDACTED);
}

function toErrorEvent(err: unknown, apiKey: string): StreamEvent {
  const raw = err instanceof Error ? err.message : String(err);
  return { kind: "error", errorMessage: maskKeyMaterial(raw, apiKey), errorKind: classifyApiError(err) };
}

/** 工具塊串流異常（缺名、input JSON 拼不出合法物件）的內部訊號；fail-closed，不外洩原始內容。 */
class ToolStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolStreamError";
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** 截圖以 base64 圖片塊附到最後一則 user 訊息；回傳全新 messages 陣列，不動原輸入。 */
async function buildMessages(req: StreamRequest): Promise<Anthropic.MessageParam[]> {
  if (!req.attachScreenshot) return req.messages.map((m) => ({ ...m }));
  const last = req.messages.at(-1);
  if (!last || last.role !== "user") {
    throw new TypeError("attachScreenshot requires the last message to be a user turn");
  }
  const bytes = new Uint8Array(await req.attachScreenshot.arrayBuffer());
  const imageBlock = {
    type: "image",
    source: {
      type: "base64",
      media_type: req.attachScreenshot.type || "image/png",
      data: bytesToBase64(bytes),
    },
  };
  const content =
    typeof last.content === "string" ? [{ type: "text", text: last.content }] : [...last.content];
  const patched = { role: "user", content: [...content, imageBlock] } as Anthropic.MessageParam;
  return [...req.messages.slice(0, -1).map((m) => ({ ...m })), patched];
}

async function buildParams(req: StreamRequest): Promise<Record<string, unknown>> {
  return {
    model: resolveModelId(req.tier),
    max_tokens: req.maxTokens,
    stream: true,
    system: req.system.map((b) =>
      b.cache
        ? { type: "text", text: b.text, cache_control: { type: "ephemeral" } }
        : { type: "text", text: b.text },
    ),
    messages: await buildMessages(req),
    tools: req.tools.map((t) => ({ ...t })),
  };
}

interface MutableUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

interface PendingToolBlock {
  name: string;
  json: string;
}

/** 把一個 SDK 原始事件轉成零到多個對外事件；工具 input 拼裝完整才吐 tool_call。 */
function handleRawEvent(
  e: RawStreamEvent,
  usage: MutableUsage,
  toolBlocks: Map<number, PendingToolBlock>,
): StreamEvent[] {
  switch (e.type) {
    case "message_start":
      usage.inputTokens = e.message?.usage?.input_tokens ?? 0;
      usage.cacheReadTokens = e.message?.usage?.cache_read_input_tokens ?? 0;
      usage.cacheCreationTokens = e.message?.usage?.cache_creation_input_tokens ?? 0;
      return [];
    case "content_block_start":
      if (e.content_block?.type === "tool_use") {
        const name = e.content_block.name;
        if (!name) {
          // fail-closed：缺工具名的塊無法對應掛載規則，不默默補空名（審查 LOW-4）
          throw new ToolStreamError("tool_use block is missing its tool name");
        }
        toolBlocks.set(e.index ?? 0, { name, json: "" });
      }
      return [];
    case "content_block_delta": {
      if (e.delta?.type === "text_delta" && e.delta.text !== undefined) {
        return [{ kind: "text_delta", textDelta: e.delta.text }];
      }
      if (e.delta?.type === "input_json_delta") {
        const block = toolBlocks.get(e.index ?? 0);
        if (block) block.json += e.delta.partial_json ?? "";
      }
      return [];
    }
    case "content_block_stop": {
      const block = toolBlocks.get(e.index ?? 0);
      if (!block) return [];
      toolBlocks.delete(e.index ?? 0);
      let input: unknown;
      try {
        input = block.json.trim() === "" ? {} : JSON.parse(block.json);
      } catch {
        throw new ToolStreamError(`tool call "${block.name}" input is not valid JSON`);
      }
      return [{ kind: "tool_call", toolCall: { name: block.name, input } }];
    }
    case "message_delta":
      if (e.usage?.output_tokens !== undefined) usage.outputTokens = e.usage.output_tokens;
      return [];
    default:
      return [];
  }
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const sdkFactory = options.sdkFactory ?? defaultSdkFactory;
  let softLimitUSD = options.softLimitUSD ?? DEFAULT_SOFT_LIMIT_USD;
  // 本場累計（護欄二）：預設自建帳本；注入共用帳本時（驗鑰探測），花費併入同一總額。
  const sessionTotals = options.ledger ?? createUsageLedger();

  async function* streamOnce(
    req: StreamRequest,
    apiKey: string,
    usage: MutableUsage,
  ): AsyncGenerator<StreamEvent> {
    let events: AsyncIterable<RawStreamEvent>;
    try {
      const params = await buildParams(req);
      // signal 原封不動交給 SDK 的 per-request 選項（D1 真取消）：abort 一按，
      // 對 api.anthropic.com 的 SSE 連線就真的斷，不是只停止拉取。
      events = await sdkFactory(apiKey).messages.create(params, { signal: req.signal });
    } catch (err) {
      // 中止不是失敗（使用者意圖）：安靜收尾，不吐 error（已收 token 照走 finally 入帳）
      if (req.signal?.aborted) return;
      yield toErrorEvent(err, apiKey);
      return; // 護欄一：絕不自動重試，重試由人按鍵再呼叫一次
    }
    const toolBlocks = new Map<number, PendingToolBlock>();
    try {
      for await (const raw of events) {
        // 中止後零事件流入引擎：已在途的原始事件直接丟棄、整條流安靜收尾
        if (req.signal?.aborted) return;
        yield* handleRawEvent(raw, usage, toolBlocks);
      }
    } catch (err) {
      if (req.signal?.aborted) return; // SDK 對被掐斷的連線丟 APIUserAbortError：同樣不是失敗
      // 已吐出的增量由呼叫端保留（03-interfaces §7「串流中斷」列）；這裡吐 error 後結束
      yield toErrorEvent(err, apiKey);
      return;
    }
    yield { kind: "usage", usage: { ...usage } as StreamUsage };
    yield { kind: "done" };
  }

  async function* streamMessage(req: StreamRequest): AsyncGenerator<StreamEvent> {
    const apiKey = await options.keyProvider(); // 缺鑰匙由 provider 丟 KeyMissingError
    if (!apiKey) throw new KeyMissingError();
    const usage: MutableUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
    };
    try {
      yield* streamOnce(req, apiKey, usage);
    } finally {
      // 中斷或失敗也如實累計：BYOK 之下已送出的輸入 token 就是已花掉的錢
      sessionTotals.tokens +=
        usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheCreationTokens;
      try {
        sessionTotals.usd += estimateCallUSD(req.tier, usage);
      } catch {
        // 查不到牌價（理論上只有非法 tier 走得到）：token 已如實入帳，
        // 估價缺口以 fail-closed 標記——寧可讓軟上限判定轉為「先問再續」，
        // 也不讓例外從已收尾的 generator 穿出（審查 MEDIUM-2b）
        sessionTotals.estimationFailed = true;
      }
    }
  }

  function getSessionUsage(): SessionUsage {
    return {
      totalTokens: sessionTotals.tokens,
      estimatedUSD: sessionTotals.usd,
      exceeded: sessionTotals.estimationFailed || sessionTotals.usd > softLimitUSD,
      estimationFailed: sessionTotals.estimationFailed,
    };
  }

  function setSoftLimitUSD(usd: number): void {
    // fail-closed：0 或負值等於把「先問再續」護欄關掉，直接拒絕（護欄三是必做行為，不是偏好）
    if (!Number.isFinite(usd) || usd <= 0) {
      throw new RangeError("soft limit must be a positive number of USD");
    }
    softLimitUSD = usd;
  }

  function getSoftLimitUSD(): number {
    return softLimitUSD;
  }

  return { streamMessage, getSessionUsage, setSoftLimitUSD, getSoftLimitUSD };
}
