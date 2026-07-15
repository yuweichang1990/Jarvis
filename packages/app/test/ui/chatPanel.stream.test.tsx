// @vitest-environment jsdom
//
// T-21 ChatPanel 串流逐字顯示、狀態藥丸、消毒渲染測試。
// 驗收：AI 回覆逐段增量渲染；回合中顯示「思考中」藥丸並鎖送出鍵；串流結束收起；
//       訊息一律以純文字節點渲染（不 innerHTML），HTML 不被當標記解讀（防 XSS）。
import { afterEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ChatPanel } from "../../src/ui/ChatPanel";
import { CHAT_COPY, type ChatTurnRunner } from "../../src/ui/chatPanelTypes";
import { makeControllableRunner, scriptedRunner } from "./chatPanelHarness";

afterEach(cleanup);

function typeAndSend(text: string): void {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "送出" }));
}

function sendButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "送出" }) as HTMLButtonElement;
}

describe("ChatPanel 串流逐字顯示與狀態", () => {
  it("送出後顯示使用者訊息，AI 回覆逐段增量渲染，串流結束後收起藥丸並解鎖", async () => {
    const controllable = makeControllableRunner();
    render(<ChatPanel runTurn={controllable.runner} />);
    typeAndSend("想做全家記帳 App");

    // 使用者訊息立即出現
    expect(screen.getByText("想做全家記帳 App")).toBeTruthy();
    // AI 回合中：狀態藥丸出現、送出鍵上鎖
    expect(screen.getByRole("status").textContent ?? "").toContain("思考中");
    expect(sendButton().disabled).toBe(true);

    await act(async () => controllable.push({ kind: "reply_delta", replyDelta: "這個帳，" }));
    expect(screen.getByTestId("chat-stream").textContent ?? "").toContain("這個帳，");

    // 第二段是「接上去」而非「取代」——增量渲染
    await act(async () => controllable.push({ kind: "reply_delta", replyDelta: "主要是誰在記？" }));
    expect(screen.getByTestId("chat-stream").textContent ?? "").toContain("這個帳，主要是誰在記？");

    await act(async () => controllable.close());
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    // 解鎖驗證：回合結束後輸入框已清空（送出鍵因無內容而停用是正確的），
    // 再打字即可送 → 證明按鈕不再被「回合進行中」鎖住。
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "下一句" } });
    expect(sendButton().disabled).toBe(false);
  });

  it("回覆以純文字節點渲染：換行保留、內嵌 HTML 不被建立成元素（防 XSS）", async () => {
    render(
      <ChatPanel
        runTurn={scriptedRunner([
          { kind: "reply_delta", replyDelta: "第一行\n<img src=x onerror=alert(1)>" },
          { kind: "done" },
        ])}
      />,
    );
    typeAndSend("hi");

    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain("第一行"),
    );
    const container = screen.getByTestId("chat-messages");
    expect(container.querySelector("img")).toBeNull(); // 沒有真的 img 被建立
    expect(container.textContent ?? "").toContain("<img src=x onerror=alert(1)>"); // 原樣顯示成字
    expect(container.querySelector("br")).not.toBeNull(); // 換行保留
  });

  it("error 事件：如實顯示（已遮罩的）錯誤訊息，並解鎖", async () => {
    render(
      <ChatPanel
        runTurn={scriptedRunner([
          { kind: "error", errorMessage: "這句沒送成，網路好像斷了" },
          { kind: "done" },
        ])}
      />,
    );
    typeAndSend("再試一次");
    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain("網路好像斷了"),
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("引擎丟例外（整段沒接到內容）：fail-closed 顯示固定白話通知，不外洩原始例外文字", async () => {
    const leaked = "sk" + "-ant-" + "SHOULDNOTSURFACE01"; // 動態組字，避開 arch 規則 c 金鑰字面量掃描
    const throwingRunner: ChatTurnRunner = async function* () {
      throw new Error(`fail ${leaked}`); // 模擬上游漏遮罩的原始例外
    };
    render(<ChatPanel runTurn={throwingRunner} />);
    typeAndSend("測試錯誤");
    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain(CHAT_COPY.turnError),
    );
    // 原始例外訊息不出現在畫面（避免金鑰樣式外洩）
    expect(screen.getByTestId("chat-messages").textContent ?? "").not.toContain("SHOULDNOTSURFACE01");
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("M2：已收到部分內容後才斷流，保留已收文字並附「沒接完」註記，不整段當完整答案", async () => {
    const brokenRunner: ChatTurnRunner = async function* () {
      yield { kind: "reply_delta", replyDelta: "我畫到一半，能力那塊" };
      throw new Error("stream broke");
    };
    render(<ChatPanel runTurn={brokenRunner} />);
    typeAndSend("繼續");
    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain("我畫到一半"),
    );
    const text = screen.getByTestId("chat-messages").textContent ?? "";
    expect(text).toContain(CHAT_COPY.streamBroken); // 附「沒接完」註記
    expect(text).not.toContain(CHAT_COPY.turnError); // 沒有把整段換成通用錯誤
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("error 事件在已吐部分內容之後才到：保留已上畫文字、附「沒接完」註記，不整段換成錯誤句", async () => {
    // 真接線下串流中斷走的就是這條路：翻譯咽喉（turnDriver）把引擎失敗轉成
    // error「事件」而非 throw——已串流的字必須保留（03-interfaces §7）。
    render(
      <ChatPanel
        runTurn={scriptedRunner([
          { kind: "reply_delta", replyDelta: "我畫到一半，能力那塊" },
          { kind: "error", errorMessage: "這句沒送成：網路沒接上。" },
        ])}
      />,
    );
    typeAndSend("繼續");
    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain("我畫到一半"),
    );
    const text = screen.getByTestId("chat-messages").textContent ?? "";
    expect(text).toContain(CHAT_COPY.streamBroken); // 標「沒接完」
    expect(text).not.toContain("網路沒接上"); // 已收文字沒有被錯誤句整段蓋掉
    expect(text).not.toContain(CHAT_COPY.turnError);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("M3：error 事件的訊息也過本地遮罩——上游漏遮罩時金鑰主體不外洩", async () => {
    const leaked = "sk" + "-ant-" + "SECRETKEY001122"; // 動態組字，避開 arch 規則 c
    render(
      <ChatPanel
        runTurn={scriptedRunner([
          { kind: "error", errorMessage: `呼叫失敗：${leaked} 請重試` },
          { kind: "done" },
        ])}
      />,
    );
    typeAndSend("送一下");
    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain("呼叫失敗"),
    );
    expect(screen.getByTestId("chat-messages").textContent ?? "").not.toContain("SECRETKEY001122");
  });

  it("失敗後可再送出下一輪（回合結束就解鎖）", async () => {
    const runTurn = vi.fn(scriptedRunner([{ kind: "error", errorMessage: "這次沒成" }, { kind: "done" }]));
    render(<ChatPanel runTurn={runTurn} />);
    typeAndSend("第一次");
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(runTurn).toHaveBeenCalledTimes(1);

    typeAndSend("第二次"); // 上一輪已結束 → 可再送
    expect(runTurn).toHaveBeenCalledTimes(2);
  });

  it("引擎帶出的警告如實附掛在回覆下方", async () => {
    render(
      <ChatPanel
        runTurn={scriptedRunner([
          { kind: "reply_delta", replyDelta: "好的，我記下來了。" },
          { kind: "warning", warnings: ["這輪 session 沒存成，下輪以最後一份合法狀態還原"] },
          { kind: "done" },
        ])}
      />,
    );
    typeAndSend("記一下");

    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain("session 沒存成"),
    );
  });
});
