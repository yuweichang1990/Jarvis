// F3 熟手快車道：引擎整合測試。
// 傾倒輪（提示配方多一塊傾倒指引、對照表回覆通過紀律檢查）、
// 「就畫」forceDraw（跳過三軸門檻、跳過的軸標推測、查無路由誠實保底）、
// 「先別畫」下一輪的情境句（parkedPause）。

import { describe, expect, it } from "vitest";
import { createEngine } from "../../src/engine/index";
import {
  DUMP_SINGLE_MIN_CHARS,
  DUMP_TABLE_OPENING,
  PARKED_PAUSE_LINE,
  skippedAxisNote,
} from "../../src/engine/fastLane";
import type { Card } from "../../src/engine/types";
import {
  baseState,
  draftEvents,
  fakeAssets,
  GUIDE,
  HIGH_SIGNAL,
  LOW_SIGNAL,
  makeDeps,
  MERMAID_DRAFT,
  perceptionEvents,
  systemText,
} from "./helpers";

const INPUT = { userText: "我跟我太太兩個人都會花錢，想一起記帳。" };
const DUMP_TEXT = "想".repeat(DUMP_SINGLE_MIN_CHARS);

describe("F3a 傾倒輪：提示配方的情境塊", () => {
  it("傾倒輪系統提示多一塊傾倒指引（第六塊），含逐字開頭句與兩欄欄名", async () => {
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(baseState(), { userText: DUMP_TEXT });
    const req = b.api.calls[0];
    expect(req.system).toHaveLength(6);
    const dumpBlock = req.system[5].text;
    expect(dumpBlock).toContain(DUMP_TABLE_OPENING);
    expect(dumpBlock).toContain("你說的");
    expect(dumpBlock).toContain("我怎麼理解");
    expect(dumpBlock).toContain("（推測）");
    expect(dumpBlock).toContain("unresolvedFields");
    expect(req.system[5].cache).not.toBe(true); // 情境塊不進快取前綴
  });

  it("一般短輸入照舊五塊，不帶傾倒指引", async () => {
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls[0].system).toHaveLength(5);
    expect(systemText(b.api.calls[0])).not.toContain(DUMP_TABLE_OPENING);
  });

  it("傾倒輪「一輪多答仍一問」：對照表＋恰一問的回覆通過 DisciplineChecker，不觸發重寫", async () => {
    const tableReply = [
      DUMP_TABLE_OPENING,
      "",
      "| 你說的 | 我怎麼理解 |",
      "|---|---|",
      "| 給雙薪家庭的記帳 App | 對象是雙薪家庭，各記各的對不起來 |",
      "| 買完菜當下要三秒記完 | 使用流程的重點是隨手快速記一筆 |",
      "| （沒講到收費） | 價值假設是看得到就省得下（推測） |",
      "",
      "這裡面哪個痛你最想先解？",
    ].join("\n");
    const b = makeDeps([perceptionEvents(LOW_SIGNAL, tableReply)]);
    const r = await createEngine(b.deps).runTurn(baseState(), { userText: DUMP_TEXT });
    expect(b.api.calls).toHaveLength(1); // 沒有第二通重寫呼叫＝紀律檢查通過
    expect(r.reply).toBe(tableReply);
  });
});

describe("F3b 「就畫」forceDraw：跳過門檻、跳過的軸標推測", () => {
  it("三軸未達標＋forceDraw：仍呼叫路由器起草上畫（ADR-1 查表不變），交付一張圖", async () => {
    const b = makeDeps([perceptionEvents(LOW_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    const r = await createEngine(b.deps).runTurn(baseState(), { ...INPUT, forceDraw: true });
    expect(b.api.calls).toHaveLength(2); // 感知＋起草
    expect(b.scene.applyCalls).toHaveLength(1);
    expect(r.reply).toContain("我把剛剛聊的整理成一張圖");
    expect(r.diagramDelivered).toBe(true);
  });

  it("同樣訊號不帶 forceDraw：照舊不畫（門檻判斷仍在）", async () => {
    const b = makeDeps([perceptionEvents(LOW_SIGNAL)]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls).toHaveLength(1);
    expect(b.scene.applyCalls).toHaveLength(0);
    expect(r.diagramDelivered).toBeUndefined();
  });

  it("跳過的軸標成推測：三軸皆低→同輪落盤的卡片帶 assumption＋註記，session 投影同步", async () => {
    const b = makeDeps([perceptionEvents(LOW_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    await createEngine(b.deps).runTurn(baseState(), { ...INPUT, forceDraw: true });
    const plan = b.dossier.commits[0] as { cards?: Card[] };
    expect(plan.cards?.map((c) => c.type)).toEqual(["intent", "flow", "value"]);
    for (const card of plan.cards ?? []) expect(card.status).toBe("assumption");
    expect(plan.cards?.[1].unresolvedFields).toContain(skippedAxisNote("userFlow"));
    const proj = b.dossier.sessions[0].projection as { cards?: Card[] };
    expect(proj.cards?.map((c) => c.status)).toEqual(["assumption", "assumption", "assumption"]);
  });

  it("三軸已達標＋forceDraw：正常畫，不標任何推測", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    await createEngine(b.deps).runTurn(baseState(), { ...INPUT, forceDraw: true });
    const plan = b.dossier.commits[0] as { cards?: Card[] };
    expect(plan.cards ?? []).toHaveLength(0);
  });

  it("forceDraw 但路由查無命中：誠實保底句（現在的訊號還選不出圖），不畫也不假裝", async () => {
    const assets = fakeAssets({
      rules: [{ when: { phase: "ops" }, primary: "bridge", alternatives: [] }],
    });
    const b = makeDeps([perceptionEvents(LOW_SIGNAL)], { assets });
    const r = await createEngine(b.deps).runTurn(baseState(), { ...INPUT, forceDraw: true });
    expect(r.reply).toContain("現在的訊號還選不出圖");
    expect(b.scene.applyCalls).toHaveLength(0);
    expect(b.logs.map((l) => l.event)).toContain("no_route");
    expect(r.diagramDelivered).toBeUndefined();
  });

  it("forceDraw 但感知訊號驗不過：不猜訊號、不畫，照舊退保底問句（fail-closed）", async () => {
    const b = makeDeps([[{ kind: "text_delta", textDelta: "嗯。" }, { kind: "done" }]]);
    const r = await createEngine(b.deps).runTurn(baseState(), { ...INPUT, forceDraw: true });
    expect(r.reply).toBe(GUIDE.referenceQuestions[0]);
    expect(b.api.calls).toHaveLength(1);
    expect(b.scene.applyCalls).toHaveLength(0);
  });
});

describe("F3b 「先別畫」下一輪：parkedPause 情境句", () => {
  it("input.parkedPause＝true：系統提示帶逐字情境句，下輪自然回續問", async () => {
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(baseState(), { ...INPUT, parkedPause: true });
    expect(systemText(b.api.calls[0])).toContain(PARKED_PAUSE_LINE);
  });

  it("一般輪不帶情境句", async () => {
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(systemText(b.api.calls[0])).not.toContain(PARKED_PAUSE_LINE);
  });
});
