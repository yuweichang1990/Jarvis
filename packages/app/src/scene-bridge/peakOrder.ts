// 峰值儀式的批次排序（F2a，研究構想 06-3）。
//
// 白話：第一張圖分批長出來時，把「貫穿全圖的主軸線」留到最後才畫——各語意群組
// 先依序落下，最後那條把整張圖串起來的主幹（例如 flowchart 的主流程邊、bridge 圖
// 的 G→I→S→C 主鏈）壓軸登場，在情緒最高點完成視覺閉合（格式塔的連續原則）。
//
// 主軸辨識規則（決定性，測試把關）：把每個「箭頭單位」視為一條有向邊（起點＝
// startBinding.elementId、終點＝endBinding.elementId），找出「首尾相接能連成的最長
// 箭頭鏈」——上一條的終點就是下一條的起點，一條路徑內每條邊只用一次（有環不無窮
// 迴圈）。同長時取「第一條邊在原順序中最早出現」的那條鏈。鏈長必須 ≥ 2 才算主軸：
// 只有一條箭頭談不上「貫穿全圖」，維持原順序。捨棄過的替代規則見決策紀錄
// （docs/decisions/2026-07-15-birth-ritual-reveal.md）。
//
// 純函式：回傳新外層陣列，批（單位）本身同參照、零複製——最終場景的元素順序由
// cumulativeScene 按 added 原序決定，批次排序只改「亮相順序」，不動 z-order。
import type { ExcalidrawElementLike } from "./types";

type Unit = readonly ExcalidrawElementLike[];

/** 一條可串鏈的有向邊：來自批次裡的箭頭單位（兩端綁定都在才算）。 */
interface EdgeRef {
  batchIndex: number;
  from: string;
  to: string;
}

/** 箭頭單位數量的安全上限：超過就放棄找主鏈（避免病態稠密圖的搜尋成本）。 */
const MAX_EDGES_FOR_CHAIN_SEARCH = 24;

function collectEdges(batches: readonly Unit[]): EdgeRef[] {
  const edges: EdgeRef[] = [];
  batches.forEach((unit, batchIndex) => {
    const root = unit[0];
    if (root === undefined || root.type !== "arrow") return;
    const from = root.startBinding?.elementId;
    const to = root.endBinding?.elementId;
    if (from === undefined || from === null || to === undefined || to === null) return;
    edges.push({ batchIndex, from, to });
  });
  return edges;
}

/** 從第 start 條邊出發，沿「終點＝下一條起點」DFS 找最長鏈（邊在一條路徑內只用一次）。 */
function longestChainFrom(start: number, edges: readonly EdgeRef[], byFrom: Map<string, number[]>): number[] {
  let best: number[] = [start];
  const walk = (path: number[], used: Set<number>): void => {
    if (path.length > best.length) best = [...path];
    const tail = edges[path[path.length - 1]];
    for (const next of byFrom.get(tail.to) ?? []) {
      if (used.has(next)) continue;
      used.add(next);
      path.push(next);
      walk(path, used);
      path.pop();
      used.delete(next);
    }
  };
  walk([start], new Set([start]));
  return best;
}

/** 全域最長鏈（以邊的原順序迭代，嚴格更長才換手 → 同長取最早，決定性）。 */
function findMainChain(edges: readonly EdgeRef[]): number[] {
  const byFrom = new Map<string, number[]>();
  edges.forEach((edge, index) => {
    const list = byFrom.get(edge.from) ?? [];
    list.push(index);
    byFrom.set(edge.from, list);
  });
  let best: number[] = [];
  for (let i = 0; i < edges.length; i += 1) {
    const chain = longestChainFrom(i, edges, byFrom);
    if (chain.length > best.length) best = chain;
  }
  return best;
}

/**
 * 把分批計畫的批次重排成「主軸線壓軸」：非主鏈單位保持原相對順序在前，
 * 主鏈箭頭按鏈的行進方向（起點→終點）排最後。找不到 ≥ 2 條的主鏈就原樣回傳
 * （仍是新陣列）。純函式：不就地修改輸入。
 */
export function orderBatchesForPeak(batches: readonly Unit[]): ExcalidrawElementLike[][] {
  const asArrays = batches.map((unit) => unit as ExcalidrawElementLike[]);
  const edges = collectEdges(batches);
  if (edges.length < 2 || edges.length > MAX_EDGES_FOR_CHAIN_SEARCH) return asArrays;
  const chain = findMainChain(edges);
  if (chain.length < 2) return asArrays;
  const chainBatchIndexes = chain.map((edgeIndex) => edges[edgeIndex].batchIndex);
  const inChain = new Set(chainBatchIndexes);
  const rest = asArrays.filter((_unit, index) => !inChain.has(index));
  const finale = chainBatchIndexes.map((index) => asArrays[index]);
  return [...rest, ...finale];
}
