// revealInFolder 的目標解析（X-03；接縫對齊 X-04）：UI 傳「卷宗根相對路徑」
// （例如 "dossiers/demo"），空字串或未給＝開 jarvis 卷宗根本身。一樣過 O-1 防逃逸。
import { normalizeRelPath } from "./pathGuard";

export function resolveRevealTarget(rootAbs: string, rel: string | undefined | null): string {
  if (rel === undefined || rel === null || rel.trim() === "") return rootAbs;
  return `${rootAbs}/${normalizeRelPath(rel)}`;
}
