// T-15 runTurn 五步狀態機：對照 05-flows §3.a／§3.b 逐步測試，
// 保底總表（03-interfaces §7）逐列有對應案例。

import { describe, expect, it } from "vitest";
import {
  createEngine,
  describeTurnError,
  EngineTurnError,
  SOFT_LIMIT_WARNING_PREFIX,
} from "../../src/engine/index";
import type { SessionState } from "../../src/engine/types";
import {
  baseState,
  DIGEST,
  draftEvents,
  GUIDE,
  HIGH_SIGNAL,
  LOW_SIGNAL,
  makeDeps,
  MERMAID_DRAFT,
  perceptionEvents,
  SKELETON_DRAFT,
  systemText,
} from "./helpers";

const INPUT = { userText: "我跟我太太兩個人都會花錢，想一起記帳。" };

describe("步驟一（清洗）＋步驟二（感知）：一般對話輪", () => {
  it("感知呼叫恰一次、只掛 report_signals，回覆與訊號如實回傳", async () => {
    const b = makeDeps([perceptionEvents()]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls).toHaveLength(1);
    expect(b.api.calls[0].tools.map((t) => t.name)).toEqual(["report_signals"]);
    expect(r.reply).toContain("你太太也會用這個 App 嗎？");
    expect(r.signal).toEqual(LOW_SIGNAL);
  });

  it("系統提示恰五塊且塊二帶快取標記；訊息含清洗後的使用者文字", async () => {
    const b = makeDeps([perceptionEvents()]);
    const zeroWidth = "我想做記帳​App";
    await createEngine(b.deps).runTurn(baseState(), { userText: zeroWidth });
    const req = b.api.calls[0];
    expect(req.system).toHaveLength(5);
    expect(req.system.map((x) => x.cache === true)).toEqual([false, true, false, false, false]);
    const last = req.messages[req.messages.length - 1];
    expect(last.role).toBe("user");
    expect(last.content).toBe("我想做記帳App"); // 零寬字元已清掉
  });

  it("history 依序墊在本輪訊息之前", async () => {
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(baseState(), {
      ...INPUT,
      history: [
        { role: "user", content: "之前那句" },
        { role: "assistant", content: "之前的回覆" },
      ],
    });
    expect(b.api.calls[0].messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("不改輸入：state 與 input 深比對不變（不可變原則）", async () => {
    const b = makeDeps([perceptionEvents()]);
    const st = baseState({ challenges: [{ angle: "取捨", severity: "high", answered: false }] });
    const stSnap = structuredClone(st);
    const inSnap = structuredClone(INPUT);
    await createEngine(b.deps).runTurn(st, INPUT);
    expect(st).toEqual(stSnap);
    expect(INPUT).toEqual(inSnap);
  });
});

describe("步驟五（存狀態）", () => {
  it("session 投影通過 schema、帶更新後的訊號與 lastUserIntent；dossierWrites 含 session 路徑", async () => {
    const b = makeDeps([perceptionEvents()]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.dossier.sessions).toHaveLength(1);
    const proj = b.dossier.sessions[0].projection;
    expect(proj.phase).toBe("intent_open");
    expect(proj.intentCategory).toBe("who_or_pain");
    expect(proj.axisMaturity).toEqual(LOW_SIGNAL.axisMaturity);
    expect(proj.lastUserIntent).toContain("記帳");
    expect(proj).not.toHaveProperty("lastSceneDigest");
    expect(r.dossierWrites).toContain(".design/session.json");
  });

  it("投影驗不過（value 卡缺 status）：session 不寫、警告用固定白話句、原文進日誌", async () => {
    const b = makeDeps([perceptionEvents()]);
    const st = baseState({ cards: [{ type: "value", title: "省時間" }] });
    const r = await createEngine(b.deps).runTurn(st, INPUT);
    expect(b.dossier.sessions).toHaveLength(0);
    expect(r.warnings).toEqual(["這一輪的進度沒存成，下一輪會從上次存好的地方接續。"]);
    expect(b.logs.map((l) => l.event)).toContain("session_save_failed");
    expect(b.logs.find((l) => l.event === "session_save_failed")?.detail).toBeTruthy();
    expect(r.dossierWrites).not.toContain(".design/session.json");
  });
});

describe("感知保底（§7 第 1 列）", () => {
  it("模型沒回 report_signals：整輪退 StageGuide 保底問句、訊號沿用舊值、不產圖", async () => {
    const b = makeDeps([[{ kind: "text_delta", textDelta: "嗯嗯。" }, { kind: "done" }]]);
    const st = baseState();
    const r = await createEngine(b.deps).runTurn(st, INPUT);
    expect(r.reply).toBe(GUIDE.referenceQuestions[0]);
    expect(r.signal).toEqual({
      phase: st.phase,
      intentCategory: st.intentCategory,
      axisMaturity: st.axisMaturity,
    });
    expect(b.api.calls).toHaveLength(1);
    expect(b.logs.map((l) => l.event)).toContain("perception_fallback");
  });

  it("訊號驗不過 schema（phase 非法）：同樣整輪退保底、不猜訊號", async () => {
    const bad = { ...LOW_SIGNAL, phase: "nonsense" };
    const b = makeDeps([perceptionEvents(bad)]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(r.reply).toBe(GUIDE.referenceQuestions[0]);
    expect(b.logs.map((l) => l.event)).toContain("perception_fallback");
  });

  it("感知呼叫吐 error 事件：訊息＝分類白話模板、原文遮罩後只進日誌、不存狀態", async () => {
    const fakeKey = "sk-ant" + "-api03-abcdef";
    const b = makeDeps([
      [{ kind: "error", errorMessage: `401 unauthorized: ${fakeKey}`, errorKind: "auth" }],
    ]);
    let thrown: Error | undefined;
    try {
      await createEngine(b.deps).runTurn(baseState(), INPUT);
    } catch (e) {
      thrown = e as Error;
    }
    expect(thrown).toBeInstanceOf(EngineTurnError);
    expect(thrown?.message).toBe(describeTurnError("auth"));
    expect(thrown?.message).not.toContain(fakeKey);
    expect(thrown?.message).not.toContain("401");
    const apiLog = b.logs.find((l) => l.event === "api_error");
    expect(apiLog?.detail).toContain("sk-ant-***");
    expect(apiLog?.detail).not.toContain(fakeKey);
    expect(b.dossier.sessions).toHaveLength(0);
  });

  it("error 事件沒帶分類：fail-closed 用 other 誠實通用句", async () => {
    const b = makeDeps([[{ kind: "error", errorMessage: "boom" }]]);
    let thrown: Error | undefined;
    try {
      await createEngine(b.deps).runTurn(baseState(), INPUT);
    } catch (e) {
      thrown = e as Error;
    }
    expect(thrown).toBeInstanceOf(EngineTurnError);
    expect(thrown?.message).toBe(describeTurnError(undefined));
    expect(b.logs.find((l) => l.event === "api_error")?.detail).toContain("boom");
  });
});

describe("步驟三（判斷）：質詰生命週期——兩層模型（模型自報 tension、決定性閘門拍板）", () => {
  const pendingHigh = { challenges: [{ angle: "資料放哪", severity: "high" as const, answered: false }] };
  const highTension = {
    tension: { severity: "high" as const, statement: "主打鄰里互信，卻又要陌生人也能借" },
  };

  it("概括同意且無未回應質詰：許可行為「可」", async () => {
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(baseState({ challengeConsent: true }), INPUT);
    expect(systemText(b.api.calls[0])).toContain("質詰許可：可");
  });

  it("未取得概括同意：許可為「不可」", async () => {
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(baseState(pendingHigh), INPUT);
    expect(systemText(b.api.calls[0])).toContain("質詰許可：不可");
  });

  it("tension 高風險＋許可：閘門放行，恰一條質詰入 state（angle＝statement）", async () => {
    const b = makeDeps([perceptionEvents({ ...LOW_SIGNAL, ...highTension })]);
    await createEngine(b.deps).runTurn(baseState({ challengeConsent: true }), INPUT);
    const challenges = b.dossier.sessions[0].projection.challenges as {
      angle: string; severity: string; answered: boolean;
    }[];
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toEqual({
      angle: highTension.tension.statement,
      severity: "high",
      answered: false,
    });
  });

  it("tension 低風險：閘門不放行、不入 state、記 log", async () => {
    const b = makeDeps([
      perceptionEvents({ ...LOW_SIGNAL, tension: { severity: "low", statement: "小事一樁" } }),
    ]);
    await createEngine(b.deps).runTurn(baseState({ challengeConsent: true }), INPUT);
    expect(b.dossier.sessions[0].projection.challenges ?? []).toHaveLength(0);
    expect(b.logs.map((l) => l.event)).toContain("challenge_suppressed");
  });

  it("tension 形狀非法（severity 越界）：忽略並記 log、不炸、不入 state", async () => {
    const b = makeDeps([
      perceptionEvents({ ...LOW_SIGNAL, tension: { severity: "urgent", statement: "壞資料" } }),
    ]);
    await createEngine(b.deps).runTurn(baseState({ challengeConsent: true }), INPUT);
    expect(b.dossier.sessions[0].projection.challenges ?? []).toHaveLength(0);
    expect(b.logs.map((l) => l.event)).toContain("tension_invalid");
  });

  it("未獲許可（無同意）時即使高風險 tension 也不入 state", async () => {
    const b = makeDeps([perceptionEvents({ ...LOW_SIGNAL, ...highTension })]);
    await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.dossier.sessions[0].projection.challenges ?? []).toHaveLength(0);
  });

  it("challengeAnswered：最新未回應條標 answered、同意不撤銷", async () => {
    const b = makeDeps([perceptionEvents({ ...LOW_SIGNAL, challengeAnswered: true })]);
    await createEngine(b.deps).runTurn(
      baseState({ ...pendingHigh, challengeConsent: true }),
      INPUT,
    );
    const proj = b.dossier.sessions[0].projection;
    const challenges = proj.challenges as { answered: boolean }[];
    expect(challenges[0].answered).toBe(true);
    expect(proj.challengeConsent).toBe(true);
    expect(b.logs.map((l) => l.event)).not.toContain("challenge_consent_revoked");
  });

  it("已讀不回撤銷：輪始有未回應質詰且本輪未回應 → 撤銷同意、本輪許可為不可", async () => {
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(baseState({ ...pendingHigh, challengeConsent: true }), INPUT);
    expect(systemText(b.api.calls[0])).toContain("質詰許可：不可");
    expect(b.dossier.sessions[0].projection.challengeConsent).toBe(false);
    expect(b.logs.map((l) => l.event)).toContain("challenge_consent_revoked");
  });

  it("端到端：發出 → 下輪正面回應 → answered 標記、同意保留", async () => {
    // 第一輪：空 challenges 起步，模型自報高風險 tension，質詰入 state。
    const b1 = makeDeps([perceptionEvents({ ...LOW_SIGNAL, ...highTension })]);
    await createEngine(b1.deps).runTurn(baseState({ challengeConsent: true }), INPUT);
    const st2 = b1.dossier.sessions[0].projection as unknown as SessionState;
    expect((st2.challenges ?? []).filter((c) => !c.answered)).toHaveLength(1);
    // 第二輪：使用者正面回應，模型回報 challengeAnswered。
    const b2 = makeDeps([perceptionEvents({ ...LOW_SIGNAL, challengeAnswered: true })]);
    await createEngine(b2.deps).runTurn(st2, { userText: "有道理，先只做鄰里。" });
    const proj2 = b2.dossier.sessions[0].projection;
    expect((proj2.challenges as { answered: boolean }[])[0].answered).toBe(true);
    expect(proj2.challengeConsent).toBe(true);
  });

  it("端到端：發出 → 下輪已讀不回 → 撤銷同意", async () => {
    const b1 = makeDeps([perceptionEvents({ ...LOW_SIGNAL, ...highTension })]);
    await createEngine(b1.deps).runTurn(baseState({ challengeConsent: true }), INPUT);
    const st2 = b1.dossier.sessions[0].projection as unknown as SessionState;
    const b2 = makeDeps([perceptionEvents()]);
    await createEngine(b2.deps).runTurn(st2, { userText: "另外我還想做排行榜。" });
    expect(b2.dossier.sessions[0].projection.challengeConsent).toBe(false);
  });
});

describe("步驟三＋四：產圖輪（05-flows §3.b）", () => {
  it("三軸達標：第二次呼叫只掛 emit_diagram、提示只含選定圖的指引；Mermaid 首版直畫；卷宗同輪落盤", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls).toHaveLength(2);
    expect(b.api.calls[1].tools.map((t) => t.name)).toEqual(["emit_diagram"]);
    expect(systemText(b.api.calls[1])).toContain("【bridge 填圖規則】");
    expect(b.scene.importCalls).toHaveLength(1);
    expect(b.scene.applyCalls).toEqual([{ mode: "draft", count: 2 }]);
    expect(b.dossier.commits).toHaveLength(1);
    const plan = b.dossier.commits[0] as { diagrams: { catalogId: string; sceneFile: string }[] };
    expect(plan.diagrams[0].catalogId).toBe("bridge");
    expect(plan.diagrams[0].sceneFile).toBe("diagrams/bridge.scene.json");
    expect(r.reply).toContain("畫在右邊");
    expect(r.dossierWrites).toEqual(
      expect.arrayContaining(["intent.md", "diagrams/bridge.scene.json", ".design/session.json"]),
    );
  });

  it("ADR-1：兩次呼叫的提示都不含未選定的圖名（目錄永不進提示）", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    await createEngine(b.deps).runTurn(baseState(), INPUT);
    for (const req of b.api.calls) {
      const text = systemText(req);
      expect(text).not.toContain("使用旅程圖");
      expect(text).not.toContain("資料關聯圖");
      expect(text).not.toContain("系統脈絡圖");
    }
  });

  it("至多一張圖：備案不畫、不發第三次呼叫", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls).toHaveLength(2);
    expect(b.dossier.commits).toHaveLength(1);
  });

  it("Mermaid 單一畫圖路徑：importMermaid 帶 catalogId 只解析、applySkeleton 恰一次（修雙重上畫）", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.scene.importCalls).toEqual([{ source: MERMAID_DRAFT.source, catalogId: "bridge" }]);
    expect(b.scene.applyCalls).toEqual([{ mode: "draft", count: 2 }]);
    expect(r.reply).toContain("畫在右邊"); // completed：交付句照常
  });

  it("commitPlan 嚴格在 applySkeleton settle 之後（畫布先定、卷宗才記）", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.order).toEqual(["apply_settled", "commit"]);
  });

  it("分批上畫被人動筆打斷（interrupted）：附拍板停手句、照樣落盤（每一拍都是合法場景）", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    b.scene.nextOutcome = { status: "interrupted", drawnBatches: 2, totalBatches: 5 };
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(r.reply).toContain(
      "你動筆了，我先停手——這張圖畫到第 2 段（共 5 段），畫上的都算數；想讓我接著畫就說一聲。",
    );
    expect(r.reply).not.toContain("畫在右邊"); // interrupted 用停手句取代交付句
    expect(b.dossier.commits).toHaveLength(1);
    expect(r.dossierWrites).toContain("diagrams/bridge.scene.json");
    expect(b.order).toEqual(["apply_settled", "commit"]); // 中斷也一樣：settle 後才 commit
    expect(b.logs.map((l) => l.event)).toContain("draw_interrupted_by_human");
  });

  it("G1-2 順序敏感：中斷輪的「入卷」只在 commit 成功之後才記（先記讓路事實、後記入卷結果）", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    b.scene.nextOutcome = { status: "interrupted", drawnBatches: 2, totalBatches: 5 };
    const inner = b.deps.log!;
    b.deps.log = (event, detail) => {
      b.order.push(`log:${event}`);
      inner(event, detail);
    };
    await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.order).toEqual([
      "apply_settled",
      "log:draw_interrupted_by_human",
      "commit",
      "log:draw_interrupted_committed",
    ]);
    // 讓路事實的那條 log 不得預先宣稱「入卷」——入卷是 commit 的結果，不是預言
    expect(b.logs.find((l) => l.event === "draw_interrupted_by_human")?.detail).not.toContain("入卷");
  });

  it("G1-2：中斷輪 commit 失敗——停手句（畫到第幾段）保留、外包沒記成提醒、絕不宣稱入卷", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    b.scene.nextOutcome = { status: "interrupted", drawnBatches: 2, totalBatches: 5 };
    b.dossier.failCommit = true;
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(r.reply).toContain("畫到第 2 段（共 5 段）"); // 拍板停手句不因落盤失敗而消失
    expect(r.reply).toContain("沒記成");
    expect(b.logs.map((l) => l.event)).not.toContain("draw_interrupted_committed");
    expect(b.logs.find((l) => l.event === "draw_interrupted_by_human")?.detail).not.toContain("入卷");
    expect(r.dossierWrites).toEqual([".design/session.json"]);
  });

  it("G1-2：完成輪 commit 失敗——交付句保留（圖真的在畫布上）＋沒記成提醒", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    b.dossier.failCommit = true;
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(r.reply).toContain("畫在右邊");
    expect(r.reply).toContain("沒記成");
  });

  it("G1-3：0 批中斷（一段都沒畫上）——不記 DiagramEntry、整批不 commit、回覆誠實不帶交付句", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    b.scene.nextOutcome = { status: "interrupted", drawnBatches: 0, totalBatches: 4 };
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.dossier.commits).toHaveLength(0);
    expect(r.reply).toContain("一段都還沒畫上");
    expect(r.reply).not.toContain("畫在右邊");
    expect(r.reply).not.toContain("畫上的都算數");
    // 第五步存的 session 也不帶這張圖的條目（畫布上根本沒有它）
    expect((b.dossier.sessions[0].projection.diagrams as unknown[]) ?? []).toHaveLength(0);
    expect(b.logs.map((l) => l.event)).toContain("draw_interrupted_by_human");
  });

  it("G1-3：中斷進度數字是垃圾（NaN）——停手句省略數字、照樣入卷（畫布是真相源）", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    b.scene.nextOutcome = { status: "interrupted", drawnBatches: Number.NaN, totalBatches: 5 };
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(r.reply).toContain("我先停手");
    expect(r.reply).not.toContain("NaN");
    expect(b.dossier.commits).toHaveLength(1);
  });

  it("三軸未達標不產圖（FR-8）：不路由、不第二次呼叫", async () => {
    const b = makeDeps([perceptionEvents(LOW_SIGNAL)]);
    await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls).toHaveLength(1);
    expect(b.scene.importCalls).toHaveLength(0);
    expect(b.dossier.commits).toHaveLength(0);
  });

  it("路由選中的圖已在卷宗：走跨輪更新（update 軌），不疊新圖、不走 Mermaid", async () => {
    const st = baseState({
      diagrams: [{
        catalogId: "bridge", name: "開場橋接圖", sceneFile: "diagrams/bridge.scene.json",
        exports: { svg: "diagrams/bridge.svg" },
      }],
    });
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(SKELETON_DRAFT)]);
    await createEngine(b.deps).runTurn(st, INPUT);
    expect(systemText(b.api.calls[1])).toContain("語意鍵");
    expect(b.scene.importCalls).toHaveLength(0);
    expect(b.scene.applyCalls).toEqual([{ mode: "update", count: 1 }]);
    const plan = b.dossier.commits[0] as { diagrams: { catalogId: string }[] };
    expect(plan.diagrams.filter((d) => d.catalogId === "bridge")).toHaveLength(1);
  });

  it("C1 回歸：Mermaid 首畫 → 下輪 skeleton 更新 → 條目隨草稿刷新（approxNote 必在、標題更新、過時 mermaidDraft 移除）", async () => {
    const b1 = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    await createEngine(b1.deps).runTurn(baseState(), INPUT);
    const st2 = b1.dossier.sessions[0].projection as unknown as SessionState;
    expect(st2.diagrams?.[0]).toHaveProperty("mermaidDraft");

    const b2 = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(SKELETON_DRAFT)]);
    await createEngine(b2.deps).runTurn(st2, INPUT);
    const plan = b2.dossier.commits[0] as {
      diagrams: { catalogId: string; name: string; sceneFile: string; approxNote?: string }[];
    };
    const entry = plan.diagrams.find((d) => d.catalogId === "bridge");
    expect(entry).toBeDefined();
    expect(entry?.approxNote).toBe(SKELETON_DRAFT.approxNote);
    expect(entry?.name).toBe(SKELETON_DRAFT.title);
    expect(entry).not.toHaveProperty("mermaidDraft");
    expect(entry?.sceneFile).toBe("diagrams/bridge.scene.json");
    expect(plan.diagrams.filter((d) => d.catalogId === "bridge")).toHaveLength(1);
  });

  it("M3：條目在但場景檔不在（sceneExists 回 false）→ 走 draft 軌重畫、條目原位替換不重複", async () => {
    const st = baseState({
      diagrams: [{
        catalogId: "bridge", name: "開場橋接圖", sceneFile: "diagrams/bridge.scene.json",
        exports: { svg: "diagrams/bridge.svg" },
      }],
    });
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)], {
      sceneExists: () => false,
    });
    await createEngine(b.deps).runTurn(st, INPUT);
    expect(b.scene.importCalls).toHaveLength(1);
    expect(b.scene.applyCalls).toEqual([{ mode: "draft", count: 2 }]);
    const plan = b.dossier.commits[0] as { diagrams: { catalogId: string }[] };
    expect(plan.diagrams.filter((d) => d.catalogId === "bridge")).toHaveLength(1);
    expect(b.logs.map((l) => l.event)).toContain("scene_missing_redraw");
  });

  it("更新輪模型誤回 Mermaid：fail-closed 退文字表格，不上畫", async () => {
    const st = baseState({
      diagrams: [{
        catalogId: "bridge", name: "開場橋接圖", sceneFile: "diagrams/bridge.scene.json",
        exports: { svg: "diagrams/bridge.svg" },
      }],
    });
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    const r = await createEngine(b.deps).runTurn(st, INPUT);
    expect(b.scene.importCalls).toHaveLength(0);
    expect(b.scene.applyCalls).toHaveLength(0);
    expect(r.reply).toContain("沒畫成");
  });

  it("NoRouteError：本輪不產圖、續問、記 log（§7 第 4 列）", async () => {
    const signal = { ...HIGH_SIGNAL, phase: "ops", intentCategory: "ops_concern" };
    const b = makeDeps([perceptionEvents(signal)]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls).toHaveLength(1);
    expect(r.reply).toContain("？");
    expect(b.logs.map((l) => l.event)).toContain("no_route");
  });

  it("草稿驗不過 schema（缺 title）：明講沒畫成、改貼文字表格、不上畫不留半張圖（§7 第 6 列）", async () => {
    const bad = { format: "mermaid", source: "flowchart LR\n a-->b" };
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(bad)]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(r.reply).toContain("沒畫成");
    expect(r.reply).toContain("|");
    expect(b.scene.importCalls).toHaveLength(0);
    expect(b.scene.applyCalls).toHaveLength(0);
    expect(b.dossier.commits).toHaveLength(0);
  });

  it("上畫丟例外：同一條保底鏈（沒畫成＋表格），卷宗不落圖", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    b.scene.failApply = true;
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(r.reply).toContain("沒畫成");
    expect(b.dossier.commits).toHaveLength(0);
  });

  it("起草串流中斷（error 事件）：已收內容保留、如實說畫到一半斷了、不自動重試（§7 第 8 列）", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), [{ kind: "error", errorMessage: "network" }]]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls).toHaveLength(2); // 不重試＝不發第三次
    expect(r.reply).toContain("斷");
    expect(r.reply).toContain("你太太也會用這個 App 嗎？"); // 感知回覆保留
    expect(b.dossier.commits).toHaveLength(0);
  });

  it("卷宗落盤失敗：整批不落、對話明講「這步沒記成」（§7 第 11 列）", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    b.dossier.failCommit = true;
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(r.reply).toContain("沒記成");
    expect(r.dossierWrites).toEqual([".design/session.json"]);
    expect(b.logs.map((l) => l.event)).toContain("dossier_failed");
  });
});

describe("場景讀回（05-flows §3.c）", () => {
  it("canvasChanged：readScene＋diffScene 各一次、場景塊帶差異、快照隨存狀態遞交", async () => {
    const prev = structuredClone(DIGEST);
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(
      baseState({ lastSceneDigest: prev }),
      { ...INPUT, canvasChanged: true },
    );
    expect(b.scene.readCount()).toBe(1);
    expect(systemText(b.api.calls[0])).toContain("小孩臨時要錢");
    expect(b.dossier.sessions[0].snapshot).toEqual(DIGEST);
  });

  it("畫布沒變：不讀場景、快照沿用不遞交新值", async () => {
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.scene.readCount()).toBe(0);
    expect(b.dossier.sessions[0].snapshot).toBeUndefined();
  });
});

describe("費用護欄三（單場軟上限）", () => {
  it("超限時不發任何呼叫，明講已花多少、等使用者點頭", async () => {
    const b = makeDeps([perceptionEvents()], { exceeded: true });
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls).toHaveLength(0);
    expect(r.reply).toContain("要繼續嗎");
    expect(r.warnings).toBeDefined();
    // 機器穩定前綴（跨套件合約）：app 的 turnDriver 據此把警告轉成「調高上限」晶片
    expect(r.warnings?.some((w) => w.startsWith(SOFT_LIMIT_WARNING_PREFIX))).toBe(true);
  });
});

describe("紀律攔截與重寫（FR-32；§7 第 2 列）", () => {
  it("blocking 違規：退回重寫一次，重寫乾淨即採用", async () => {
    const b = makeDeps([
      perceptionEvents(LOW_SIGNAL, "現在進入架構模式。誰會用？"),
      [{ kind: "text_delta", textDelta: "先不急著動手。誰會最常用它？" }, { kind: "done" }],
    ]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls).toHaveLength(2);
    expect(r.reply).toBe("先不急著動手。誰會最常用它？");
  });

  it("重寫仍違規：整輪退 StageGuide 保底問句、違規記 log", async () => {
    const b = makeDeps([
      perceptionEvents(LOW_SIGNAL, "進入設計模式。誰會用？"),
      [{ kind: "text_delta", textDelta: "切換到深談模式。你要哪一張圖？" }, { kind: "done" }],
    ]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(r.reply).toBe(GUIDE.referenceQuestions[0]);
    expect(b.logs.map((l) => l.event)).toContain("discipline_fallback");
  });

  it("H3：重寫呼叫本身失敗（API error）：退保底、記 rewrite_call_failed（與內容仍違規分開）", async () => {
    const b = makeDeps([
      perceptionEvents(LOW_SIGNAL, "進入設計模式。誰會用？"),
      [{ kind: "error", errorMessage: "network down" }],
    ]);
    const r = await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(r.reply).toBe(GUIDE.referenceQuestions[0]);
    expect(b.logs.map((l) => l.event)).toContain("rewrite_call_failed");
    expect(b.logs.map((l) => l.event)).not.toContain("discipline_fallback");
  });

  it("重寫至多一次：不會發第三次重寫呼叫", async () => {
    const b = makeDeps([
      perceptionEvents(LOW_SIGNAL, "進入設計模式。誰會用？"),
      [{ kind: "text_delta", textDelta: "還是進入設計模式。誰會用？" }, { kind: "done" }],
    ]);
    await createEngine(b.deps).runTurn(baseState(), INPUT);
    expect(b.api.calls).toHaveLength(2);
  });
});
