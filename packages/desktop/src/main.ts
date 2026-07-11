// jarvis Windows 桌面殼主行程（X-03，ADR-15）。
// 薄殼只做四件事：開安全視窗載 app dist、掛白名單 IPC（檔案／金鑰／挑資料夾／檔案總管）、
// O-1 防線（jarvis 專屬子資料夾＋開卷快照）、e2e 測試模式（僅限環境變數明確開啟）。
// 注意：本檔不得出現橋的全域識別字（守門規則 (f)）——那個名字只活在 preload。
import { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell } from "electron";
import { promises as fsp } from "node:fs";
import * as path from "node:path";
import { createBridgeFsCore } from "./bridgeFs";
import type { BridgeFsApi } from "./protocol";
import { bridgeFail, bridgeOk, type BridgeResult } from "./protocol";
import { createNodeIo, walkFilesRelative } from "./nodeIo";
import { createO1Policy } from "./o1Policy";
import { isRegisteredDossierPath } from "./dossierRegistry";
import { createSecureStoreCore } from "./secureStore";
import { resolveRevealTarget } from "./revealTarget";

const JARVIS_SUBFOLDER = "jarvis"; // O-1：一律在使用者挑的資料夾下自建專屬子資料夾當卷宗根

// 內容安全政策：與 app/index.html 的 meta 逐字同一份。核心是 connect-src 只允 api.anthropic.com，
// 讓被注入的腳本無處 fetch 外送金鑰；form-action 'none' 再堵「用 <form> submit 把金鑰送去外站」
// 這條旁門（connect-src 管不到表單送出）。script-src 放行 'unsafe-eval' 是因為 schema 驗證器
// （Ajv）用 new Function 編譯驗證函式；外送防線不靠 script-src 收斂，而靠 connect/form-action。
//
// 生效層次（誠實說明，安全複審 LOW-1）：實際載入走 file://，此回應標頭對 file:// 文件多半「不」
// 觸發，真正生效的是 index.html 的 meta CSP；本標頭是 http(s) 子資源的縱深防禦，兩者同字串，
// 只會交集收緊、不會互相放寬。
const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://api.anthropic.com; " +
  "worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

// ── 測試模式（僅環境變數明確開啟；生產路徑完全不存在） ──
const e2eScriptJson = process.env.JARVIS_E2E_TURNS;
const testRootOverride = process.env.JARVIS_DESKTOP_ROOT;
const testUserDataOverride = process.env.JARVIS_DESKTOP_USERDATA;
if (testUserDataOverride !== undefined && testUserDataOverride !== "") {
  app.setPath("userData", testUserDataOverride);
}

interface RootState {
  rootAbs: string;
  fsCore: BridgeFsApi;
}

let rootState: RootState | null = null;

/** 以 base 資料夾初始化（或切換）卷宗根：建 jarvis 子資料夾、拍開卷快照、重建核心。 */
async function initRoot(baseAbs: string): Promise<RootState> {
  const rootAbs = path.join(baseAbs, JARVIS_SUBFOLDER).replace(/\\/g, "/");
  await fsp.mkdir(rootAbs, { recursive: true });
  // O-1 圈禁前提：卷宗根本身不能是符號連結或 junction（安全複審 MEDIUM-3）。mkdir recursive 對
  // 已存在的目錄靜默成功，若那其實是連結，之後所有讀寫都落到連結指向的外部、圈禁失效。開卷前先
  // lstat 根本身，是 reparse point 就拒絕初始化（assertNoReparse 只查根「之下」各層，補這一層）。
  if ((await fsp.lstat(rootAbs)).isSymbolicLink()) {
    throw new Error(`卷宗根是符號連結或 junction，拒絕使用（O-1 圈禁無法保證）：${rootAbs}`);
  }
  const preexisting = await walkFilesRelative(rootAbs);
  const policy = createO1Policy(preexisting, isRegisteredDossierPath);
  const fsCore = createBridgeFsCore({ io: createNodeIo(), rootAbs, policy });
  const state = { rootAbs, fsCore };
  rootState = state;
  return state;
}

function requireRoot(): RootState {
  if (rootState === null) throw new Error("卷宗根尚未初始化");
  return rootState;
}

// ── 金鑰面（safeStorage／DPAPI；密文落 userData 下的單一小檔） ──
function cipherFileAbs(): string {
  return path.join(app.getPath("userData"), "jarvis-key.bin");
}

const secureStore = createSecureStoreCore({
  isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
  encryptString: (plain) => new Uint8Array(safeStorage.encryptString(plain)),
  decryptString: (cipher) => safeStorage.decryptString(Buffer.from(cipher)),
  async readCipher() {
    try {
      return new Uint8Array(await fsp.readFile(cipherFileAbs()));
    } catch {
      return null;
    }
  },
  async writeCipher(cipher) {
    await fsp.mkdir(path.dirname(cipherFileAbs()), { recursive: true });
    await fsp.writeFile(cipherFileAbs(), Buffer.from(cipher));
  },
  async removeCipher() {
    try {
      await fsp.unlink(cipherFileAbs());
    } catch {
      /* 不存在即目標狀態 */
    }
  },
});

// ── IPC 白名單（preload 只能打這些頻道；handler 一律回 BridgeResult，不讓例外過橋） ──
function registerIpc(): void {
  const fsOps = ["writeFile", "rename", "mkdir", "deleteFile", "readdir", "readFile", "stat"] as const;
  for (const op of fsOps) {
    ipcMain.handle(`jarvis:fs:${op}`, async (_event, payload): Promise<BridgeResult<unknown>> => {
      try {
        return await requireRoot().fsCore[op](payload);
      } catch (err) {
        return bridgeFail("IO", err instanceof Error ? err.message : String(err));
      }
    });
  }
  ipcMain.handle("jarvis:key:load", () => secureStore.load());
  ipcMain.handle("jarvis:key:save", (_e, value: string) => secureStore.save(value));
  ipcMain.handle("jarvis:key:remove", () => secureStore.remove());

  ipcMain.handle("jarvis:pickFolder", async (): Promise<BridgeResult<string | null>> => {
    try {
      const result = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
      if (result.canceled || result.filePaths.length === 0) return bridgeOk(null);
      const state = await initRoot(result.filePaths[0]);
      return bridgeOk(state.rootAbs);
    } catch (err) {
      return bridgeFail("IO", err instanceof Error ? err.message : String(err));
    }
  });

  ipcMain.handle("jarvis:reveal", async (_e, rel: string | undefined): Promise<BridgeResult<null>> => {
    try {
      const target = resolveRevealTarget(requireRoot().rootAbs, rel);
      const osPath = target.replace(/\//g, "\\");
      const state = await createNodeIo().exists(target);
      if (state === "directory") await shell.openPath(osPath);
      else shell.showItemInFolder(osPath);
      return bridgeOk(null);
    } catch (err) {
      return bridgeFail("IO", err instanceof Error ? err.message : String(err));
    }
  });
}

// ── 視窗與安全基線（ADR-15 決定 3） ──
function appDistIndex(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "app-dist", "index.html")
    : path.join(__dirname, "..", "..", "app", "dist", "index.html");
}

async function createWindow(): Promise<void> {
  const additionalArguments: string[] = [];
  if (e2eScriptJson !== undefined && e2eScriptJson !== "") {
    additionalArguments.push(`--jarvis-e2e-script=${encodeURIComponent(e2eScriptJson)}`);
  }
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments,
    },
  });

  // 導航鎖：渲染端永遠只載本地 app；任何往外導航或開新窗一律擋下。
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  const loadOptions = e2eScriptJson !== undefined && e2eScriptJson !== "" ? { query: { e2e: "1" } } : undefined;
  await win.loadFile(appDistIndex(), loadOptions);
}

app.whenReady().then(async () => {
  // 權限請求（鏡頭、麥克風、地理位置…）一律預設拒絕——桌面殼沒有任何功能需要它們。
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

  // 每個回應都釘上 CSP 標頭（含 file:// 載入的網頁本身）；擋掉金鑰被注入腳本外送的通道。
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [CONTENT_SECURITY_POLICY],
      },
    });
  });

  const base = testRootOverride !== undefined && testRootOverride !== "" ? testRootOverride : app.getPath("documents");
  await initRoot(base);
  registerIpc();
  await createWindow();
});

app.on("window-all-closed", () => {
  app.quit();
});
