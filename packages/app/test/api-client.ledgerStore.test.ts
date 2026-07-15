// D3 費用累計跨重載持久化：儲存轉接層單元測試（TDD 紅測試先行）。
//
// 白話：費用帳本原本只活在記憶體，重新載入頁面就歸零。這裡驗證新的「寫穿帳本」
// （每次累計就順手抄一份進注入的儲存件）：正常路徑能存能還原；讀到壞資料一律
// 歸零重計（fail-closed）；寫入失敗絕不往外丟例外，記憶體照常累計。
// 全部用假儲存件（fake storage），不碰真 localStorage——業務碼只認注入的介面。
import { describe, expect, it } from "vitest";

import {
  costStateStorageKey,
  createCostLedgerStore,
  DEFAULT_SOFT_LIMIT_USD,
  MAX_RESTORED_SOFT_LIMIT_USD,
  parsePersistedCostState,
  serializeCostState,
} from "../src/api-client";
import type { CostStateStorage, PersistedCostState } from "../src/api-client";

/** 假儲存件：記憶體 Map 一層，介面形狀同 localStorage 的 getItem/setItem。 */
function fakeStorage(initial: Record<string, string> = {}): CostStateStorage & {
  dump(key: string): string | null;
} {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    dump: (key) => map.get(key) ?? null,
  };
}

const KEY = costStateStorageKey("design-session");

const VALID_STATE: PersistedCostState = {
  version: 1,
  tokens: 1800,
  usd: 0.01,
  estimationFailed: false,
  softLimitUSD: 15,
};

describe("costStateStorageKey：儲存鍵綁卷宗名（一卷宗一場帳）", () => {
  it("鍵含版本與卷宗名，不同卷宗互不覆蓋", () => {
    expect(costStateStorageKey("design-session")).not.toBe(costStateStorageKey("other"));
    expect(costStateStorageKey("design-session")).toContain("design-session");
  });
});

describe("parsePersistedCostState（純函式，fail-closed）", () => {
  it("合法快照 → 逐欄還原", () => {
    expect(parsePersistedCostState(serializeCostState(VALID_STATE))).toEqual(VALID_STATE);
  });

  it.each([
    ["沒存過（null）", null],
    ["非 JSON", "{corrupt"],
    ["JSON 但不是物件（陣列）", "[1,2]"],
    ["JSON 但不是物件（字串）", '"hi"'],
    ["缺欄（少 usd）", JSON.stringify({ version: 1, tokens: 1, estimationFailed: false, softLimitUSD: 10 })],
    ["多欄（被塞了不明欄位）", JSON.stringify({ ...VALID_STATE, apiKey: "secret" })],
    ["版本不符", JSON.stringify({ ...VALID_STATE, version: 2 })],
    ["tokens 為負", JSON.stringify({ ...VALID_STATE, tokens: -1 })],
    ["usd 為負", JSON.stringify({ ...VALID_STATE, usd: -0.5 })],
    ["usd 是字串（型別被竄改）", JSON.stringify({ ...VALID_STATE, usd: "0.01" })],
    ["softLimitUSD 為 0（護欄被關）", JSON.stringify({ ...VALID_STATE, softLimitUSD: 0 })],
    ["softLimitUSD 為負", JSON.stringify({ ...VALID_STATE, softLimitUSD: -5 })],
    [
      "softLimitUSD 天文數字（被竄改成 1e308，護欄跨重載形同虛設）",
      JSON.stringify({ ...VALID_STATE, softLimitUSD: 1e308 }),
    ],
    [
      "softLimitUSD 剛超過合理天花板",
      JSON.stringify({ ...VALID_STATE, softLimitUSD: MAX_RESTORED_SOFT_LIMIT_USD + 5 }),
    ],
    ["estimationFailed 不是布林", JSON.stringify({ ...VALID_STATE, estimationFailed: "true" })],
  ])("壞資料一律回 null：%s", (_label, raw) => {
    expect(parsePersistedCostState(raw)).toBeNull();
  });

  it("軟上限恰好等於合理天花板：仍算合法（邊界含入）", () => {
    const raw = JSON.stringify({ ...VALID_STATE, softLimitUSD: MAX_RESTORED_SOFT_LIMIT_USD });
    expect(parsePersistedCostState(raw)?.softLimitUSD).toBe(MAX_RESTORED_SOFT_LIMIT_USD);
  });
});

describe("serializeCostState：存出內容白名單（硬規則——絕不含金鑰或請求內容）", () => {
  it("序列化結果恰好五個欄位，沒有其他任何東西", () => {
    const keys = Object.keys(JSON.parse(serializeCostState(VALID_STATE))).sort();
    expect(keys).toEqual(["estimationFailed", "softLimitUSD", "tokens", "usd", "version"]);
  });
});

describe("createCostLedgerStore：寫穿帳本＋還原", () => {
  it("沒存過：帳本全零、軟上限用預設", () => {
    const store = createCostLedgerStore({ storage: fakeStorage(), key: KEY });
    expect(store.ledger.tokens).toBe(0);
    expect(store.ledger.usd).toBe(0);
    expect(store.ledger.estimationFailed).toBe(false);
    expect(store.restoredSoftLimitUSD).toBe(DEFAULT_SOFT_LIMIT_USD);
  });

  it("累計寫進帳本 → 立即落盤；重建 store（模擬重載）→ 金額與 token 還原", () => {
    const storage = fakeStorage();
    const first = createCostLedgerStore({ storage, key: KEY });
    first.ledger.tokens += 1800;
    first.ledger.usd += 0.01;

    const reloaded = createCostLedgerStore({ storage, key: KEY });
    expect(reloaded.ledger.tokens).toBe(1800);
    expect(reloaded.ledger.usd).toBeCloseTo(0.01, 10);
  });

  it("estimationFailed 快照照存、重載不還原（每場重新判定）：其餘欄位照常還原", () => {
    // 白話：估價失敗旗標一旦為 true，exceeded 就永遠 true（apiClient.getSessionUsage），
    // 而全 codebase 沒有任何把它復位的路徑。若跨重載還原，一次估價失敗就把
    // 「先問再續」永久卡死——加檔晶片不長、調高上限也無效。所以快照照存（白名單
    // 五欄不變），但讀回時忽略，估價有沒有出事由這一場自己重新判定。
    const storage = fakeStorage();
    const first = createCostLedgerStore({ storage, key: KEY });
    first.ledger.tokens += 1800;
    first.ledger.usd += 0.01;
    first.noteSoftLimitUSD(15);
    first.ledger.estimationFailed = true;
    expect(first.ledger.estimationFailed).toBe(true); // 本場內即時可讀（行為不變）

    // 快照裡仍有這一欄且為 true（格式白名單不變，舊快照不用搬遷）
    const raw = storage.dump(KEY);
    expect(JSON.parse(raw as string).estimationFailed).toBe(true);

    const reloaded = createCostLedgerStore({ storage, key: KEY });
    expect(reloaded.ledger.estimationFailed).toBe(false); // 不跨場還原
    expect(reloaded.ledger.tokens).toBe(1800); // 其餘欄位不受影響
    expect(reloaded.ledger.usd).toBeCloseTo(0.01, 10);
    expect(reloaded.restoredSoftLimitUSD).toBe(15);
  });

  it("noteSoftLimitUSD（已同意續跑的上限）落盤；重載後還原、不重問", () => {
    const storage = fakeStorage();
    const first = createCostLedgerStore({ storage, key: KEY });
    first.noteSoftLimitUSD(15);

    const reloaded = createCostLedgerStore({ storage, key: KEY });
    expect(reloaded.restoredSoftLimitUSD).toBe(15);
  });

  it("開場讀到壞資料：歸零重計、上限退回預設（fail-closed）", () => {
    const storage = fakeStorage({ [KEY]: "{corrupt" });
    const store = createCostLedgerStore({ storage, key: KEY });
    expect(store.ledger.tokens).toBe(0);
    expect(store.ledger.usd).toBe(0);
    expect(store.restoredSoftLimitUSD).toBe(DEFAULT_SOFT_LIMIT_USD);
  });

  it("開場讀到被竄改的資料（負值）：同樣歸零重計", () => {
    const storage = fakeStorage({
      [KEY]: JSON.stringify({ ...VALID_STATE, usd: -3 }),
    });
    const store = createCostLedgerStore({ storage, key: KEY });
    expect(store.ledger.usd).toBe(0);
  });

  it("開場讀到天文數字軟上限（快照被竄改成 1e308）：整份作廢歸零、上限退回預設", () => {
    // 白話：軟上限若被竄改成天文數字，「先問再續」護欄跨重載就靜默失效。
    // 超出合理天花板視同壞資料——與負值、缺欄同一條路：整份作廢，不撿好欄位湊合。
    const storage = fakeStorage({
      [KEY]: JSON.stringify({ ...VALID_STATE, softLimitUSD: 1e308 }),
    });
    const store = createCostLedgerStore({ storage, key: KEY });
    expect(store.ledger.usd).toBe(0);
    expect(store.ledger.tokens).toBe(0);
    expect(store.restoredSoftLimitUSD).toBe(DEFAULT_SOFT_LIMIT_USD);
  });

  it("寫入失敗不往外丟：記憶體照常累計，健康旗標轉 false，恢復後轉回 true", () => {
    let broken = true;
    const map = new Map<string, string>();
    const storage: CostStateStorage = {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => {
        if (broken) throw new Error("QuotaExceededError");
        map.set(key, value);
      },
    };
    const store = createCostLedgerStore({ storage, key: KEY });
    expect(() => {
      store.ledger.usd += 0.5;
    }).not.toThrow();
    expect(store.ledger.usd).toBeCloseTo(0.5, 10); // 記憶體照常累計，對談不中斷
    expect(store.persistenceHealthy()).toBe(false);

    broken = false;
    store.ledger.usd += 0.5;
    expect(store.persistenceHealthy()).toBe(true);
    expect(parsePersistedCostState(map.get(KEY) ?? null)?.usd).toBeCloseTo(1, 10);
  });

  it("讀取失敗（getItem 丟例外）：當作沒存過，從零開始", () => {
    const storage: CostStateStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => undefined,
    };
    const store = createCostLedgerStore({ storage, key: KEY });
    expect(store.ledger.tokens).toBe(0);
    expect(store.restoredSoftLimitUSD).toBe(DEFAULT_SOFT_LIMIT_USD);
  });

  it("落盤內容永遠是白名單快照（不含請求內容、不含金鑰欄位）", () => {
    const storage = fakeStorage();
    const store = createCostLedgerStore({ storage, key: KEY });
    store.ledger.tokens += 42;
    const raw = storage.dump(KEY);
    expect(raw).not.toBeNull();
    const keys = Object.keys(JSON.parse(raw as string)).sort();
    expect(keys).toEqual(["estimationFailed", "softLimitUSD", "tokens", "usd", "version"]);
  });
});
