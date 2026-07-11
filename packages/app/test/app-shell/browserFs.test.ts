// app-shell 的 browserFs 單元測試（T-25 審查 M3）＋rename 覆蓋語意防禦回歸（審查 H）。
//
// H 的鎖：部分平台的 rename 對「目的地已存在」會丟錯而非覆蓋。browserFs 的
// strictRename 模式模擬這種平台；落盤層（dossier-writer 與 migration 的兩階段寫入）
// 必須在嚴格語意下也綠——「先刪目的地再改名」的防禦寫法就是為此存在。
import { describe, expect, it } from "vitest";
import { createBrowserFs } from "../../src/app-shell/browserFs";
import { createDossierWriter } from "../../src/dossier-writer";
import { writeAtomic } from "../../src/migration/atomicWrite";

describe("browserFs 基本語意", () => {
  it("normalize：反斜線與重複斜線都化成同一路徑", async () => {
    const fs = createBrowserFs();
    fs.seed("a\\b//c.txt", "x");
    const read = await fs.readFile({ path: "a/b/c.txt" });
    expect(read.data).toBe("x");
  });

  it("readdir：列直接子項並分辨檔案與目錄", async () => {
    const fs = createBrowserFs();
    fs.seed("root/d1/f1.txt", "1");
    fs.seed("root/f2.txt", "2");
    const result = (await fs.readdir({ path: "root" })) as unknown as {
      files: { name: string; type: string }[];
    };
    const byName = new Map(result.files.map((f) => [f.name, f.type]));
    expect(byName.get("d1")).toBe("directory");
    expect(byName.get("f2.txt")).toBe("file");
  });

  it("rename：搬移內容、來源消失；來源不存在丟 NotFoundError", async () => {
    const fs = createBrowserFs();
    fs.seed("a.txt", "內容");
    await fs.rename({ from: "a.txt", to: "b.txt" });
    expect((await fs.readFile({ path: "b.txt" })).data).toBe("內容");
    await expect(fs.readFile({ path: "a.txt" })).rejects.toMatchObject({ name: "NotFoundError" });
    await expect(fs.rename({ from: "missing.txt", to: "x.txt" })).rejects.toMatchObject({
      name: "NotFoundError",
    });
  });

  it("預設（POSIX）語意：rename 目的地已存在時覆蓋", async () => {
    const fs = createBrowserFs();
    fs.seed("old.txt", "舊");
    fs.seed("new.txt", "新");
    await fs.rename({ from: "new.txt", to: "old.txt" });
    expect((await fs.readFile({ path: "old.txt" })).data).toBe("新");
  });

  it("strictRename 模式：目的地已存在即丟錯（模擬不覆蓋的平台）", async () => {
    const fs = createBrowserFs({ strictRename: true });
    fs.seed("old.txt", "舊");
    fs.seed("new.txt", "新");
    await expect(fs.rename({ from: "new.txt", to: "old.txt" })).rejects.toMatchObject({
      name: "RenameTargetExistsError",
    });
  });
});

describe("rename 覆蓋語意防禦（審查 H）：嚴格平台上重寫既有檔也要成功", () => {
  it("dossier-writer：同一卷宗 commitPlan 兩次，第二次在 strictRename 下仍成功且內容為新值", async () => {
    const fs = createBrowserFs({ strictRename: true });
    const writer = createDossierWriter({
      root: "dossiers/demo",
      fs,
      sceneSource: {
        artifactsFor: async () => {
          throw new Error("本測試無圖，不應呼叫");
        },
      },
      catalog: [],
      now: () => "2026-07-10",
    });
    await writer.commitPlan({ intentMd: "第一版敘事。" });
    await writer.commitPlan({ intentMd: "第二版敘事。", existingIntentNarrative: "第一版敘事。" });
    const intent = await fs.readFile({ path: "dossiers/demo/intent.md" });
    expect(String(intent.data)).toContain("第二版敘事。");
  });

  it("migration writeAtomic：目的地已存在時，strictRename 下重寫仍成功且內容為新值", async () => {
    const fs = createBrowserFs({ strictRename: true });
    fs.seed("dossiers/demo/diagrams/00.scene.json", "舊場景");
    const written = await writeAtomic(
      { root: "dossiers/demo", fs },
      [{ rel: "diagrams/00.scene.json", data: "新場景" }],
    );
    expect(written).toEqual(["diagrams/00.scene.json"]);
    expect((await fs.readFile({ path: "dossiers/demo/diagrams/00.scene.json" })).data).toBe("新場景");
  });
});
