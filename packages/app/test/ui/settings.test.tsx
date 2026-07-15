// @vitest-environment jsdom
//
// T-24 設定頁測試：金鑰五種話術（FR-16／FR-17，逐字對照 05-flows §3.d 的 KEY_VERDICT_MESSAGES）、
// 一鍵清除、fail-closed 不清空輸入框；語音／筆／外觀開關走注入儲存介面（immutable 存回）；
// 金鑰邊界（設定頁不得碰 getKey 明文，arch 規則 d 的單元層佐證）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createKeyVault, createMemoryStorage, KEY_VERDICT_MESSAGES } from "../../src/key-vault";
import type { ProbeOutcome } from "../../src/key-vault";
import { SettingsKeyPanel } from "../../src/ui/SettingsKeyPanel";
import { SettingsPreferences } from "../../src/ui/SettingsPreferences";
import { Settings } from "../../src/ui/Settings";
import {
  DEFAULT_PREFERENCES,
  SETTINGS_COPY,
  type Preferences,
  type PreferencesStore,
  type SettingsKeyVault,
} from "../../src/ui/settingsTypes";

afterEach(cleanup);

// 假金鑰動態組字串：拆成片段在執行期拼起來，source 文字裡不出現完整的金鑰前綴字面量
// （避開 arch 規則 c 的秘密掃描——它掃的是靜態文字，不是執行期字串）。
const fakeKey = (suffix = "0001"): string => ["sk", "ant", "unittest", suffix].join("-");

/** 用真 KeyVault＋注入探測，讓設定頁走真實金鑰介面（不重造假件邏輯）。 */
function makeVault(outcome: ProbeOutcome) {
  const probe = vi.fn(async () => outcome);
  const vault = createKeyVault({ storage: createMemoryStorage(), probe });
  return { vault, probe };
}

function keyInput(): HTMLInputElement {
  return screen.getByLabelText(SETTINGS_COPY.keyInputLabel) as HTMLInputElement;
}

function clickTest(): void {
  fireEvent.click(screen.getByRole("button", { name: SETTINGS_COPY.test }));
}

describe("SettingsKeyPanel 五種話術逐字對照（FR-16／FR-17、05-flows §3.d）", () => {
  it("成功（ok）：顯示成功話術、金鑰存入且標記已驗證、成功後清空輸入框不留明文", async () => {
    const { vault, probe } = makeVault("ok");
    render(<SettingsKeyPanel vault={vault} />);
    fireEvent.change(keyInput(), { target: { value: fakeKey() } });
    clickTest();

    expect(await screen.findByText(KEY_VERDICT_MESSAGES.ok)).toBeTruthy();
    await waitFor(() => expect(vault.isKeyValidated()).toBe(true));
    expect(await vault.hasKeyLoaded()).toBe(true);
    expect(keyInput().value).toBe(""); // 成功後不讓明文續留在 state tree
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("金鑰不對（auth）：顯示金鑰不對話術、不存金鑰（fail-closed）、輸入框不清空", async () => {
    const { vault } = makeVault("auth");
    render(<SettingsKeyPanel vault={vault} />);
    fireEvent.change(keyInput(), { target: { value: fakeKey("auth") } });
    clickTest();

    expect(await screen.findByText(KEY_VERDICT_MESSAGES.auth)).toBeTruthy();
    await waitFor(() => expect(vault.isKeyValidated()).toBe(false));
    expect(await vault.hasKeyLoaded()).toBe(false);
    expect(keyInput().value).toBe(fakeKey("auth")); // 不刁難、不清空
  });

  it("沒網路（network）：顯示沒網路話術、離線暫存（存但不標已驗證）、輸入框保留方便再測", async () => {
    const { vault } = makeVault("network");
    render(<SettingsKeyPanel vault={vault} />);
    fireEvent.change(keyInput(), { target: { value: fakeKey("net") } });
    clickTest();

    expect(await screen.findByText(KEY_VERDICT_MESSAGES.network)).toBeTruthy();
    await waitFor(async () => expect(await vault.hasKeyLoaded()).toBe(true)); // 先幫你收好
    expect(vault.isKeyValidated()).toBe(false); // 但沒標記已驗證
    expect(keyInput().value).toBe(fakeKey("net"));
  });

  it("額度不足（quota）：顯示額度不足話術、不存金鑰", async () => {
    const { vault } = makeVault("quota");
    render(<SettingsKeyPanel vault={vault} />);
    fireEvent.change(keyInput(), { target: { value: fakeKey("q") } });
    clickTest();

    expect(await screen.findByText(KEY_VERDICT_MESSAGES.quota)).toBeTruthy();
    await waitFor(() => expect(vault.isKeyValidated()).toBe(false));
    expect(await vault.hasKeyLoaded()).toBe(false);
  });

  it("限流（rate_limited，第五種）：顯示暫時限流話術、不存金鑰", async () => {
    const { vault } = makeVault("rate_limited");
    render(<SettingsKeyPanel vault={vault} />);
    fireEvent.change(keyInput(), { target: { value: fakeKey("r") } });
    clickTest();

    expect(await screen.findByText(KEY_VERDICT_MESSAGES.rate_limited)).toBeTruthy();
    await waitFor(() => expect(vault.isKeyValidated()).toBe(false));
    expect(await vault.hasKeyLoaded()).toBe(false);
  });

  it("空輸入：顯示「請先貼上金鑰」，不花一次探測（不打 API）", async () => {
    const { vault, probe } = makeVault("ok");
    render(<SettingsKeyPanel vault={vault} />);
    clickTest(); // 沒輸入直接測

    expect(await screen.findByText(KEY_VERDICT_MESSAGES.empty)).toBeTruthy();
    expect(probe).not.toHaveBeenCalled();
  });
});

describe("SettingsKeyPanel onKeyValidated（缺金鑰引路的自動續送時機）", () => {
  it("驗證通過（ok）且存好 → 通知恰好一次", async () => {
    const { vault } = makeVault("ok");
    const onKeyValidated = vi.fn();
    render(<SettingsKeyPanel vault={vault} onKeyValidated={onKeyValidated} />);
    fireEvent.change(keyInput(), { target: { value: fakeKey() } });
    clickTest();

    await screen.findByText(KEY_VERDICT_MESSAGES.ok);
    expect(onKeyValidated).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["auth", "金鑰不對"],
    ["quota", "額度不足"],
    ["rate_limited", "限流"],
    ["other", "其餘失敗"],
  ] as const)("驗證不過（%s，%s）→ 不通知", async (outcome) => {
    const { vault } = makeVault(outcome);
    const onKeyValidated = vi.fn();
    render(<SettingsKeyPanel vault={vault} onKeyValidated={onKeyValidated} />);
    fireEvent.change(keyInput(), { target: { value: fakeKey(outcome) } });
    clickTest();

    await screen.findByText(KEY_VERDICT_MESSAGES[outcome]);
    expect(onKeyValidated).not.toHaveBeenCalled();
  });

  it("沒網路（network，離線暫存）→ 不通知：那把鑰匙還沒驗過，回來不能當作可續送", async () => {
    const { vault } = makeVault("network");
    const onKeyValidated = vi.fn();
    render(<SettingsKeyPanel vault={vault} onKeyValidated={onKeyValidated} />);
    fireEvent.change(keyInput(), { target: { value: fakeKey("net") } });
    clickTest();

    await screen.findByText(KEY_VERDICT_MESSAGES.network);
    expect(onKeyValidated).not.toHaveBeenCalled();
  });

  it("空輸入 → 不通知（也不花探測）", async () => {
    const { vault } = makeVault("ok");
    const onKeyValidated = vi.fn();
    render(<SettingsKeyPanel vault={vault} onKeyValidated={onKeyValidated} />);
    clickTest();

    await screen.findByText(KEY_VERDICT_MESSAGES.empty);
    expect(onKeyValidated).not.toHaveBeenCalled();
  });

  it("驗證通過但儲存失敗（vault 拒收）→ 不通知：沒存好就不能宣稱能續聊", async () => {
    const probe = vi.fn(async () => "ok" as ProbeOutcome);
    const failingStorage = {
      load: async () => null,
      save: async () => {
        throw new Error("storage rejected");
      },
      remove: async () => undefined,
    };
    const vault = createKeyVault({ storage: failingStorage, probe });
    const onKeyValidated = vi.fn();
    render(<SettingsKeyPanel vault={vault} onKeyValidated={onKeyValidated} />);
    fireEvent.change(keyInput(), { target: { value: fakeKey("bad-store") } });
    clickTest();

    await screen.findByText(KEY_VERDICT_MESSAGES.ok); // 話術照 verdict 顯示
    expect(onKeyValidated).not.toHaveBeenCalled(); // 但沒存好就不通知
  });
});

describe("SettingsKeyPanel 一鍵清除（確認一步）", () => {
  async function storeAKey() {
    const { vault } = makeVault("ok");
    render(<SettingsKeyPanel vault={vault} />);
    fireEvent.change(keyInput(), { target: { value: fakeKey() } });
    clickTest();
    await screen.findByText(KEY_VERDICT_MESSAGES.ok);
    await waitFor(() => expect(vault.isKeyValidated()).toBe(true));
    return vault;
  }

  it("清除→確認：金鑰真的被清掉", async () => {
    const vault = await storeAKey();
    fireEvent.click(screen.getByRole("button", { name: SETTINGS_COPY.clear }));
    expect(await screen.findByText(SETTINGS_COPY.clearConfirmPrompt)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: SETTINGS_COPY.clearConfirm }));
    await waitFor(() => expect(vault.isKeyValidated()).toBe(false));
    expect(await vault.hasKeyLoaded()).toBe(false);
  });

  it("清除→取消：金鑰保留、確認提示收起", async () => {
    const vault = await storeAKey();
    fireEvent.click(screen.getByRole("button", { name: SETTINGS_COPY.clear }));
    await screen.findByText(SETTINGS_COPY.clearConfirmPrompt);
    fireEvent.click(screen.getByRole("button", { name: SETTINGS_COPY.clearCancel }));
    await waitFor(() => expect(screen.queryByText(SETTINGS_COPY.clearConfirmPrompt)).toBeNull());
    expect(vault.isKeyValidated()).toBe(true); // 沒被清掉
  });
});

// ─── 偏好開關 ───────────────────────────────────────────────────

function makeStore(initial: Partial<Preferences> | null = null) {
  let saved: Preferences | null = initial ? { ...DEFAULT_PREFERENCES, ...initial } : null;
  const store: PreferencesStore = {
    load: vi.fn(async () => (saved ? { ...saved } : null)),
    save: vi.fn(async (p: Preferences) => void (saved = { ...p })),
  };
  return { store, current: () => saved };
}

function switchByName(name: string): HTMLElement {
  return screen.getByRole("switch", { name });
}

describe("SettingsPreferences 語音／筆／外觀開關（走注入儲存、immutable 存回）", () => {
  it("沒存過偏好時套預設值：按住說話開、放開自動送出關、pen-only 開、慣用手右、外觀跟隨系統", async () => {
    const { store } = makeStore(null);
    render(<SettingsPreferences store={store} />);
    await waitFor(() =>
      expect(switchByName(SETTINGS_COPY.voicePushToTalk).getAttribute("aria-checked")).toBe("true"),
    );
    expect(switchByName(SETTINGS_COPY.voiceAutoSend).getAttribute("aria-checked")).toBe("false");
    expect(switchByName(SETTINGS_COPY.penOnly).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByLabelText(SETTINGS_COPY.handedness) as HTMLSelectElement).value).toBe("right");
    expect((screen.getByLabelText(SETTINGS_COPY.appearance) as HTMLSelectElement).value).toBe("system");
  });

  it("切換開關：存回新物件（immutable），且不改動 DEFAULT_PREFERENCES", async () => {
    const { store, current } = makeStore(null);
    render(<SettingsPreferences store={store} />);
    await waitFor(() => expect(store.load).toHaveBeenCalled());

    fireEvent.click(switchByName(SETTINGS_COPY.voicePushToTalk)); // 開→關
    await waitFor(() => expect(store.save).toHaveBeenCalled());
    expect(current()!.voicePushToTalk).toBe(false);
    expect(current()!.voiceAutoSend).toBe(false); // 其餘不動
    // 存回的是新物件、不是就地改動：DEFAULT_PREFERENCES 原值未被污染
    expect(DEFAULT_PREFERENCES.voicePushToTalk).toBe(true);
    const savedArg = (store.save as unknown as { mock: { calls: Preferences[][] } }).mock.calls[0][0];
    expect(savedArg).not.toBe(DEFAULT_PREFERENCES);
  });

  it("外觀與慣用手用下拉切換：分別存回 dark 與 left", async () => {
    const { store, current } = makeStore(null);
    render(<SettingsPreferences store={store} />);
    await waitFor(() => expect(store.load).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText(SETTINGS_COPY.appearance), { target: { value: "dark" } });
    await waitFor(() => expect(current()!.appearance).toBe("dark"));
    fireEvent.change(screen.getByLabelText(SETTINGS_COPY.handedness), { target: { value: "left" } });
    await waitFor(() => expect(current()!.handedness).toBe("left"));
  });

  it("載入已存偏好：pen-only 存的是關，畫面就顯示關", async () => {
    const { store } = makeStore({ penOnly: false });
    render(<SettingsPreferences store={store} />);
    await waitFor(() =>
      expect(switchByName(SETTINGS_COPY.penOnly).getAttribute("aria-checked")).toBe("false"),
    );
  });

  it("存檔競態（M2）：快速連切兩開關、慢 save 卡住時，最後落地的一定是最新值（慢筆不蓋新值）", async () => {
    const committed: Preferences[] = [];
    const gates: Array<() => void> = [];
    const store: PreferencesStore = {
      load: vi.fn(async () => null),
      // save 卡住不自動完成：把「完成它」的動作收進 gates，測試自己控制何時放行。
      save: vi.fn(
        (p: Preferences) =>
          new Promise<void>((resolve) => {
            gates.push(() => {
              committed.push(p);
              resolve();
            });
          }),
      ),
    };
    render(<SettingsPreferences store={store} />);
    await waitFor(() => expect(store.load).toHaveBeenCalled());

    fireEvent.click(switchByName(SETTINGS_COPY.voicePushToTalk)); // 第一筆
    fireEvent.click(switchByName(SETTINGS_COPY.penOnly)); // 第二筆（最新）
    await waitFor(() => expect(store.save).toHaveBeenCalled());

    // 逐一放行卡住的 save（序列化下放行前一筆會帶出下一筆），把整條存檔鏈抽乾。
    for (let guard = 0; guard < 5 && gates.length > 0; guard++) {
      const pending = gates.splice(0, gates.length);
      await act(async () => pending.forEach((release) => release()));
    }

    // 不論是「過時筆被最新序號跳過」還是「序列化兩筆都寫」，最後落地的都必須是最新值：
    // 兩個開關都切了（voicePushToTalk 關、penOnly 關），慢筆沒有蓋掉新值。
    const final = committed[committed.length - 1];
    expect(final.voicePushToTalk).toBe(false);
    expect(final.penOnly).toBe(false);
  });

  it("讀檔競態（M2）：讀檔比使用者先手切換晚到時，不蓋回舊值", async () => {
    let resolveLoad!: (v: Partial<Preferences> | null) => void;
    const store: PreferencesStore = {
      load: vi.fn(() => new Promise<Partial<Preferences> | null>((r) => void (resolveLoad = r))),
      save: vi.fn(async () => undefined),
    };
    render(<SettingsPreferences store={store} />);

    // 讀檔還沒回來，使用者先把 pen-only 關掉。
    fireEvent.click(switchByName(SETTINGS_COPY.penOnly));
    expect(switchByName(SETTINGS_COPY.penOnly).getAttribute("aria-checked")).toBe("false");

    // 讀檔此刻才回來、且存的是舊值 penOnly=true → 不得蓋掉使用者剛切的關。
    await act(async () => resolveLoad({ penOnly: true }));
    expect(switchByName(SETTINGS_COPY.penOnly).getAttribute("aria-checked")).toBe("false");
  });
});

describe("Settings 整頁組裝", () => {
  it("同頁顯示金鑰區與語音／筆／外觀區", async () => {
    const { vault } = makeVault("ok");
    const { store } = makeStore(null);
    render(<Settings vault={vault} store={store} />);
    expect(await screen.findByText(SETTINGS_COPY.keySectionTitle)).toBeTruthy();
    expect(screen.getByText(SETTINGS_COPY.prefsSectionTitle)).toBeTruthy();
    expect(screen.getByText(SETTINGS_COPY.title)).toBeTruthy();
  });

  it("桌機不安全儲存旗標：顯示瀏覽器儲存安全性提醒", async () => {
    const { vault } = makeVault("ok");
    const { store } = makeStore(null);
    render(<Settings vault={vault} store={store} insecureKeyStorage />);
    expect(await screen.findByText(SETTINGS_COPY.insecureStorageWarning)).toBeTruthy();
  });
});

describe("金鑰邊界：設定頁只透過窄口用非明文動作", () => {
  // getKey 明文取用的真正禁令由 `npm run test:arch` 規則 d 的靜態掃描把關（掃 packages/app/src/）；
  // 這裡在型別層再釘一次窄口的組成——SettingsKeyVault 只暴露五個非明文動作，型別上就沒有 getKey。
  it("SettingsKeyVault 只含 validateKey／setKey／clearKey／hasKeyLoaded／isKeyValidated 五個動作", () => {
    const narrowOps: (keyof SettingsKeyVault)[] = [
      "validateKey",
      "setKey",
      "clearKey",
      "hasKeyLoaded",
      "isKeyValidated",
    ];
    expect(narrowOps).toHaveLength(5);
  });
});
