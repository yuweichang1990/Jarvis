// jarvis 桌面殼 preload（X-03）：唯一准出現橋全域識別字的殼側檔案（守門規則 (f)）。
// 以 contextBridge 暴露白名單方法——渲染端拿到的是「結果物件」協定（見 protocol.ts），
// 每個方法只轉呼叫一條固定的 IPC 頻道，不暴露 ipcRenderer 本體、不暴露任何 Node 能力。
import { contextBridge, ipcRenderer } from "electron";

const invoke = (channel: string, ...args: unknown[]): Promise<unknown> => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld("jarvisDesktop", {
  platform: "windows",
  fs: {
    writeFile: (payload: unknown) => invoke("jarvis:fs:writeFile", payload),
    rename: (payload: unknown) => invoke("jarvis:fs:rename", payload),
    mkdir: (payload: unknown) => invoke("jarvis:fs:mkdir", payload),
    deleteFile: (payload: unknown) => invoke("jarvis:fs:deleteFile", payload),
    readdir: (payload: unknown) => invoke("jarvis:fs:readdir", payload),
    readFile: (payload: unknown) => invoke("jarvis:fs:readFile", payload),
    stat: (payload: unknown) => invoke("jarvis:fs:stat", payload),
  },
  secureStore: {
    load: () => invoke("jarvis:key:load"),
    save: (value: string) => invoke("jarvis:key:save", value),
    remove: () => invoke("jarvis:key:remove"),
  },
  pickFolder: () => invoke("jarvis:pickFolder"),
  revealInFolder: (rel: string) => invoke("jarvis:reveal", rel),
});

// e2e 測試縫（僅測試模式）：主行程在測試時以 additionalArguments 帶進預錄腳本；
// 生產模式沒有這個參數，這段完全不動作。腳本要在頁面載入前就位（e2eSeam 的啟用條件）。
const e2eArg = process.argv.find((arg) => arg.startsWith("--jarvis-e2e-script="));
if (e2eArg !== undefined) {
  const json = decodeURIComponent(e2eArg.slice("--jarvis-e2e-script=".length));
  contextBridge.exposeInMainWorld("__jarvisE2E", JSON.parse(json));
}
