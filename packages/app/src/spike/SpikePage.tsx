// T-05 spike page: a bare Excalidraw canvas (no dialogue, no AI) whose only job is to let the
// product owner compare the two pen-only candidates on a real iPad. Mounted at hash route #/spike
// by App.tsx. Lives under packages/app/src/spike/ and reaches the canvas through the scene-bridge
// mount, so it never imports Excalidraw directly (arch guardrail rule b).
//
// Two candidates, one at a time (mutually exclusive by construction — see spike-notes.md):
//   (a) built-in   — Excalidraw's own penMode, seeded via the mount's penModeEnabled prop.
//   (b) host       — this page intercepts non-pen ink in the capture phase (penOnlyHostInterceptor)
//                    and lets multi-finger gestures through.
//   off            — baseline: nothing intercepts, everything draws (a control for comparison).

import { useEffect, useRef, useState } from "react";
import { ExcalidrawMount } from "../scene-bridge/excalidrawMount";
import { attachPenOnlyInterceptor } from "./penOnlyHostInterceptor";

type PenOnlyMode = "a" | "b" | "off";

const MODE_LABELS: Record<PenOnlyMode, string> = {
  a: "方案 a：Excalidraw 內建 penMode",
  b: "方案 b：宿主攔截（capture 階段）",
  off: "關閉（基準對照，全部可畫）",
};

export default function SpikePage() {
  const [mode, setMode] = useState<PenOnlyMode>("a");
  const canvasRef = useRef<HTMLDivElement>(null);

  // Approach (b): attach the capture-phase interceptor only while mode === "b". The cleanup detaches
  // it whenever the mode changes or the page unmounts, so host interception can never linger into
  // approach (a). isEnabled is pinned true here because attachment itself is already mode-gated.
  useEffect(() => {
    if (mode !== "b") return;
    const container = canvasRef.current;
    if (!container) return;
    const handle = attachPenOnlyInterceptor(container, () => true);
    return () => handle.detach();
  }, [mode]);

  // Mutual-exclusion invariant, computed for on-screen display. By construction exactly one of these
  // is ever true, but we surface it so a device tester can see at a glance that the two candidates
  // are not both live (the "互搶" warning the design doc calls for).
  const builtinPenModeActive = mode === "a";
  const hostInterceptionActive = mode === "b";
  const bothActive = builtinPenModeActive && hostInterceptionActive;

  return (
    <div style={styles.page}>
      <aside style={styles.panel}>
        <h1 style={styles.title}>T-05 pen-only spike</h1>
        <p style={styles.hint}>
          用 Apple Pencil 畫、用手指平移縮放，逐一比較兩案的防手掌、雙指縮放與跟手感。
        </p>
        <fieldset style={styles.fieldset}>
          <legend style={styles.legend}>選擇方案（兩案互斥，一次只有一個生效）</legend>
          {(Object.keys(MODE_LABELS) as PenOnlyMode[]).map((value) => (
            <label key={value} style={styles.option}>
              <input
                type="radio"
                name="pen-only-mode"
                value={value}
                checked={mode === value}
                onChange={() => setMode(value)}
                style={styles.radio}
              />
              <span>{MODE_LABELS[value]}</span>
            </label>
          ))}
        </fieldset>
        <dl style={styles.status}>
          <div style={styles.statusRow}>
            <dt style={styles.statusKey}>內建 penMode</dt>
            <dd style={styles.statusVal}>{builtinPenModeActive ? "生效中" : "關閉"}</dd>
          </div>
          <div style={styles.statusRow}>
            <dt style={styles.statusKey}>宿主攔截</dt>
            <dd style={styles.statusVal}>{hostInterceptionActive ? "生效中" : "關閉"}</dd>
          </div>
        </dl>
        <p style={bothActive ? styles.warnBad : styles.warnOk}>
          {bothActive
            ? "警告：兩案同時生效會互搶，請立即切換"
            : "互斥檢查通過：兩案未同時生效"}
        </p>
      </aside>

      {/* key={mode} remounts Excalidraw on switch: approach (a) re-seeds penMode via initialData and
          every mode starts from a clean canvas for a fair comparison. touchAction:none hands all
          gesture handling to Excalidraw / the host interceptor rather than the browser. */}
      <main ref={canvasRef} style={styles.canvas}>
        <ExcalidrawMount key={mode} penModeEnabled={mode === "a"} />
      </main>
    </div>
  );
}

// Inline styles keep the spike self-contained (no design-system dependency; real styling is T-22).
const styles: Record<string, React.CSSProperties> = {
  page: { position: "fixed", inset: 0, display: "flex", flexDirection: "column" },
  panel: {
    padding: "12px 16px",
    borderBottom: "1px solid #d0d0d0",
    background: "#fafafa",
    fontFamily: "system-ui, sans-serif",
  },
  title: { margin: "0 0 4px", fontSize: 16 },
  hint: { margin: "0 0 8px", fontSize: 13, color: "#555" },
  fieldset: { border: "1px solid #d0d0d0", borderRadius: 8, margin: 0, padding: "8px 12px" },
  legend: { fontSize: 12, color: "#666", padding: "0 4px" },
  option: { display: "flex", alignItems: "center", gap: 8, padding: "6px 0", fontSize: 14 },
  radio: { width: 20, height: 20 },
  status: { display: "flex", gap: 24, margin: "10px 0 6px" },
  statusRow: { display: "flex", gap: 8, margin: 0 },
  statusKey: { margin: 0, fontSize: 13, color: "#666" },
  statusVal: { margin: 0, fontSize: 13, fontWeight: 600 },
  warnOk: { margin: 0, fontSize: 13, color: "#2e7d32" },
  warnBad: { margin: 0, fontSize: 13, color: "#c62828", fontWeight: 700 },
  canvas: { position: "relative", flex: 1, touchAction: "none" },
};
