// X-03：desktop 插頭的合約與翻譯測試。假橋實作「結果物件」協定（嚴格 rename、
// NOT_FOUND 錯誤碼），驗證：(1) 配接器過整套 fs port 合約；(2) 錯誤碼翻譯對齊
// defaultIsFileNotFound；(3) 金鑰面往返；(4) caps 誠實；(5) revealInFolder 接縫（X-04 形狀）。
import { describe, expect, it } from "vitest";
import { createDesktopPlatformServices } from "../../src/platform/desktop";
import { defaultIsFileNotFound } from "../../src/ui/FileCabinetTypes";
import { describeFsPortContract } from "./fsPortContract";

type Result<T> = { ok: true; value: T } | { ok: false; code: string; message: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (code: string, message: string): Result<never> => ({ ok: false, code, message });

/** 記憶體假橋：語意對齊 packages/desktop 橋核心（嚴格 rename、NOT_FOUND、utf8/base64）。 */
function makeFakeBridge(seed: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(seed));
  const dirs = new Set<string>([""]);
  const revealed: string[] = [];
  let keyValue: string | null = null;
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
  const parentOf = (p: string) => norm(p).split("/").slice(0, -1).join("/");
  const ensureParents = (p: string) => {
    const parts = norm(p).split("/");
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join("/"));
  };
  for (const k of files.keys()) ensureParents(k);

  return {
    revealed,
    platform: "windows",
    fs: {
      async writeFile(payload: { path: string; data: string | Uint8Array; recursive?: boolean }) {
        const p = norm(payload.path);
        if (payload.recursive === true) ensureParents(p);
        else if (parentOf(p) !== "" && !dirs.has(parentOf(p))) return fail("IO", "父目錄不存在");
        files.set(p, typeof payload.data === "string" ? payload.data : `<bytes:${payload.data.length}>`);
        return ok({ uri: p });
      },
      async rename(payload: { from: string; to: string }) {
        const from = norm(payload.from);
        const to = norm(payload.to);
        if (!files.has(from)) return fail("NOT_FOUND", `rename 來源不存在：${from}`);
        if (files.has(to) || dirs.has(to)) return fail("EEXIST", `目的地已存在：${to}`);
        files.set(to, files.get(from) as string);
        files.delete(from);
        return ok(null);
      },
      async mkdir(payload: { path: string }) {
        ensureParents(`${norm(payload.path)}/x`);
        dirs.add(norm(payload.path));
        return ok(null);
      },
      async deleteFile(payload: { path: string }) {
        if (!files.delete(norm(payload.path))) return fail("NOT_FOUND", `刪除目標不存在：${payload.path}`);
        return ok(null);
      },
      async readdir(payload: { path: string }) {
        const base = norm(payload.path);
        if (!dirs.has(base)) return fail("NOT_FOUND", `目錄不存在：${base}`);
        const prefix = base === "" ? "" : `${base}/`;
        const out = new Map<string, "file" | "directory">();
        for (const p of files.keys()) {
          if (!p.startsWith(prefix)) continue;
          const head = p.slice(prefix.length).split("/")[0];
          if (head !== "") out.set(head, p.slice(prefix.length).includes("/") ? "directory" : "file");
        }
        for (const d of dirs) {
          if (d === base || !d.startsWith(prefix)) continue;
          const head = d.slice(prefix.length).split("/")[0];
          if (head !== "") out.set(head, out.get(head) ?? "directory");
        }
        return ok({
          files: [...out.entries()].map(([name, type]) => ({ name, type, size: 1, mtime: 1, uri: `${prefix}${name}` })),
        });
      },
      async readFile(payload: { path: string }) {
        const v = files.get(norm(payload.path));
        if (v === undefined) return fail("NOT_FOUND", `檔案不存在：${payload.path}`);
        return ok({ data: v });
      },
      async stat(payload: { path: string }) {
        const p = norm(payload.path);
        if (files.has(p)) return ok({ type: "file", size: 1, mtime: 1, uri: p });
        if (dirs.has(p)) return ok({ type: "directory", size: 0, mtime: 1, uri: p });
        return fail("NOT_FOUND", `路徑不存在：${p}`);
      },
    },
    secureStore: {
      async load() {
        return ok(keyValue);
      },
      async save(value: string) {
        keyValue = value;
        return ok(null);
      },
      async remove() {
        keyValue = null;
        return ok(null);
      },
    },
    async pickFolder() {
      return ok("C:/tmp/jarvis");
    },
    async revealInFolder(rel: string) {
      revealed.push(rel);
      return ok(null);
    },
  };
}

// (1) 整套 fs port 合約（嚴格 rename 語意）
describeFsPortContract(
  "desktop 橋（假件，嚴格 rename）",
  () => createDesktopPlatformServices(makeFakeBridge()).fs,
  { strictRename: true },
);

describe("desktop 插頭：翻譯與服務形狀", () => {
  it("NOT_FOUND 翻成 defaultIsFileNotFound 認得的錯誤（name=NotFoundError＋code）", async () => {
    const services = createDesktopPlatformServices(makeFakeBridge());
    const err = await services.fs.readFile({ path: "ghost.md" }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(defaultIsFileNotFound(err)).toBe(true);
  });

  it("O1_PROTECTED 之類的失敗碼帶原訊息拋出（不吞錯、不裝正常）", async () => {
    const bridge = makeFakeBridge();
    bridge.fs.deleteFile = async () => fail("O1_PROTECTED", "拒絕覆寫或刪除既有檔案（O-1）");
    const services = createDesktopPlatformServices(bridge);
    await expect(services.fs.deleteFile({ path: "x" })).rejects.toThrow(/O-1/);
  });

  it("金鑰面：save → load → remove 往返", async () => {
    const services = createDesktopPlatformServices(makeFakeBridge());
    expect(await services.keyStorage.load()).toBeNull();
    await services.keyStorage.save("測試金鑰材料");
    expect(await services.keyStorage.load()).toBe("測試金鑰材料");
    await services.keyStorage.remove();
    expect(await services.keyStorage.load()).toBeNull();
  });

  it("caps 誠實：真檔案、系統保險箱、無語音、無 share、有 revealInFolder", () => {
    const services = createDesktopPlatformServices(makeFakeBridge());
    expect(services.caps).toEqual({
      realFileSystem: true,
      secureKeyStore: true,
      nativeVoice: false,
      share: false,
      revealInFolder: true,
    });
    expect(services.speechPlugin).toBeNull();
    expect(services.speechWindow).toBeNull();
    expect(services.share).toBeNull();
  });

  it("revealInFolder 接縫（X-04 形狀）：卷宗根相對路徑原樣過橋", async () => {
    const bridge = makeFakeBridge();
    const services = createDesktopPlatformServices(bridge);
    await services.revealInFolder?.("dossiers/demo");
    expect(bridge.revealed).toEqual(["dossiers/demo"]);
  });

  it("橋不存在 → 建構即拋錯（fail-closed）", () => {
    expect(() => createDesktopPlatformServices()).toThrow(/找不到桌面橋/);
  });
});
