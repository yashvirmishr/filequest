import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AssistantSource, ContentHit } from "../contracts/types";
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

interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  sources?: AssistantSource[];
  offlineHits?: ContentHit[];
  usedAi?: boolean;
}

export function AssistantPanel({
  onClose,
  notify,
  onOpenEntry,
}: {
  onClose: () => void;
  notify: Notify;
  onOpenEntry: (entryId: number) => void;
}) {
  const [aiEnabled, setAiEnabled] = useState<boolean | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const idRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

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
    setMessages((prev) => [...prev, { id: ++idRef.current, role: "user", text: question }]);
    setLoading(true);
    try {
      const answer = await api.ask_assistant(question);
      let offlineHits: ContentHit[] = [];
      if (!answer.usedAi) {
        offlineHits = await api.search_content(question, 5).catch(() => []);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: ++idRef.current,
          role: "assistant",
          text: answer.answer,
          sources: answer.sources,
          offlineHits,
          usedAi: answer.usedAi,
        },
      ]);
    } catch (err) {
      const msg = errorMessage(err);
      notify("error", msg);
      setMessages((prev) => [
        ...prev,
        {
          id: ++idRef.current,
          role: "assistant",
          text: `The Archivist could not answer that right now: ${msg}`,
          usedAi: false,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  return (
    <PanelFrame
      title="Archivist Wren"
      eyebrow="Archive assistant"
      onClose={onClose}
      footer={
        <div className="text-[18px] text-ink/75">
          {aiEnabled === false
            ? "Offline mode: asks search your archive locally and never pretend to be AI."
            : "Answers come from your indexed archive. Always check the cited sources."}
        </div>
      }
    >
      <div className="space-y-4">
        {aiEnabled === false && (
          <div className="border-[3px] border-amber bg-amber/20 px-3 py-2.5 text-[19px] leading-tight text-ink">
            <span className="font-pixel text-[9px] uppercase text-[#7a4a1c]">
              AI features are off.
            </span>{" "}
            Ask a question and the Archivist will search your archive locally and suggest
            matching files. Enable AI features in AI Settings to get real AI answers.
          </div>
        )}

        <div className="paper-note p-3 text-[20px] leading-tight text-ink/90">
          Greetings, traveller. I keep the archive in order. Ask me what you have been
          working on, or where a topic lives in your files.
        </div>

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

        <div
          ref={scrollRef}
          className="pixel-scroll pixel-inset max-h-[40vh] space-y-3 overflow-y-auto p-3"
        >
          {messages.length === 0 && (
            <div className="text-[19px] leading-tight text-ink/75">
              No questions yet. Pick a suggestion above or type your own below.
            </div>
          )}
          {messages.map((message) =>
            message.role === "user" ? (
              <div key={message.id} className="flex justify-end">
                <div className="max-w-[85%] border-[3px] border-ink bg-amber/35 px-3 py-2 text-[20px] leading-tight text-ink">
                  {message.text}
                </div>
              </div>
            ) : (
              <div key={message.id} className="max-w-[92%] space-y-2">
                <div className="paper-note px-3 py-2 text-[20px] leading-tight text-ink/90">
                  <div className="mb-1 flex items-center gap-2">
                    <span
                      className="kind-badge"
                      style={{
                        background: message.usedAi ? "#6b9e5e" : "#e2cfa6",
                        color: "#1b1420",
                      }}
                    >
                      {message.usedAi ? "AI" : "OFFLINE"}
                    </span>
                    <span className="font-pixel text-[8px] uppercase text-ink/70">
                      {message.usedAi ? "Archivist Wren" : "Archive lookup (no AI)"}
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap">{message.text}</div>
                </div>

                {message.sources && message.sources.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/80">
                      {message.usedAi ? "Sources" : "Matching files"}
                    </div>
                    {message.sources.map((source) => (
                      <button
                        key={source.entryId}
                        type="button"
                        className="flex w-full items-start gap-2 border-2 border-ink/30 bg-parchment/70 px-2 py-1.5 text-left hover:border-ink/60 hover:bg-amber/20"
                        onClick={() => onOpenEntry(source.entryId)}
                      >
                        <span
                          className="kind-badge shrink-0"
                          style={{ background: "#e08a3c", color: "#1b1420" }}
                        >
                          DOC
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-pixel text-[9px] leading-relaxed text-ink">
                            {source.name}
                          </span>
                          <span className="block truncate text-[17px] leading-tight text-ink/75">
                            {source.relativePath}
                          </span>
                          <span className="mt-0.5 line-clamp-2 block text-[17px] leading-tight text-ink/80">
                            {source.snippet}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {!message.usedAi &&
                  message.offlineHits &&
                  message.offlineHits.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/80">
                        Offline content suggestions
                      </div>
                      {message.offlineHits.map((hit) => (
                        <button
                          key={hit.entry.id}
                          type="button"
                          className="flex w-full items-start gap-2 border-2 border-ink/30 bg-ink/[0.04] px-2 py-1.5 text-left hover:border-ink/60 hover:bg-amber/20"
                          onClick={() => onOpenEntry(hit.entry.id)}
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

        <form onSubmit={onSubmit} className="flex items-center gap-2">
          <input
            ref={inputRef}
            className="pixel-input"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about your files..."
            aria-label="Ask the Archivist"
            spellCheck={false}
            autoComplete="off"
          />
          <button
            type="submit"
            className="px-btn px-btn-primary shrink-0"
            disabled={loading || input.trim().length === 0}
          >
            Ask
          </button>
        </form>
      </div>
    </PanelFrame>
  );
}
