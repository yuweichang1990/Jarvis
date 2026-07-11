// @vitest-environment jsdom
//
// FileCabinet 元件測試（T-23）。檔案系統、分享、載回畫布與輪詢時鐘都以假件注入。
// 對應 e2e 翻譯表：第 12 條（監看目錄自動更新）、第 13 條（開著的檔被刪明確佔位）、
// 第 14 條（切換競態最後選擇者贏）、第 23 條（頂欄圖名、同名靠檔名區分）、
// 第 27 條（孤兒圖標示）；另含壞場景檔 fail-closed 留舊景（e2e 第 25 條、FR-26）、
// markdown 消毒渲染（不 innerHTML）、分享整包／單檔（FR-27／FR-23）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { FileInfo } from "../../src/platform/types";
import { FileCabinet } from "../../src/ui/FileCabinet";
import { CABINET_COPY } from "../../src/ui/FileCabinetTypes";

afterEach(cleanup);

// ─── 假檔案系統 ────────────────────────────────────────────────
// 以「path → 內容」與「目錄 → 子項名」兩張表模擬。readFile 可選「手動延遲」模式驗競態。

interface Deferred {
  path: string;
  resolve: (data: string) => void;
  reject: (err: Error) => void;
}

/** 「檔案不存在」錯誤：形狀約定 name === "NotFoundError"（對應 defaultIsFileNotFound）。 */
function notFoundError(path: string): Error {
  const err = new Error(`NotFound: ${path}`);
  err.name = "NotFoundError";
  return err;
}

class FakeFs {
  files = new Map<string, string>(); // 完整 path → 文字內容
  private manual = false;
  pending: Deferred[] = [];
  failReaddirPaths = new Set<string>(); // 這些路徑的 readdir 拋「非 not-found」錯（測 L2）

  constructor(seed: Record<string, string> = {}) {
    for (const [path, data] of Object.entries(seed)) this.files.set(path, data);
  }

  setManualReads(on: boolean): void {
    this.manual = on;
  }

  private childrenOf(dir: string): FileInfo[] {
    const prefix = dir.endsWith("/") ? dir : `${dir}/`;
    const names = new Set<string>();
    const dirs = new Set<string>();
    for (const path of this.files.keys()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash === -1) {
        names.add(rest);
      } else {
        dirs.add(rest.slice(0, slash));
      }
    }
    const out: FileInfo[] = [];
    for (const name of dirs) out.push(fileInfo(name, "directory", `${prefix}${name}`));
    for (const name of names) out.push(fileInfo(name, "file", `${prefix}${name}`));
    return out;
  }

  async readdir(options: { path: string }): Promise<{ files: FileInfo[] }> {
    if (this.failReaddirPaths.has(options.path)) throw new Error("permission denied"); // 非 not-found（L2）
    return { files: this.childrenOf(options.path) };
  }

  async readFile(options: { path: string }): Promise<{ data: string }> {
    if (this.manual) {
      return new Promise((resolve, reject) => {
        this.pending.push({
          path: options.path,
          resolve: (data) => resolve({ data }),
          reject,
        });
      });
    }
    const data = this.files.get(options.path);
    if (data === undefined) throw notFoundError(options.path);
    return { data };
  }

  async stat(options: { path: string }): Promise<FileInfo> {
    if (!this.files.has(options.path)) throw notFoundError(options.path);
    return fileInfo(options.path.split("/").pop() ?? "", "file", `file://${options.path}`);
  }

  drainRead(path: string, data: string): void {
    const idx = this.pending.findIndex((d) => d.path === path);
    if (idx === -1) throw new Error(`no pending read for ${path}`);
    const [d] = this.pending.splice(idx, 1);
    d.resolve(data);
  }
}

function fileInfo(name: string, type: "file" | "directory", uri: string): FileInfo {
  return { name, type, uri, size: 0, mtime: 0 };
}

const GOOD_SCENE = '{"type":"excalidraw","elements":[{"id":"n1","type":"rectangle"}]}';
const BAD_SCENE = "{ this is not valid json";

function seedOneDossier(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    "dossiers/記帳 App/intent.md": "# 家庭記帳 App——意圖\n\n一個全家共用的記帳 App。\n\n- 誰在用：雙薪爸媽\n- 痛在哪：對不起帳",
    "dossiers/記帳 App/README.md": "# 索引\n\n最後更新：2026-07-10",
    "dossiers/記帳 App/.design/diagrams.json": JSON.stringify({
      "diagrams/00-bridge.scene.json": { catalogId: "bridge", name: "開場橋接圖", approxNote: "以 flowchart 近似" },
    }),
    "dossiers/記帳 App/diagrams/00-bridge.scene.json": GOOD_SCENE,
    "dossiers/記帳 App/diagrams/00-bridge.svg": "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
    ...overrides,
  };
}

function renderCabinet(fs: FakeFs, extra: Partial<Parameters<typeof FileCabinet>[0]> = {}) {
  const onOpenDiagram = vi.fn();
  const share = { canShare: vi.fn(async () => ({ value: true })), share: vi.fn(async () => ({})) };
  const props = {
    fs: fs as unknown as Parameters<typeof FileCabinet>[0]["fs"],
    root: "dossiers",
    onOpenDiagram,
    share,
    ...extra,
  };
  render(<FileCabinet {...props} />);
  return { onOpenDiagram, share };
}

describe("FileCabinet 列出卷宗與檔案", () => {
  it("列出卷宗、markdown 檔與圖（近似圖帶小標）", async () => {
    const fs = new FakeFs(seedOneDossier());
    renderCabinet(fs);
    expect(await screen.findByText("記帳 App")).toBeTruthy();
    expect(screen.getByText("意圖 intent")).toBeTruthy();
    expect(screen.getByText("索引 README")).toBeTruthy();
    expect(screen.getByText("開場橋接圖（近似）")).toBeTruthy();
  });

  it("空狀態：沒有卷宗時白話提示，不打 API（e2e 第 9 條精神）", async () => {
    const fs = new FakeFs({});
    renderCabinet(fs);
    expect(await screen.findByText(CABINET_COPY.emptyDossiers)).toBeTruthy();
  });
});

describe("FileCabinet markdown 消毒渲染（不 innerHTML）", () => {
  it("點 intent 顯示標題與清單；夾帶的 HTML 原樣當文字、不成為真標籤", async () => {
    const fs = new FakeFs(
      seedOneDossier({
        "dossiers/記帳 App/intent.md": "# 標題\n\n<img src=x onerror=alert(1)> 這是文字",
      }),
    );
    renderCabinet(fs);
    fireEvent.click(await screen.findByText("意圖 intent"));
    const pane = await screen.findByTestId("reading-pane");
    await within(pane).findByText("標題");
    // 夾帶的 <img> 被當純文字顯示，DOM 裡不會出現真的 img 元素。
    expect(within(pane).queryByRole("img")).toBeNull();
    expect(pane.querySelector("img")).toBeNull();
    expect(within(pane).getByText(/onerror=alert\(1\)/)).toBeTruthy();
  });
});

describe("FileCabinet 點圖載回畫布（元件關係表第 19 列）", () => {
  it("合法場景：點圖即結構驗證通過 → 直接轉呼叫 onOpenDiagram（不依賴第二顆按鍵），帶解析後場景", async () => {
    const fs = new FakeFs(seedOneDossier());
    const { onOpenDiagram } = renderCabinet(fs);
    fireEvent.click(await screen.findByText("開場橋接圖（近似）"));
    await waitFor(() => expect(onOpenDiagram).toHaveBeenCalledTimes(1));
    const req = onOpenDiagram.mock.calls[0][0];
    expect(req.sceneFile).toBe("diagrams/00-bridge.scene.json");
    expect(req.name).toBe("開場橋接圖");
    expect(req.scene.elements).toHaveLength(1);
  });

  it("壞場景檔（e2e 第 25 條、FR-26）：點圖即被結構驗證擋下，不呼叫載回、白話提示一次、留舊景", async () => {
    const fs = new FakeFs(
      seedOneDossier({ "dossiers/記帳 App/diagrams/00-bridge.scene.json": BAD_SCENE }),
    );
    const { onOpenDiagram } = renderCabinet(fs);
    fireEvent.click(await screen.findByText("開場橋接圖（近似）"));
    expect((await screen.findByRole("alert")).textContent).toContain(CABINET_COPY.badScene);
    expect(onOpenDiagram).not.toHaveBeenCalled();
    // 留舊景：閱讀區仍停在這張圖（名字還在頂欄），沒有跳走或壞版。
    expect(screen.getByTestId("current-diagram-name").textContent).toContain("開場橋接圖");
  });
});

describe("FileCabinet 頂欄圖名（e2e 第 23 條）", () => {
  it("選圖後頂欄顯示圖名；同名不同檔各自可選、靠檔名區分", async () => {
    const fs = new FakeFs({
      "dossiers/d/.design/diagrams.json": JSON.stringify({
        "diagrams/a.scene.json": { name: "能力圖" },
        "diagrams/b.scene.json": { name: "能力圖" },
      }),
      "dossiers/d/diagrams/a.scene.json": GOOD_SCENE,
      "dossiers/d/diagrams/b.scene.json": GOOD_SCENE,
    });
    renderCabinet(fs);
    await screen.findByText("d");
    // 兩張同名圖都在，用 sceneFile 區分（data-scene）。
    const a = document.querySelector('[data-scene="diagrams/a.scene.json"]') as HTMLElement;
    const b = document.querySelector('[data-scene="diagrams/b.scene.json"]') as HTMLElement;
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    fireEvent.click(a);
    await waitFor(() =>
      expect(screen.getByTestId("current-diagram-name").textContent).toContain("能力圖"),
    );
  });
});

describe("FileCabinet 孤兒圖標示（e2e 第 27 條）", () => {
  it("manifest 有登記但場景檔不在、以及場景檔在但未登記，都標孤兒", async () => {
    const fs = new FakeFs({
      "dossiers/d/.design/diagrams.json": JSON.stringify({
        "diagrams/ghost.scene.json": { name: "幽靈圖" },
      }),
      "dossiers/d/diagrams/stray.scene.json": GOOD_SCENE,
    });
    renderCabinet(fs);
    await screen.findByText("d");
    expect(screen.getByText(CABINET_COPY.orphanMissingFile)).toBeTruthy();
    expect(screen.getByText(CABINET_COPY.orphanUnlisted)).toBeTruthy();
  });
});

describe("FileCabinet 監看目錄自動更新（e2e 第 12 條）", () => {
  it("輪詢 tick 觸發後，新檔免手動重整自動出現在清單", async () => {
    const fs = new FakeFs(seedOneDossier());
    let capturedTick: (() => void) | null = null;
    const poll = (tick: () => void) => {
      capturedTick = tick;
      return () => {};
    };
    renderCabinet(fs, { poll });
    await screen.findByText("記帳 App");
    expect(screen.queryByText("架構 architecture")).toBeNull();

    // 外部新增一個檔，再讓輪詢跑一次。
    fs.files.set("dossiers/記帳 App/architecture.md", "# 架構");
    await act(async () => {
      capturedTick!();
    });
    expect(await screen.findByText("架構 architecture")).toBeTruthy();
  });
});

describe("FileCabinet 開著的檔被刪明確佔位（e2e 第 13 條）", () => {
  it("正在看的檔被外部刪除後，閱讀區改顯佔位、不消失不壞版", async () => {
    const fs = new FakeFs(seedOneDossier());
    let capturedTick: (() => void) | null = null;
    const poll = (tick: () => void) => {
      capturedTick = tick;
      return () => {};
    };
    renderCabinet(fs, { poll });
    fireEvent.click(await screen.findByText("意圖 intent"));
    const pane = await screen.findByTestId("reading-pane");
    await within(pane).findByText("家庭記帳 App——意圖");

    // 外部刪掉正在看的檔，輪詢跑一次。
    fs.files.delete("dossiers/記帳 App/intent.md");
    await act(async () => {
      capturedTick!();
    });
    expect(await screen.findByText(CABINET_COPY.deletedPlaceholder)).toBeTruthy();
    expect(screen.getByTestId("reading-pane")).toBeTruthy(); // 版面還在
  });
});

describe("FileCabinet 切換競態最後選擇者贏（e2e 第 14 條）", () => {
  it("快速連點兩檔、慢回應的先到也不覆蓋，只呈現最後點的", async () => {
    const fs = new FakeFs(seedOneDossier());
    renderCabinet(fs);
    await screen.findByText("記帳 App");
    fs.setManualReads(true);

    fireEvent.click(screen.getByText("意圖 intent")); // 先點 A
    fireEvent.click(screen.getByText("索引 README")); // 再點 B（最後選擇者）

    // 先讓「慢的 A」回來，再讓 B 回來——B 必須贏。
    await act(async () => {
      fs.drainRead("dossiers/記帳 App/README.md", "# 索引\n\nREADME 內容");
      fs.drainRead("dossiers/記帳 App/intent.md", "# 家庭記帳 App——意圖\n\nintent 內容");
    });
    const pane = screen.getByTestId("reading-pane");
    expect(within(pane).getByText("索引")).toBeTruthy();
    expect(within(pane).queryByText(/intent 內容/)).toBeNull();
  });
});

describe("FileCabinet H1 manifest 鍵路徑逃逸（安全）", () => {
  it("鍵帶 ../ 與真實檔同名 → 標為無效、不偽裝正常圖、點擊不讀卷宗外檔案", async () => {
    const fs = new FakeFs({
      "dossiers/d/.design/diagrams.json": JSON.stringify({
        "../../secrets/00-bridge.scene.json": { name: "開場橋接圖" },
      }),
      "dossiers/d/diagrams/00-bridge.scene.json": GOOD_SCENE, // 卷宗內真實檔
      "dossiers/secrets/00-bridge.scene.json": '{"elements":[{"id":"leak"}]}', // 卷宗外的檔
    });
    const readSpy = vi.spyOn(fs, "readFile");
    const { onOpenDiagram } = renderCabinet(fs);
    await screen.findByText("d");

    // 標為無效（顯示原始鍵＋無效標記），不採信友善名「開場橋接圖」冒充正常圖。
    expect(screen.getByText(CABINET_COPY.orphanInvalid)).toBeTruthy();
    const invalidRow = screen.getByText(CABINET_COPY.orphanInvalid).closest("div") as HTMLElement;
    expect(within(invalidRow).queryByText("開場橋接圖")).toBeNull();

    // 點無效登記那列（非按鈕）不觸發載回；整個流程從未讀取卷宗外或含 .. 的路徑。
    fireEvent.click(screen.getByText("../../secrets/00-bridge.scene.json"));
    await act(async () => {});
    expect(onOpenDiagram).not.toHaveBeenCalled();
    for (const call of readSpy.mock.calls) {
      expect(call[0].path).not.toContain("secrets");
      expect(call[0].path).not.toContain("..");
    }
  });
});

describe("FileCabinet M2 點圖與刪除交錯", () => {
  it("點圖時場景檔剛好被刪 → 顯示刪除佔位（非壞檔提示），不載回", async () => {
    const fs = new FakeFs(seedOneDossier());
    const { onOpenDiagram } = renderCabinet(fs);
    await screen.findByText("開場橋接圖（近似）");
    fs.files.delete("dossiers/記帳 App/diagrams/00-bridge.scene.json"); // 交錯刪除
    fireEvent.click(screen.getByText("開場橋接圖（近似）"));
    expect(await screen.findByText(CABINET_COPY.deletedPlaceholder)).toBeTruthy();
    expect(onOpenDiagram).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull(); // 不是 badScene
  });
});

describe("FileCabinet L2 目錄讀取失敗 vs 零卷宗", () => {
  it("根目錄 readdir 失敗（非 not-found）→ 誠實報錯，不冒充空狀態", async () => {
    const fs = new FakeFs(seedOneDossier());
    fs.failReaddirPaths.add("dossiers");
    renderCabinet(fs);
    expect(await screen.findByText(CABINET_COPY.listingError)).toBeTruthy();
    expect(screen.queryByText(CABINET_COPY.emptyDossiers)).toBeNull();
  });
});

describe("FileCabinet 分享匯出（FR-27 整包 / FR-23 單檔）", () => {
  it("頂欄分享匯出整包卷宗的所有檔", async () => {
    const fs = new FakeFs(seedOneDossier());
    const { share } = renderCabinet(fs);
    await screen.findByText("記帳 App");
    fireEvent.click(screen.getByRole("button", { name: /分享匯出/ }));
    await waitFor(() => expect(share.share).toHaveBeenCalledTimes(1));
    const opts = share.share.mock.calls[0][0];
    expect(Array.isArray(opts.files)).toBe(true);
    expect(opts.files.length).toBeGreaterThan(1); // 整包多檔
  });
});
