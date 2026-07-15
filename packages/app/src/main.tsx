import React from "react";
import ReactDOM from "react-dom/client";
// 設計 token（三層 CSS 變數表）從入口載入：main.tsx 只有 Vite 走，node 環境的
// smoke 測試 import 的是 App.tsx，不會踩到 css（決策 2026-07-12 revoke-theme-exemption）。
import "./ui/tokens.css";
import { App } from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
