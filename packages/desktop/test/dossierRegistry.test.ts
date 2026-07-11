import { describe, expect, it } from "vitest";
import { isRegisteredDossierPath } from "../src/dossierRegistry";

describe("dossierRegistry：卷宗結構登記（04-data §2）", () => {
  it("登記內（可跨場覆寫）：卷宗文件、.design 狀態、diagrams 產物、暫存檔", () => {
    expect(isRegisteredDossierPath("dossiers/demo/intent.md")).toBe(true);
    expect(isRegisteredDossierPath("dossiers/demo/README.md")).toBe(true);
    expect(isRegisteredDossierPath("dossiers/demo/architecture.md")).toBe(true);
    expect(isRegisteredDossierPath("dossiers/demo/glossary.md")).toBe(true);
    expect(isRegisteredDossierPath("dossiers/demo/.design/session.json")).toBe(true);
    expect(isRegisteredDossierPath("dossiers/demo/.design/diagrams.json")).toBe(true);
    expect(isRegisteredDossierPath("dossiers/demo/diagrams/00-bridge.scene.json")).toBe(true);
    expect(isRegisteredDossierPath("dossiers/demo/diagrams/00-bridge.svg")).toBe(true);
    expect(isRegisteredDossierPath("dossiers/demo/diagrams/00-bridge.png")).toBe(true);
    expect(isRegisteredDossierPath("dossiers/demo/diagrams/00-bridge.mmd")).toBe(true);
    expect(isRegisteredDossierPath("dossiers/demo/intent.md.jarvis-tmp")).toBe(true);
  });

  it("登記外（使用者的檔案，受 O-1 保護）", () => {
    expect(isRegisteredDossierPath("dossiers/demo/notes.txt")).toBe(false);
    expect(isRegisteredDossierPath("dossiers/demo/.design/other.json")).toBe(false);
    expect(isRegisteredDossierPath("dossiers/demo/photo.png")).toBe(false); // png 但不在 diagrams/ 下
    expect(isRegisteredDossierPath("dossiers/demo/diagrams/deep/x.svg")).toBe(false); // 不是 diagrams 直下
    expect(isRegisteredDossierPath("my-backup.md")).toBe(false);
  });

  it("刻意大小寫敏感：結構檔名的大小寫變體不算自家檔（維持受保護）", () => {
    // jarvis 只寫固定大小寫的 README.md；使用者的 readme.md 不該被誤判為可覆寫的結構檔。
    // 大小寫繞過的防護由 o1Policy 快照比對負責，這裡刻意不降冪，否則會製造 O-1 破口。
    expect(isRegisteredDossierPath("dossiers/demo/readme.md")).toBe(false);
    expect(isRegisteredDossierPath("dossiers/demo/Intent.MD")).toBe(false);
  });
});
