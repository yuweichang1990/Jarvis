// 語音埠轉接層（T-27）：把兩種真實底層各自轉成 SpeechPort 形狀。
//
// 白話：iPad 走 Capacitor 語音辨識外掛（底層 SFSpeechRecognizer，zh-TW 即時逐字）；
// 桌機退化走瀏覽器內建的 Web Speech（Chrome 有、多數其他桌機瀏覽器沒有）；兩者都沒有
// 就回 null——UI 據此把語音鍵整顆藏起來、輸入列照常打字（02-components §3.11）。
//
// 外掛套件裝在 packages/shell；app 這邊刻意只定義「結構相符」的最小型別
// （CapacitorSpeechPluginLike），由組裝層把真外掛物件注入——比照 key-vault 的
// KeychainPluginLike 先例，app 原始碼不直接依賴外掛套件。

import type { SpeechPort } from "./types";

/** @capacitor-community/speech-recognition 的最小結構形狀（只列用得到的方法）。 */
export interface CapacitorSpeechPluginLike {
  available(): Promise<{ available: boolean }>;
  start(options?: {
    language?: string;
    partialResults?: boolean;
    popup?: boolean;
  }): Promise<{ matches?: string[] }>;
  stop(): Promise<void>;
  checkPermissions(): Promise<{ speechRecognition: string }>;
  requestPermissions(): Promise<{ speechRecognition: string }>;
  addListener(
    eventName: "partialResults",
    listenerFunc: (data: { matches: string[] }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: "listeningState",
    listenerFunc: (data: { status: "started" | "stopped" }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  removeAllListeners(): Promise<void>;
}

/** iPad 原生外掛 → SpeechPort。 */
export function capacitorSpeechPort(plugin: CapacitorSpeechPluginLike): SpeechPort {
  // H1：外掛的 start 在 partialResults 模式下早早 resolve（原生 Plugin.swift 行為），
  // 辨識途中被系統中止不會讓那顆已 resolve 的 promise 再 reject——對它掛 .catch 只兜得到
  // 「起步當下」就失敗的情況。真正的中途訊號是 listeningState 轉 "stopped"：非我方 end()
  // 主動觸發的 stopped 一律視為辨識中斷、轉 onError（fail-closed 顯示「沒聽清楚」話術）。
  let endedByUs = false;
  return {
    async available() {
      return (await plugin.available()).available;
    },
    async ensurePermission() {
      const state = (await plugin.checkPermissions()).speechRecognition;
      if (state === "granted") return true;
      return (await plugin.requestPermissions()).speechRecognition === "granted";
    },
    async begin(lang, handlers) {
      endedByUs = false;
      await plugin.addListener("partialResults", (data) => {
        handlers.onText(data.matches?.[0] ?? "");
      });
      await plugin.addListener("listeningState", (data) => {
        if (data.status === "stopped" && !endedByUs) {
          handlers.onError(new Error("recognition stopped by system"));
        }
      });
      plugin
        .start({ language: lang, partialResults: true, popup: false })
        .catch((err: unknown) => handlers.onError(err)); // 只兜起步失敗（見上）
    },
    async end() {
      endedByUs = true; // 先立旗標——stop() 觸發的 stopped 廣播不得誤報錯
      await plugin.stop();
      await plugin.removeAllListeners();
    },
  };
}

/** Web Speech（桌機退化）用得到的最小結構形狀。 */
export interface WebSpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}

export interface WebSpeechWindowLike {
  SpeechRecognition?: new () => WebSpeechRecognitionLike;
  webkitSpeechRecognition?: new () => WebSpeechRecognitionLike;
}

/** 桌機 Web Speech → SpeechPort。 */
export function webSpeechPort(win: WebSpeechWindowLike): SpeechPort {
  const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  let active: WebSpeechRecognitionLike | null = null;
  return {
    async available() {
      return Ctor !== undefined;
    },
    async ensurePermission() {
      // Web Speech 的權限對話由瀏覽器在 start() 時觸發；被拒會走 onerror("not-allowed")。
      return Ctor !== undefined;
    },
    async begin(lang, handlers) {
      if (Ctor === undefined) {
        handlers.onError(new Error("Web Speech not supported"));
        return;
      }
      const recognition = new Ctor();
      recognition.lang = lang;
      recognition.interimResults = true;
      recognition.continuous = true;
      recognition.onresult = (event) => {
        let text = "";
        for (let i = 0; i < event.results.length; i += 1) {
          text += event.results[i]?.[0]?.transcript ?? "";
        }
        handlers.onText(text);
      };
      recognition.onerror = (event) => handlers.onError(new Error(event.error));
      recognition.start();
      active = recognition;
    },
    async end() {
      active?.stop();
      active = null;
    },
  };
}

/**
 * 挑語音埠：原生外掛優先，其次 Web Speech，兩者皆無回 null（語音鍵隱藏、純打字）。
 * 偵測全靠注入參數，方便測試與組裝層控制。
 */
export function pickSpeechPort(deps: {
  capacitorPlugin?: CapacitorSpeechPluginLike;
  speechWindow?: WebSpeechWindowLike;
}): SpeechPort | null {
  if (deps.capacitorPlugin) return capacitorSpeechPort(deps.capacitorPlugin);
  const win = deps.speechWindow;
  if (win && (win.SpeechRecognition ?? win.webkitSpeechRecognition)) return webSpeechPort(win);
  return null;
}
