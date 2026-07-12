// 檔案櫃 FileCabinet（T-23）。
//
// 白話：這是「設計卷宗的翻閱介面」——左邊列卷宗與檔案、右邊讀內容。它做四件事，一件方法論
// 都不碰、一個字都不往卷宗寫（只讀與轉呼叫，O-1）：
//   1. 列出卷宗、markdown 檔與圖；監看文件目錄，有新檔自動長出來（e2e 12）。
//   2. markdown 以消毒方式呈現（不 innerHTML，天然防 XSS）；圖用匯出的 SVG 呈現。
//   3. 點圖請畫布把場景載回去繼續改——壞場景檔先擋下、留舊景（e2e 25、FR-26）；
//      被刪的檔明確佔位（e2e 13）、快速連點只認最後一個（e2e 14）、孤兒圖標示（e2e 27）。
//   4. 頂欄顯示目前圖名（e2e 23）；分享匯出整包或單檔走注入的 SharePort（FR-27／FR-23）。
//
// 邊界：不 import scene-bridge 實作、不碰 Excalidraw——「載回畫布」是轉呼叫注入的 onOpenDiagram
// （app 組裝層接 SceneBridge 與畫面切換，與 ChatPanel 的 runTurn 同一手法）。
import { useState, type CSSProperties } from "react";
import { displayDiagramName, type DiagramItem, type DossierView } from "./FileCabinetModel";
import { FileCabinetMarkdown } from "./FileCabinetMarkdown";
import { useFileCabinet, type FileCabinetProps } from "./FileCabinetStore";
import { CABINET_COPY } from "./FileCabinetTypes";
import { REVEAL_IN_FOLDER_LABEL } from "./platformCopy";
import { TOKENS } from "./theme";

export type { FileCabinetProps } from "./FileCabinetStore";

export function FileCabinet(props: FileCabinetProps) {
  const cabinet = useFileCabinet(props);
  const { dossiers, loading, error, content, notice, currentDiagramName } = cabinet;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const toggle = (name: string): void =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });

  const activeDossier =
    content.type === "markdown" || content.type === "diagram" ? content.dossier : dossiers[0]?.name;

  return (
    <div data-testid="cabinet" style={styles.cabinet}>
      <header style={styles.topbar}>
        <button type="button" aria-label="回到對話" style={styles.back} onClick={props.onBackToChat}>
          ← 回到對話
        </button>
        <span style={styles.title}>檔案櫃</span>
        <span data-testid="current-diagram-name" style={styles.diagramName}>
          {currentDiagramName ?? ""}
        </span>
        {props.share && (
          <button
            type="button"
            aria-label="分享匯出"
            style={styles.share}
            disabled={!activeDossier}
            onClick={() => activeDossier && cabinet.shareDossier(activeDossier)}
          >
            ⤴ 分享匯出
          </button>
        )}
        {props.revealInFolder && (
          <button
            type="button"
            aria-label={REVEAL_IN_FOLDER_LABEL}
            style={styles.share}
            onClick={() =>
              void props.revealInFolder?.(
                activeDossier ? `${props.root}/${activeDossier}` : props.root,
              )
            }
          >
            📂 {REVEAL_IN_FOLDER_LABEL}
          </button>
        )}
      </header>

      <div style={styles.body}>
        <nav style={styles.tree} aria-label="卷宗與檔案">
          {error ? (
            <p role="alert" style={styles.listingError}>
              {error}
            </p>
          ) : !loading && dossiers.length === 0 ? (
            <p style={styles.emptyDossiers}>{CABINET_COPY.emptyDossiers}</p>
          ) : (
            dossiers.map((dossier) => (
              <DossierTree
                key={dossier.name}
                dossier={dossier}
                collapsed={collapsed.has(dossier.name)}
                onToggle={() => toggle(dossier.name)}
                onSelectMarkdown={(path) => cabinet.selectMarkdown(dossier.name, path)}
                onOpenDiagram={(item) => cabinet.openDiagram(dossier.name, item)}
              />
            ))
          )}
        </nav>

        <section data-testid="reading-pane" style={styles.pane}>
          {notice && (
            <div role="alert" style={styles.notice}>
              {notice}
            </div>
          )}
          <ReadingPane
            content={content}
            onReopen={() => {
              if (content.type === "diagram") cabinet.openDiagram(content.dossier, content.item);
            }}
            onShareCurrent={props.share ? cabinet.shareCurrent : undefined}
          />
        </section>
      </div>
    </div>
  );
}

function DossierTree({
  dossier,
  collapsed,
  onToggle,
  onSelectMarkdown,
  onOpenDiagram,
}: {
  dossier: DossierView;
  collapsed: boolean;
  onToggle: () => void;
  onSelectMarkdown: (path: string) => void;
  onOpenDiagram: (item: DiagramItem) => void;
}) {
  return (
    <div style={styles.dossier}>
      <button type="button" style={styles.dossierHead} aria-expanded={!collapsed} onClick={onToggle}>
        <span aria-hidden="true">{collapsed ? "▸" : "▾"}</span> <span>{dossier.name}</span>
      </button>
      {!collapsed && (
        <div style={styles.dossierBody}>
          {dossier.markdownFiles.map((m) => (
            <button key={m.path} type="button" style={styles.fileItem} onClick={() => onSelectMarkdown(m.path)}>
              {m.label}
            </button>
          ))}
          {dossier.diagrams.length > 0 && <div style={styles.groupLabel}>圖 diagrams</div>}
          {dossier.diagrams.map((d, index) =>
            d.orphan === "invalid" ? (
              // H1：無效登記（路徑不合規）——非按鈕、無 onClick，點了不會讀任何檔案；不採信友善名。
              <div key={`invalid-${index}`} style={styles.invalidItem}>
                <span>{d.name}</span>
                <span style={styles.orphan}>{CABINET_COPY.orphanInvalid}</span>
              </div>
            ) : (
              <button
                key={d.sceneFile}
                type="button"
                data-scene={d.sceneFile}
                style={styles.fileItem}
                onClick={() => onOpenDiagram(d)}
              >
                <span>{displayDiagramName(d)}</span>
                {d.orphan && (
                  <span style={styles.orphan}>
                    {d.orphan === "missing-file" ? CABINET_COPY.orphanMissingFile : CABINET_COPY.orphanUnlisted}
                  </span>
                )}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

function ReadingPane({
  content,
  onReopen,
  onShareCurrent,
}: {
  content: ReturnType<typeof useFileCabinet>["content"];
  onReopen: () => void;
  onShareCurrent?: () => void;
}) {
  if (content.type === "empty") return <p style={styles.hint}>{CABINET_COPY.emptyReading}</p>;
  if (content.type === "deleted") return <p style={styles.hint}>{CABINET_COPY.deletedPlaceholder}</p>;
  if (content.type === "markdown") {
    return (
      <div>
        {onShareCurrent && <ShareFileButton onShare={onShareCurrent} />}
        <FileCabinetMarkdown markdown={content.markdown} />
      </div>
    );
  }
  // diagram：縮圖本身就是「載回畫布」的按鍵——點它直接載回（不依賴第二顆按鍵）。
  const { item, svg } = content;
  return (
    <div>
      <div style={styles.diagramHead}>
        <span style={styles.diagramTitle}>{displayDiagramName(item)}</span>
        {onShareCurrent && <ShareFileButton onShare={onShareCurrent} />}
      </div>
      {item.approxNote && <div style={styles.approxNote}>（近似：{item.approxNote}）</div>}
      <button
        type="button"
        aria-label={`在畫布上開啟「${item.name}」`}
        style={styles.thumbButton}
        onClick={onReopen}
      >
        {svg ? (
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
            alt={displayDiagramName(item)}
            style={styles.svg}
          />
        ) : (
          <span style={styles.hint}>這張圖還沒有匯出圖可預覽，點這裡仍可載回畫布編輯。</span>
        )}
      </button>
    </div>
  );
}

function ShareFileButton({ onShare }: { onShare: () => void }) {
  return (
    <button type="button" aria-label="分享此檔" style={styles.shareFile} onClick={onShare}>
      ⤴ 分享此檔
    </button>
  );
}

const styles: Record<string, CSSProperties> = {
  cabinet: { display: "flex", flexDirection: "column", height: "100%", fontFamily: "system-ui, sans-serif", color: TOKENS.text },
  topbar: { display: "flex", alignItems: "center", gap: 12, padding: "8px 14px", borderBottom: `1px solid ${TOKENS.border}` },
  back: { border: "none", background: "none", color: TOKENS.accentText, fontSize: 14, cursor: "pointer" },
  title: { fontWeight: 700, fontSize: 15 },
  diagramName: { flex: 1, color: TOKENS.textSecondary, fontSize: 14 },
  share: { border: `1px solid ${TOKENS.borderStrong}`, borderRadius: 8, background: TOKENS.surface, color: TOKENS.text, padding: "5px 10px", fontSize: 13, cursor: "pointer" },
  body: { flex: 1, display: "flex", minHeight: 0 },
  tree: { width: 240, flexShrink: 0, overflowY: "auto", borderRight: `1px solid ${TOKENS.border}`, padding: 8 },
  emptyDossiers: { color: TOKENS.textSecondary, fontSize: 14, lineHeight: 1.6, padding: 8 },
  listingError: { color: TOKENS.dangerText, fontSize: 14, lineHeight: 1.6, padding: 8 },
  dossier: { marginBottom: 6 },
  dossierHead: { width: "100%", textAlign: "left", border: "none", background: "none", color: TOKENS.text, padding: "6px 4px", fontSize: 14, fontWeight: 600, cursor: "pointer" },
  dossierBody: { paddingLeft: 10 },
  fileItem: { display: "flex", alignItems: "center", gap: 8, width: "100%", textAlign: "left", border: "none", background: "none", color: TOKENS.text, padding: "5px 6px", fontSize: 14, cursor: "pointer", borderRadius: 6 },
  invalidItem: { display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "5px 6px", fontSize: 14, color: TOKENS.textMuted },
  groupLabel: { padding: "6px 6px 2px", fontSize: 12, color: TOKENS.textMuted },
  orphan: { fontSize: 11, color: TOKENS.warningText, background: TOKENS.warningSurface, borderRadius: 4, padding: "1px 6px" },
  pane: { flex: 1, overflowY: "auto", padding: 20, minWidth: 0 },
  notice: { marginBottom: 14, padding: "10px 12px", borderRadius: 8, background: TOKENS.dangerSurface, color: TOKENS.dangerText, fontSize: 14, lineHeight: 1.5 },
  hint: { color: TOKENS.textMuted, fontSize: 14 },
  diagramHead: { display: "flex", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "wrap" },
  diagramTitle: { fontSize: 17, fontWeight: 700 },
  shareFile: { border: `1px solid ${TOKENS.borderStrong}`, borderRadius: 8, background: TOKENS.surface, color: TOKENS.text, padding: "5px 10px", fontSize: 13, cursor: "pointer" },
  approxNote: { color: TOKENS.warningText, fontSize: 13, marginBottom: 10 },
  thumbButton: { display: "block", padding: 0, border: "none", background: "none", cursor: "pointer", textAlign: "left", width: "100%" },
  // 縮圖底永遠淺色（匯出物與縮圖鎖淺色底，決策 2026-07-12 revoke-theme-exemption 第 2 條）：
  // SVG 匯出物是白底產物，深色主題下墊白底才可讀。
  svg: { maxWidth: "100%", height: "auto", border: `1px solid ${TOKENS.border}`, borderRadius: 8, background: "#ffffff" },
};
