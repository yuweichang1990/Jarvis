// X-02：capacitor 插頭過同一套 fs port 合約（嚴格 rename 語意），外加錯誤正規化的專屬案例。
import { describe, expect, it } from "vitest";
import { createCapacitorFs } from "../../src/platform/capacitor/fs";
import { JARVIS_DIRECTORY_DOCUMENTS } from "../../src/platform/types";
import { defaultIsFileNotFound } from "../../src/ui/FileCabinetTypes";
import { createCapacitorFsFake } from "./capacitorFsFake";
import { describeFsPortContract } from "./fsPortContract";

describeFsPortContract("capacitor 假件（原生嚴格 rename 語意）", () => createCapacitorFs(createCapacitorFsFake()), {
  strictRename: true,
});

describe("capacitor fs 錯誤正規化", () => {
  const dir = JARVIS_DIRECTORY_DOCUMENTS;

  it("原生訊息型錯誤（無 name／code）被翻成 defaultIsFileNotFound 認得的形狀", async () => {
    const fs = createCapacitorFs(createCapacitorFsFake());
    for (const call of [
      () => fs.readFile({ path: "ghost.md", directory: dir }),
      () => fs.stat({ path: "ghost.md", directory: dir }),
      () => fs.readdir({ path: "ghost-dir", directory: dir }),
      () => fs.deleteFile({ path: "ghost.md", directory: dir }),
    ]) {
      const err = await call().then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).not.toBeNull();
      expect(defaultIsFileNotFound(err)).toBe(true);
      // 原始錯誤保留在 cause，除錯不失真。
      expect((err as Error).cause).toBeInstanceOf(Error);
    }
  });

  it("iOS 風格訊息（There is no file...）也翻得動", async () => {
    const fs = createCapacitorFs({
      ...createCapacitorFsFake(),
      readFile: async () => {
        throw new Error("There is no file at the given path");
      },
    });
    const err = await fs.readFile({ path: "x", directory: dir }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(defaultIsFileNotFound(err)).toBe(true);
  });

  it("非「找不到」的錯誤原樣重丟，不被誤貼標（不吞錯、不誤分類）", async () => {
    const fs = createCapacitorFs({
      ...createCapacitorFsFake(),
      readFile: async () => {
        throw new Error("Disk I/O failure");
      },
    });
    const err = await fs.readFile({ path: "x", directory: dir }).then(
      () => null,
      (e: unknown) => e,
    );
    expect((err as Error).message).toBe("Disk I/O failure");
    expect(defaultIsFileNotFound(err)).toBe(false);
  });
});
