import { describe, expect, it } from "vitest";
import { createO1Policy, O1ProtectedError } from "../src/o1Policy";
import { isRegisteredDossierPath } from "../src/dossierRegistry";

describe("o1Policy：O-1 第二層（既有檔案保護）", () => {
  const pre = ["dossiers/demo/intent.md", "dossiers/demo/notes.txt"];

  it("紅案例：開卷後才出現、非本場寫入的檔（呼叫端保證存在）→ 拒絕（fail-closed）", () => {
    const policy = createO1Policy(pre, isRegisteredDossierPath);
    // 快照沒有這個 key（使用者開卷後才自己存進來，或 8.3 短檔名別名）→ 不得放行
    expect(() => policy.assertMayReplace("dossiers/demo/appeared.md")).toThrow(O1ProtectedError);
    expect(() => policy.assertMayReplace("dossiers/demo/INTENT~1.MD")).toThrow(O1ProtectedError);
  });

  it("既有＋登記內（jarvis 自家的 intent.md）→ 放行（跨場覆寫是日常）", () => {
    const policy = createO1Policy(pre, isRegisteredDossierPath);
    expect(() => policy.assertMayReplace("dossiers/demo/intent.md")).not.toThrow();
  });

  it("紅案例（MEDIUM-1）：使用者的 readme.md 不被 jarvis 正典的 README.md 蓋掉", () => {
    // 開卷時磁碟上是小寫 readme.md（使用者的）；jarvis 用正典大小寫 README.md 發請求。
    // README.md 雖在登記表，但開卷實際名是 readme.md（大小寫不符）→ 判定為使用者檔，拒絕。
    const policy = createO1Policy(["dossiers/demo/readme.md"], isRegisteredDossierPath);
    expect(() => policy.assertMayReplace("dossiers/demo/README.md")).toThrow(O1ProtectedError);
  });

  it("綠案例：開卷實際名就是正典 README.md（前一場 jarvis 寫的）→ 跨場覆寫放行", () => {
    const policy = createO1Policy(["dossiers/demo/README.md"], isRegisteredDossierPath);
    expect(() => policy.assertMayReplace("dossiers/demo/README.md")).not.toThrow();
  });

  it("紅案例：既有＋登記外（使用者的 notes.txt）→ 拒絕", () => {
    const policy = createO1Policy(pre, isRegisteredDossierPath);
    expect(() => policy.assertMayReplace("dossiers/demo/notes.txt")).toThrow(O1ProtectedError);
  });

  it("紅案例：大小寫變體不得繞過（Windows 不分大小寫，Notes.txt 就是 notes.txt）", () => {
    const policy = createO1Policy(pre, isRegisteredDossierPath);
    // 既有的是 notes.txt；用 Notes.txt／NOTES.TXT 想蓋它，一樣要被擋
    expect(() => policy.assertMayReplace("dossiers/demo/Notes.txt")).toThrow(O1ProtectedError);
    expect(() => policy.assertMayReplace("dossiers/demo/NOTES.TXT")).toThrow(O1ProtectedError);
  });

  it("大小寫變體的既有檔，仍認得本場合法寫入（foldKey 兩邊一致）", () => {
    const policy = createO1Policy(["dossiers/demo/Report.PDF"], () => false);
    expect(() => policy.assertMayReplace("dossiers/demo/report.pdf")).toThrow(O1ProtectedError);
    policy.noteWritten("dossiers/demo/report.pdf");
    expect(() => policy.assertMayReplace("dossiers/demo/REPORT.pdf")).not.toThrow();
  });

  it("本場寫過的路徑 → 之後放行（noteWritten 登記會話產物）", () => {
    const policy = createO1Policy(["x.bin"], () => false);
    expect(() => policy.assertMayReplace("x.bin")).toThrow(O1ProtectedError);
    policy.noteWritten("x.bin"); // 假設它經由合法途徑被重建（例如先前根本不存在的新寫入）
    expect(() => policy.assertMayReplace("x.bin")).not.toThrow();
  });
});
