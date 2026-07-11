// readScene 純核心（T-17）：把 Excalidraw 元素陣列壓成去座標、留結構與文字的
// SceneDigest（正典：04-data §3.4）。三條配套規則缺一不可：文字必過清洗（不變式 9）、
// 過大就退化（門檻暫定 300，T-30 實測後定案）、決定性（同場景必同摘要，依 id 排序）。
// 清洗涵蓋面（審查 C1／M1 補強）：節點文字、frame 名稱（group.label 與 frame 節點
// 的 text 同源）、semanticKey（手改場景檔可夾帶文字）、連線標籤——四路都過 sanitizeFn，
// 任何一路命中注入樣式都會讓 digestHasInjectionSuspect 成立（截圖通道護欄不漏接）。
// 產出在回傳前過 scene-digest schema 驗證（fail-closed：形狀不合是本層的 bug，直接炸）。
import { validate } from "jarvis-core/src/validate";
import type {
  ExcalidrawElementLike,
  SanitizeFn,
  SceneDigest,
  SceneDigestEdge,
  SceneDigestGroup,
  SceneDigestNode,
} from "./types";
import { canonicalAiMetaOf } from "./aiMeta";

/** 元素數退化門檻（暫定 300；04-data §3.4 規則 2，實測後定案並回寫）。 */
export const DIGEST_ELEMENT_THRESHOLD = 300;

const CONNECTOR_TYPES = new Set(["arrow", "line"]);

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function compareEdges(a: SceneDigestEdge, b: SceneDigestEdge): number {
  const ka = `${a.from} ${a.to} ${a.label ?? ""}`;
  const kb = `${b.from} ${b.to} ${b.label ?? ""}`;
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

function mergeFlags(existing: string[] | undefined, incoming: string[]): string[] | undefined {
  if (incoming.length === 0) return existing;
  return Array.from(new Set([...(existing ?? []), ...incoming])).sort();
}

export interface ReadSceneOptions {
  /** 清洗通道（必填注入：收口點在 facade，統一走 core 的 sanitize）。 */
  sanitizeFn: SanitizeFn;
  threshold?: number;
}

/** digest 內任一節點帶 injection_suspect 旗標，本輪即禁用截圖通道（不變式 9）。 */
export function digestHasInjectionSuspect(digest: SceneDigest): boolean {
  return digest.nodes.some((n) => n.flags?.includes("injection_suspect") ?? false);
}

export function readSceneFromElements(
  elements: readonly ExcalidrawElementLike[],
  opts: ReadSceneOptions,
): SceneDigest {
  const threshold = opts.threshold ?? DIGEST_ELEMENT_THRESHOLD;
  const visible = elements.filter((el) => !el.isDeleted);

  // 綁定文字子元素併入容器：containerId → 文字。
  const boundTextByContainer = new Map<string, string>();
  for (const el of visible) {
    if (el.type === "text" && el.containerId) {
      boundTextByContainer.set(el.containerId, el.text ?? "");
    }
  }

  const isBoundText = (el: ExcalidrawElementLike): boolean =>
    el.type === "text" && Boolean(el.containerId);

  // 節點先建成 id → node 的表，之後連線標籤的旗標要錨定回來源節點。
  const nodeById = new Map<string, SceneDigestNode>();
  for (const el of visible) {
    if (CONNECTOR_TYPES.has(el.type) || isBoundText(el)) continue;
    const node: SceneDigestNode = { id: el.id, shape: el.type };
    // 語意鍵只屬正典 AI 元素（H1：複製品不 surface 身分）；鍵本身也過清洗（M1）。
    const meta = canonicalAiMetaOf(el);
    if (meta !== undefined) {
      const cleanedKey = opts.sanitizeFn(meta.semanticKey);
      if (cleanedKey.text.length > 0) node.semanticKey = cleanedKey.text;
      node.flags = mergeFlags(node.flags, cleanedKey.flags);
    }
    // frame 的 name 也是不可信文字（C1）：清洗後同時作為節點文字與群組 label。
    const rawText =
      el.type === "text"
        ? (el.text ?? "")
        : el.type === "frame" && typeof el.name === "string" && el.name.length > 0
          ? el.name
          : boundTextByContainer.get(el.id);
    if (rawText !== undefined) {
      const cleaned = opts.sanitizeFn(rawText);
      node.text = cleaned.text;
      node.flags = mergeFlags(node.flags, cleaned.flags);
    }
    nodeById.set(el.id, node);
  }

  let edges: SceneDigestEdge[] = [];
  for (const el of visible) {
    if (!CONNECTOR_TYPES.has(el.type) || !el.startBinding || !el.endBinding) continue;
    const edge: SceneDigestEdge = {
      from: el.startBinding.elementId,
      to: el.endBinding.elementId,
    };
    const label = boundTextByContainer.get(el.id);
    if (label !== undefined) {
      const cleaned = opts.sanitizeFn(label);
      edge.label = cleaned.text;
      // schema 的 edge 沒有 flags 欄位；連線標籤命中的旗標錨定到來源節點，
      // 讓截圖護欄（digestHasInjectionSuspect 掃 nodes）不因此漏接。
      const fromNode = nodeById.get(edge.from);
      if (fromNode !== undefined) fromNode.flags = mergeFlags(fromNode.flags, cleaned.flags);
    }
    edges.push(edge);
  }
  edges.sort(compareEdges);

  // 群組：groupIds 聚類與 frame 歸屬都算群組；frame 用（清洗後的）name 當 label。
  const groupMembers = new Map<string, string[]>();
  for (const el of visible) {
    for (const gid of el.groupIds ?? []) {
      const members = groupMembers.get(gid) ?? [];
      members.push(el.id);
      groupMembers.set(gid, members);
    }
  }
  const groups: SceneDigestGroup[] = [];
  for (const [gid, memberIds] of groupMembers) {
    groups.push({ id: gid, memberIds: [...memberIds].sort() });
  }
  for (const frame of visible.filter((el) => el.type === "frame")) {
    const memberIds = visible
      .filter((el) => el.frameId === frame.id)
      .map((el) => el.id)
      .sort();
    const group: SceneDigestGroup = { id: frame.id, memberIds };
    const frameLabel = nodeById.get(frame.id)?.text;
    if (frameLabel !== undefined && frameLabel.length > 0) group.label = frameLabel;
    groups.push(group);
  }
  groups.sort(byId);

  let nodes = Array.from(nodeById.values()).sort(byId);

  const truncated = visible.length > threshold;
  if (truncated) {
    // 退化為層級摘要：只留 frame、帶文字節點與帶旗標節點（旗標是截圖護欄的依據，
    // 退化也不能丟），連線清空（04-data §3.4 規則 2）。
    nodes = nodes.filter(
      (n) => n.shape === "frame" || n.text !== undefined || (n.flags?.length ?? 0) > 0,
    );
    edges = [];
  }

  const digest: SceneDigest = {
    nodes,
    edges,
    groups,
    meta: { elementCount: visible.length, truncated },
  };
  // 邊界驗證（fail-closed）：本層產物必須通過共用 schema，驗過的深拷貝就是對外回傳值。
  return validate<SceneDigest>(digest, "scene-digest");
}
