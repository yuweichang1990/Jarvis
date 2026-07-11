// X-01：檔案系統插頭（JarvisFs）的合約測試套件。
//
// 白話：同一套測試對任何插頭都要綠——今天掛 browserFs（一般與嚴格兩模式），Wave B 的
// capacitor 假件與 desktop 橋假件也直接掛進來跑。合約描述的是「卷宗寫入器與檔案櫃
// 實際依賴的行為」，特別是 rename 的平台差異（嚴格語意＝目的地已存在就丟錯），以及
// 落盤層「先刪目的地再改名」的防禦寫法必須在兩種語意下都成立（T-25 教訓）。
import { describe, expect, it } from "vitest";
import type { JarvisFs } from "../../src/platform/types";
import { JARVIS_DIRECTORY_DOCUMENTS, JARVIS_ENCODING_UTF8 } from "../../src/platform/types";
import { defaultIsFileNotFound } from "../../src/ui/FileCabinetTypes";

export interface FsPortContractOptions {
  /** 這個插頭的 rename 是否為嚴格語意（目的地已存在即丟錯，不覆蓋）。 */
  strictRename: boolean;
}

/** 對一個 JarvisFs 工廠跑完整合約。每條案例各自建新插頭，彼此獨立無順序耦合。 */
export function describeFsPortContract(
  label: string,
  makeFs: () => JarvisFs,
  options: FsPortContractOptions,
): void {
  const dir = JARVIS_DIRECTORY_DOCUMENTS;

  describe(`fs port 合約：${label}`, () => {
    it("writeFile 後 readFile 讀回同內容（utf8、自動補父目錄）", async () => {
      const fs = makeFs();
      await fs.writeFile({
        path: "root/a/b/file.md",
        data: "哈囉",
        directory: dir,
        recursive: true,
        encoding: JARVIS_ENCODING_UTF8,
      });
      const res = await fs.readFile({ path: "root/a/b/file.md", directory: dir, encoding: JARVIS_ENCODING_UTF8 });
      expect(res.data).toBe("哈囉");
    });

    it("readFile 不存在的檔案 → 丟出可被 defaultIsFileNotFound 辨識的錯誤", async () => {
      const fs = makeFs();
      const err = await fs.readFile({ path: "no/such/file.md", directory: dir }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).not.toBeNull();
      expect(defaultIsFileNotFound(err)).toBe(true);
    });

    it("stat 分得出 file 與 directory；不存在則丟錯", async () => {
      const fs = makeFs();
      await fs.mkdir({ path: "root/dir", directory: dir, recursive: true });
      await fs.writeFile({ path: "root/f.txt", data: "x", directory: dir, recursive: true });
      expect((await fs.stat({ path: "root/f.txt", directory: dir })).type).toBe("file");
      expect((await fs.stat({ path: "root/dir", directory: dir })).type).toBe("directory");
      await expect(fs.stat({ path: "root/ghost", directory: dir })).rejects.toThrow();
    });

    it("readdir 列出直接子項（檔案與子目錄）；不存在的目錄丟錯", async () => {
      const fs = makeFs();
      await fs.writeFile({ path: "root/d/one.txt", data: "1", directory: dir, recursive: true });
      await fs.writeFile({ path: "root/d/sub/two.txt", data: "2", directory: dir, recursive: true });
      const listing = await fs.readdir({ path: "root/d", directory: dir });
      const names = listing.files.map((f) => f.name).sort();
      expect(names).toEqual(["one.txt", "sub"]);
      const types = new Map(listing.files.map((f) => [f.name, f.type]));
      expect(types.get("one.txt")).toBe("file");
      expect(types.get("sub")).toBe("directory");
      await expect(fs.readdir({ path: "root/ghost", directory: dir })).rejects.toThrow();
    });

    it("deleteFile 刪掉檔案；刪不存在的檔案丟錯（呼叫端才能分辨「本來就沒有」）", async () => {
      const fs = makeFs();
      await fs.writeFile({ path: "root/gone.txt", data: "x", directory: dir, recursive: true });
      await fs.deleteFile({ path: "root/gone.txt", directory: dir });
      await expect(fs.readFile({ path: "root/gone.txt", directory: dir })).rejects.toThrow();
      await expect(fs.deleteFile({ path: "root/gone.txt", directory: dir })).rejects.toThrow();
    });

    it("rename 搬移內容：來源消失、目的地出現；來源不存在丟錯", async () => {
      const fs = makeFs();
      await fs.writeFile({ path: "root/from.txt", data: "內容", directory: dir, recursive: true });
      await fs.rename({ from: "root/from.txt", to: "root/to.txt", directory: dir, toDirectory: dir });
      expect((await fs.readFile({ path: "root/to.txt", directory: dir })).data).toBe("內容");
      await expect(fs.readFile({ path: "root/from.txt", directory: dir })).rejects.toThrow();
      await expect(
        fs.rename({ from: "root/ghost.txt", to: "root/x.txt", directory: dir, toDirectory: dir }),
      ).rejects.toThrow();
    });

    if (options.strictRename) {
      it("嚴格語意：rename 到已存在的目的地 → 丟錯、不覆蓋", async () => {
        const fs = makeFs();
        await fs.writeFile({ path: "root/src.txt", data: "new", directory: dir, recursive: true });
        await fs.writeFile({ path: "root/dst.txt", data: "old", directory: dir, recursive: true });
        await expect(
          fs.rename({ from: "root/src.txt", to: "root/dst.txt", directory: dir, toDirectory: dir }),
        ).rejects.toThrow();
        expect((await fs.readFile({ path: "root/dst.txt", directory: dir })).data).toBe("old");
      });
    } else {
      it("覆蓋語意：rename 到已存在的目的地 → 直接覆蓋", async () => {
        const fs = makeFs();
        await fs.writeFile({ path: "root/src.txt", data: "new", directory: dir, recursive: true });
        await fs.writeFile({ path: "root/dst.txt", data: "old", directory: dir, recursive: true });
        await fs.rename({ from: "root/src.txt", to: "root/dst.txt", directory: dir, toDirectory: dir });
        expect((await fs.readFile({ path: "root/dst.txt", directory: dir })).data).toBe("new");
      });
    }

    it("防禦性「先刪目的地、再改名」在本插頭語意下成立（落盤層的寫法必須四平台通用）", async () => {
      const fs = makeFs();
      await fs.writeFile({ path: "root/final.txt", data: "old", directory: dir, recursive: true });
      await fs.writeFile({ path: "root/final.txt.jarvis-tmp", data: "new", directory: dir, recursive: true });
      await fs.deleteFile({ path: "root/final.txt", directory: dir });
      await fs.rename({
        from: "root/final.txt.jarvis-tmp",
        to: "root/final.txt",
        directory: dir,
        toDirectory: dir,
      });
      expect((await fs.readFile({ path: "root/final.txt", directory: dir })).data).toBe("new");
    });
  });
}
