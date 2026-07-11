// O-1 第一層防線（X-03，規劃 §4.3）：路徑正規化與逃逸拒絕。
// 白話：渲染端傳來的路徑一律當成「卷宗根之內的相對路徑」。任何想指到根外面的寫法
// ——絕對路徑、磁碟機字母、UNC 網路路徑、.. 上跳段——直接拒絕，不嘗試「解析後再檢查」
// （解析式檢查歷史上就是逃逸漏洞的溫床；直接拒絕最簡單也最健全）。純函式、零依賴。

export class PathEscapeError extends Error {
  readonly code = "PATH_ESCAPE";

  constructor(input: string, reason: string) {
    super(`路徑被拒（O-1 防逃逸）：${reason}（輸入：${JSON.stringify(input)}）`);
    this.name = "PathEscapeError";
  }
}

const DRIVE_LETTER = /^[A-Za-z]:/;

// Windows 保留裝置名：即使帶副檔名（CON.txt）也指向裝置而非檔案，寫入可能掛住行程或被吞掉。
const WINDOWS_RESERVED = new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);

/** 控制字元用碼位判斷（不用正則範圍字面值，避免不可見字元進原始碼）。 */
function hasControlChars(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * 把渲染端給的路徑正規化成「保證落在根之內」的 POSIX 相對路徑。
 * 規則：反斜線視同斜線；拒絕絕對路徑、磁碟機字母、UNC、.. 段、控制字元、空結果。
 */
export function normalizeRelPath(input: string): string {
  if (typeof input !== "string" || input.length === 0) {
    throw new PathEscapeError(String(input), "空路徑");
  }
  if (hasControlChars(input)) throw new PathEscapeError(input, "含控制字元");
  const unified = input.replace(/\\/g, "/");
  if (unified.startsWith("/")) throw new PathEscapeError(input, "絕對路徑（含 UNC）");
  if (DRIVE_LETTER.test(unified)) throw new PathEscapeError(input, "磁碟機字母路徑");
  // 冒號在任何位置都拒絕：磁碟機字母（c:foo）與 NTFS 交替資料流（README.md:hidden，
  // 寫進去其實是動到 README.md 的隱藏資料流）都靠它逃逸；合法卷宗路徑永遠不含冒號。
  if (unified.includes(":")) throw new PathEscapeError(input, "含冒號（NTFS 交替資料流或磁碟機字母）");
  const segments = unified.split("/").filter((seg) => seg !== "" && seg !== ".");
  if (segments.some((seg) => seg === "..")) throw new PathEscapeError(input, "含 .. 上跳段");
  // Windows 會剝除路徑段結尾的點與空白（"notes.txt." → "notes.txt"、"a " → "a"），
  // 讓兩個看似不同的名字指向同一個檔，足以繞過既有檔保護；任何以點或空白結尾的段一律拒絕。
  if (segments.some((seg) => seg.endsWith(".") || seg.endsWith(" "))) {
    throw new PathEscapeError(input, "路徑段以點或空白結尾（Windows 會剝除，可繞過既有檔保護）");
  }
  // 保留裝置名比對「第一個點之前的段名」（CON.txt → CON），不分大小寫。
  if (segments.some((seg) => WINDOWS_RESERVED.has((seg.split(".")[0] ?? "").toUpperCase()))) {
    throw new PathEscapeError(input, "含 Windows 保留裝置名（CON/NUL/COM1…）");
  }
  if (segments.length === 0) throw new PathEscapeError(input, "正規化後為空");
  return segments.join("/");
}
