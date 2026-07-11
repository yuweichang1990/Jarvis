// 連線狀態 useConnectionStatus（T-24，e2e 翻譯表第 8 條的兩級行為）。
//
// 白話：這個 hook 盯著「有沒有網路」，把它翻成三態給橫幅用——
//   online（正常）→ offline（斷線，常駐）→ 網路回來時先進 recovering（短暫），
//   等一小段時間（預設 3 秒）自動回 online，對應舊 e2e「恢復自動收」。
// 所有對外界的接觸（讀 navigator.onLine、監聽 window 的 online/offline、計時器）都做成可注入，
// 測試給假件手動觸發，不靠真計時器也不靠真事件。
import { useEffect, useRef, useState } from "react";
import type { ConnectionStatus } from "./globalUiTypes";

/** 網路事件的兩個處理器（由本 hook 提供，環境負責在真事件發生時呼叫）。 */
export interface ConnectionHandlers {
  onOnline: () => void;
  onOffline: () => void;
}

/** 可注入的環境面：預設接瀏覽器；測試注入假件。 */
export interface ConnectionEnv {
  /** 目前是否連線（預設 navigator.onLine）。 */
  getOnline?: () => boolean;
  /** 訂閱 online/offline 事件，回傳取消訂閱函式（預設接 window 事件）。 */
  subscribe?: (handlers: ConnectionHandlers) => () => void;
  /** 排一個一次性計時器，回傳取消函式（預設 setTimeout）。 */
  setTimer?: (fn: () => void, ms: number) => () => void;
  /** 恢復提示自動收起前的停留毫秒（預設 3000，對應舊 e2e 的 3 秒提示級）。 */
  recoverMs?: number;
}

const DEFAULT_RECOVER_MS = 3000;

function defaultSubscribe(handlers: ConnectionHandlers): () => void {
  const on = (): void => handlers.onOnline();
  const off = (): void => handlers.onOffline();
  window.addEventListener("online", on);
  window.addEventListener("offline", off);
  return () => {
    window.removeEventListener("online", on);
    window.removeEventListener("offline", off);
  };
}

function defaultTimer(fn: () => void, ms: number): () => void {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
}

export function useConnectionStatus(env: ConnectionEnv = {}): ConnectionStatus {
  const getOnline = env.getOnline ?? (() => navigator.onLine);
  const [status, setStatus] = useState<ConnectionStatus>(() => (getOnline() ? "online" : "offline"));

  // env 放進 ref：effect 只訂閱一次（元件生命週期內只掛一組事件監聽），不因每次 render 重掛。
  const envRef = useRef(env);
  envRef.current = env;

  useEffect(() => {
    const current = envRef.current;
    const subscribe = current.subscribe ?? defaultSubscribe;
    const setTimer = current.setTimer ?? defaultTimer;
    const recoverMs = current.recoverMs ?? DEFAULT_RECOVER_MS;
    let cancelTimer: (() => void) | null = null;

    const clearTimer = (): void => {
      if (cancelTimer) {
        cancelTimer();
        cancelTimer = null;
      }
    };

    const handlers: ConnectionHandlers = {
      onOffline: () => {
        clearTimer();
        setStatus("offline");
      },
      onOnline: () => {
        setStatus((prev) => {
          if (prev === "online") return prev; // 本來就在線，不報喜
          clearTimer();
          cancelTimer = setTimer(() => setStatus("online"), recoverMs); // 停留後自動收
          return "recovering";
        });
      },
    };

    const unsubscribe = subscribe(handlers);
    return () => {
      unsubscribe();
      clearTimer();
    };
  }, []);

  return status;
}
