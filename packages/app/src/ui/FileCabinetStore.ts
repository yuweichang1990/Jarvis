// 檔案櫃的狀態與 IO 協調（T-23）。碰檔案系統、分享與 React 狀態的部分住這裡；決定性整理邏輯
// 全在 FileCabinetModel.ts。這一層只讀與轉呼叫，一律不寫入卷宗（O-1）。
//
// M3 拆兩個 hook 組合：清單載入＋輪詢在 useDossierListing；選取＋載回＋分享在 useReadingSelection；
// useFileCabinet 把兩者接起來（共用 refsRef、以 onRefreshed 觸發刪除偵測）。三個邊界行為都在這裡收口：
//   1. 監看目錄自動更新（e2e 12，在 useDossierListing）。
//   2. 開著的檔被刪明確佔位（e2e 13，refresh 後回呼 checkDeleted）。
//   3. 切換競態最後選擇者贏（e2e 14，每次讀檔配遞增 id）。
import { useCallback, useRef, useState, type MutableRefObject } from "react";
import { JARVIS_ENCODING_UTF8, type Directory } from "../platform/types";
import { validateSceneRaw, type DiagramItem, type DossierView } from "./FileCabinetModel";
import {
  CABINET_COPY,
  defaultIsFileNotFound,
  type FileCabinetFs,
  type NotFoundClassifier,
  type OpenDiagramPort,
  type PollFactory,
  type SharePort,
} from "./FileCabinetTypes";
import { useDossierListing, type FileRef } from "./useDossierListing";

export interface FileCabinetProps {
  /** 唯讀檔案系統注入面（真件 Capacitor Filesystem；測試給假件）。 */
  fs: FileCabinetFs;
  /** 卷宗根目錄（沙盒內相對路徑，其下每個子目錄是一份卷宗）。 */
  root: string;
  directory?: Directory;
  /** 點圖載回畫布的轉呼叫（app 組裝層接 SceneBridge 與畫面切換）。 */
  onOpenDiagram: OpenDiagramPort;
  /** 「回到對話」鍵（可選；app 組裝層接畫面切換）。 */
  onBackToChat?: () => void;
  /** 分享匯出注入面（可選；沒有就藏分享鍵）。 */
  share?: SharePort;
  /** 在檔案總管顯示卷宗資料夾（X-04；Windows 桌面殼才有，沒有就藏按鈕）。 */
  revealInFolder?: (path: string) => Promise<void>;
  /** 監看目錄的輪詢時鐘（可選；預設 setInterval，測試注入假件）。 */
  poll?: PollFactory;
  pollMs?: number;
  /** 「檔案不存在」錯誤的判斷（可選；預設辨識 NotFoundError／NOT_FOUND，見 FileCabinetTypes）。 */
  isFileNotFound?: NotFoundClassifier;
}

/** 閱讀區當前呈現的內容。 */
export type ReadingContent =
  | { type: "empty" }
  | { type: "markdown"; dossier: string; path: string; markdown: string }
  | { type: "diagram"; dossier: string; item: DiagramItem; svg: string | null }
  | { type: "deleted" };

interface Selection {
  dossier: string;
  kind: "markdown" | "diagram";
  path: string; // markdown 的相對路徑，或圖的 sceneFile
}

function asString(data: string | Blob): string {
  return typeof data === "string" ? data : "";
}

interface ReadingSelectionDeps {
  fs: FileCabinetFs;
  root: string;
  directory?: Directory;
  onOpenDiagram: OpenDiagramPort;
  share?: SharePort;
  isFileNotFound?: NotFoundClassifier;
  refsRef: MutableRefObject<Map<string, FileRef[]>>;
}

interface ReadingSelection {
  content: ReadingContent;
  notice: string | null;
  currentDiagramName: string | null;
  selectMarkdown(dossier: string, path: string): void;
  openDiagram(dossier: string, item: DiagramItem): void;
  shareDossier(dossier: string): void;
  shareCurrent(): void;
  checkDeleted(views: DossierView[]): void;
}

/** 選取＋載回＋分享（M3 拆分之二）。競態守衛與壞檔／刪除分流都在這裡。 */
function useReadingSelection(deps: ReadingSelectionDeps): ReadingSelection {
  const { fs, root, directory, onOpenDiagram, share, refsRef } = deps;
  const isNotFound = deps.isFileNotFound ?? defaultIsFileNotFound;
  const [content, setContent] = useState<ReadingContent>({ type: "empty" });
  const [notice, setNotice] = useState<string | null>(null);
  const reqIdRef = useRef(0);
  const selectionRef = useRef<Selection | null>(null);

  const readText = useCallback(
    async (path: string): Promise<string> => {
      const res = await fs.readFile({ path, directory, encoding: JARVIS_ENCODING_UTF8 });
      return asString(res.data);
    },
    [fs, directory],
  );

  const pathOf = useCallback((dossier: string, rel: string) => `${root}/${dossier}/${rel}`, [root]);

  const selectMarkdown = useCallback(
    (dossier: string, path: string): void => {
      const id = ++reqIdRef.current;
      selectionRef.current = { dossier, kind: "markdown", path };
      setNotice(null);
      void readText(pathOf(dossier, path))
        .then((markdown) => {
          if (id === reqIdRef.current) setContent({ type: "markdown", dossier, path, markdown }); // e2e 14
        })
        .catch(() => {
          if (id === reqIdRef.current) setContent({ type: "deleted" });
        });
    },
    [pathOf, readText],
  );

  // 點圖即載回（正典行為，02-experience §4.7）：一次動作內讀場景檔過結構驗證——通過就顯示縮圖與
  // 頂欄圖名並轉呼叫 onOpenDiagram 直接載回畫布（不依賴第二顆按鍵）。壞檔／刪除分流：
  //   - 讀不到且是「檔案不存在」→ 刪除佔位（M2，檔案剛被刪）；
  //   - 讀不到但別的錯 → 留舊景＋壞檔提示；
  //   - 讀得到但結構驗證不過 → 顯示縮圖後留舊景＋壞檔提示、不轉呼叫（e2e 25、FR-26）。
  const openDiagram = useCallback(
    (dossier: string, item: DiagramItem): void => {
      const id = ++reqIdRef.current;
      selectionRef.current = { dossier, kind: "diagram", path: item.sceneFile };
      setNotice(null);

      const showDiagram = async (): Promise<void> => {
        const svg = item.svgPath ? await readText(pathOf(dossier, item.svgPath)).catch(() => null) : null;
        if (id === reqIdRef.current) setContent({ type: "diagram", dossier, item, svg });
      };

      void (async () => {
        let raw: string;
        try {
          raw = await readText(pathOf(dossier, item.sceneFile));
        } catch (err) {
          if (id !== reqIdRef.current) return;
          if (isNotFound(err)) setContent({ type: "deleted" });
          else setNotice(CABINET_COPY.badScene);
          return;
        }
        if (id !== reqIdRef.current) return;
        const result = validateSceneRaw(raw);
        if (!result.ok) {
          await showDiagram();
          if (id === reqIdRef.current) setNotice(CABINET_COPY.badScene);
          return;
        }
        await showDiagram();
        if (id === reqIdRef.current) {
          onOpenDiagram({ dossier, sceneFile: item.sceneFile, name: item.name, scene: result.scene });
        }
      })();
    },
    [pathOf, readText, onOpenDiagram, isNotFound],
  );

  const shareDossier = useCallback(
    (dossier: string): void => {
      if (!share) return;
      const refs = refsRef.current.get(dossier) ?? [];
      void share.share({
        title: dossier,
        dialogTitle: `分享「${dossier}」卷宗`,
        files: refs.map((r) => r.uri),
      });
    },
    [share, refsRef],
  );

  const shareCurrent = useCallback((): void => {
    if (!share || (content.type !== "markdown" && content.type !== "diagram")) return;
    const rel = content.type === "markdown" ? content.path : content.item.sceneFile;
    const ref = (refsRef.current.get(content.dossier) ?? []).find((r) => r.rel === rel);
    if (!ref) return;
    void share.share({ title: rel, files: [ref.uri] });
  }, [share, content, refsRef]);

  // 重載後檢查：正在看的檔還在不在，不在就明確佔位（e2e 13）。
  const checkDeleted = useCallback((views: DossierView[]): void => {
    const sel = selectionRef.current;
    if (!sel) return;
    const view = views.find((v) => v.name === sel.dossier);
    const exists =
      view !== undefined &&
      (sel.kind === "markdown"
        ? view.markdownFiles.some((m) => m.path === sel.path)
        : view.diagrams.some((d) => d.sceneFile === sel.path));
    if (!exists) setContent({ type: "deleted" });
  }, []);

  const currentDiagramName =
    content.type === "diagram"
      ? content.item.approxNote
        ? `${content.item.name}（${CABINET_COPY.approxTag}）`
        : content.item.name
      : null;

  return {
    content,
    notice,
    currentDiagramName,
    selectMarkdown,
    openDiagram,
    shareDossier,
    shareCurrent,
    checkDeleted,
  };
}

export interface FileCabinetState {
  dossiers: DossierView[];
  loading: boolean;
  error: string | null;
  content: ReadingContent;
  notice: string | null;
  currentDiagramName: string | null;
  selectMarkdown(dossier: string, path: string): void;
  openDiagram(dossier: string, item: DiagramItem): void;
  shareDossier(dossier: string): void;
  shareCurrent(): void;
}

export function useFileCabinet(props: FileCabinetProps): FileCabinetState {
  const refsRef = useRef<Map<string, FileRef[]>>(new Map());
  const checkDeletedRef = useRef<((views: DossierView[]) => void) | null>(null);

  const listing = useDossierListing({
    fs: props.fs,
    root: props.root,
    directory: props.directory,
    poll: props.poll,
    pollMs: props.pollMs,
    isFileNotFound: props.isFileNotFound,
    refsRef,
    onRefreshed: useCallback((views: DossierView[]) => checkDeletedRef.current?.(views), []),
  });

  const selection = useReadingSelection({
    fs: props.fs,
    root: props.root,
    directory: props.directory,
    onOpenDiagram: props.onOpenDiagram,
    share: props.share,
    isFileNotFound: props.isFileNotFound,
    refsRef,
  });
  checkDeletedRef.current = selection.checkDeleted;

  return {
    dossiers: listing.dossiers,
    loading: listing.loading,
    error: listing.error,
    content: selection.content,
    notice: selection.notice,
    currentDiagramName: selection.currentDiagramName,
    selectMarkdown: selection.selectMarkdown,
    openDiagram: selection.openDiagram,
    shareDossier: selection.shareDossier,
    shareCurrent: selection.shareCurrent,
  };
}
