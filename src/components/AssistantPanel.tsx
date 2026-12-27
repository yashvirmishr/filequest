import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { AssistantMessage, ContentHit } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { EntryKindBadge } from "./KindBadge";
import { PanelFrame } from "./PanelFrame";
import { type Notify } from "./Toasts";

const SUGGESTIONS = [
  "What have I been working on recently?",
  "Find my Chemistry IA sources",
  "Which documents discuss what?",
];

function followUpsFor(message: AssistantMessage): string[] {
  const first = message.sources[0];
  if (!first) {
    return [
      "What have I been working on recently?",
      "Which documents discuss this topic?",
    ];
  }
  const topic =
    first.name
      .replace(/\.[^.]+$/, "")
      .replace(/[_\-.]+/g, " ")
      .trim()
      .split(/\s+/)[0] ?? "";
  const out = [`Summarise ${first.name}`];
  if (topic) out.push(`What else mentions ${topic}?`);
  out.push(`Find files related to ${first.name}`);
  return out.slice(0, 3);
}

export function AssistantPanel({
  onClose,
  notify,
  onOpenEntry,
  onOpenSource,
}: {
  onClose: () => void;
  notify: Notify;
  /** Legacy prop name used by existing callers. */
  onOpenEntry?: (entryId: number) => void;
  onOpenSource?: (entryId: number) => void;
}) {
  const [aiEnabled, setAiEnabled] = useState<boolean | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [offlineHits, setOfflineHits] = useState<Record<number, ContentHit[]>>({});
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const openSource = (entryId: number) => {
    (onOpenSource ?? onOpenEntry)?.(entryId);
  };

  useEffect(() => {
    inputRef.current?.focus();
    let alive = true;
    api
      .get_ai_status()
      .then((st) => {
        if (alive) setAiEnabled(st.enabled);
      })
      .catch(() => {
        if (alive) setAiEnabled(false);
      });
    api
      .get_assistant_history()
      .then((history) => {
        if (alive) setMessages(history);
      })
      .catch((err) => {
        if (alive) setError(errorMessage(err));
      })
      .finally(() => {
        if (alive) setHistoryLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, loading]);

  const send = async (raw: string) => {
    const question = raw.trim();
    if (!question || loading) return;
    setInput("");
    setError(null);
    const optimisticId = -Date.now();
    const optimistic: AssistantMessage = {
      id: optimisticId,
      role: "user",
      content: question,
      sources: [],
      usedAi: false,
      createdAt: Date.now(),
    };
    setMessages((prev) => [...prev, optimistic]);
    setLoading(true);
    try {
      const reply = await api.ask_assistant_turn(question);
      let hits: ContentHit[] = [];
      if (!reply.usedAi) {
        hits = await api.search_content(question, 5).catch(() => []);
      }
      try {
        const history = await api.get_assistant_history();
        setMessages(history);
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            id: reply.messageId,
            role: "assistant",
            content: reply.answer,
            sources: reply.sources,
            usedAi: reply.usedAi,
            createdAt: Date.now(),
          },
        ]);
      }
      if (hits.length > 0) {
        setOfflineHits((prev) => ({ ...prev, [reply.messageId]: hits }));
      }
    } catch (err) {
      const msg = errorMessage(err);
      setError(msg);
      notify("error", msg);
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
    } finally {
      setLoading(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  const onInputKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      await api.clear_assistant_history();
      setMessages([]);
      setOfflineHits({});
      setConfirmClear(false);
      setError(null);
      notify("info", "Conversation cleared.");
    } catch (err) {
      const msg = errorMessage(err);
      setError(msg);
      notify("error", msg);
    } finally {
      setClearing(false);
    }
  };

  const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;
  const showFollowUps =
    !loading && lastMessage !== null && lastMessage.role === "assistant";

  return (
    <PanelFrame
      title="Archivist Wren"
      eyebrow="Archive assistant"
      onClose={onClose}
      footer={
        <div className="text-[18px] text-ink/75">
          {aiEnabled === false
            ? "Offline mode: answers come from the offline library search, not from AI."
            : "Answers come from your indexed archive. Always check the cited sources."}
        </div>
      }
    >
      <div className="space-y-4">
        {aiEnabled === false && (
          <div className="border-[3px] border-amber bg-amber/20 px-3 py-2.5 text-[19px] leading-tight text-ink">
            <span className="font-pixel text-[9px] uppercase text-[#7a4a1c]">
              AI is off.
            </span>{" "}
            Answers come from the offline library search over your indexed files. Enable
            AI features in AI Settings to get AI-written answers.
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border-[3px] border-rose bg-rose/15 px-3 py-2 text-[18px] leading-tight text-[#7d2a3d]"
          >
            <span>
              <span className="font-pixel text-[8px] uppercase">Something went wrong: </span>
              {error}
            </span>
            <button
              type="button"
              className="px-btn px-btn-xs"
              onClick={() => setError(null)}
            >
              Dismiss
            </button>
          </div>
        )}

       {!historyLoading && messages.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/70">
              Conversation · {messages.length} message{messages.length === 1 ? "" : "s"}
            </div>
            {!confirmClear ? (
              <button
                type="button"
                className="px-btn px-btn-xs"
                onClick={() => setConfirmClear(true)}
                disabled={clearing || loading}
              >
                Clear conversation
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2 border-2 border-rose bg-rose/10 px-2 py-1">
                <span className="text-[18px] leading-tight text-[#7d2a3d]">
                  Clear the whole conversation?
                </span>
                <button
                  type="button"
                  className="px-btn px-btn-xs px-btn-danger"
                  onClick={() => void handleClear()}
                  disabled={clearing}
                >
                  {clearing ? "Clearing..." : "Yes, clear"}
                </button>
                <button
                  type="button"
                  className="px-btn px-btn-xs"
                  onClick={() => setConfirmClear(false)}
                  disabled={clearing}
                >
                  Keep it
                </button>
              </div>
            )}
          </div>
        )}

        <div className="paper-note p-3 text-[20px] leading-tight text-ink/90">
          Greetings, traveller. I keep the archive in order. Ask me what you have been
          working on, or where a topic lives in your files.
        </div>

        {messages.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="border-2 border-ink/40 bg-ink/5 px-2.5 py-1 text-left text-[18px] leading-tight text-ink/90 hover:bg-amber/25"
                onClick={() => void send(prompt)}
                disabled={loading}
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        <div
          ref={scrollRef}
          role="log"
          aria-live="polite"
          aria-relevant="additions text"
          aria-label="Conversation with Archivist Wren"
          className="pixel-scroll pixel-inset max-h-[40vh] space-y-3 overflow-y-auto p-3"
        >
          {historyLoading && messages.length === 0 && (
            <div className="text-[19px] leading-tight text-ink/75">
              Loading conversation...
            </div>
          )}
          {!historyLoading && messages.length === 0 && (
            <div className="text-[19px] leading-tight text-ink/75">
              No questions yet. Pick a suggestion above or type your own below.
            </div>
          )}
          {messages.map((message) =>
            message.role === "user" ? (
              <div key={message.id} className="flex justify-end">
                <div className="max-w-[85%] whitespace-pre-wrap border-[3px] border-ink bg-amber/35 px-3 py-2 text-[20px] leading-tight text-ink">
                  {message.content}
                </div>
              </div>
            ) : (
              <div key={message.id} className="max-w-[92%] space-y-2">
                <div className="paper-note px-3 py-2 text-[20px] leading-tight text-ink/90">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <span
                      className="kind-badge"
                      style={{
                        background: message.usedAi ? "#6b9e5e" : "#e2cfa6",
                        color: "#1b1420",
                      }}
                    >
                      {message.usedAi ? "AI" : "Library (offline)"}
                    </span>
                    <span className="font-pixel text-[8px] uppercase text-ink/70">
                      {message.usedAi ? "Archivist Wren" : "Offline library search"}
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap">{message.content}</div>
                </div>

                {message.sources.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/80">
                      {message.usedAi ? "Sources" : "Matching files"}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {message.sources.map((source) => (
                        <button
                          key={`${message.id}-${source.entryId}`}
                          type="button"
                          title={`${source.relativePath} — ${source.snippet}`}
                          className="inline-flex max-w-full items-center gap-1.5 border-2 border-ink/40 bg-parchment/80 px-2 py-1 text-left text-[18px] leading-tight text-ink hover:border-ink hover:bg-amber/25"
                          onClick={() => openSource(source.entryId)}
                        >
                          <span
                            className="kind-badge shrink-0"
                            style={{ background: "#e08a3c", color: "#1b1420" }}
                          >
                            DOC
                          </span>
                          <span className="truncate font-pixel text-[9px] leading-relaxed">
                            {source.name}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!message.usedAi &&
                  offlineHits[message.id] &&
                  offlineHits[message.id].length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/80">
                        Offline content suggestions
                      </div>
                      {offlineHits[message.id].map((hit) => (
                        <button
                          key={hit.entry.id}
                          type="button"
                          className="flex w-full items-start gap-2 border-2 border-ink/30 bg-ink/[0.04] px-2 py-1.5 text-left hover:border-ink/60 hover:bg-amber/20"
                          onClick={() => openSource(hit.entry.id)}
                        >
                          <EntryKindBadge entry={hit.entry} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-pixel text-[9px] leading-relaxed text-ink">
                              {hit.entry.name}
                            </span>
                            <span className="block truncate text-[17px] leading-tight text-ink/75">
                              {hit.entry.relativePath}
                            </span>
                            <span className="mt-0.5 line-clamp-2 block text-[17px] leading-tight text-ink/80">
                              {hit.snippet}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
              </div>
            ),
          )}
          {loading && (
            <div className="flex items-center gap-2 font-pixel text-[9px] uppercase text-ink/75">
              <span className="blink-slow inline-block h-2.5 w-2.5 bg-amber" />
              Archivist is thinking...
            </div>
          )}
        </div>

        {showFollowUps && (
          <div className="flex flex-wrap gap-2">
            <span className="self-center font-pixel text-[8px] uppercase tracking-wider text-ink/70">
              Follow up:
            </span>
            {followUpsFor(lastMessage).map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="border-2 border-ink/40 bg-ink/5 px-2.5 py-1 text-left text-[18px] leading-tight text-ink/90 hover:bg-amber/25"
                onClick={() => {
                  setInput(prompt);
                  inputRef.current?.focus();
                }}
                disabled={loading}
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={onSubmit} className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            className="pixel-input min-h-[44px] flex-1 resize-none"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Ask about your files... (Enter sends, Shift+Enter for a new line)"
            aria-label="Ask the Archivist"
            rows={1}
            spellCheck={false}
            autoComplete="off"
            disabled={loading}
          />
          <button
            type="submit"
            className="px-btn px-btn-primary shrink-0"
            disabled={loading || input.trim().length === 0}
          >
            {loading ? "Thinking..." : "Ask"}
          </button>
        </form>
      </div>
    </PanelFrame>
  );
}
