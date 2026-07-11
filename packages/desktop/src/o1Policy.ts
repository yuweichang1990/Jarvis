// O-1 第二層防線（X-03，規劃 §4.3）：既有檔案保護政策。
// 白話：開卷（app 啟動）當下先拍一張「jarvis 專屬資料夾裡已經有哪些檔案」的快照。
// 之後每個「要動到某個現存檔案」的操作（呼叫端保證該檔此刻在磁碟上存在）都先問：這個檔
// 能不能證明是 jarvis 自己的？只有兩種算數：（1）這一場由橋自己寫出來的；（2）開卷時就在、
// 且「磁碟上的實際檔名」與現在的請求完全同名的 jarvis 結構登記檔。兩者皆非 → 一律拒刪、拒
// 覆寫（fail-closed，O-1：禁止寫入使用者既有檔案）。
//
// 為什麼比對「開卷實際檔名」而非只比對請求名（安全複審 MEDIUM-1/2、LOW-3）：Windows 檔案系統
// 不分大小寫、還有 8.3 短檔名別名，且使用者可能在開卷後才自己丟檔進來。若只用「請求名在不在
// 快照」判斷，會被三種寫法繞過——(a) 使用者的 readme.md 被 jarvis 正典的 README.md 蓋掉；
// (b) 用 LONGFI~1.MD 別名繞過對 LongFileName.md 的保護；(c) 開卷後才出現的同名檔被直接覆寫。
// 因此快照記「摺疊鍵 → 開卷當下的實際相對路徑」，且只有實際名與請求名逐字相符才認定是自家檔。
// 摺疊鍵用 toUpperCase（貼近 NTFS 的 $UpCase 升冪摺疊，較 toLowerCase 準）。

export class O1ProtectedError extends Error {
  readonly code = "O1_PROTECTED";

  constructor(rel: string) {
    super(
      `拒絕覆寫或刪除既有檔案（O-1）：${JSON.stringify(rel)} 在開卷時已存在、` +
        "且不在卷宗結構登記內——它可能是你自己的檔案，jarvis 不動它。",
    );
    this.name = "O1ProtectedError";
  }
}

export interface O1Policy {
  /**
   * 要覆寫、刪除或改名搬走一個「此刻在磁碟上存在」的 rel 之前呼叫（呼叫端保證存在；bridgeFs
   * 僅在 exists()==='file' 時呼叫）。無法證明是 jarvis 自家檔就丟 O1ProtectedError（fail-closed）。
   */
  assertMayReplace(rel: string): void;
  /** 橋成功寫出（或合法刪除）rel 之後登記，之後同場再動它就放行。 */
  noteWritten(rel: string): void;
}

export function createO1Policy(
  preexisting: Iterable<string>,
  isRegistered: (rel: string) => boolean,
): O1Policy {
  const foldKey = (rel: string): string => rel.toUpperCase();
  const snapshot = new Map<string, string>(); // 摺疊鍵 → 開卷當下的實際相對路徑
  for (const rel of preexisting) snapshot.set(foldKey(rel), rel);
  const sessionWrites = new Set<string>();
  return {
    assertMayReplace(rel: string): void {
      const key = foldKey(rel);
      if (sessionWrites.has(key)) return; // 本場自己合法動過（新寫或先刪再建）
      const snapshotName = snapshot.get(key);
      // 只有「開卷實際名與現在請求逐字相符」且「是 jarvis 結構登記檔」才算自家檔可覆寫；
      // 實際名大小寫/別名不符、或開卷時根本沒有（key 不在快照或屬中途出現）→ 一律拒絕。
      if (snapshotName === rel && isRegistered(rel)) return;
      throw new O1ProtectedError(rel);
    },
    noteWritten(rel: string): void {
      sessionWrites.add(foldKey(rel));
    },
  };
}
