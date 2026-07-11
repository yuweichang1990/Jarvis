// 橋檔案面核心的單元測試：記憶體假 I/O（不碰真磁碟），驗證合約語意＋O-1 兩層防線。
import { describe, expect, it } from "vitest";
import { createBridgeFsCore, type BridgeIoLike } from "../src/bridgeFs";
import { createO1Policy } from "../src/o1Policy";
import { isRegisteredDossierPath } from "../src/dossierRegistry";

const ROOT = "C:/tmp/jarvis";

/** 記憶體假 I/O：Map 檔案＋Set 目錄，語意對齊 Node fs 的可觀察行為。 */
function makeFakeIo(
  seed: Record<string, string> = {},
): BridgeIoLike & { dump(): Map<string, string>; markReparse(rel: string): void } {
  const files = new Map<string, string>(Object.entries(seed).map(([k, v]) => [`${ROOT}/${k}`, v]));
  const dirs = new Set<string>([ROOT]);
  const links = new Set<string>(); // 被標記為 reparse point（junction／symlink）的絕對路徑
  const parentOf = (abs: string) => abs.split("/").slice(0, -1).join("/");
  const ensureDirChain = (abs: string) => {
    const parts = abs.split("/");
    for (let i = 4; i <= parts.length; i += 1) dirs.add(parts.slice(0, i).join("/"));
  };
  for (const key of files.keys()) ensureDirChain(parentOf(key));
  return {
    dump: () => files,
    markReparse: (rel: string) => links.add(`${ROOT}/${rel}`),
    async exists(abs) {
      if (files.has(abs)) return "file";
      if (dirs.has(abs)) return "directory";
      return null;
    },
    async isReparsePoint(abs) {
      return links.has(abs);
    },
    async readFileUtf8(abs) {
      const v = files.get(abs);
      if (v === undefined) throw new Error(`ENOENT: ${abs}`);
      return v;
    },
    async readFileBase64(abs) {
      return Buffer.from(await this.readFileUtf8(abs), "utf8").toString("base64");
    },
    async writeFileUtf8(abs, data) {
      if (!dirs.has(parentOf(abs))) throw new Error(`ENOENT parent: ${abs}`);
      files.set(abs, data);
    },
    async writeFileBytes(abs, data) {
      await this.writeFileUtf8(abs, Buffer.from(data).toString("utf8"));
    },
    async mkdirp(abs) {
      ensureDirChain(abs);
      dirs.add(abs);
    },
    async removeFile(abs) {
      if (!files.delete(abs)) throw new Error(`ENOENT: ${abs}`);
    },
    async rename(from, to) {
      const v = files.get(from);
      if (v === undefined) throw new Error(`ENOENT: ${from}`);
      files.delete(from);
      files.set(to, v);
    },
    async readdir(abs) {
      const prefix = `${abs}/`;
      const out = new Map<string, "file" | "directory">();
      for (const p of files.keys()) {
        if (!p.startsWith(prefix)) continue;
        const head = p.slice(prefix.length).split("/")[0];
        out.set(head, p.slice(prefix.length).includes("/") ? "directory" : "file");
      }
      for (const d of dirs) {
        if (!d.startsWith(prefix)) continue;
        const head = d.slice(prefix.length).split("/")[0];
        if (head !== "") out.set(head, "directory");
      }
      return [...out.entries()].map(([name, type]) => ({ name, type, size: 1, mtime: 1 }));
    },
    async stat(abs) {
      return { type: files.has(abs) ? "file" : "directory", size: 1, mtime: 1 };
    },
  };
}

function makeCore(seedFiles: Record<string, string> = {}) {
  const io = makeFakeIo(seedFiles);
  const policy = createO1Policy(Object.keys(seedFiles), isRegisteredDossierPath);
  return { core: createBridgeFsCore({ io, rootAbs: ROOT, policy }), io };
}

describe("bridgeFs 核心：合約語意", () => {
  it("writeFile（recursive）→ readFile utf8 讀回同內容", async () => {
    const { core } = makeCore();
    const w = await core.writeFile({ path: "a/b/f.md", data: "哈囉", encoding: "utf8", recursive: true });
    expect(w.ok).toBe(true);
    const r = await core.readFile({ path: "a/b/f.md", encoding: "utf8" });
    expect(r).toEqual({ ok: true, value: { data: "哈囉" } });
  });

  it("readFile／deleteFile／readdir 缺目標 → NOT_FOUND 錯誤碼", async () => {
    const { core } = makeCore();
    expect(await core.readFile({ path: "no.md" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await core.deleteFile({ path: "no.md" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await core.readdir({ path: "ghost" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await core.stat({ path: "ghost" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("rename 嚴格語意：目的地已存在 → EEXIST 且不覆蓋", async () => {
    const { core } = makeCore();
    await core.writeFile({ path: "src.txt", data: "new", recursive: true });
    await core.writeFile({ path: "dst.txt", data: "old", recursive: true });
    expect(await core.rename({ from: "src.txt", to: "dst.txt" })).toMatchObject({ ok: false, code: "EEXIST" });
    expect(await core.readFile({ path: "dst.txt", encoding: "utf8" })).toEqual({
      ok: true,
      value: { data: "old" },
    });
  });

  it("先刪目的地再改名（上游落盤層的防禦寫法）在本核心成立", async () => {
    const { core } = makeCore();
    await core.writeFile({ path: "final.txt", data: "old", recursive: true });
    await core.writeFile({ path: "final.txt.jarvis-tmp", data: "new", recursive: true });
    expect((await core.deleteFile({ path: "final.txt" })).ok).toBe(true);
    expect((await core.rename({ from: "final.txt.jarvis-tmp", to: "final.txt" })).ok).toBe(true);
    expect(await core.readFile({ path: "final.txt", encoding: "utf8" })).toEqual({
      ok: true,
      value: { data: "new" },
    });
  });

  it("不支援的目錄代號 → UNSUPPORTED（fail-closed）", async () => {
    const { core } = makeCore();
    expect(await core.readFile({ path: "x", directory: "CACHE" })).toMatchObject({
      ok: false,
      code: "UNSUPPORTED",
    });
  });
});

describe("bridgeFs 核心：O-1 兩層防線", () => {
  it("紅案例：路徑逃逸 → PATH_ESCAPE，磁碟不動", async () => {
    const { core } = makeCore();
    expect(await core.writeFile({ path: "../evil.txt", data: "x" })).toMatchObject({
      ok: false,
      code: "PATH_ESCAPE",
    });
    expect(await core.deleteFile({ path: "C:/Windows/win.ini" })).toMatchObject({
      ok: false,
      code: "PATH_ESCAPE",
    });
  });

  it("紅案例：開卷已存在的使用者檔案（登記外）→ 覆寫、刪除、rename 搬走一律 O1_PROTECTED", async () => {
    const seed = { "dossiers/demo/notes.txt": "使用者的既有筆記" };
    const { core, io } = makeCore(seed);
    expect(await core.writeFile({ path: "dossiers/demo/notes.txt", data: "覆寫", recursive: true })).toMatchObject(
      { ok: false, code: "O1_PROTECTED" },
    );
    expect(await core.deleteFile({ path: "dossiers/demo/notes.txt" })).toMatchObject({
      ok: false,
      code: "O1_PROTECTED",
    });
    expect(await core.rename({ from: "dossiers/demo/notes.txt", to: "dossiers/demo/moved.txt" })).toMatchObject({
      ok: false,
      code: "O1_PROTECTED",
    });
    expect(io.dump().get(`${ROOT}/dossiers/demo/notes.txt`)).toBe("使用者的既有筆記"); // 正面案例：內容原封不動
  });

  it("綠案例：開卷已存在的 jarvis 結構檔（登記內）→ 跨場覆寫放行", async () => {
    const seed = { "dossiers/demo/intent.md": "上一場的 intent" };
    const { core } = makeCore(seed);
    expect((await core.deleteFile({ path: "dossiers/demo/intent.md" })).ok).toBe(true);
    const w = await core.writeFile({ path: "dossiers/demo/intent.md", data: "這一場的 intent", recursive: true });
    expect(w.ok).toBe(true);
  });

  it("紅案例：路徑經過 junction／symlink（reparse point）→ PATH_ESCAPE，讀寫皆拒", async () => {
    const io = makeFakeIo();
    const policy = createO1Policy([], isRegisteredDossierPath);
    const core = createBridgeFsCore({ io, rootAbs: ROOT, policy });
    await io.mkdirp(`${ROOT}/link`); // 一個目錄，之後標記為指向根外的 junction
    io.markReparse("link");
    // 想穿過 link 這個 reparse point 寫／讀／刪／改名／列目錄，一律以 PATH_ESCAPE 擋下
    expect(await core.writeFile({ path: "link/escape.txt", data: "x", recursive: true })).toMatchObject({
      ok: false,
      code: "PATH_ESCAPE",
    });
    expect(await core.readFile({ path: "link/secret.txt" })).toMatchObject({ ok: false, code: "PATH_ESCAPE" });
    expect(await core.deleteFile({ path: "link/secret.txt" })).toMatchObject({ ok: false, code: "PATH_ESCAPE" });
    expect(await core.readdir({ path: "link" })).toMatchObject({ ok: false, code: "PATH_ESCAPE" });
    expect(await core.rename({ from: "link/a.txt", to: "b.txt" })).toMatchObject({ ok: false, code: "PATH_ESCAPE" });
  });
});
