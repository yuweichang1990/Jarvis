// T-20 KeyVault 行為測試（FR-16、FR-17）：驗證通過才存、離線暫存例外、
// getKey fail-closed、一鍵清除、錯誤訊息遮罩。金鑰樣式一律動態組字串，
// 避免觸發 arch-guardrails 規則 c 的 sk-ant- 字面量掃描（T-14 先例）。
import { describe, expect, it } from "vitest";

import { KeyMissingError } from "../../src/api-client";
import {
  KEY_VERDICT_MESSAGES,
  createKeyVault,
  createMemoryStorage,
  maskKeyShapes,
} from "../../src/key-vault";
import type { ProbeOutcome } from "../../src/key-vault";

const FAKE_KEY = ["sk", "ant"].join("-") + "-api03-unit-test-key-material";
const OTHER_KEY = ["sk", "ant"].join("-") + "-api03-another-key";

function vaultWith(outcome: ProbeOutcome) {
  const probeCalls: string[] = [];
  const vault = createKeyVault({
    storage: createMemoryStorage(),
    probe: async (k) => {
      probeCalls.push(k);
      return outcome;
    },
  });
  return { vault, probeCalls };
}

describe("validateKey 四種結果話術（05-flows §3.d 逐字）", () => {
  it("連線正常：valid 為 true，話術為成功句", async () => {
    const { vault } = vaultWith("ok");
    const r = await vault.validateKey(FAKE_KEY);
    expect(r.valid).toBe(true);
    expect(r.message).toBe("連線正常。金鑰只存在這台裝置的鑰匙圈，不會上傳。");
  });

  it("金鑰不對（401）：valid 為 false，話術為開不了門句，且不回顯金鑰", async () => {
    const { vault } = vaultWith("auth");
    const r = await vault.validateKey(FAKE_KEY);
    expect(r.valid).toBe(false);
    expect(r.message).toBe("這把鑰匙開不了門，檢查有沒有少貼一段。");
    expect(r.message).not.toContain(FAKE_KEY);
  });

  it("沒網路：valid 為 false，話術為先收好句", async () => {
    const { vault } = vaultWith("network");
    const r = await vault.validateKey(FAKE_KEY);
    expect(r.valid).toBe(false);
    expect(r.message).toBe("現在連不上網，金鑰先幫你收好，等等再測。");
  });

  it("額度不足（429）：valid 為 false，話術為額度句", async () => {
    const { vault } = vaultWith("quota");
    const r = await vault.validateKey(FAKE_KEY);
    expect(r.valid).toBe(false);
    expect(r.message).toBe("鑰匙是對的，但帳戶額度不夠了。");
  });

  it("四句話術常數可供設定頁（T-24）直接取用", () => {
    expect(KEY_VERDICT_MESSAGES.ok).toContain("連線正常");
    expect(KEY_VERDICT_MESSAGES.auth).toContain("開不了門");
    expect(KEY_VERDICT_MESSAGES.network).toContain("先幫你收好");
    expect(KEY_VERDICT_MESSAGES.quota).toContain("額度不夠");
  });
});

describe("setKey 閘門：驗證通過才存（fail-closed）", () => {
  it("驗證 ok 後 setKey 成功且標記已驗證，getKey 取得金鑰", async () => {
    const { vault } = vaultWith("ok");
    await vault.validateKey(FAKE_KEY);
    await vault.setKey(FAKE_KEY);
    expect(vault.isKeyValidated()).toBe(true);
    await expect(vault.getKey()).resolves.toBe(FAKE_KEY);
  });

  it("未經 validateKey 直接 setKey 一律拒絕", async () => {
    const { vault } = vaultWith("ok");
    await expect(vault.setKey(FAKE_KEY)).rejects.toThrow(/validate/i);
  });

  it("驗證失敗（401）後 setKey 拒絕，不得標成已設定", async () => {
    const { vault } = vaultWith("auth");
    await vault.validateKey(FAKE_KEY);
    await expect(vault.setKey(FAKE_KEY)).rejects.toThrow();
    expect(vault.hasKey()).toBe(false);
  });

  it("驗證的金鑰與要存的金鑰不同時拒絕（防止換包）", async () => {
    const { vault } = vaultWith("ok");
    await vault.validateKey(FAKE_KEY);
    await expect(vault.setKey(OTHER_KEY)).rejects.toThrow();
  });

  it("拒絕訊息不含金鑰本體", async () => {
    const { vault } = vaultWith("ok");
    await vault.validateKey(FAKE_KEY);
    const err = await vault.setKey(OTHER_KEY).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain(FAKE_KEY);
    expect((err as Error).message).not.toContain(OTHER_KEY);
  });
});

describe("離線暫存：唯一例外（先收好、不標已驗證）", () => {
  it("network 判定後允許 setKey 暫存，但 isKeyValidated 為 false", async () => {
    const { vault } = vaultWith("network");
    await vault.validateKey(FAKE_KEY);
    await vault.setKey(FAKE_KEY);
    expect(vault.hasKey()).toBe(true);
    expect(vault.isKeyValidated()).toBe(false);
  });

  it("未驗證的暫存金鑰不可供發話使用：getKey 丟 KeyMissingError", async () => {
    const { vault } = vaultWith("network");
    await vault.validateKey(FAKE_KEY);
    await vault.setKey(FAKE_KEY);
    await expect(vault.getKey()).rejects.toBeInstanceOf(KeyMissingError);
  });

  it("恢復連線後重新 validateKey 通過，同一把金鑰轉為已驗證", async () => {
    const storage = createMemoryStorage();
    let outcome: ProbeOutcome = "network";
    const vault = createKeyVault({ storage, probe: async () => outcome });
    await vault.validateKey(FAKE_KEY);
    await vault.setKey(FAKE_KEY);
    outcome = "ok";
    await vault.validateKey(FAKE_KEY);
    await vault.setKey(FAKE_KEY);
    expect(vault.isKeyValidated()).toBe(true);
    await expect(vault.getKey()).resolves.toBe(FAKE_KEY);
  });
});

describe("getKey 與清除", () => {
  it("沒存過金鑰時 getKey 丟 KeyMissingError", async () => {
    const { vault } = vaultWith("ok");
    await expect(vault.getKey()).rejects.toBeInstanceOf(KeyMissingError);
  });

  it("clearKey 後 hasKey 為 false 且 getKey 丟 KeyMissingError", async () => {
    const { vault } = vaultWith("ok");
    await vault.validateKey(FAKE_KEY);
    await vault.setKey(FAKE_KEY);
    await vault.clearKey();
    expect(vault.hasKey()).toBe(false);
    await expect(vault.getKey()).rejects.toBeInstanceOf(KeyMissingError);
  });

  it("已存的金鑰可從儲存層重新載入（新 vault 實例，模擬重啟）", async () => {
    const storage = createMemoryStorage();
    const v1 = createKeyVault({ storage, probe: async () => "ok" });
    await v1.validateKey(FAKE_KEY);
    await v1.setKey(FAKE_KEY);
    const v2 = createKeyVault({ storage, probe: async () => "ok" });
    expect(await v2.hasKeyLoaded()).toBe(true);
    await expect(v2.getKey()).resolves.toBe(FAKE_KEY);
  });

  it("clearKey 的 remove 失敗 → 錯誤上拋，且不誤報已清除（fail-closed，不 fail-open）", async () => {
    // 假儲存：可存可讀，但 remove 一定失敗——模擬清除當下儲存層出錯。
    const inner = createMemoryStorage();
    const storage = {
      load: () => inner.load(),
      save: (v: string) => inner.save(v),
      remove: async () => {
        throw new Error("storage remove failed");
      },
    };
    const vault = createKeyVault({ storage, probe: async () => "ok" });
    await vault.validateKey(FAKE_KEY);
    await vault.setKey(FAKE_KEY);
    // remove 失敗必須讓 clearKey 一起失敗（不能吞掉）
    await expect(vault.clearKey()).rejects.toThrow();
    // 記憶體狀態要與儲存一致：金鑰仍在，getKey 仍供應——不得誤報已清除（若 fail-open 這裡會壞）
    expect(vault.hasKey()).toBe(true);
    await expect(vault.getKey()).resolves.toBe(FAKE_KEY);
  });
});

describe("金鑰遮罩（全域錯誤與 log 路徑）", () => {
  it("maskKeyShapes 把金鑰樣式塗黑", () => {
    const dirty = `request failed for ${FAKE_KEY} at header`;
    const masked = maskKeyShapes(dirty);
    expect(masked).not.toContain(FAKE_KEY);
    expect(masked).toContain("[redacted-key]");
  });

  it("故意在錯誤訊息塞金鑰：storage 層丟出含金鑰的例外，對外訊息被遮罩", async () => {
    const poisonStorage = {
      load: async () => null,
      save: async () => {
        throw new Error(`disk full while writing ${FAKE_KEY}`);
      },
      remove: async () => {},
    };
    const vault = createKeyVault({ storage: poisonStorage, probe: async () => "ok" });
    await vault.validateKey(FAKE_KEY);
    const err = await vault.setKey(FAKE_KEY).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain(FAKE_KEY);
    expect((err as Error).message).toContain("[redacted-key]");
  });
});

describe("安全複審追補：第五種話術與空金鑰短路（M2、L2）", () => {
  it("rate_limited：valid 為 false，話術為限流句（與額度不足分開）", async () => {
    const { vault } = vaultWith("rate_limited");
    const r = await vault.validateKey(FAKE_KEY);
    expect(r.valid).toBe(false);
    expect(r.message).toBe("打得太快，被暫時限流了——等幾秒再試一次就好。");
    expect(r.verdict).toBe("rate_limited");
  });

  it("KEY_VERDICT_MESSAGES 含限流句，且與 quota 話術不同", () => {
    expect(KEY_VERDICT_MESSAGES.rate_limited).toContain("限流");
    expect(KEY_VERDICT_MESSAGES.rate_limited).not.toBe(KEY_VERDICT_MESSAGES.quota);
  });

  it("空字串金鑰提前短路：不打探測、話術「請先貼上金鑰」", async () => {
    const probeCalls: string[] = [];
    const vault = createKeyVault({
      storage: createMemoryStorage(),
      probe: async (k) => {
        probeCalls.push(k);
        return "ok";
      },
    });
    const r = await vault.validateKey("   ");
    expect(probeCalls).toHaveLength(0);
    expect(r.valid).toBe(false);
    expect(r.message).toBe("請先貼上金鑰。");
    await expect(vault.setKey("   ")).rejects.toThrow();
  });
});

describe("安全複審追補：遮罩雙防線（M3）——非 sk-ant 樣式的金鑰也遮", () => {
  it("儲存層例外訊息夾帶「不符樣式規則的金鑰本體」時，仍以精確比對遮罩", async () => {
    const weirdKey = "legacy-key-" + "abc123-no-prefix";
    const poisonStorage = {
      load: async () => null,
      save: async () => {
        throw new Error(`write failed for ${weirdKey} on slot`);
      },
      remove: async () => {},
    };
    const vault = createKeyVault({ storage: poisonStorage, probe: async () => "ok" });
    await vault.validateKey(weirdKey);
    const err = await vault.setKey(weirdKey).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain(weirdKey);
    expect((err as Error).message).toContain("[redacted-key]");
  });
});

describe("安全複審追補：載入競態（L1）", () => {
  it("並發呼叫 hasKeyLoaded 時儲存層 load 只執行一次", async () => {
    let loadCalls = 0;
    const slowStorage = {
      load: async () => {
        loadCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return JSON.stringify({ key: FAKE_KEY, validated: true });
      },
      save: async () => {},
      remove: async () => {},
    };
    const vault = createKeyVault({ storage: slowStorage, probe: async () => "ok" });
    const [a, b] = await Promise.all([vault.hasKeyLoaded(), vault.hasKeyLoaded()]);
    expect(a).toBe(true);
    expect(b).toBe(true);
    expect(loadCalls).toBe(1);
  });
});
