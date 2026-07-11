// DisciplineChecker 的型別（03-interfaces §3.6 逐字鏡像）。

export interface DisciplineViolation {
  rule: "FR-1" | "FR-3" | "FR-4";
  /** 白話描述違規處。 */
  detail: string;
  /** true 表示可機械判定、必須攔下重寫（如模式宣告）。 */
  blocking: boolean;
}
