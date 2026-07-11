// T-15 工具掛載（03-interfaces §5）：模型看得到的兩個工具，schema 照正典逐字。
// 掛載規則（宣告式，違反即為 bug）：report_signals 每輪必掛；emit_diagram 僅起草輪掛，
// 且該輪提示只含 router 已選定那一張圖的 diagram-guide——模型自始至終沒有機會選圖（ADR-1）。

import type { ToolDefinition } from "./types";

const PHASES = [
  "intent_open",
  "intent_clarify",
  "capability_split",
  "arch_design",
  "arch_drilldown",
  "ops",
] as const;

const INTENT_CATEGORIES = [
  "who_or_pain",
  "user_flow",
  "business_value",
  "capability",
  "structure",
  "interaction",
  "data",
  "lifecycle",
  "dependency",
  "ops_concern",
  "unclear",
] as const;

export function reportSignalsTool(): ToolDefinition {
  return {
    name: "report_signals",
    description: "每輪回報你對談話狀態的感知：階段、意圖分類、三軸成熟度。",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["phase", "intentCategory", "axisMaturity"],
      properties: {
        phase: { enum: [...PHASES] },
        intentCategory: { enum: [...INTENT_CATEGORIES] },
        axisMaturity: {
          type: "object",
          additionalProperties: false,
          required: ["problemAndAudience", "userFlow", "businessValue"],
          properties: {
            problemAndAudience: { type: "number", minimum: 0, maximum: 1 },
            userFlow: { type: "number", minimum: 0, maximum: 1 },
            businessValue: { type: "number", minimum: 0, maximum: 1 },
          },
        },
        tension: {
          type: "object",
          description:
            "選填：本輪感知到的使用者自相矛盾或風險點（2026-07-10 審查追補，見 docs/decisions/2026-07-10-report-signals-tension.md）",
          additionalProperties: false,
          required: ["severity", "statement"],
          properties: {
            severity: { enum: ["low", "medium", "high"] },
            statement: { type: "string", minLength: 1, maxLength: 200 },
          },
        },
        challengeAnswered: {
          type: "boolean",
          description: "選填：上一條已發出的質詰，使用者這輪是否有正面回應",
        },
      },
    },
  };
}

export function emitDiagramTool(): ToolDefinition {
  return {
    name: "emit_diagram",
    description: "照提示裡那一張圖的 diagram-guide，用使用者原話起草圖。",
    input_schema: {
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["format", "source", "title"],
          properties: {
            format: { const: "mermaid" },
            source: { type: "string", minLength: 1 },
            title: {
              type: "string",
              minLength: 1,
              description: "圖型名加主題，例如「橋接圖：全家記帳 App」（FR-40）",
            },
            legend: {
              type: "array",
              description: "用到非自明記號時的最小圖例（FR-40）",
              items: {
                type: "object",
                required: ["symbol", "meaning"],
                properties: { symbol: { type: "string" }, meaning: { type: "string" } },
              },
            },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["format", "elements", "title", "approxNote"],
          properties: {
            format: { const: "skeleton" },
            elements: {
              type: "array",
              minItems: 1,
              items: {
                type: "object",
                required: ["semanticKey", "type"],
                properties: { semanticKey: { type: "string", minLength: 1 } },
              },
            },
            title: { type: "string", minLength: 1 },
            legend: {
              type: "array",
              items: {
                type: "object",
                required: ["symbol", "meaning"],
                properties: { symbol: { type: "string" }, meaning: { type: "string" } },
              },
            },
            approxNote: {
              type: "string",
              minLength: 1,
              description: "skeleton 直出即為近似起草，必填一句安靜註記（ADR-12）",
            },
          },
        },
      ],
    },
  };
}
