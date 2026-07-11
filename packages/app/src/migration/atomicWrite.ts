// 兩階段 fail-closed 落盤（T-26）：先把每個檔案寫到 <path>.jarvis-tmp（recursive 建目錄），
// 全部成功才逐一改名就位；任一步失敗一律「歸零」——把尚未改名的暫存檔與這次已改名就位
// 的最終檔全部刪掉，再拋 MigrationError，讓整批操作真正回到未動過的狀態。
//
// 設計沿用 dossier-writer/writer.ts 的 writeAtomic 手法。之所以不直接 import 復用：該
// 函式是 writer.ts 的模組私有函式（未匯出），而 T-26 的範圍限定「只新增 migration/、
// 不動 dossier-writer 既有檔」，無法改它匯出。兩者的原子單位也不同——dossier-writer 是
// 「整份卷宗全有全無」，遷移是「一張圖一批（場景檔＋SVG＋diagrams.json）」以支撐可重入。
// 交付報告已把「未來抽出共用 atomicWrite」列為建議後續（需動 dossier-writer，屬本卡範圍外）。
import { JARVIS_DIRECTORY_DOCUMENTS, JARVIS_ENCODING_UTF8, type Directory } from "../platform/types";
import { MigrationError, type MigrationFsLike } from "./types";

const TMP_SUFFIX = ".jarvis-tmp";

// 「檔案不存在」錯誤形狀判斷（同 dossier-writer 的約定＋訊息啟發式）。
function isNotFoundErr(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { name?: unknown; code?: unknown; message?: unknown };
  if (e.name === "NotFoundError" || e.code === "NOT_FOUND") return true;
  return typeof e.message === "string" && /not.*(exist|found)|no such file/i.test(e.message);
}

/** 一個待落盤檔案：rel 是相對卷宗根的路徑；遷移只寫 UTF-8 文字（場景檔／SVG／manifest）。 */
export interface AtomicFile {
  rel: string;
  data: string;
}

export interface AtomicWriteDeps {
  root: string;
  fs: Pick<MigrationFsLike, "writeFile" | "rename" | "deleteFile">;
  directory?: Directory;
}

/**
 * 原子寫入一批檔案。回傳實際寫入的相對路徑（排序後，決定性）。
 * 失敗時歸零並拋 MigrationError；成功時卷宗多出這批檔、無任何 .jarvis-tmp 殘留。
 */
export async function writeAtomic(deps: AtomicWriteDeps, files: AtomicFile[]): Promise<string[]> {
  const directory = deps.directory ?? JARVIS_DIRECTORY_DOCUMENTS;
  // C1 第二道防線：相對路徑含 .. 或以分隔符開頭（絕對／逃逸）一律拒寫，在任何 I/O 之前擋下。
  // 上游 parseManifest 已把 manifest 鍵正典化，這裡再守一次，確保落盤路徑永遠在卷宗根之下。
  for (const f of files) {
    if (f.rel.includes("..") || f.rel.startsWith("/") || f.rel.startsWith("\\")) {
      throw new MigrationError(`落盤路徑不合規（含 .. 或絕對路徑），拒絕寫入：${f.rel}`);
    }
  }
  const full = (rel: string) => `${deps.root}/${rel}`;
  const stagedTmp: string[] = [];
  const renamedFinal: string[] = [];
  try {
    for (const f of files) {
      const tmp = full(f.rel) + TMP_SUFFIX;
      await deps.fs.writeFile({ path: tmp, data: f.data, directory, recursive: true, encoding: JARVIS_ENCODING_UTF8 });
      stagedTmp.push(tmp);
    }
    for (const f of files) {
      // rename 覆蓋語意防禦（T-25 審查 H，與 dossier-writer/writer.ts 同手法）：
      // 先刪目的地（不存在忽略、其他錯如實丟），再改名——不覆蓋的平台由此補洞。
      try {
        await deps.fs.deleteFile({ path: full(f.rel), directory });
      } catch (err) {
        if (!isNotFoundErr(err)) throw err;
      }
      await deps.fs.rename({ from: full(f.rel) + TMP_SUFFIX, to: full(f.rel), directory, toDirectory: directory });
      renamedFinal.push(full(f.rel));
    }
  } catch (err) {
    // 歸零：刪剩餘暫存檔（已被 rename 消費者刪除會失敗、無害）與已就位的最終檔。
    for (const path of [...stagedTmp, ...renamedFinal]) {
      try {
        await deps.fs.deleteFile({ path, directory });
      } catch {
        /* 清理失敗不覆蓋原始錯誤（暫存檔帶 .jarvis-tmp 後綴，不污染卷宗可見檔案） */
      }
    }
    throw new MigrationError(`落盤失敗，已回滾（未留半成品）：${String((err as Error).message ?? err)}`);
  }
  return files.map((f) => f.rel).sort((a, b) => a.localeCompare(b));
}
