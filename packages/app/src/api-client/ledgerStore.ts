// D3 費用累計跨重載持久化（決策 2026-07-15 cost-ledger-persistence）。
//
// 白話：費用帳本（UsageLedger）原本只活在記憶體，重新載入頁面就歸零，單場軟上限
// 「先問再續」的護欄等於每次重置。這裡提供一本「寫穿帳本」——外觀跟原本的帳本
// 一模一樣（tokens／usd／estimationFailed 三欄照常讀寫），但每次寫入都順手把
// 快照抄一份進注入的儲存件（介面注入：測試給假件，組裝層給真 localStorage；
// 業務碼永遠不直接 import localStorage）。
//
// 三條硬規則的落點：
//   1. 存出內容只有五個白名單欄位（版本、token 數、金額、估價失敗旗標、軟上限），
//      絕不含金鑰或任何請求內容——serializeCostState 逐欄點名，不用展開整個物件。
//   2. 讀到壞資料（格式不符、負值、非數字、被竄改多欄少欄、軟上限超出合理天花板）
//      fail-closed 歸零重計，軟上限退回預設——parsePersistedCostState 是純函式，
//      一項不合格整份作廢。
//   3. 寫入失敗（配額滿、隱私模式）不往外丟例外——記憶體照常累計、對談不中斷，
//      只降健康旗標並記一次 console.warn（不靜默吞錯，但也不讓儲存問題升級成當機）。
//
// 一條例外規則：估價失敗旗標（estimationFailed）快照照存、重載「不」還原。
// 它是「這一場估價出過事」的即時警示，全 codebase 沒有任何復位路徑；若跨場還原，
// 一次估價失敗就把「先問再續」永久卡死（加檔晶片不長、調高上限也無效），
// 只能手動清瀏覽器儲存自救。所以每場開場一律歸 false，由這一場自己重新判定。
import { SOFT_LIMIT_STEP_USD } from "./costTier";
import { DEFAULT_SOFT_LIMIT_USD } from "./modelMap";
import type { UsageLedger } from "./apiClient";

/** 儲存件介面（注入式）：形狀同 localStorage 的兩個方法，假件與真件都能直接塞。 */
export interface CostStateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 落盤快照的完整形狀：帳本三欄＋「已同意續跑」的軟上限＋版本號。 */
export interface PersistedCostState {
  version: 1;
  tokens: number;
  usd: number;
  estimationFailed: boolean;
  softLimitUSD: number;
}

/** 儲存鍵綁卷宗名（一卷宗一場帳）：日後多卷宗時各卷宗自然各記各的、互不覆蓋。 */
export function costStateStorageKey(dossierName: string): string {
  return `jarvis.costLedger.v1:${dossierName}`;
}

/** 白名單快照的欄位全集（排序後逐字比對——多一欄、少一欄都算被竄改）。 */
const EXPECTED_KEYS = "estimationFailed,softLimitUSD,tokens,usd,version";

/**
 * 還原軟上限的合理性天花板：預設值再加 100 檔晶片加價（10＋100×5＝510 美元）。
 * 白話：正常使用只能靠按晶片一次加 5 美元，快照裡出現超過這個數的上限，
 * 只可能是被竄改或壞掉——若照單全收，「先問再續」護欄跨重載就靜默失效。
 * 超出即視同壞資料，整份作廢歸零（與負值、缺欄同一條路）。
 */
export const MAX_RESTORED_SOFT_LIMIT_USD = DEFAULT_SOFT_LIMIT_USD + 100 * SOFT_LIMIT_STEP_USD;

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * 讀回快照（純函式，fail-closed）：任何一項不合格——不是 JSON、不是物件、欄位
 * 多了少了、型別不對、數值為負或非有限數、軟上限不是正數或超出合理天花板——
 * 整份回 null，呼叫端一律當「沒存過」歸零重計。絕不撿壞資料裡「看起來還好」
 * 的欄位湊合。
 */
export function parsePersistedCostState(raw: string | null): PersistedCostState | null {
  if (raw === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const rec = data as Record<string, unknown>;
  if (Object.keys(rec).sort().join(",") !== EXPECTED_KEYS) return null;
  if (rec.version !== 1) return null;
  if (typeof rec.estimationFailed !== "boolean") return null;
  if (!isNonNegativeFinite(rec.tokens) || !isNonNegativeFinite(rec.usd)) return null;
  const limit = rec.softLimitUSD;
  if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) return null;
  if (limit > MAX_RESTORED_SOFT_LIMIT_USD) return null;
  return {
    version: 1,
    tokens: rec.tokens,
    usd: rec.usd,
    estimationFailed: rec.estimationFailed,
    softLimitUSD: limit,
  };
}

/** 序列化快照：逐欄點名（白名單），確保存出去的永遠只有這五欄。 */
export function serializeCostState(state: PersistedCostState): string {
  return JSON.stringify({
    version: state.version,
    tokens: state.tokens,
    usd: state.usd,
    estimationFailed: state.estimationFailed,
    softLimitUSD: state.softLimitUSD,
  });
}

export interface CostLedgerStore {
  /** 寫穿帳本：介面同 UsageLedger，既有的 ApiClient／驗鑰探針／e2e 縫不用改一行。 */
  ledger: UsageLedger;
  /** 還原的軟上限（沒存過或壞資料時＝預設值）：組裝層開場餵給 createApiClient。 */
  restoredSoftLimitUSD: number;
  /** 軟上限變動後回報一聲（按晶片加檔、設定頁調整），跟帳本一起落盤。 */
  noteSoftLimitUSD(usd: number): void;
  /** 診斷用：最近一次寫入是否成功（false＝目前只靠記憶體續記）。 */
  persistenceHealthy(): boolean;
}

/**
 * 建一本寫穿帳本。內部狀態走不可變替換（每次更新造新快照物件再落盤）；
 * 對外的 ledger 用存取器（getter/setter）維持「普通欄位」的外觀，
 * 所以 `ledger.usd += x` 這類既有寫法會自動觸發落盤。
 */
export function createCostLedgerStore(deps: {
  storage: CostStateStorage;
  key: string;
  defaultSoftLimitUSD?: number;
}): CostLedgerStore {
  const fallbackLimit = deps.defaultSoftLimitUSD ?? DEFAULT_SOFT_LIMIT_USD;
  let raw: string | null = null;
  try {
    raw = deps.storage.getItem(deps.key);
  } catch {
    raw = null; // 讀取本身炸掉（隱私模式等）：當沒存過，從零開始
  }
  const restored = parsePersistedCostState(raw);
  let state: PersistedCostState =
    restored === null
      ? {
          version: 1,
          tokens: 0,
          usd: 0,
          estimationFailed: false,
          softLimitUSD: fallbackLimit,
        }
      : // 估價失敗旗標不跨場還原（見檔頭「一條例外規則」）：快照照存、開場歸 false，
        // 這一場估價有沒有出事由這一場自己重新判定。
        { ...restored, estimationFailed: false };
  let healthy = true;

  function update(patch: Partial<Omit<PersistedCostState, "version">>): void {
    state = { ...state, ...patch };
    try {
      deps.storage.setItem(deps.key, serializeCostState(state));
      healthy = true;
    } catch (err) {
      // 硬規則 3：寫入失敗不得讓對談中斷——記憶體已更新、照常累計；
      // 只在「剛壞掉」那一刻警告一次，避免之後每筆累計都刷一行。
      if (healthy) console.warn("[jarvis] 費用累計寫入儲存失敗，改以記憶體續記", err);
      healthy = false;
    }
  }

  const ledger: UsageLedger = {
    get tokens() {
      return state.tokens;
    },
    set tokens(value: number) {
      update({ tokens: value });
    },
    get usd() {
      return state.usd;
    },
    set usd(value: number) {
      update({ usd: value });
    },
    get estimationFailed() {
      return state.estimationFailed;
    },
    set estimationFailed(value: boolean) {
      update({ estimationFailed: value });
    },
  };

  return {
    ledger,
    restoredSoftLimitUSD: state.softLimitUSD,
    noteSoftLimitUSD: (usd) => update({ softLimitUSD: usd }),
    persistenceHealthy: () => healthy,
  };
}

/**
 * 純記憶體儲存件：介面同 localStorage 的兩個方法，值只活在閉包、重載即消失。
 * 用途：瀏覽器封鎖網站資料時（連 window.localStorage「屬性存取本身」都會拋
 * SecurityError），組裝層退用這件——app 照常可用，費用只記本次、不跨重載。
 */
export function createMemoryCostStateStorage(): CostStateStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}
