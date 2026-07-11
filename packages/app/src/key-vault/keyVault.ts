// T-20 KeyVault 主體：金鑰明文的唯一持有者（金鑰只活在本模組閉包，不進 window、
// React state、持久化狀態或 log——02-components §3.10）。
// 順序約定（03-interfaces §4.3）：validateKey 通過才准 setKey；唯一例外是離線暫存
// （probe 判定沒網路時允許先收好但不標已驗證，恢復連線後仍要重新驗證）。
import { KeyMissingError, createApiClient } from "../api-client";
import type { SdkFactory, UsageLedger } from "../api-client";
import type { KeyProbe, KeyVault, KeyVaultOptions, ProbeOutcome, ValidateResult } from "./types";
import { KEY_VERDICT_MESSAGES, REDACTED_KEY, maskKeyShapes } from "./verdictMessages";

/** 保管紀錄：與金鑰一起持久化「是否已驗證」，重啟後不需重打 API 也知道能不能用。 */
interface StoredRecord {
  key: string;
  validated: boolean;
}

function parseRecord(raw: string): StoredRecord | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as StoredRecord).key === "string" &&
      typeof (parsed as StoredRecord).validated === "boolean"
    ) {
      return { key: (parsed as StoredRecord).key, validated: (parsed as StoredRecord).validated };
    }
  } catch {
    // 落到下面的 fail-closed 路徑
  }
  return null;
}

export function createKeyVault(options: KeyVaultOptions): KeyVault {
  const { storage, probe } = options;
  let record: StoredRecord | null = null;
  /** 載入以「進行中的 Promise」記憶（L1）：並發呼叫共享同一次 storage.load，消除競態。 */
  let loadPromise: Promise<void> | null = null;
  /** 最近一次 validateKey 的結果——setKey 的閘門依據（同一把金鑰才放行）。 */
  let lastProbe: { key: string; outcome: ProbeOutcome } | null = null;

  function ensureLoaded(): Promise<void> {
    loadPromise ??= (async () => {
      const raw = await storage.load().catch(() => null);
      if (raw === null) return;
      const parsed = parseRecord(raw);
      if (parsed) {
        record = parsed;
      } else {
        await storage.remove().catch(() => undefined); // fail-closed：壞紀錄清掉，不湊合使用
      }
    })();
    return loadPromise;
  }

  async function validateKey(k: string): Promise<ValidateResult> {
    if (k.trim() === "") {
      // L2：空輸入不花一次 API 呼叫（BYOK 之下連驗鑰也是錢），也不進 setKey 閘門
      lastProbe = null;
      return { valid: false, message: KEY_VERDICT_MESSAGES.empty, verdict: "empty" };
    }
    let outcome: ProbeOutcome;
    try {
      outcome = await probe(k);
    } catch {
      outcome = "other"; // probe 自身異常不猜原因，歸「其餘失敗」
    }
    lastProbe = { key: k, outcome };
    return { valid: outcome === "ok", message: KEY_VERDICT_MESSAGES[outcome], verdict: outcome };
  }

  async function setKey(k: string): Promise<void> {
    await ensureLoaded();
    if (!lastProbe || lastProbe.key !== k) {
      throw new Error("setKey rejected: validateKey must run first for this key (fail-closed)");
    }
    if (lastProbe.outcome !== "ok" && lastProbe.outcome !== "network") {
      throw new Error("setKey rejected: key failed validation and will not be stored");
    }
    const next: StoredRecord = { key: k, validated: lastProbe.outcome === "ok" };
    try {
      await storage.save(JSON.stringify(next));
    } catch (err) {
      // 遮罩雙防線（M3，比照 apiClient.ts）：樣式 regex 抓標準金鑰形狀，
      // 精確比對抓「不符樣式規則的金鑰本體」（使用者貼進來的東西未必長得標準）
      const raw = err instanceof Error ? err.message : String(err);
      throw new Error(maskKeyShapes(raw).split(k).join(REDACTED_KEY));
    }
    record = next;
  }

  async function getKey(): Promise<string> {
    await ensureLoaded();
    if (record?.validated) return record.key;
    throw new KeyMissingError(); // 沒金鑰或僅離線暫存（未驗證）都不供應發話
  }

  async function clearKey(): Promise<void> {
    // 先真的把持久化清掉、成功後才歸零記憶體。若先清記憶體再 remove，而 remove 失敗，UI 會
    // 誤報「已清除」但金鑰仍留在儲存、下次啟動又被載回（fail-open）。失敗就讓錯誤上拋，
    // 記憶體狀態與儲存保持一致（金鑰仍在），呼叫端才知道清除沒成功。
    await storage.remove();
    record = null;
    lastProbe = null;
    loadPromise = Promise.resolve(); // 清除後即為「已載入的空狀態」，不再回頭讀舊儲存
  }

  return {
    validateKey,
    setKey,
    getKey,
    clearKey,
    hasKey: () => record !== null,
    hasKeyLoaded: async () => {
      await ensureLoaded();
      return record !== null;
    },
    isKeyValidated: () => record?.validated === true,
  };
}

/**
 * 預設驗鑰探測：以最低成本呼叫驗證（light 級模型、maxTokens 1——05-flows §3.d
 * 「claude-haiku 打一聲招呼」）。走 ApiClient 公開介面，不自建連線
 * （ApiClient 是唯一對外連線模組，02-components §3.9）。
 * 安全複審追補（M1）：組裝層應把主 ApiClient 的共用帳本（createUsageLedger）注入 deps.ledger，
 * 讓驗鑰探測的花費併入常駐總額，不隱形。
 */
export function createDefaultProbe(
  deps: { sdkFactory?: SdkFactory; ledger?: UsageLedger } = {},
): KeyProbe {
  return async (key: string): Promise<ProbeOutcome> => {
    const client = createApiClient({
      keyProvider: async () => key,
      sdkFactory: deps.sdkFactory,
      ledger: deps.ledger,
    });
    let outcome: ProbeOutcome = "other";
    for await (const event of client.streamMessage({
      tier: "light",
      system: [],
      messages: [{ role: "user", content: "ping" }],
      tools: [],
      maxTokens: 1,
    })) {
      if (event.kind === "done") outcome = "ok";
      if (event.kind === "error") outcome = event.errorKind ?? "other";
    }
    return outcome;
  };
}

/**
 * 給組裝層用的金鑰供應器：ApiClient 的 keyProvider 接這個，而不是自己呼叫 getKey——
 * 讓 getKey 的呼叫點永遠只存在於 key-vault 與 api-client（arch 規則 d）。
 */
export function createKeyProvider(vault: KeyVault): () => Promise<string> {
  return () => vault.getKey();
}
