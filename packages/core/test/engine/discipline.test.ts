// T-15 DisciplineChecker（FR-32）：FR-1 一輪至多一問、FR-3 不宣告模式、FR-4 單輪圖名上限
// 與不叫人按名稱選圖。行為對照 src/jarvis/scripts/check_transcript.py 的 R1–R4。

import { describe, expect, it } from "vitest";
import { checkDiscipline } from "../../src/engine/discipline";

// 「名稱／id → catalog id」對照：中文名與英文 id 指同一張圖時只算一張（R1 原始語意）。
const NAMES: Record<string, string> = {
  開場橋接圖: "bridge",
  bridge: "bridge",
  系統脈絡圖: "c4-context",
  使用旅程圖: "journey",
  資料關聯圖: "er",
  er: "er",
  時序圖: "sequence",
};

function rulesOf(reply: string): string[] {
  return checkDiscipline(reply, NAMES).map((v) => v.rule);
}

describe("FR-1 一輪至多一問（R3 語意：上限，不是下限）", () => {
  it("恰一個問號：乾淨", () => {
    expect(rulesOf("聽起來是記帳的痛。你太太也會用嗎？")).toEqual([]);
  });

  it("零個問號也合法（使用者說別問了時的純交付輪）", () => {
    expect(rulesOf("我把重點記下來了。")).toEqual([]);
  });

  it("兩個全形問號：違規且 blocking", () => {
    const v = checkDiscipline("誰會用？多久用一次？", NAMES);
    expect(v).toHaveLength(1);
    expect(v[0].rule).toBe("FR-1");
    expect(v[0].blocking).toBe(true);
  });

  it("半形與全形問號合計達 2 即違規", () => {
    expect(rulesOf("Who? 你呢？")).toContain("FR-1");
  });

  it("程式碼圍欄內的問號不計", () => {
    expect(rulesOf("```\na ? b : c ? d : e\n```\n這樣可以嗎？")).toEqual([]);
  });
});

describe("FR-3 不宣告模式（R 系禁語）", () => {
  it("「進入架構模式」：違規且 blocking", () => {
    const v = checkDiscipline("好，我們現在進入架構模式。", NAMES);
    expect(v.map((x) => x.rule)).toContain("FR-3");
    expect(v.find((x) => x.rule === "FR-3")?.blocking).toBe(true);
  });

  it("「切換到深入討論模式」：違規", () => {
    expect(rulesOf("接下來切換到深入討論模式。")).toContain("FR-3");
  });

  it("「現在切換至設計階段」：違規", () => {
    expect(rulesOf("現在切換至設計階段。")).toContain("FR-3");
  });

  it("一般提到「模式」一詞不誤傷（談的是產品內容）", () => {
    expect(rulesOf("你想要離線模式的功能嗎？")).toEqual([]);
  });

  it("程式碼圍欄內的禁語不計", () => {
    expect(rulesOf("```\n進入架構模式\n```\n先聊聊使用者是誰？")).toEqual([]);
  });
});

describe("FR-4 單輪圖名上限與不按名稱選圖（R1＋R2）", () => {
  it("提到 3 個不同圖名：乾淨（上限內）", () => {
    expect(rulesOf("這輪先看開場橋接圖，之後可能用得上系統脈絡圖或時序圖。")).toEqual([]);
  });

  it("提到 4 個不同圖名：違規且 blocking", () => {
    const v = checkDiscipline(
      "有開場橋接圖、系統脈絡圖、使用旅程圖、資料關聯圖可以參考。",
      NAMES,
    );
    expect(v.map((x) => x.rule)).toContain("FR-4");
    expect(v.find((x) => x.rule === "FR-4")?.blocking).toBe(true);
  });

  it("同一張圖的中文名與英文 id 只算一張", () => {
    expect(rulesOf("開場橋接圖（bridge）先畫，之後看系統脈絡圖與時序圖。")).toEqual([]);
  });

  it("ASCII id 用詞邊界比對：er 不誤中 user／server", () => {
    expect(rulesOf("server 上的 user 資料之後再談。")).toEqual([]);
  });

  it("「請從中選一張」：要求按名稱選圖即違規", () => {
    expect(rulesOf("這幾張都可以，請從中選一張。")).toContain("FR-4");
  });

  it("「你要哪一張圖」：違規", () => {
    expect(rulesOf("你要哪一張圖？")).toContain("FR-4");
  });

  it("程式碼圍欄內的圖名不計", () => {
    expect(
      rulesOf("```\n開場橋接圖 系統脈絡圖 使用旅程圖 資料關聯圖\n```\n先聊誰會用？"),
    ).toEqual([]);
  });
});

describe("複合違規", () => {
  it("多問句加模式宣告：兩條違規並列", () => {
    const rules = rulesOf("現在進入設計模式。誰會用？多久用一次？");
    expect(rules).toContain("FR-1");
    expect(rules).toContain("FR-3");
  });
});

describe("H1 中文圖名子字串碰撞（最長優先＋消耗區間）", () => {
  // 真實 catalog 碰撞對：「元件圖」（component）是「C4 元件圖（C3）」（c4-component）的子字串。
  const REAL: Record<string, string> = {
    開場橋接圖: "bridge",
    bridge: "bridge",
    時序圖: "sequence",
    sequence: "sequence",
    "C4 元件圖（C3）": "c4-component",
    "c4-component": "c4-component",
    元件圖: "component",
    component: "component",
    依賴圖: "dependency",
    dependency: "dependency",
  };

  it("提到三張（其一的名字包含另一張的名字）→ 恰 3 張，不違規", () => {
    const v = checkDiscipline("先看開場橋接圖與時序圖，等等可能用 C4 元件圖（C3）。", REAL);
    expect(v).toEqual([]);
  });

  it("同句再加第 4 張才違規", () => {
    const v = checkDiscipline(
      "開場橋接圖、時序圖、C4 元件圖（C3）、依賴圖都可能用上。",
      REAL,
    );
    expect(v.map((x) => x.rule)).toContain("FR-4");
  });

  it("單獨提到短名「元件圖」仍可命中（不因長名存在而失效）", () => {
    const v = checkDiscipline(
      "開場橋接圖、時序圖、元件圖、依賴圖都可能用上。",
      REAL,
    );
    expect(v.map((x) => x.rule)).toContain("FR-4");
  });
});

describe("M2 引號內引用不計問號", () => {
  it("「」內引用使用者的問句不計，引號外恰一問乾淨", () => {
    expect(rulesOf("你剛說「這樣行嗎？」——我想先確認：誰會最常用它？")).toEqual([]);
  });

  it("“”西式引號同樣排除", () => {
    expect(rulesOf("你提到“要不要自動記？”這點，我想聽你多說：多久記一次？")).toEqual([]);
  });

  it("引號外兩個真問句仍違規", () => {
    expect(rulesOf("你說「好？」。誰會用？多久用一次？")).toContain("FR-1");
  });
});
