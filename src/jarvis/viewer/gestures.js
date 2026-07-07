/* gestures.js — 把一條筆畫判定成四種手勢之一（全幾何、無 LLM）。
 * 規則與 confidence 扣分制照 docs/viewer-geometry-design.md 的表格。
 *
 * 四種手勢：
 *   連線 connect：起點落在框 A、終點落在框 B、A≠B
 *   圈選 group  ：筆畫頭尾接近（封閉曲線）→ 中心落在圈內的框全收
 *   劃掉 delete ：筆畫自交（打叉）且大多壓在某框／某邊上
 *   寫字 label  ：由打字輸入觸發（見 app.js），非筆畫判定
 *
 * confidence：基準 1.0，按「證據弱化」扣分；低於 0.6 → 由伺服器端先問再動手。
 */
(function (global) {
  "use strict";

  const G = global.Geometry;
  const TOL = G.TOL;

  /* 端點落點分析：回 {node, grazing} —— node 為所在框，grazing 表示只擦到框緣。 */
  function endpointHit(pt, nodes) {
    const near = G.nearestNode(pt, nodes);
    if (!near.node || near.dist > TOL) return { node: null, grazing: false, near: near };
    // dist>0 但 ≤tol 代表落在容差帶（框外緣），非框內部
    return { node: near.node, grazing: near.dist > 0.5, near: near };
  }

  function classifyConnect(stroke, reg) {
    const start = stroke[0];
    const end = stroke[stroke.length - 1];
    const a = endpointHit(start, reg.nodes);
    const b = endpointHit(end, reg.nodes);
    if (!a.node || !b.node || a.node.id === b.node.id) return null;

    let conf = 1.0;
    if (a.grazing || b.grazing) conf -= 0.2; // 只擦到框緣
    // 歧義：起點或終點的最佳與次佳距離差 < 2×tol
    if (
      a.near.second - a.near.dist < 2 * TOL ||
      b.near.second - b.near.dist < 2 * TOL
    ) {
      conf -= 0.3;
    }
    return {
      kind: "connect",
      from: a.node.id,
      to: b.node.id,
      confidence: round(clamp(conf)),
    };
  }

  function classifyGroup(stroke, reg) {
    if (stroke.length < 4) return null;
    const head = stroke[0];
    const tail = stroke[stroke.length - 1];
    const len = G.polylineLength(stroke);
    if (!len) return null;
    const closure = Math.hypot(tail.x - head.x, tail.y - head.y) / len;
    if (closure >= 0.3) return null; // 頭尾差太遠，不算封閉曲線

    const members = [];
    reg.nodes.forEach(function (n) {
      const c = G.rectCenter(n.rect);
      if (G.pointInPolygon(c, stroke)) members.push(n.id);
    });
    if (!members.length) return null;

    let conf = 1.0;
    if (closure >= 0.15) conf -= 0.2; // 封閉度差（15%–30%）
    return {
      kind: "group",
      members: members,
      confidence: round(clamp(conf)),
    };
  }

  function classifyDelete(stroke, reg) {
    if (stroke.length < 4) return null;
    if (!G.hasSelfIntersection(stroke)) return null; // 沒打叉不算劃掉

    // ≥80% 的點落在某框內 → 刪該節點
    let bestNode = null,
      bestNodeRatio = 0;
    reg.nodes.forEach(function (n) {
      let inside = 0;
      stroke.forEach(function (p) {
        if (G.pointInRect(p, n.rect, TOL)) inside++;
      });
      const ratio = inside / stroke.length;
      if (ratio > bestNodeRatio) {
        bestNodeRatio = ratio;
        bestNode = n;
      }
    });
    if (bestNode && bestNodeRatio >= 0.8) {
      return { kind: "delete", target: bestNode.id, confidence: 1.0 };
    }

    // 否則 ≥80% 的點距某邊 ≤tol → 刪該邊
    let bestEdge = null,
      bestEdgeRatio = 0;
    reg.edges.forEach(function (e) {
      let near = 0;
      stroke.forEach(function (p) {
        if (G.distPointToPolyline(p, e.points) <= TOL) near++;
      });
      const ratio = near / stroke.length;
      if (ratio > bestEdgeRatio) {
        bestEdgeRatio = ratio;
        bestEdge = e;
      }
    });
    if (bestEdge && bestEdgeRatio >= 0.8 && bestEdge.from && bestEdge.to) {
      // 邊的 target 契約＝ "edge:<from>-><to>"（與改寫器 rewrite 對齊），不是 DOM id。
      return {
        kind: "delete",
        target: "edge:" + bestEdge.from + "->" + bestEdge.to,
        confidence: 0.8,
      };
    }
    return null;
  }

  /* 主判定：依序試 劃掉 → 圈選 → 連線；都不符回 null。 */
  function classifyStroke(stroke, reg) {
    return (
      classifyDelete(stroke, reg) ||
      classifyGroup(stroke, reg) ||
      classifyConnect(stroke, reg) ||
      null
    );
  }

  /* 帶原因的主判定：判不出手勢時，盡量說出「差在哪」，讓上層給出有用的提示。
   * 回 { gesture, reason }——gesture 為 null 時 reason 可能是：
   *   "group-empty"  ＝ 畫了封閉曲線（想圈選），但圈裡沒有任何框
   *   "self-connect" ＝ 起點與終點落在同一個框（本工具不支援自我連線）
   *   null           ＝ 看不出來（維持籠統提示）
   */
  function classifyStrokeDetailed(stroke, reg) {
    const g = classifyStroke(stroke, reg);
    if (g) return { gesture: g, reason: null };
    return { gesture: null, reason: failureReason(stroke, reg) };
  }

  function failureReason(stroke, reg) {
    if (stroke.length >= 4) {
      const head = stroke[0];
      const tail = stroke[stroke.length - 1];
      const len = G.polylineLength(stroke);
      if (len) {
        const closure = Math.hypot(tail.x - head.x, tail.y - head.y) / len;
        // 是封閉曲線（圈選的形狀）卻沒判成 group ＝ 圈裡沒有框
        if (closure < 0.3) return "group-empty";
      }
    }
    const a = endpointHit(stroke[0], reg.nodes);
    const b = endpointHit(stroke[stroke.length - 1], reg.nodes);
    if (a.node && b.node && a.node.id === b.node.id) return "self-connect";
    return null;
  }

  /* 寫字：文字錨點就近對到框或邊，產出 label 手勢。 */
  function classifyLabel(anchor, text, reg) {
    const nn = G.nearestNode(anchor, reg.nodes);
    if (nn.node && nn.dist <= TOL) {
      let conf = 1.0;
      if (nn.second - nn.dist < 2 * TOL) conf -= 0.3;
      return {
        kind: "label",
        target: nn.node.id,
        text: text,
        confidence: round(clamp(conf)),
      };
    }
    const ne = G.nearestEdge(anchor, reg.edges);
    if (ne.edge && ne.dist <= TOL && ne.edge.from && ne.edge.to) {
      // 邊標籤同樣用 "edge:<from>-><to>" 契約對象，讓改寫器找得到那條邊。
      return {
        kind: "label",
        target: "edge:" + ne.edge.from + "->" + ne.edge.to,
        text: text,
        confidence: 0.8,
      };
    }
    return null;
  }

  function clamp(x) {
    return Math.max(0, Math.min(1, x));
  }
  function round(x) {
    return Math.round(x * 100) / 100;
  }

  global.Gestures = {
    classifyStroke: classifyStroke,
    classifyStrokeDetailed: classifyStrokeDetailed,
    classifyLabel: classifyLabel,
  };
})(window);
