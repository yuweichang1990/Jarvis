// F4 元件戶口名簿：名冊建構、序列化與 fail-closed 讀取的測試（TDD 先紅後綠）。
// 決策 docs/decisions/2026-07-15-entity-registry.md。名簿只是背景資料層——壞名簿檔
// 一律忽略、照常畫圖（畫圖絕不因名簿壞掉而失敗）。
import { describe, it, expect } from "vitest";
import {
  REGISTRY_FILE,
  REGISTRY_VERSION,
  buildRegistryEntry,
  loadRegistry,
  serializeRegistry,
} from "../../src/scene-bridge/entityRegistry";
import { entityKeyOf, signatureOf } from "../../src/scene-bridge/entitySignature";
import { buildExcalidrawSkeletons } from "../../src/scene-bridge/buildSkeletons";
import { SchemaValidationError } from "jarvis-core/src/validate";

describe("REGISTRY_FILE / REGISTRY_VERSION 常數", () => {
  it("名簿檔是卷宗內固定相對路徑 .design/registry.json（與 diagrams.json 同級）", () => {
    expect(REGISTRY_FILE).toBe(".design/registry.json");
    expect(REGISTRY_VERSION).toBe(1);
  });
});

describe("buildRegistryEntry — 從 semanticKey 建一筆名冊條目", () => {
  it("entityKey 來自 semanticKey 推導、signature 來自 entityKey＋role", () => {
    const entry = buildRegistryEntry("bridge/媒合服務", "媒合服務", "service");
    expect(entry.entityKey).toBe(entityKeyOf("bridge/媒合服務"));
    expect(entry.displayName).toBe("媒合服務");
    expect(entry.role).toBe("service");
    expect(entry.signature).toEqual(signatureOf(entityKeyOf("bridge/媒合服務"), "service"));
  });

  it("不給 role 時，條目不帶 role 欄位、簽名用預設形狀", () => {
    const entry = buildRegistryEntry("bridge/使用者", "使用者");
    expect(entry.role).toBeUndefined();
    expect(entry.signature.shape).toBe("rounded-rect");
  });

  it("displayName 保留原樣（不正規化），entityKey 正規化", () => {
    const entry = buildRegistryEntry("bridge/API", "API 閘道");
    expect(entry.displayName).toBe("API 閘道");
    expect(entry.entityKey).toBe("api");
  });
});

describe("serializeRegistry — 決定性序列化（落盤前 fail-closed 驗證）", () => {
  it("輸出合法名簿 JSON：version=1、entities 依 entityKey 排序、結尾換行", () => {
    const text = serializeRegistry([
      buildRegistryEntry("bridge/媒合服務", "媒合服務", "service"),
      buildRegistryEntry("bridge/使用者", "使用者"),
    ]);
    expect(text.endsWith("\n")).toBe(true);
    const doc = JSON.parse(text) as { version: number; entities: { entityKey: string }[] };
    expect(doc.version).toBe(1);
    const keys = doc.entities.map((e) => e.entityKey);
    expect(keys).toEqual([...keys].sort((a, b) => a.localeCompare(b)));
  });

  it("round-trip：serialize 出來的字串能被 loadRegistry 讀回、內容相符", () => {
    const entries = [buildRegistryEntry("bridge/媒合服務", "媒合服務", "service")];
    const loaded = loadRegistry(serializeRegistry(entries));
    expect(loaded.ok).toBe(true);
    expect(loaded.entities).toEqual(entries);
  });

  it("fail-closed：要寫入的名冊不合 schema（entityKey 空字串）→ 丟 SchemaValidationError，不寫壞檔", () => {
    const bad = [{ entityKey: "", displayName: "x", signature: { color: "#2d6cdf", shape: "rounded-rect" } }];
    // @ts-expect-error 蓄意傳入不合法條目以驗 fail-closed
    expect(() => serializeRegistry(bad)).toThrow(SchemaValidationError);
  });
});

describe("loadRegistry — 讀名簿一律 fail-closed（壞檔忽略、不丟給呼叫端）", () => {
  it("正例：合法名簿字串 → ok=true、帶回 entities", () => {
    const text = serializeRegistry([buildRegistryEntry("bridge/使用者", "使用者")]);
    const loaded = loadRegistry(text);
    expect(loaded.ok).toBe(true);
    expect(loaded.entities).toHaveLength(1);
  });

  it("反例：不是合法 JSON → ok=false、entities 空、帶一句原因（不丟例外）", () => {
    const loaded = loadRegistry("{ 這不是 json");
    expect(loaded.ok).toBe(false);
    expect(loaded.entities).toEqual([]);
    expect(typeof loaded.reason).toBe("string");
  });

  it("反例：是 JSON 但不合 schema（version 錯）→ ok=false、entities 空", () => {
    const loaded = loadRegistry(JSON.stringify({ version: 99, entities: [] }));
    expect(loaded.ok).toBe(false);
    expect(loaded.entities).toEqual([]);
  });
});

describe("壞名簿檔不擋畫圖（畫圖與名簿健康度互相獨立）", () => {
  it("名簿讀取失敗（ok=false），畫圖仍照常上色", () => {
    const loaded = loadRegistry("徹底壞掉的名簿檔");
    expect(loaded.ok).toBe(false);

    // 畫圖路徑（buildExcalidrawSkeletons）不諮詢名簿——顏色純由 entityKey 決定，
    // 名簿壞掉不可能讓畫圖失敗或掉色。
    const built = buildExcalidrawSkeletons([{ semanticKey: "bridge/使用者", type: "rectangle", label: "使用者" }]);
    expect(built).toHaveLength(1);
    expect(built[0].strokeColor).toBeDefined();
  });
});
