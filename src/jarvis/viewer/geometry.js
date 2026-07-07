/* geometry.js — 座標登記簿與幾何工具（對應 docs/viewer-geometry-design.md「兩層結構」）。
 *
 * 白話：mermaid 把圖畫成 SVG 之後，這支程式立刻掃一遍 DOM，把每個「框」（節點）
 * 和每條「線」（邊）的位置記下來，換算成覆蓋層畫布的座標。之後使用者在畫布上
 * 亂畫，我們就能用「純幾何」算出他碰到了哪個框、哪條線——完全不靠 AI。
 *
 * 所有座標統一用「畫布本地座標」（相對於 #ink 左上角的 CSS 像素）。
 * 換算方式：元素的 getBoundingClientRect() 已把 SVG 內所有 transform 都算進去
 * （等價於 getBBox + getScreenCTM），再減去畫布的視窗位移即為本地座標。
 */
(function (global) {
  "use strict";

  const TOL = 8; // 容差（像素）：碰框判定的寬容帶

  /* 把某元素的外框（螢幕座標）換成相對 originRect 的本地矩形。 */
  function toLocalRect(el, originRect) {
    const r = el.getBoundingClientRect();
    return {
      x: r.left - originRect.left,
      y: r.top - originRect.top,
      w: r.width,
      h: r.height,
    };
  }

  /* 從 mermaid 的 DOM id 還原邏輯節點名。
   * mermaid v11 實際渲染出的 g.node id 形如 "<diagramId>-flowchart-<name>-<n>"
   * （diagramId 例如 "m1783130022718"）；也可能是沒有前綴的 "flowchart-<name>-<n>"。
   * 因此先切掉「（可有可無的前綴-）flowchart-」，再去掉尾端的 "-<序號>"。 */
  function nodeIdFromDom(el) {
    const raw = el.getAttribute("data-id") || el.id || "";
    let s = raw.replace(/^(?:.*?-)?flowchart-/, "");
    s = s.replace(/-\d+$/, ""); // 去掉尾端的序號
    return s || raw;
  }

  /* 從邊 path 的 id 還原邏輯邊 id（形如 "L_A_B_0" 或 "L-A-B-0"）。 */
  function edgeIdFromDom(el) {
    return el.id || el.getAttribute("data-id") || "";
  }

  /* 掃 SVG 建座標登記簿：nodes（框）＋ edges（線的折線點列）。 */
  function buildRegistry(svgEl, originRect) {
    const nodes = [];
    const edges = [];

    svgEl.querySelectorAll("g.node").forEach(function (g) {
      const id = nodeIdFromDom(g);
      if (!id) return;
      // label＝框上顯示的文字（提示訊息給人看時用它，不用內部 id）；
      // 摺疊多餘空白（mermaid 換行渲染會夾進換行與縮排）。
      const label = (g.textContent || "").replace(/\s+/g, " ").trim();
      nodes.push({ id: id, rect: toLocalRect(g, originRect), label: label });
    });

    // 邊：用 getPointAtLength 取樣成折線，逐點換算到本地座標
    svgEl.querySelectorAll(".edgePaths path, g.edgePath path").forEach(function (path) {
      const id = edgeIdFromDom(path);
      const pts = samplePath(path, originRect);
      if (!pts.length) return;
      // from/to 不靠脆弱的 DOM id 字串解析，而是用「折線頭尾各自最靠近哪個框」推出——
      // 頭端最近的框＝起點框、尾端最近的框＝終點框。改寫器要的正是這對邏輯節點名。
      const src = nodes.length ? nearestNode(pts[0], nodes).node : null;
      const dst = nodes.length ? nearestNode(pts[pts.length - 1], nodes).node : null;
      edges.push({
        id: id,
        points: pts,
        from: src ? src.id : null,
        to: dst ? dst.id : null,
      });
    });

    return { nodes: nodes, edges: edges };
  }

  /* 沿 path 等距取樣成點列，換算到本地座標。 */
  function samplePath(path, originRect) {
    const out = [];
    let total = 0;
    try {
      total = path.getTotalLength();
    } catch (e) {
      return out;
    }
    if (!total) return out;
    const ctm = path.getScreenCTM();
    if (!ctm) return out;
    const steps = Math.max(2, Math.min(40, Math.round(total / 8)));
    const svg = path.ownerSVGElement;
    const pt = svg ? svg.createSVGPoint() : null;
    for (let i = 0; i <= steps; i++) {
      const p = path.getPointAtLength((total * i) / steps);
      let sx, sy;
      if (pt) {
        pt.x = p.x;
        pt.y = p.y;
        const sp = pt.matrixTransform(ctm);
        sx = sp.x;
        sy = sp.y;
      } else {
        sx = p.x;
        sy = p.y;
      }
      out.push({ x: sx - originRect.left, y: sy - originRect.top });
    }
    return out;
  }

  /* ── 幾何判定小工具 ─────────────────────────────────────────────── */

  function rectCenter(rect) {
    return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  }

  /* 點是否落在矩形內（含 tol 容差帶）。 */
  function pointInRect(pt, rect, tol) {
    tol = tol || 0;
    return (
      pt.x >= rect.x - tol &&
      pt.x <= rect.x + rect.w + tol &&
      pt.y >= rect.y - tol &&
      pt.y <= rect.y + rect.h + tol
    );
  }

  /* 點到矩形邊界的最短距離（點在內部回 0）。 */
  function distPointToRect(pt, rect) {
    const dx = Math.max(rect.x - pt.x, 0, pt.x - (rect.x + rect.w));
    const dy = Math.max(rect.y - pt.y, 0, pt.y - (rect.y + rect.h));
    return Math.hypot(dx, dy);
  }

  /* 找最近的節點：回 {node, dist, second}（second 為次近距離，供歧義扣分）。 */
  function nearestNode(pt, nodes) {
    let best = null,
      bestD = Infinity,
      secondD = Infinity;
    nodes.forEach(function (n) {
      const d = distPointToRect(pt, n.rect);
      if (d < bestD) {
        secondD = bestD;
        bestD = d;
        best = n;
      } else if (d < secondD) {
        secondD = d;
      }
    });
    return { node: best, dist: bestD, second: secondD };
  }

  /* 點到線段的最短距離。 */
  function distPointToSegment(p, a, b) {
    const vx = b.x - a.x,
      vy = b.y - a.y;
    const wx = p.x - a.x,
      wy = p.y - a.y;
    const len2 = vx * vx + vy * vy;
    let t = len2 ? (wx * vx + wy * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = a.x + t * vx,
      cy = a.y + t * vy;
    return Math.hypot(p.x - cx, p.y - cy);
  }

  /* 點到折線（邊）的最短距離。 */
  function distPointToPolyline(pt, points) {
    if (points.length < 2) return Infinity;
    let best = Infinity;
    for (let i = 0; i < points.length - 1; i++) {
      const d = distPointToSegment(pt, points[i], points[i + 1]);
      if (d < best) best = d;
    }
    return best;
  }

  /* 找最近的邊：回 {edge, dist, second}。 */
  function nearestEdge(pt, edges) {
    let best = null,
      bestD = Infinity,
      secondD = Infinity;
    edges.forEach(function (e) {
      const d = distPointToPolyline(pt, e.points);
      if (d < bestD) {
        secondD = bestD;
        bestD = d;
        best = e;
      } else if (d < secondD) {
        secondD = d;
      }
    });
    return { edge: best, dist: bestD, second: secondD };
  }

  /* 點是否在多邊形內（射線法）。 */
  function pointInPolygon(pt, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x,
        yi = poly[i].y,
        xj = poly[j].x,
        yj = poly[j].y;
      const intersect =
        yi > pt.y !== yj > pt.y &&
        pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /* 折線總長。 */
  function polylineLength(points) {
    let len = 0;
    for (let i = 0; i < points.length - 1; i++) {
      len += Math.hypot(
        points[i + 1].x - points[i].x,
        points[i + 1].y - points[i].y
      );
    }
    return len;
  }

  /* 兩線段是否相交（用於偵測筆畫自交＝打叉）。 */
  function segmentsIntersect(p1, p2, p3, p4) {
    function ccw(a, b, c) {
      return (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
    }
    return (
      ccw(p1, p3, p4) !== ccw(p2, p3, p4) &&
      ccw(p1, p2, p3) !== ccw(p1, p2, p4)
    );
  }

  /* 筆畫是否自交（隔開不相鄰的線段兩兩檢查）。 */
  function hasSelfIntersection(points) {
    const n = points.length;
    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 2; j < n - 1; j++) {
        if (i === 0 && j === n - 2) continue; // 頭尾相鄰不算
        if (segmentsIntersect(points[i], points[i + 1], points[j], points[j + 1])) {
          return true;
        }
      }
    }
    return false;
  }

  global.Geometry = {
    TOL: TOL,
    buildRegistry: buildRegistry,
    rectCenter: rectCenter,
    pointInRect: pointInRect,
    distPointToRect: distPointToRect,
    nearestNode: nearestNode,
    distPointToPolyline: distPointToPolyline,
    nearestEdge: nearestEdge,
    pointInPolygon: pointInPolygon,
    polylineLength: polylineLength,
    hasSelfIntersection: hasSelfIntersection,
  };
})(window);
