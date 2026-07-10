import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  SchemaValidationError,
  StageGuideNotFoundError,
  fallbackQuestion,
  loadGuide,
  loadGuideFromDir,
  type StageGuideDoc,
} from "../src/stageGuide";
import type { Phase } from "../src/router";

// StageGuide Vitest 案例——逐條平移自 tests/test_stage_guide.py（stage_guide.py 的 pytest 測資，
// 共 12 條）。真實 assets/stage-guides/ 的 intent_open 案例走公開的 loadGuide（對照 Python 版讀
// _REAL_BASE_DIR 的測試），版本挑選與 schema 失敗案例改用 loadGuideFromDir 指向隔離的暫存
// 目錄（對照 Python 版的 tmp_base_dir fixture），不寫入正式 assets/。
//
// 未平移的部分：Python 版 TestCLI（4 條：test_cli_nonexist_stage_exits_2、
// test_cli_nonexist_stage_stderr_has_explanation、test_cli_valid_stage_stdout_is_valid_json、
// test_cli_with_version_flag）測的是獨立 CLI 腳本（argparse、subprocess、exit code），但
// 03-interfaces.md §3.2 把 TS 版定義為 loadGuide／fallbackQuestion 兩個函式，沒有 CLI 介面
// （與 T-09 Router、T-10 ChallengeGate 同一豁免理由），故不平移。
//
// 新增：schema 不合的 fail-closed 案例——Python 版沒有對應測試（schema 驗證邏輯本身的測試落在
// tests/test_schemas.py，不在 test_stage_guide.py），對應 T-12 驗收要求「schema 不合丟
// SchemaValidationError，不拿舊 guide 湊合」。

// ---------------------------------------------------------------------------
// 測試 1、2：載入 intent_open 得到含五個必填欄位的物件（對照 test_load_intent_open_*）
// ---------------------------------------------------------------------------

describe("loadGuide - 真實 assets/stage-guides/intent_open", () => {
  // pytest: test_load_intent_open_has_five_required_fields
  it("含 goal／notGoals／referenceQuestions／hardRails／fallback 五個必填欄位", async () => {
    const guide = await loadGuide("intent_open");
    expect(typeof guide.goal).toBe("string");
    expect(Array.isArray(guide.notGoals)).toBe(true);
    expect(Array.isArray(guide.referenceQuestions)).toBe(true);
    expect(Array.isArray(guide.hardRails)).toBe(true);
    expect(typeof guide.fallback).toBe("string");
  });

  // pytest: test_load_intent_open_stageId_matches
  it("stageId 為 intent_open", async () => {
    const guide = await loadGuide("intent_open");
    expect(guide.stageId).toBe("intent_open");
  });
});

// ---------------------------------------------------------------------------
// 測試 3：fallbackQuestion() 回傳正確的保底問句（對照 test_fallback_question_*）
// ---------------------------------------------------------------------------

describe("fallbackQuestion", () => {
  // pytest: test_fallback_question_returns_first_reference_question
  it("回傳 intent_open 的第一條 referenceQuestions", async () => {
    const guide = await loadGuide("intent_open");
    expect(fallbackQuestion(guide)).toBe("用你自己的話跟我說，你想做什麼？");
  });

  // pytest: test_fallback_question_with_custom_guide
  it("給任意 guide 物件，回傳 referenceQuestions[0]", () => {
    const guide: StageGuideDoc = {
      stageId: "test",
      goal: "測試用",
      notGoals: ["不做某事"],
      referenceQuestions: ["第一題", "第二題"],
      hardRails: ["規則一"],
      fallback: "退回第一題",
    };
    expect(fallbackQuestion(guide)).toBe("第一題");
  });
});

// ---------------------------------------------------------------------------
// 測試 5、6、7：版本挑選（對照 test_default_version_picks_highest 等，隔離暫存目錄）
// ---------------------------------------------------------------------------

function writeVersionedFixture(stageDir: string): void {
  const base = {
    stageId: "test_stage",
    goal: "測試版本挑選",
    notGoals: ["不做某事"],
    referenceQuestions: ["問題一"],
    hardRails: ["規則一"],
    fallback: "退回問題一",
  };
  writeFileSync(
    path.join(stageDir, "v1.json"),
    JSON.stringify({ ...base, version: "v1" }),
    "utf-8",
  );
  writeFileSync(
    path.join(stageDir, "v2.json"),
    JSON.stringify({ ...base, version: "v2", goal: "測試版本挑選（v2）" }),
    "utf-8",
  );
}

describe("loadGuideFromDir - 版本挑選", () => {
  let tmpDir: string | undefined;

  afterEach(() => {
    if (tmpDir !== undefined) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = undefined;
    }
  });

  function makeTmpBaseDir(): string {
    const dir = mkdtempSync(path.join(tmpdir(), "stage-guide-test-"));
    const stageDir = path.join(dir, "intent", "test_stage");
    mkdirSync(stageDir, { recursive: true });
    writeVersionedFixture(stageDir);
    return dir;
  }

  // pytest: test_default_version_picks_highest
  it("不指定 version 時取版號最大者（v2）", () => {
    tmpDir = makeTmpBaseDir();
    const guide = loadGuideFromDir(tmpDir, "test_stage");
    expect(guide.version).toBe("v2");
    expect(guide.goal).toBe("測試版本挑選（v2）");
  });

  // pytest: test_explicit_version_v1_loads_v1
  it("指定 version='v1' 時載入 v1", () => {
    tmpDir = makeTmpBaseDir();
    const guide = loadGuideFromDir(tmpDir, "test_stage", "v1");
    expect(guide.version).toBe("v1");
  });

  // pytest: test_explicit_version_not_found_raises
  it("指定不存在的版本 → StageGuideNotFoundError（fail-closed）", () => {
    tmpDir = makeTmpBaseDir();
    const dir = tmpDir;
    expect(() => loadGuideFromDir(dir, "test_stage", "v99")).toThrow(StageGuideNotFoundError);
  });
});

// ---------------------------------------------------------------------------
// 測試 8：load 不存在的 stage → StageGuideNotFoundError（對照 test_load_nonexistent_stage_raises）
// ---------------------------------------------------------------------------

describe("loadGuide - 查無此 stage", () => {
  it("查無此 stage → StageGuideNotFoundError，不回傳 undefined 或空物件", async () => {
    await expect(
      loadGuide("nonexistent_stage" as unknown as Phase),
    ).rejects.toThrow(StageGuideNotFoundError);
  });
});

// ---------------------------------------------------------------------------
// 新增：schema 不合 → SchemaValidationError（對應 T-12 驗收，Python 版無對應測資）
// ---------------------------------------------------------------------------

describe("loadGuideFromDir - schema 不合（新增，對應 T-12 驗收要求）", () => {
  it("檔案存在但缺必填欄位（hardRails、fallback）→ SchemaValidationError，不拿舊 guide 湊合", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "stage-guide-test-bad-"));
    try {
      const stageDir = path.join(dir, "intent", "broken_stage");
      mkdirSync(stageDir, { recursive: true });
      writeFileSync(
        path.join(stageDir, "v1.json"),
        JSON.stringify({
          stageId: "broken_stage",
          goal: "壞資料：缺必填欄位",
          notGoals: ["不做某事"],
          referenceQuestions: ["問題一"],
          // 故意缺 hardRails 與 fallback
        }),
        "utf-8",
      );
      expect(() => loadGuideFromDir(dir, "broken_stage")).toThrow(SchemaValidationError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
