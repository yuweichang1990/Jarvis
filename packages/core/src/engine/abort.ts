// D1 真取消的中止語意（AbortSignal 端到端）。
//
// 白話：使用者喊停（例如面板卸載）時，引擎不能只是「不再聽」，還要「真的收手」——
// 不再拉上游事件、不再發下一個模型呼叫、本輪不存狀態。收手有邊界：最後一個看哨點
// 在起草串流結束後、上畫開始前；一旦開始上畫（drawCommit 的 paintDraft 起跑）就
// 不再看哨——畫布是真相源，該輪照常走完落盤與存狀態。這裡定義收手用的兩樣小工具：
//   - TurnAbortedError：「這輪是被使用者叫停的」的專屬記號。它不是 API 失敗——
//     呼叫端（app 的 turnDriver）看到它要安靜收尾，不得走錯誤保底話術。
//   - throwIfAborted：各步邊界的哨兵——signal 已響就丟 TurnAbortedError，一行收手。

/** 使用者中止本輪的記號（不是失敗）：訊息僅供日誌，永不直接給人看。 */
export class TurnAbortedError extends Error {
  constructor(message = "turn aborted by caller") {
    super(message);
    this.name = "TurnAbortedError";
  }
}

/** 中止哨兵：signal 已響就丟 TurnAbortedError；沒帶 signal 或還沒響就安靜通過。 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new TurnAbortedError();
}
