// 遷移測試共用假件（T-26）：在記憶體裡模擬 Capacitor Filesystem 的兩階段語意——
// writeFile 先寫進 staging（暫存），rename 才把 staging 的內容搬進 files（就位），
// deleteFile 兩處都清。可注入寫入失敗（依呼叫序號或路徑子字串）以測回滾與斷點續跑。
// 這不是 .test 檔，vitest 的 include（test/**/*.test.ts）不會把它當測試套件跑。
import type { MigrationFsLike } from "../../src/migration";

export interface FakeFsFailConfig {
  failWriteOnCall?: number; // 第 N 次 writeFile 拋錯
  failWriteContaining?: string; // 路徑含此子字串的 writeFile 拋錯（鎖定某一張圖）
  failRenameContaining?: string; // 路徑含此子字串的 rename 拋錯
  statErrorContaining?: string; // 路徑含此子字串的 stat 拋「非找不到」的 I/O 錯（測 L 分支）
}

export class FakeMigrationFs implements MigrationFsLike {
  files = new Map<string, string>(); // 已就位的可見檔案（相當於真磁碟）
  staging = new Map<string, string>(); // 暫存（.jarvis-tmp）尚未改名
  readCalls: string[] = [];
  writeCalls: string[] = [];
  renameCalls: Array<{ from: string; to: string }> = [];
  deleteCalls: string[] = [];

  constructor(public fail: FakeFsFailConfig = {}) {}

  /** 種入一個已存在的可見檔（例如卷宗首開時已在磁碟上的 .mmd 與 diagrams.json）。 */
  seed(path: string, data: string): void {
    this.files.set(path, data);
  }

  async readFile(o: { path: string }): Promise<{ data: string }> {
    this.readCalls.push(o.path);
    const data = this.files.get(o.path);
    if (data === undefined) throw new Error(`ENOENT: ${o.path}`);
    return { data };
  }

  async stat(o: { path: string }): Promise<{ type: string; size: number }> {
    if (this.fail.statErrorContaining && o.path.includes(this.fail.statErrorContaining)) {
      throw new Error(`EACCES permission denied: ${o.path}`); // 非「找不到」的 I/O 錯
    }
    const data = this.files.get(o.path);
    if (data === undefined) throw new Error(`ENOENT: ${o.path}`);
    return { type: "file", size: data.length };
  }

  async writeFile(o: { path: string; data: string | Blob }): Promise<{ uri: string }> {
    this.writeCalls.push(o.path);
    if (this.fail.failWriteOnCall === this.writeCalls.length) throw new Error("disk full");
    if (this.fail.failWriteContaining && o.path.includes(this.fail.failWriteContaining)) {
      throw new Error(`disk full: ${o.path}`);
    }
    this.staging.set(o.path, String(o.data));
    return { uri: `file://${o.path}` };
  }

  async rename(o: { from: string; to: string }): Promise<void> {
    this.renameCalls.push({ from: o.from, to: o.to });
    if (this.fail.failRenameContaining && o.to.includes(this.fail.failRenameContaining)) {
      throw new Error(`rename failed: ${o.to}`);
    }
    const data = this.staging.get(o.from);
    if (data === undefined) throw new Error(`rename source missing: ${o.from}`);
    this.staging.delete(o.from);
    this.files.set(o.to, data);
  }

  async deleteFile(o: { path: string }): Promise<void> {
    this.deleteCalls.push(o.path);
    this.staging.delete(o.path);
    this.files.delete(o.path);
  }
}
