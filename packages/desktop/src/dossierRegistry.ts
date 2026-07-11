// O-1 第二層防線的判準（X-03，規劃 §4.3 與審查備註 3）：卷宗結構登記。
// 白話：jarvis 跨場次本來就會覆寫「自己家的」檔案（intent.md 每輪重寫），所以
// 「拒改既有檔」需要一條可判定的規則區分「jarvis 的結構檔」與「使用者自己的檔案」。
// 這裡用 04-data §2 的卷宗 v2 目錄樹當登記表：只有長得像卷宗結構的路徑，才允許
// 跨場次覆寫；其餘「開卷當下已存在」的檔案一律拒刪、拒覆寫（o1Policy.ts 執行）。
// 登記表刻意對卷宗根名稱保持中立（比對 basename 與尾段結構，不綁 dossiers/ 前綴），
// 卷宗根改名時本表不必跟著改。純函式、零依賴。

const DOSSIER_DOC_BASENAMES = new Set(["README.md", "intent.md", "architecture.md", "glossary.md"]);
const DESIGN_STATE_BASENAMES = new Set(["session.json", "diagrams.json"]);
const DIAGRAM_SUFFIXES = [".scene.json", ".svg", ".png", ".mmd"];
const TMP_SUFFIX = ".jarvis-tmp";

/**
 * rel 是已過 normalizeRelPath 的 POSIX 相對路徑。
 * 這張表只回答「這個路徑長得像 jarvis 的正典結構檔嗎」（大小寫敏感，因 jarvis 只寫固定大小寫
 * 的 README.md、intent.md…）。它「不」單獨負責大小寫防護：真正確保「使用者的 readme.md 不被
 * 正典 README.md 蓋掉」的是 o1Policy——它比對「開卷當下磁碟實際檔名」與請求名是否逐字相符，
 * 只有相符且在本表登記者才准跨場覆寫（安全複審 MEDIUM-1）。兩者分工：本表判「形狀」，
 * o1Policy 判「是不是真的你自己開卷時就有、且同名的檔」。
 */
export function isRegisteredDossierPath(rel: string): boolean {
  if (rel.endsWith(TMP_SUFFIX)) return true; // 落盤暫存檔（兩階段寫入的第一階段）
  const segments = rel.split("/");
  const basename = segments[segments.length - 1];
  const parent = segments.length >= 2 ? segments[segments.length - 2] : "";
  if (DOSSIER_DOC_BASENAMES.has(basename)) return true;
  if (parent === ".design" && DESIGN_STATE_BASENAMES.has(basename)) return true;
  if (parent === "diagrams" && DIAGRAM_SUFFIXES.some((suffix) => basename.endsWith(suffix))) {
    return true;
  }
  return false;
}
