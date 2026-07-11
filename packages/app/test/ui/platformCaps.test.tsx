// @vitest-environment jsdom
//
// X-04 UI 能力適配測試（規劃 §4.4／§4.5／§4.9）：
//   1. 金鑰保存位置的話術跟著平台講實話——web 沿用既有弱儲存警語（一字不改），
//      iOS 講鑰匙圈、Android 講金鑰庫、Windows 講帳戶綁定加密；未傳 platform 時維持舊二分行為（相容）。
//   2. 語音整組不存在的平台（Windows）在設定頁講「直接打字」；有原生語音或 web（執行期偵測）不越權猜。
//      話術不得宣告模式切換（不變式 11）。
//   3. 檔案櫃按鈕看能力出現：有 revealInFolder 才有「在檔案總管顯示」、有 share 才有分享——沒有能力就不出現，不裝死按鈕。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createKeyVault, createMemoryStorage } from "../../src/key-vault";
import { Settings } from "../../src/ui/Settings";
import { SettingsKeyPanel } from "../../src/ui/SettingsKeyPanel";
import { FileCabinet } from "../../src/ui/FileCabinet";
import { SETTINGS_COPY, type PreferencesStore } from "../../src/ui/settingsTypes";
import {
  KEY_STORAGE_NOTES,
  REVEAL_IN_FOLDER_LABEL,
  VOICE_UNAVAILABLE_HINT,
  shouldShowTypingHint,
} from "../../src/ui/platformCopy";
import type { FileInfo, PlatformCaps } from "../../src/platform/types";

afterEach(cleanup);

function makeVault() {
  return createKeyVault({ storage: createMemoryStorage(), probe: vi.fn(async () => "ok" as const) });
}

const memStore = (): PreferencesStore => ({ load: async () => null, save: async () => {} });

/** §4.9 的能力表樣本：只填測試在乎的欄位差異。 */
const CAPS_WINDOWS: PlatformCaps = {
  realFileSystem: true,
  secureKeyStore: true,
  nativeVoice: false,
  share: false,
  revealInFolder: true,
};
const CAPS_IOS: PlatformCaps = { ...CAPS_WINDOWS, nativeVoice: true, share: true, revealInFolder: false };
const CAPS_WEB: PlatformCaps = {
  realFileSystem: false,
  secureKeyStore: false,
  nativeVoice: false,
  share: false,
  revealInFolder: false,
};

describe("X-04 金鑰保存位置的平台別話術（§4.4）", () => {
  it("web：沿用既有弱儲存警語，一字不改（既有測試與 e2e 文案不動）", () => {
    expect(KEY_STORAGE_NOTES.web).toBe(SETTINGS_COPY.insecureStorageWarning);
    render(<SettingsKeyPanel vault={makeVault()} platform="web" />);
    expect(screen.getByText(SETTINGS_COPY.insecureStorageWarning)).toBeTruthy();
  });

  it("ios：講系統鑰匙圈與不進 iCloud", () => {
    render(<SettingsKeyPanel vault={makeVault()} platform="ios" />);
    expect(screen.getByText(KEY_STORAGE_NOTES.ios)).toBeTruthy();
  });

  it("android：講系統金鑰庫", () => {
    render(<SettingsKeyPanel vault={makeVault()} platform="android" />);
    expect(screen.getByText(KEY_STORAGE_NOTES.android)).toBeTruthy();
  });

  it("windows：講 Windows 帳戶綁定加密", () => {
    render(<SettingsKeyPanel vault={makeVault()} platform="windows" />);
    expect(screen.getByText(KEY_STORAGE_NOTES.windows)).toBeTruthy();
  });

  it("未傳 platform：維持舊二分行為（insecureKeyStorage 未設→不顯示警語）", () => {
    render(<SettingsKeyPanel vault={makeVault()} />);
    expect(screen.queryByText(SETTINGS_COPY.insecureStorageWarning)).toBeNull();
  });
});

describe("X-04 語音缺席的誠實說明（§4.5、不變式 11）", () => {
  it("windows（平台層面無語音）：設定頁顯示「直接打字」說明", () => {
    render(
      <Settings vault={makeVault()} store={memStore()} platform="windows" caps={CAPS_WINDOWS} />,
    );
    expect(screen.getByText(VOICE_UNAVAILABLE_HINT)).toBeTruthy();
  });

  it("ios（有原生語音）：不顯示", () => {
    render(<Settings vault={makeVault()} store={memStore()} platform="ios" caps={CAPS_IOS} />);
    expect(screen.queryByText(VOICE_UNAVAILABLE_HINT)).toBeNull();
  });

  it("web（Web Speech 屬執行期偵測）：設定頁不越權猜、不顯示", () => {
    render(<Settings vault={makeVault()} store={memStore()} platform="web" caps={CAPS_WEB} />);
    expect(screen.queryByText(VOICE_UNAVAILABLE_HINT)).toBeNull();
  });

  it("判斷函式與話術紀律：shouldShowTypingHint 只在非 web 且無原生語音時真；話術不含「切換」「模式」字樣", () => {
    expect(shouldShowTypingHint("windows", CAPS_WINDOWS)).toBe(true);
    expect(shouldShowTypingHint("ios", CAPS_IOS)).toBe(false);
    expect(shouldShowTypingHint("android", { ...CAPS_IOS })).toBe(false);
    expect(shouldShowTypingHint("web", CAPS_WEB)).toBe(false);
    expect(VOICE_UNAVAILABLE_HINT).not.toMatch(/切換|模式/);
  });
});

// ─── 檔案櫃：能力開關 ────────────────────────────────────────────
// 迷你假檔案系統：一份卷宗、一個 markdown 檔，夠讓列表長出 activeDossier 即可。

function miniFsSeed(): Map<string, string> {
  return new Map([
    ["dossiers/記帳 App/intent.md", "# 意圖\n\n全家共用的記帳 App。"],
  ]);
}

function fileInfo(name: string, type: "file" | "directory", uri: string): FileInfo {
  return { name, type, uri, size: 0, mtime: 0 };
}

function miniFs(seed: Map<string, string>) {
  return {
    async readdir(options: { path: string }): Promise<{ files: FileInfo[] }> {
      const prefix = `${options.path}/`;
      const dirs = new Set<string>();
      const names = new Set<string>();
      for (const path of seed.keys()) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash === -1) names.add(rest);
        else dirs.add(rest.slice(0, slash));
      }
      return {
        files: [
          ...[...dirs].map((n) => fileInfo(n, "directory", `${prefix}${n}`)),
          ...[...names].map((n) => fileInfo(n, "file", `${prefix}${n}`)),
        ],
      };
    },
    async readFile(options: { path: string }): Promise<{ data: string }> {
      const data = seed.get(options.path);
      if (data === undefined) {
        const err = new Error(`NotFound: ${options.path}`);
        err.name = "NotFoundError";
        throw err;
      }
      return { data };
    },
    async stat(options: { path: string }): Promise<FileInfo> {
      if (!seed.has(options.path)) {
        const err = new Error(`NotFound: ${options.path}`);
        err.name = "NotFoundError";
        throw err;
      }
      return fileInfo(options.path.split("/").pop() ?? "", "file", `file://${options.path}`);
    },
  };
}

function renderMiniCabinet(extra: Record<string, unknown> = {}) {
  const props = {
    fs: miniFs(miniFsSeed()) as unknown as Parameters<typeof FileCabinet>[0]["fs"],
    root: "dossiers",
    onOpenDiagram: vi.fn(),
    ...extra,
  };
  render(<FileCabinet {...(props as unknown as Parameters<typeof FileCabinet>[0])} />);
}

describe("X-04 檔案櫃的能力開關（§4.9）", () => {
  it("有 revealInFolder：顯示「在檔案總管顯示」，點了以現行卷宗路徑呼叫", async () => {
    const revealInFolder = vi.fn(async () => {});
    renderMiniCabinet({ revealInFolder });
    await screen.findByText("記帳 App");
    fireEvent.click(screen.getByRole("button", { name: REVEAL_IN_FOLDER_LABEL }));
    await waitFor(() => expect(revealInFolder).toHaveBeenCalledWith("dossiers/記帳 App"));
  });

  it("沒有 revealInFolder（web／capacitor）：按鈕不出現", async () => {
    renderMiniCabinet();
    await screen.findByText("記帳 App");
    expect(screen.queryByRole("button", { name: REVEAL_IN_FOLDER_LABEL })).toBeNull();
  });

  it("沒有 share：分享按鈕不出現（不裝死按鈕）", async () => {
    renderMiniCabinet();
    await screen.findByText("記帳 App");
    expect(screen.queryByRole("button", { name: "分享匯出" })).toBeNull();
  });

  it("有 share：分享按鈕出現", async () => {
    const share = { canShare: vi.fn(async () => ({ value: true })), share: vi.fn(async () => ({})) };
    renderMiniCabinet({ share });
    await screen.findByText("記帳 App");
    expect(screen.getByRole("button", { name: "分享匯出" })).toBeTruthy();
  });
});
