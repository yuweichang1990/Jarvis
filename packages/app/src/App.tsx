// App 入口路由（T-25 組裝層）：預設進主殼（AppShell），#/spike 保留 T-05 的
// pen-only 試跑頁。兩者都 lazy 載入——importApp（smoke 測試、node 環境）不會
// 牽動 Excalidraw 或引擎組裝。
import { lazy, Suspense, useSyncExternalStore } from "react";

const SpikePage = lazy(() => import("./spike/SpikePage"));
const AppShell = lazy(() => import("./app-shell/AppShell").then((m) => ({ default: m.AppShell })));

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function getHash(): string {
  return typeof window === "undefined" ? "" : window.location.hash;
}

export function App() {
  const hash = useSyncExternalStore(subscribeToHash, getHash, () => "");

  if (hash === "#/spike") {
    return (
      <Suspense fallback={<div>載入 spike 畫布中…</div>}>
        <SpikePage />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<div>jarvis 啟動中…</div>}>
      <AppShell />
    </Suspense>
  );
}
