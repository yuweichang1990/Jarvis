// 組裝層（T-25）：把 repo 共用資產 assets/ 接成引擎的 AssetsPort 與 GuidePort。
//
// 白話：引擎需要三種資料——路由規則表、圖目錄、還有「當下階段該怎麼引導」的
// StageGuide。技能形態直接讀檔案系統；app 打包後沒有檔案系統可讀，所以這裡用
// Vite 的靜態載入（import 與 import.meta.glob）把資產「烤進」bundle：
// 建置期就固定內容，瀏覽器端零檔案 IO、資產壞掉建置就炸（fail-closed 提早）。
import type { EngineDeps } from "jarvis-core/src/engine";
import rulesJson from "../../../../assets/router-rules.json";
import catalogJson from "../../../../assets/catalog.json";

type AssetsPort = EngineDeps["assets"];
type GuidePort = EngineDeps["guides"];
type StageGuideShape = Awaited<ReturnType<GuidePort["loadGuide"]>>;

// 圖指引（markdown 原文）：懶載入，起草輪才拉那一張的指引。
const diagramGuideModules = import.meta.glob("../../../../assets/diagram-guides/*.md", {
  query: "?raw",
  import: "default",
});

// 階段引導：同一階段可能有多個版本檔（v2.json、v3.json…），載入時挑數字最大的版本
// （與 core stageGuide 的版本挑選語意一致：數字比較，非字典序）。
// 目錄有兩層：stage-guides/<half>/<stageId>/vN.json（half＝intent 或 architecture）。
const stageGuideModules = import.meta.glob("../../../../assets/stage-guides/*/*/v*.json", {
  import: "default",
});

export function createAssetsPort(): AssetsPort {
  return {
    rules: rulesJson as AssetsPort["rules"],
    catalog: catalogJson as AssetsPort["catalog"],
    async diagramGuide(catalogId: string): Promise<string> {
      const key = Object.keys(diagramGuideModules).find((p) => p.endsWith(`/${catalogId}.md`));
      if (key === undefined) {
        throw new Error(`找不到圖指引：${catalogId}（assets/diagram-guides/ 沒有這一張）`);
      }
      return (await diagramGuideModules[key]()) as string;
    },
  };
}

const REQUIRED_GUIDE_FIELDS = ["stageId", "goal", "notGoals", "referenceQuestions", "hardRails", "fallback"] as const;

export function createGuidePort(): GuidePort {
  return {
    async loadGuide(stageId) {
      const candidates = Object.keys(stageGuideModules)
        .map((path) => {
          const m = path.match(new RegExp(`/stage-guides/[^/]+/${stageId}/v(\\d+)\\.json$`));
          return m === null ? null : { path, version: Number(m[1]) };
        })
        .filter((c): c is { path: string; version: number } => c !== null)
        .sort((a, b) => b.version - a.version);
      if (candidates.length === 0) {
        throw new Error(`找不到階段引導：${stageId}（assets/stage-guides/ 沒有這個階段）`);
      }
      const guide = (await stageGuideModules[candidates[0].path]()) as StageGuideShape;
      for (const field of REQUIRED_GUIDE_FIELDS) {
        if (!(field in guide)) {
          throw new Error(`階段引導 ${stageId} 缺必填欄位 ${field}（fail-closed，不拿壞資料湊合）`);
        }
      }
      return guide;
    },
  };
}
