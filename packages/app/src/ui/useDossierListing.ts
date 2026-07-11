// 檔案櫃的「清單載入＋輪詢監看」hook（T-23，M3 拆分之一）。只負責把檔案系統列出來的東西整理
// 成卷宗檢視、依注入時鐘輪詢自動更新（e2e 12），不碰選取／載回／分享（那在 useReadingSelection）。
// refsRef 由上層 useFileCabinet 持有並傳入，兩個 hook 共用同一份分享用 uri 表。
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { JARVIS_ENCODING_UTF8, type Directory, type FileInfo } from "../platform/types";
import { buildDossierView, parseManifest, type DossierView } from "./FileCabinetModel";
import {
  CABINET_COPY,
  defaultIsFileNotFound,
  type FileCabinetFs,
  type NotFoundClassifier,
  type PollFactory,
} from "./FileCabinetTypes";

/** 一份卷宗檔案的相對路徑與 file:// URI（分享匯出用）。 */
export interface FileRef {
  rel: string;
  uri: string;
}

const DEFAULT_POLL_MS = 2000;

const defaultPoll: PollFactory = (tick, ms) => {
  const handle = setInterval(tick, ms);
  return () => clearInterval(handle);
};

function asString(data: string | Blob): string {
  return typeof data === "string" ? data : "";
}

/** readdir 但目錄不存在時回空陣列（卷宗可能沒有 diagrams/ 或 .design/）。 */
async function safeReaddir(fs: FileCabinetFs, path: string, directory?: Directory): Promise<FileInfo[]> {
  try {
    return (await fs.readdir({ path, directory })).files;
  } catch {
    return [];
  }
}

export interface DossierListingDeps {
  fs: FileCabinetFs;
  root: string;
  directory?: Directory;
  poll?: PollFactory;
  pollMs?: number;
  isFileNotFound?: NotFoundClassifier;
  refsRef: MutableRefObject<Map<string, FileRef[]>>;
  onRefreshed?: (views: DossierView[]) => void;
}

export interface DossierListing {
  dossiers: DossierView[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useDossierListing(deps: DossierListingDeps): DossierListing {
  const { fs, root, directory, refsRef } = deps;
  const isNotFound = deps.isFileNotFound ?? defaultIsFileNotFound;
  const [dossiers, setDossiers] = useState<DossierView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refreshGenRef = useRef(0); // L1：世代守衛，重入時只認最新一次

  // onRefreshed 以 ref 讀，避免它每次 render 換參照就重掛輪詢。
  const onRefreshedRef = useRef(deps.onRefreshed);
  onRefreshedRef.current = deps.onRefreshed;

  const readText = useCallback(
    async (path: string): Promise<string> => {
      const res = await fs.readFile({ path, directory, encoding: JARVIS_ENCODING_UTF8 });
      return asString(res.data);
    },
    [fs, directory],
  );

  const loadDossier = useCallback(
    async (name: string): Promise<{ view: DossierView; refs: FileRef[] }> => {
      const base = `${root}/${name}`;
      const rootListing = await fs.readdir({ path: base, directory });
      const rootFiles = rootListing.files.filter((f) => f.type === "file");
      const diagramFiles = await safeReaddir(fs, `${base}/diagrams`, directory);
      const designFiles = await safeReaddir(fs, `${base}/.design`, directory);

      let manifestRaw = "";
      if (designFiles.some((f) => f.name === "diagrams.json")) {
        manifestRaw = await readText(`${base}/.design/diagrams.json`);
      }

      const view = buildDossierView({
        name,
        rootFiles: rootFiles.map((f) => f.name),
        diagramFiles: diagramFiles.map((f) => f.name),
        manifest: parseManifest(manifestRaw),
      });

      const refs: FileRef[] = [];
      for (const f of rootFiles) refs.push({ rel: f.name, uri: f.uri });
      for (const f of diagramFiles) if (f.type === "file") refs.push({ rel: `diagrams/${f.name}`, uri: f.uri });
      for (const f of designFiles) if (f.type === "file") refs.push({ rel: `.design/${f.name}`, uri: f.uri });
      return { view, refs };
    },
    [fs, root, directory, readText],
  );

  const refresh = useCallback(async (): Promise<void> => {
    const gen = ++refreshGenRef.current; // L1：本次世代
    let names: FileInfo[];
    try {
      const rootListing = await fs.readdir({ path: root, directory });
      names = rootListing.files.filter((f) => f.type === "directory");
    } catch (err) {
      if (gen !== refreshGenRef.current) return;
      // L2：根目錄不存在＝還沒有卷宗（空狀態）；其他讀取失敗＝誠實報錯，不冒充空狀態。
      if (isNotFound(err)) {
        setDossiers([]);
        setError(null);
      } else {
        setError(CABINET_COPY.listingError);
      }
      setLoading(false);
      return;
    }
    const views: DossierView[] = [];
    const refs = new Map<string, FileRef[]>();
    for (const dir of names) {
      try {
        const { view, refs: r } = await loadDossier(dir.name);
        views.push(view);
        refs.set(dir.name, r);
      } catch {
        // 這份卷宗這次讀不到（可能正被外部搬動）——跳過它，別讓整個清單消失；下次輪詢再試。
      }
    }
    if (gen !== refreshGenRef.current) return; // L1：更晚的 refresh 已接手，丟棄本次結果
    views.sort((a, b) => a.name.localeCompare(b.name));
    refsRef.current = refs;
    setDossiers(views);
    setError(null);
    setLoading(false);
    onRefreshedRef.current?.(views);
  }, [fs, root, directory, loadDossier, isNotFound, refsRef]);

  // 首載 + 輪詢監看（e2e 12）。
  useEffect(() => {
    void refresh();
    const pollFactory = deps.poll ?? defaultPoll;
    const stop = pollFactory(() => void refresh(), deps.pollMs ?? DEFAULT_POLL_MS);
    return stop;
    // deps.poll/pollMs 在單次掛載期間固定；refresh 以 useCallback 穩定。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  return { dossiers, loading, error, refresh };
}
