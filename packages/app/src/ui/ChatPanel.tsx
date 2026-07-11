// 對話面板 ChatPanel（T-21）。
//
// 白話：這是左半邊那塊聊天。它負責四件事，一件方法論都不自己做：
//   1. 把每則訊息顯示出來——AI 回覆逐段增量長出來（串流），一律用純文字渲染不 innerHTML。
//   2. 收使用者輸入——中文組字中按 Enter 不送出（isComposing），Shift+Enter 換行。
//   3. AI 回合中鎖住送出鍵、浮一枚「思考中」狀態藥丸，並擋掉重送（防重送）。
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
import { renderSafeText } from "./renderSafeText";
import { useChatTurns } from "./useChatTurns";

// compositionEnd 與確認鍵 Enter 在部分 IME／瀏覽器落在「同一次按鍵」但兩個旗標都已 false：
// 把「距上次 compositionEnd 極短窗內、又沒帶 isComposing 旗標的 Enter」也當成 IME 確認鍵、不送出。
const IME_COMMIT_WINDOW_MS = 40;

export const ChatPanel = forwardRef<ChatPanelHandle, ChatPanelProps>(function ChatPanel(
  { runTurn, canvasChanged = false, initialMessages = [], now = Date.now },
  ref,
) {
  const { messages, running, send } = useChatTurns(runTurn, initialMessages);
  const [pending, setPending] = useState("");
  const composingRef = useRef(false); // 追蹤中文 IME 組字狀態
  const lastCompositionEndRef = useRef(Number.NEGATIVE_INFINITY); // 上次組字結束的時間戳

  // 語音（T-27）交付把手：填入待確認文字，不自動送出。
  useImperativeHandle(ref, () => ({ fillPendingText: (text: string) => setPending(text) }), []);

  const canSend = !running && pending.trim() !== "";

  const submit = (): void => {
    if (!canSend) return;
    send(pending, { canvasChanged });
    setPending("");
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
            <div style={message.error ? styles.errorText : styles.bodyText}>
              {renderSafeText(message.text)}
            </div>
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
        <div role="status" aria-live="polite" style={styles.pill}>
          {CHAT_COPY.thinkingPill}
        </div>
      )}

      <div style={styles.inputRow}>
        <textarea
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
    </div>
  );
});

const styles: Record<string, CSSProperties> = {
  panel: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    fontFamily: "system-ui, sans-serif",
    color: "#1a1a1a",
  },
  messages: { flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 8 },
  userBubble: {
    alignSelf: "flex-end",
    maxWidth: "85%",
    padding: "8px 12px",
    borderRadius: "12px 12px 2px 12px",
    background: "#2d6cdf",
    color: "#fff",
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
    background: "#f1f1f3",
    color: "#1a1a1a",
    fontSize: 15,
    lineHeight: 1.5,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  bodyText: {},
  errorText: { color: "#b3261e" },
  note: { marginTop: 4, fontSize: 12, color: "#888" },
  warning: { marginTop: 4, fontSize: 12, color: "#8a6d00" },
  pill: {
    alignSelf: "flex-start",
    margin: "0 12px 4px",
    padding: "4px 12px",
    borderRadius: 999,
    background: "rgba(30, 30, 30, 0.08)",
    color: "#555",
    fontSize: 13,
  },
  inputRow: {
    display: "flex",
    alignItems: "flex-end",
    gap: 8,
    padding: 10,
    borderTop: "1px solid #e5e5e5",
  },
  textarea: {
    flex: 1,
    resize: "none",
    minHeight: 40,
    maxHeight: 120,
    padding: "9px 12px",
    borderRadius: 10,
    border: "1px solid #d0d0d0",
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
    background: "#2d6cdf",
    color: "#fff",
    fontSize: 16,
    cursor: "pointer",
  },
};
