// 對話面板 ChatPanel（T-21）。
//
// 白話：這是左半邊那塊聊天。它負責四件事，一件方法論都不自己做：
//   1. 把每則訊息顯示出來——AI 回覆逐段增量長出來（串流），一律用純文字渲染不 innerHTML。
//   2. 收使用者輸入——中文組字中按 Enter 不送出（isComposing），Shift+Enter 換行。
//   3. AI 回合中鎖住送出鍵、浮一枚進度膠囊（照五步進度換句，沒步驟訊號退「思考中」保底句），
//      並擋掉重送（防重送）。
//   4. 對外留一個「填入待確認文字」的把手，給語音（T-27）放開後把辨識稿塞進輸入框等確認。
//
// 邊界：面板不含方法論邏輯、不直接呼叫模型——「跑一輪」交給注入的 runTurn（02-components §3.12）。
// 話術文案集中在 chatPanelTypes.ts 的 CHAT_COPY，標「待主 agent 定稿」。
import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { CHAT_COPY, type ChatPanelHandle, type ChatPanelProps } from "./chatPanelTypes";
import { CommandPalette } from "./CommandPalette";
import { renderSafeText } from "./renderSafeText";
import { stepLabel } from "./stepCapsule";
import { TOKENS } from "./theme";
import { useChatTurns } from "./useChatTurns";
import { useFastLane } from "./useFastLane";

// compositionEnd 與確認鍵 Enter 在部分 IME／瀏覽器落在「同一次按鍵」但兩個旗標都已 false：
// 把「距上次 compositionEnd 極短窗內、又沒帶 isComposing 旗標的 Enter」也當成 IME 確認鍵、不送出。
const IME_COMMIT_WINDOW_MS = 40;

export const ChatPanel = forwardRef<ChatPanelHandle, ChatPanelProps>(function ChatPanel(
  {
    runTurn,
    canvasChanged = false,
    initialMessages = [],
    now = Date.now,
    onOpenSettings,
    onAction,
    handedness = "right",
  },
  ref,
) {
  const { messages, running, step, deliveredDiagram, send } = useChatTurns(runTurn, initialMessages);
  const [pending, setPending] = useState("");
  // F3 熟手快車道（決策 2026-07-15 expert-fast-lane）：兩顆接棒鍵與命令面板的動作接線。
  const fastLane = useFastLane({ send, pending, setPending, canvasChanged, running, deliveredDiagram });
  // 已按過的行動晶片（鍵＝訊息 id＋晶片 id）：按過即失效，防同一顆晶片連按重複調高上限。
  const [usedChips, setUsedChips] = useState<ReadonlySet<string>>(() => new Set());
  const composingRef = useRef(false); // 追蹤中文 IME 組字狀態
  const lastCompositionEndRef = useRef(Number.NEGATIVE_INFINITY); // 上次組字結束的時間戳
  const textareaRef = useRef<HTMLTextAreaElement>(null); // 命令面板關閉時的焦點後備目標

  // 把手：fillPendingText＝語音（T-27）填入待確認文字，不自動送出；
  // sendText＝自動續送（缺金鑰引路、費用晶片），走既有 send（含 runningRef 防重送閘），
  // 並如實回報「有沒有真的送出去」——被閘擋下時呼叫端要保住暫存，話不能無聲弄丟。
  useImperativeHandle(
    ref,
    () => ({
      fillPendingText: (text: string) => setPending(text),
      sendText: (text: string): boolean => send(text, { canvasChanged }),
    }),
    [send, canvasChanged],
  );

  const canSend = !running && pending.trim() !== "";

  const submit = (): void => {
    if (!canSend) return;
    send(pending, { canvasChanged });
    setPending("");
    fastLane.dismissAck(); // 一般送出：收起先別畫的回饋句，不跨輪殘留
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== "Enter" || event.shiftKey) return; // Shift+Enter 換行
    // 組字中不送出（e2e 第 15 條），三道任一成立都擋：
    //   1. composition 事件維護的組字狀態；2. Enter 自帶的 isComposing 旗標；
    //   3. H1：距上次 compositionEnd 在極短窗內（同一次確認鍵，旗標已消失的邊界）。
    if (composingRef.current || event.nativeEvent.isComposing) return;
    if (now() - lastCompositionEndRef.current < IME_COMMIT_WINDOW_MS) return;
    event.preventDefault();
    submit();
  };

  return (
    <div style={styles.panel}>
      <div role="log" aria-live="polite" data-testid="chat-messages" style={styles.messages}>
        {messages.map((message) => (
          <div
            key={message.id}
            data-testid={message.streaming ? "chat-stream" : "chat-message"}
            data-role={message.role}
            style={message.role === "user" ? styles.userBubble : styles.aiBubble}
          >
            <div style={message.error && !message.needsKey ? styles.errorText : styles.bodyText}>
              {renderSafeText(message.text)}
            </div>
            {message.needsKey && onOpenSettings !== undefined && (
              <button type="button" style={styles.needsKeyAction} onClick={onOpenSettings}>
                {CHAT_COPY.keyMissingAction}
              </button>
            )}
            {onAction !== undefined &&
              message.actions?.map((action) => {
                const chipKey = `${message.id}:${action.id}`;
                return (
                  <button
                    key={chipKey}
                    type="button"
                    data-testid="chat-action-chip"
                    style={styles.actionChip}
                    disabled={running || usedChips.has(chipKey)}
                    onClick={() => {
                      // 轉呼叫組裝層；只有明確回 false（動作沒吃下這次按壓，例：
                      // 續送被防重送閘擋下）才保持可按，其餘一律按過即失效
                      // （回傳新 Set，不就地改）——fail-closed，不讓晶片連按加檔。
                      if (onAction(action) !== false) {
                        setUsedChips((prev) => new Set(prev).add(chipKey));
                      }
                    }}
                  >
                    {action.label}
                  </button>
                );
              })}
            {message.interrupted && <div style={styles.note}>{CHAT_COPY.streamBroken}</div>}
            {message.warnings?.map((warning, index) => (
              <div key={index} style={styles.warning}>
                {renderSafeText(warning)}
              </div>
            ))}
          </div>
        ))}
      </div>

      {running && (
        // 進度膠囊（決策 2026-07-12 streaming-optimistic-display）：有五步進度就顯示
        // 拍板句（stepCapsule），還沒有步驟訊號時退「思考中」保底句。膠囊的輸入只有
        // step 一個窄型別——型別上不可能接到 axisMaturity 分數（不變式防火牆）。
        <div role="status" aria-live="polite" data-testid="step-capsule" style={styles.pill}>
          {step !== null ? stepLabel(step) : CHAT_COPY.thinkingPill}
        </div>
      )}

      {/* F3b 熟手快車道雙鍵（決策 2026-07-15 expert-fast-lane）：低調、視覺次於送出鍵。
          「就畫」常駐；「先別畫」只在上一輪剛交付過一張圖時出現。 */}
      <div data-testid="fastlane-row" style={styles.fastLaneRow}>
        <button
          type="button"
          data-testid="just-draw"
          style={styles.fastLaneBtn}
          disabled={running}
          onClick={fastLane.justDraw}
        >
          {CHAT_COPY.justDrawLabel}
        </button>
        {deliveredDiagram && (
          <button
            type="button"
            data-testid="dont-draw"
            style={styles.fastLaneBtn}
            onClick={fastLane.dontDraw}
          >
            {CHAT_COPY.dontDrawLabel}
          </button>
        )}
        {fastLane.parkedAck && (
          <span data-testid="parked-ack" role="status" style={styles.parkedAck}>
            {CHAT_COPY.dontDrawAck}
          </span>
        )}
      </div>

      {/* 慣用手鏡像（純版面）：左手握筆時輸入列反轉，送出鍵落在非握筆側。 */}
      <div
        data-testid="chat-input-row"
        style={handedness === "left" ? { ...styles.inputRow, flexDirection: "row-reverse" } : styles.inputRow}
      >
        <textarea
          ref={textareaRef}
          aria-label="輸入想法"
          style={styles.textarea}
          value={pending}
          placeholder={CHAT_COPY.placeholder}
          onChange={(event) => setPending(event.target.value)}
          onKeyDown={onKeyDown}
          onCompositionStart={() => void (composingRef.current = true)}
          onCompositionEnd={() => {
            composingRef.current = false;
            lastCompositionEndRef.current = now();
          }}
        />
        <button
          type="button"
          aria-label="送出"
          style={styles.send}
          disabled={!canSend}
          onClick={submit}
        >
          ➤
        </button>
      </div>

      {/* F3c 命令面板（Ctrl/Cmd+K 叫出；沒叫出時零渲染，不搶新手注意）。
          canParkDraw＝先別畫指令的可用性條件，與雙鍵同一訊號。 */}
      <CommandPalette
        onCommand={fastLane.runCommand}
        canParkDraw={deliveredDiagram}
        restoreFocusTo={textareaRef}
      />
    </div>
  );
});

const styles: Record<string, CSSProperties> = {
  panel: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    fontFamily: "system-ui, sans-serif",
    color: TOKENS.text,
  },
  messages: { flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 8 },
  userBubble: {
    alignSelf: "flex-end",
    maxWidth: "85%",
    padding: "8px 12px",
    borderRadius: "12px 12px 2px 12px",
    background: TOKENS.accent,
    color: TOKENS.onAccent,
    fontSize: 15,
    lineHeight: 1.5,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  aiBubble: {
    alignSelf: "flex-start",
    maxWidth: "85%",
    padding: "8px 12px",
    borderRadius: "12px 12px 12px 2px",
    background: TOKENS.surfaceMuted,
    color: TOKENS.text,
    fontSize: 15,
    lineHeight: 1.5,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  bodyText: {},
  errorText: { color: TOKENS.dangerText },
  // 缺金鑰引路按鈕：仿 EmptyState 行動鍵的樣子（外框膠囊、主色文字）。
  needsKeyAction: {
    alignSelf: "flex-start",
    marginTop: 8,
    padding: "8px 16px",
    borderRadius: 999,
    border: `1px solid ${TOKENS.accentText}`,
    background: "transparent",
    color: TOKENS.accentText,
    fontSize: 14,
    cursor: "pointer",
  },
  // 行動晶片（例：費用超限的「再花約 5 美元繼續」）：同引路按鈕的膠囊樣式；按過或回合中變灰。
  actionChip: {
    alignSelf: "flex-start",
    marginTop: 8,
    padding: "8px 16px",
    borderRadius: 999,
    border: `1px solid ${TOKENS.accentText}`,
    background: "transparent",
    color: TOKENS.accentText,
    fontSize: 14,
    cursor: "pointer",
  },
  note: { marginTop: 4, fontSize: 12, color: TOKENS.textMuted },
  warning: { marginTop: 4, fontSize: 12, color: TOKENS.warningText },
  // 熟手快車道雙鍵列（F3b）：低調、視覺次於送出鍵——小字、無填色、次要色。
  fastLaneRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "2px 12px 0",
    minHeight: 24,
  },
  fastLaneBtn: {
    border: "none",
    background: "transparent",
    padding: "2px 6px",
    fontSize: 12,
    color: TOKENS.textSecondary,
    cursor: "pointer",
    textDecoration: "underline",
  },
  parkedAck: { fontSize: 12, color: TOKENS.textSecondary },
  pill: {
    alignSelf: "flex-start",
    margin: "0 12px 4px",
    padding: "4px 12px",
    borderRadius: 999,
    background: TOKENS.chipSurface,
    color: TOKENS.textSecondary,
    fontSize: 13,
  },
  inputRow: {
    display: "flex",
    alignItems: "flex-end",
    gap: 8,
    padding: 10,
    borderTop: `1px solid ${TOKENS.border}`,
  },
  textarea: {
    flex: 1,
    resize: "none",
    minHeight: 40,
    maxHeight: 120,
    padding: "9px 12px",
    borderRadius: 10,
    border: `1px solid ${TOKENS.borderStrong}`,
    background: TOKENS.surface,
    color: TOKENS.text,
    fontSize: 15,
    fontFamily: "inherit",
    lineHeight: 1.5,
  },
  send: {
    flexShrink: 0,
    width: 40,
    height: 40,
    borderRadius: "50%",
    border: "none",
    background: TOKENS.accent,
    color: TOKENS.onAccent,
    fontSize: 16,
    cursor: "pointer",
  },
};
