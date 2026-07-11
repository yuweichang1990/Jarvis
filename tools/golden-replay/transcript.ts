// golden-replay：逐字稿解析。
// 讀 tests/dialogues/*.md 的「| # | 使用者說 |」表格，取出逐輪使用者發言。
// 只認第一欄是整數的資料列；表頭與分隔列自然被排除。

import { readFileSync } from "node:fs";

export interface TranscriptTurn {
  turn: number;
  userText: string;
}

export function parseTranscript(mdPath: string): TranscriptTurn[] {
  const lines = readFileSync(mdPath, "utf-8").split(/\r?\n/);
  const turns: TranscriptTurn[] = [];
  for (const line of lines) {
    const m = line.match(/^\|\s*(\d+)\s*\|(.+)\|\s*$/);
    if (m === null) continue;
    const text = m[2].trim();
    if (text.length === 0) continue;
    turns.push({ turn: Number(m[1]), userText: text });
  }
  if (turns.length === 0) {
    throw new Error(`逐字稿裡找不到任何「| 編號 | 發言 |」資料列：${mdPath}`);
  }
  return turns;
}
