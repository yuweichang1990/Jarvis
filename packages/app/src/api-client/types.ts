// T-14 ApiClient 型別正典，逐欄對照 docs/devplan-app-v1/03-interfaces.md §4.2。
// 待驗證註記（T-07 真機煙霧測試尚未執行）：CapacitorHttp 不得攔截 api.anthropic.com、
// capacitor://localhost origin 下 CORS 行為正常——這兩項屬 packages/shell 設定層的
// 待驗證項，不影響本模組的單元正確性。
import type Anthropic from "@anthropic-ai/sdk";

/** 模型三級：flagship＝主力對話、mid＝廉價回合、light＝工具性呼叫。 */
export type ModelTier = "flagship" | "mid" | "light";

/** 依序排列的系統提示塊；cache 為 true 的塊標 prompt caching（護欄四）。 */
export interface SystemBlock {
  text: string;
  cache?: boolean;
}

/** 工具定義（第 5 節掛載規則）：形狀同官方 tool use，schema 由呼叫端供應。 */
export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

/** 一次串流呼叫的請求。attachScreenshot 的呼叫端必須已通過截圖通道護欄。 */
export interface StreamRequest {
  tier: ModelTier;
  system: SystemBlock[];
  messages: Anthropic.MessageParam[];
  tools: ToolDefinition[];
  maxTokens: number;
  attachScreenshot?: Blob;
  /**
   * 使用者喊停的訊號（D1 真取消）：選填；有帶時原封不動交給官方 SDK 的
   * per-request AbortSignal——abort 一按，對 api.anthropic.com 的 SSE 連線真的斷，
   * BYOK 的 token 不再繼續燒。中止不是失敗：事件流安靜收尾（不吐 error），
   * 已收 token 照樣走 finally 入帳。
   */
  signal?: AbortSignal;
}

/** 本次呼叫的用量彙整（usage 事件掛帶）。cacheCreationTokens＝快取寫入量，計費 1.25 倍輸入價。 */
export interface StreamUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

/**
 * 錯誤粗分類（T-20 補；安全複審追補 rate_limited）：KeyVault.validateKey 據此對映話術
 * （05-flows §3.d）。auth＝金鑰不對（401／403）；quota＝帳務性額度不足（402，或 429 帶
 * 帳務型 body）；rate_limited＝速率限流（429 的 rate_limit_error，等幾秒即可重試——與
 * 「額度不夠要充值」是兩回事，混為一談會誤導使用者去充值）；network＝連線層失敗
 * （無 HTTP 狀態碼）；other＝其餘（含工具拼裝失敗等串流中途異常）。
 */
export type ApiErrorKind = "auth" | "network" | "quota" | "rate_limited" | "other";

/**
 * 串流事件最小集合（正典）＋兩個擴充欄位：errorMessage 讓 UI 能「如實顯示錯誤」
 * （03-interfaces §7 錯誤總表），內容一律先過金鑰遮罩；errorKind 是錯誤粗分類。
 */
export interface StreamEvent {
  kind: "text_delta" | "tool_call" | "usage" | "done" | "error";
  textDelta?: string;
  toolCall?: { name: string; input: unknown };
  usage?: StreamUsage;
  errorMessage?: string;
  errorKind?: ApiErrorKind;
}

/** 本場累計用量與軟上限判定（護欄二與三）。 */
export interface SessionUsage {
  totalTokens: number;
  estimatedUSD: number;
  exceeded: boolean;
  /**
   * 估價失敗的 fail-closed 標記（查不到牌價時翻真，之後整場維持真）。
   * exceeded 已把它算進去（估不出花費一律當超限）；另外單獨外露是給 UI 分流用——
   * 估價失敗時「再花 5 美元」晶片是永遠兌現不了的承諾（每按一次上限加 5、
   * 但 exceeded 永遠是真），組裝層據此改給白話說明、不長晶片（審查修正 2026-07-13）。
   */
  estimationFailed: boolean;
}

/** 金鑰供應介面：正式版由 KeyVault（T-20）實作；本卡先以注入樁使用。 */
export type KeyProvider = () => Promise<string>;

/** 官方 SDK 原始串流事件的最小結構視圖（真 SDK 事件為其結構子型別）。 */
export interface RawStreamEvent {
  type: string;
  index?: number;
  message?: {
    usage?: {
      input_tokens?: number;
      cache_read_input_tokens?: number | null;
      cache_creation_input_tokens?: number | null;
    };
  };
  content_block?: { type: string; name?: string };
  delta?: { type?: string; text?: string; partial_json?: string; stop_reason?: string | null };
  usage?: { output_tokens?: number };
}

/** SDK 每請求選項的最小結構視圖（官方 RequestOptions 的子集，目前只用 signal）。 */
export interface SdkRequestOptions {
  signal?: AbortSignal;
}

/** SDK 用戶端的最小結構視圖，供測試以假件替換。 */
export interface SdkClientLike {
  messages: {
    create(
      params: Record<string, unknown>,
      options?: SdkRequestOptions,
    ): Promise<AsyncIterable<RawStreamEvent>>;
  };
}

/** 每次請求當場建 SDK 用戶端（金鑰不落地、不保存在模組狀態）。 */
export type SdkFactory = (apiKey: string) => SdkClientLike;

/** 金鑰缺失或無效：引導使用者去設定頁（03-interfaces §4.2 錯誤行為）。 */
export class KeyMissingError extends Error {
  constructor(message = "API key is missing or not validated") {
    super(message);
    this.name = "KeyMissingError";
  }
}
