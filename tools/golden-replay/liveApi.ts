// golden-replay：真模型 ApiPort（--live 模式）。
// 包 packages/app 的正式 ApiClient（護欄齊備：絕不重試、用量累計、快取計費），
// 金鑰讀環境變數 ANTHROPIC_API_KEY——工具本身不存鑰、不印鑰。

import { createApiClient } from "../../packages/app/src/api-client";
import type { ApiPort, EngineStreamRequest } from "../../packages/core/src/engine/types";

export function makeLiveApi(): ApiPort {
  const key = process.env.ANTHROPIC_API_KEY;
  if (key === undefined || key.length === 0) {
    throw new Error("--live 需要環境變數 ANTHROPIC_API_KEY（工具不落地保存金鑰）");
  }
  const client = createApiClient({ keyProvider: async () => key });
  return {
    // EngineStreamRequest 的 messages 是 {role, content:string}，屬官方 MessageParam 的合法子集。
    streamMessage: (req: EngineStreamRequest) =>
      client.streamMessage(req as Parameters<typeof client.streamMessage>[0]),
    getSessionUsage: () => client.getSessionUsage(),
  };
}
