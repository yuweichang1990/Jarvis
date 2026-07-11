// 「這份計畫會不會寫出某個檔案」的共享判準（審查 M1）。落盤層（app writer）與 README
// 渲染（renderReadme）必須用同一份判準，否則會出現 README 說「尚未建立」但檔案剛寫下去、
// 或反之的自相矛盾。判準以「渲染後是否有實質內容」為準，故 intentMd 用「去空白後非空」
// 判斷——只給空白字串等同沒給，intent.md 不寫、README 標「尚未建立」。
import type { DossierWritePlan } from "./types";

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/** intent.md 是否會被寫出（有敘事段、卡片、矛盾或限制條件其中之一才有內容）。 */
export function willWriteIntent(plan: DossierWritePlan): boolean {
  return (
    isNonEmptyString(plan.intentMd) ||
    plan.cards !== undefined ||
    plan.contradictions !== undefined ||
    (plan.constraints?.length ?? 0) > 0
  );
}

/** architecture.md 是否會被寫出（有敘事段、決策或質詰其中之一）。 */
export function willWriteArchitecture(plan: DossierWritePlan): boolean {
  return (
    isNonEmptyString(plan.architectureMd) ||
    (plan.decisions?.length ?? 0) > 0 ||
    (plan.openChallenges?.length ?? 0) > 0
  );
}
