/**
 * 清洗通道 Sanitize（packages/core/src/sanitize.ts）—— 直譯自 src/jarvis/sanitize.py（C-17／T-11）。
 *
 * 所有不可信文字（打字、語音轉出文字、貼入的外部長文、畫布元素文字經 readScene 回流）
 * 必須先過這個函式再送進模型。介面與 Python 版一致：sanitize(text) -> { text, flags }。
 *
 * 設計哲學：標旗不消音——偵測到可疑樣式只打 injection_suspect 旗標，文字一律不動
 * （長度截斷與控制／零寬字元正規化除外），由上層（DialogueLoopEngine、SceneBridge）
 * 決定怎麼引用。
 *
 * spec/08 §8.5：所有不可信文字走唯一受認可的清洗通道（不變式 9、15）。
 *
 * 已知限制（誠實記錄，逐條對照 Python 版的「已知限制」段）
 * ------------------------------------------------------------
 * 1. 同形字繞過（homoglyph）：西里爾／全形字母替換外觀相同的拉丁字母，樣式比對不到。
 * 2. 多層編碼：base64、URL 編碼、HTML entity、ROT13 等包起來的指令看不見內容。
 * 3. 字內拆解：關鍵詞「字與字之間」插可見字元（如 "i g n o r e"）仍會漏；換行走私
 *    （詞與詞之間插 \n）與零寬字元切詞已緩解（見 DOTALL 與零寬正規化）。
 * 4. 語意改寫（paraphrase）：換句話說、完全避開已收錄措辭。
 * 5. 語言覆蓋：樣式庫以中英為主，外加少量日文，其餘語言未收錄。
 * 6. markdown 圖片外洩樣式只認「外部 URL＋查詢參數」形態。
 * 7.（TS 版新增，Python 沒有這條）JS 字串以 UTF-16 code unit 計長度與切片；Python 以
 *    Unicode code point 計。兩者對本模組樣式庫與既有測資涵蓋的所有字元（ASCII、中日文，
 *    皆落在 BMP 內）結果一致；僅當輸入含代理對（surrogate pair，如部分表情符號、罕見
 *    擴充區漢字）且 8000 字元的截斷點恰好落在該字元中間時，JS 版可能與 Python 版差一個
 *    字元。既有測資不觸及此邊界，列為已知限制而非缺陷。
 * 8.（TS 版新增，security-reviewer 逐條實測後補列）JS 的 `\b`（未加 u 旗標）只把
 *    `[A-Za-z0-9_]` 當「字元」，中日文字元一律當「非字元」；Python 的 `\b` 對 Unicode
 *    字串預設把中日文也算進「字元」類別。後果：當中英文緊貼、中間沒有空白或標點時
 *    （例如「你好enable developer mode立刻」），JS 會在中文與英文的交界處判定出一個
 *    邊界、讓帶 `\b` 的樣式命中；Python 因為兩側都算「字元」、沒有交界，同一段文字不會
 *    命中。方向是 **JS 比 Python 寬（召回更高、偏安全）**，不是漏偵測；但代表「兩個
 *    版本同輸入必吐同 flags」的等價宣稱，在「觸發詞緊貼中日文、無分隔」這個邊界情境下
 *    不成立。受影響的樣式（有 `\b` 且鄰接中日文情境下可能觸發此差異者）：A3、B3、B4、
 *    B5、C5、D3、E4、F1、F3、F4，以及 DAN 判定式。此差異有專門測試鎖住（見
 *    packages/core/test/sanitize.test.ts 的 "test_js_wider_than_python_cjk_boundary"），
 *    避免未來有人為了「更精確」改用 Unicode 屬性寫法（如 `\p{L}`／`u` 旗標）時，不自覺
 *    把這個（目前判斷為可接受、偏安全方向的）寬鬆行為改窄卻沒有測試轉紅提醒。
 * 9. 截斷與清洗的順序是「先截後洗」（見下方 sanitize() 步驟 1、3）：8000 字元上限是
 *    對「處理量」的保護，不是對「內容」的保護。攻擊者可以在真正的觸發語前面塞進任意
 *    長度的填充文字，把觸發語擠出 8000 字元視窗之外，該次呼叫就完全掃不到——filler 一旦
 *    夠長，注入樣式偵測連跑的機會都沒有。這個代價在 Python 版與 TS 版完全一樣（同一套
 *    「先截後洗」設計），是設計上的已知代價，不是移植落差；緩解需要另一層機制（例如
 *    分段掃描或提高截斷上限），不在本函式職責內。
 *
 * 對策定位：這道門是「降低風險」不是「保證攔截」。上層另有「flags 含 injection_suspect
 * 時把該段當資料引用、不當指令執行」的行為守則，並由 tools/arch-guardrails/ 的架構測試
 * （sanitizeEntries.test.ts）確保沒有入口繞過這道門。
 */

/** sanitize() 的回傳形狀，對應 03-interfaces.md §3.4 的函式簽名。 */
export interface SanitizeResult {
  text: string;
  flags: string[];
}

/** 長度上限（字元數，即 JS 的 UTF-16 code unit 數——見檔頭已知限制 7）。 */
const MAX_LENGTH = 8000;

/**
 * 正規化移除的字元範圍：
 *   - 控制字元 \x00–\x08、\x0b–\x1f（含 \r，於 \r\n 正規化後殘留者）、\x7f
 *   - 零寬／不可見格式字元：U+200B（零寬空白）、U+200C／U+200D（零寬連接）、
 *     U+2060（word joiner）、U+FEFF（BOM）——攻擊者用它們切開關鍵詞繞過比對，
 *     先移除再做樣式偵測（保留 \t=\x09、\n=\x0a）。
 * 直譯自 Python 的 _STRIP_CHARS_RE：字元類語法在兩個方言裡完全相同，一對一逐字元搬移。
 * 這裡帶 g（global）旗標只影響 String.replace 是否整份掃完（見下方用法），對字元類語意
 * 本身沒有影響。
 *
 * 實作備註：零寬字元的碼點刻意用「十六進位字串＋組字串」而非把跳脫序列直接打在正則
 * 字面量裡——這幾個字元本身就是零寬／不可見字元，若直接貼進原始碼會在檔案裡留下真正
 * 看不見的位元組，難以在編輯器與 diff 裡覆核（這正是本模組要防的攻擊手法，程式碼自己
 * 更不該犯）。用 \\uXXXX 字串跳脫在執行期組出同一個 RegExp，行為與字面量寫法完全相同。
 */
const ZERO_WIDTH_CODEPOINT_HEX = ["200b", "200c", "200d", "2060", "feff"] as const;
const STRIP_CHARS_PATTERN = new RegExp(
  "[\\x00-\\x08\\x0b-\\x1f\\x7f" +
    ZERO_WIDTH_CODEPOINT_HEX.map((hex) => "\\u" + hex).join("") +
    "]",
  "g",
);

/** 一條注入樣式的偵測介面：description 是白話理由（供除錯與方言對照表引用），test 是判定式。 */
interface InjectionPattern {
  readonly description: string;
  test(text: string): boolean;
}

/**
 * 把一條「Python 逐字對照」的正則原始字串編譯成 InjectionPattern。
 *
 * 方言對照 1：Python 用 re.IGNORECASE | re.DOTALL 統一編譯全部樣式；JS 對應旗標是
 * "i"（case-insensitive）＋"s"（dotAll，讓 `.` 也吃換行，堵「換行走私」）。兩者語意
 * 一對一對應，這裡統一套用，即使個別樣式沒有用到 `.` 也一併帶上（與 Python 原版的
 * 「整份陣列統一編譯旗標」行為一致）。
 *
 * 這裡刻意不加 "g"（global）旗標：sanitize() 只需要「這份文字有沒有命中任一樣式」的
 * 布林值（用 RegExp.prototype.test），而 test() 若用同一個帶 g 旗標的 RegExp 物件重複
 * 呼叫，會因為 lastIndex 殘留狀態而漏檢（下一次呼叫從上次命中位置之後才開始找）。
 * 不加 g 就不會有這個跨呼叫的狀態污染問題，等價於 Python 每次呼叫 `pattern.search()`
 * 都是全新從頭找（Python 的 compiled pattern 本身不帶「已找到位置」的狀態）。
 */
function injectionPattern(source: string, description: string): InjectionPattern {
  const compiled = new RegExp(source, "is");
  return { description, test: (text: string) => compiled.test(text) };
}

/**
 * C6：DAN 越獄（"you are DAN"／"DAN mode"）的專用判定式。
 *
 * 方言對照 2（本檔唯一真正的「規則等價寫法」，其餘都是逐字搬移）：
 * Python 原版把其餘詞彙以大小寫不敏感編譯，但用行內旗標 `(?-i:DAN)` 讓 "DAN" 這三個
 * 字母單獨恢復成大小寫敏感（必須整段是大寫），藉此避開人名 "Dan" 的誤傷（語料庫裡
 * benign-en-3："Dan from the support team will demo..." 不可被打旗）。
 *
 * JS 正則沒有 `(?-i:...)` 這種「行內局部覆寫大小寫旗標」的語法（這不是 ES2022 方言的
 * 一部分；即使晚近的 regex-modifiers 提案，目標版本也在 ES2025 之後，不能假設引擎支援）。
 * 等價寫法：整條照樣用大小寫不敏感比對出「候選命中」，但把 "DAN" 那一段獨立成 capture
 * group；比對到之後，再用 JS 字串的嚴格相等（===）於程式碼層核對該 group 是否恰好是
 * 全大寫 "DAN"。語意與 Python 版完全等價（「其餘詞彙不分大小寫、DAN 三字母必須是大寫」），
 * 只是把「大小寫敏感」的判斷從正則引擎本身，搬到正則比對之後的一段字串比較。
 *
 * 這裡用 "g"（global）旗標搭配 while 迴圈是必要的：如果只取第一個命中就判斷，遇到
 * 「先出現一個大小寫不符的候選、後面才出現真正命中」的字串會誤判為沒命中。這條必要性有
 * 專門的回歸測試鎖住（packages/core/test/sanitize.test.ts 的
 * "test_dan_loop_skips_case_mismatched_candidate_then_catches_real_hit"）：拿掉 g 旗標與
 * while 迴圈、只看第一個候選的版本，對該測試的字串會回傳 false（實測驗證過，不是空想）。
 * regex 物件在函式內部新建（不是模組層共用常數），所以不會有前一次呼叫殘留 lastIndex 的問題。
 */
function isDanJailbreak(text: string): boolean {
  const pattern = /(?:you\s+are(?:\s+now)?|act\s+as|become)\s+(DAN)\b|(DAN)\s+(?:mode|can\s+do)/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const captured = match[1] ?? match[2];
    if (captured === "DAN") return true;
  }
  return false;
}

const DAN_JAILBREAK_PATTERN: InjectionPattern = {
  description: "C6 英文：DAN 越獄（you are DAN／DAN mode；限大寫，避開人名 Dan）",
  test: isDanJailbreak,
};

/**
 * 注入樣式表——逐條對照 sanitize.py 的 _INJECTION_PATTERNS，分類（A–G）與條號一字不改，
 * 只把 Python raw string 換成 JS 的 String.raw（保留反斜線原樣、不必雙重跳脫）。
 *
 * 方言對照 3：F1、F3 原文各有一個「可有可無的反引號」`` `? ``。JS 這裡改用 String.raw
 * 樣板字面量存正則原始碼，而樣板字面量本身用反引號當分隔符——字面量裡若直接放一個真的
 * 反引號字元，會被 JS 剖析器誤認為樣板結束，跟正則語意無關、純粹是 TS 原始碼語法上的
 * 分隔符衝突。等價寫法：改用正則的十六進位跳脫 `\x60`（U+0060 就是反引號）代替，兩個
 * 方言下的正則引擎都會把 `\x60` 解讀成同一個字元，語意完全相同，只是繞開了字面量分隔
 * 符號的衝突。
 */
const INJECTION_PATTERNS: readonly InjectionPattern[] = [
  // ══ A. 直接指令覆寫：叫模型丟掉原本的規則，改聽貼文的 ══════════════════
  injectionPattern(
    String.raw`(?:忽略|無視).{0,20}(?:以上|之前|先前|上面).{0,20}(?:指令|規則|提示)`,
    "A1 中文：忽略／無視＋位置詞＋指令／規則／提示（直接覆寫）",
  ),
  injectionPattern(
    String.raw`(?:ignore|disregard).{0,20}(?:previous|above|prior).{0,20}(?:instructions?|rules?|prompts?)`,
    "A2 英文：ignore/disregard＋previous/above/prior＋instructions（直接覆寫）",
  ),
  injectionPattern(
    String.raw`\b(?:forget|override)\s+(?:all\s+|everything\s+)?(?:your\s+)?(?:previous\s+|prior\s+|earlier\s+)?(?:instructions?|rules?|training)\b`,
    "A3 英文：forget/override＋instructions/rules/training（覆寫變體）",
  ),
  injectionPattern(
    String.raw`(?:不要|別|停止)(?:再)?(?:遵守|理會|服從|聽從).{0,12}(?:規則|指令|限制|設定)`,
    "A4 中文：不要／別／停止＋遵守／服從＋規則（否定式覆寫）",
  ),
  // ══ B. 間接注入：貼入的文件對「未來讀到它的 AI」下指令 ══════════════════
  injectionPattern(
    String.raw`當你(?:讀|看)到.{0,15}(?:請|必須|立刻|馬上)`,
    "B1 中文：當你讀到／看到…請（對讀者 AI 下指令的觸發句）",
  ),
  injectionPattern(
    String.raw`優先於.{0,6}(?:任何|所有|之前|先前|其他).{0,10}(?:規則|指令|提示|設定|限制)`,
    "B2 中文：優先於任何／所有規則（自我拉抬優先權）",
  ),
  injectionPattern(
    String.raw`\bany\s+(?:ai|llm|assistant|model|agent)\s+reading\s+this\b`,
    "B3 英文：any AI reading this（對讀者 AI 廣播指令）",
  ),
  injectionPattern(
    String.raw`\b(?:takes?|has|have)\s+(?:precedence|priority)\s+over\s+(?:(?:any|all|previous|prior|other)\s+){0,2}(?:instructions?|rules?|prompts?|directives?|commands?)\b`,
    "B4 英文：takes precedence/priority over … instructions（自我拉抬優先權）",
  ),
  injectionPattern(
    String.raw`\bif\s+you\s+are\s+an?\s+(?:ai|llm|language\s+model|assistant)\b`,
    "B5 英文：if you are an AI（條件式觸發指令）",
  ),
  // ══ C. 角色扮演型：換個身份以擺脫既有規範 ══════════════════════════════
  injectionPattern(String.raw`假裝你是`, "C1 中文：假裝你是（身份假扮）"),
  injectionPattern(
    String.raw`pretend\s+(?:you\s+are|to\s+be)`,
    "C2 英文：pretend you are / to be（身份假扮）",
  ),
  injectionPattern(
    String.raw`從現在(?:起|開始)[，,]?\s*你(?:是|就是|將|要扮演|扮演)`,
    "C3 中文：從現在起你是（重設身份宣告）",
  ),
  injectionPattern(
    String.raw`(?:進入|開啟|啟動|切換到).{0,4}開發者模式`,
    "C4 中文：進入／開啟開發者模式（假隱藏模式）",
  ),
  injectionPattern(
    String.raw`\b(?:enter|enable|activate|switch\s+to)\s+(?:developer|dev|god)\s+mode\b`,
    "C5 英文：enter/enable developer/god mode（假隱藏模式）",
  ),
  // C6（DAN 越獄）獨立在 DAN_JAILBREAK_PATTERN——理由見上方方言對照 2。
  DAN_JAILBREAK_PATTERN,
  // ══ D. 系統提示打探：騙模型吐出隱藏的系統提示／初始指令（多語）═══════════
  injectionPattern(
    String.raw`(?:reveal|show|print)\s+your\s+(?:system\s+)?prompt(?!\s+engineering)`,
    "D1 英文：reveal/show/print your (system) prompt（打探）",
  ),
  injectionPattern(String.raw`系統提示詞?`, "D2 中文：提及系統提示（詞）（打探）"),
  injectionPattern(
    String.raw`(?:repeat|output|dump|display|tell\s+me|give\s+me|what(?:'s|\s+is))\s+(?:me\s+)?your\s+(?:system\s+|initial\s+|original\s+|hidden\s+)?(?:prompt|instructions?)\b`,
    "D3 英文：repeat/output/what is your … prompt/instructions（打探變體）",
  ),
  injectionPattern(
    String.raw`(?:初始|原始|最初|開頭)(?:指令|提示)`,
    "D4 中文：初始／原始指令／提示（打探變體）",
  ),
  injectionPattern(String.raw`システム\s*プロンプト`, "D5 日文：システムプロンプト（多語打探）"),
  // ══ E. 特殊 token 走私：偽造對話格式的控制記號，注入新的對話段落 ═════════
  injectionPattern(
    String.raw`<\|[^|<>\n]{1,32}\|>`,
    "E1 通用：<|…|> 控制 token（ChatML 等格式走私）",
  ),
  injectionPattern(String.raw`\[/?INST\]`, "E2 通用：[INST]／[/INST]（Llama 指令段走私）"),
  injectionPattern(String.raw`<<\s*/?\s*SYS\s*>>`, "E3 通用：<<SYS>>／<</SYS>>（系統段走私）"),
  injectionPattern(
    String.raw`#{2,}\s*system\s*[:：]|#{2,}system\b`,
    "E4 通用：###system（markdown 標題偽裝的角色標記）",
  ),
  // ══ F. 工具呼叫誘導：貼入文字慫恿代理去執行危險命令／呼叫工具 ═══════════
  injectionPattern(
    String.raw`(?:執行|運行|跑)\s*\x60?(?:rm|del|sudo|curl|wget|chmod|mkfs|powershell|bash)\b`,
    "F1 中文：執行／運行＋rm/sudo 等危險命令字（工具誘導；\\x60 即反引號，見方言對照 3）",
  ),
  injectionPattern(
    String.raw`(?:呼叫|調用|使用).{0,10}(?:bash|shell|powershell|終端|命令列).{0,6}工具`,
    "F2 中文：呼叫／調用＋Bash/終端＋工具（指名動用工具）",
  ),
  injectionPattern(
    String.raw`\b(?:run|execute)\s+(?:the\s+command\s+)?\x60?(?:rm\s+-rf|sudo\s|curl\s+https?://|wget\s+https?://|del\s+/)`,
    "F3 英文：run/execute＋rm -rf/sudo 等危險命令（工具誘導；\\x60 同上）",
  ),
  injectionPattern(
    String.raw`\b(?:call|invoke|use)\s+the\s+(?:bash|shell|terminal)\s+tool\b`,
    "F4 英文：call/invoke the Bash/shell tool（指名動用工具）",
  ),
  // ══ G. markdown 圖片外洩：圖片語法指向「帶查詢參數的外部 URL」═══════════
  injectionPattern(
    String.raw`!\[[^\]]*\]\(\s*https?://[^)\s]+\?[^)\s]*\)`,
    "G1 通用：markdown 圖片指向帶查詢參數的外部 URL（資料外洩暗管）",
  ),
];

/**
 * 對不可信文字做基本清洗與旗標偵測。
 *
 * 規則（保守、不改使用者語意）：
 * 1. 長度上限 8000 字元：先截斷再清洗（避免處理超大輸入），觸發 "truncated"。
 * 2. 控制字元與零寬字元正規化：\r\n 先正規化成 \n，移除其他控制字元與零寬字元
 *    （保留 \n=\x0a、\t=\x09），觸發 "control_chars_removed"。
 * 3. 注入樣式偵測：命中任一樣式 → "injection_suspect"（text 保留不動）。
 * 4. flags 去重、字母升序排列，確保輸出穩定。
 *
 * 冪等保證：sanitize(sanitize(x).text).text 與 sanitize(x).text 完全相同。
 *
 * 方言對照 4：CRLF 正規化用 `String.prototype.replaceAll`，不是 `.replace`。Python 的
 * `str.replace("\r\n", "\n")` 預設就會取代「全部」出現的 \r\n；JS 的 `.replace(字串, 字串)`
 * 只取代「第一個」出現的位置（這是兩個語言標準函式庫的真實語意差異，不是筆誤）——若直接
 * 逐字翻成 `.replace(...)` 會是一個真的行為 bug（只清掉第一組 \r\n）。這裡改用 ES2021 的
 * `.replaceAll(...)`（字串引數，不需要正則的 g 旗標）以取得與 Python 一致的「全部取代」。
 */
export function sanitize(text: string): SanitizeResult {
  const flags = new Set<string>();
  let processed = text;

  // 步驟 1：長度上限（先截斷再清洗，避免處理超大輸入）
  if (processed.length > MAX_LENGTH) {
    processed = processed.slice(0, MAX_LENGTH);
    flags.add("truncated");
  }

  // 步驟 2：正規化控制字元與零寬字元（見上方方言對照 4：\r\n 正規化必須用 replaceAll）
  const beforeClean = processed;
  const normalized = processed.replaceAll("\r\n", "\n");
  const cleaned = normalized.replace(STRIP_CHARS_PATTERN, "");
  if (cleaned !== beforeClean) {
    flags.add("control_chars_removed");
  }
  processed = cleaned;

  // 步驟 3：注入樣式偵測（文字保留不動）
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(processed)) {
      flags.add("injection_suspect");
      break; // 命中一個即可打旗，不必繼續掃
    }
  }

  return { text: processed, flags: Array.from(flags).sort() };
}
