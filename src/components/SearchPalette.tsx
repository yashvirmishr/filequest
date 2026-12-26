import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { FsEntry } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage, formatDate } from "../lib/format";
import { EntryKindBadge } from "./KindBadge";
import { PanelFrame } from "./PanelFrame";
import { ErrorBanner, type Notify } from "./Toasts";

const SUGGESTIONS = ["ia", "revision", "pdf", "notes", "draft"];

export function SearchPalette({
  onClose,
  notify,
  onOpened,
  onViewEntry,
}: {
  onClose: () => void;
  notify: Notify;
  onOpened?: (entry: FsEntry) => void;
  onViewEntry: (entry: FsEntry) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const requestRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      // Invalidate any in-flight search so late responses cannot repopulate the list.
      requestRef.current++;
      setResults([]);
      setLoading(false);
      setError(null);
      setIndex(0);
      return;
    }
    setLoading(true);
    const reqId = ++requestRef.current;
    let alive = true;
    const timer = setTimeout(() => {
      api
        .search_files(q, 50)
        .then((res) => {
          if (!alive || reqId !== requestRef.current) return;
          setResults(res);
          setError(null);
          setIndex(0);
        })
        .catch((err) => {
          if (!alive || reqId !== requestRef.current) return;
          setResults([]);
          setError(errorMessage(err));
        })
        .finally(() => {
          if (alive && reqId === requestRef.current) setLoading(false);
        });
    }, 150);
    return () => {
      alive = false;
      clearTimeout(timer);
      requestRef.current++;
    };
  }, [query, attempt]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${index}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const activate = async (entry: FsEntry) => {
    if (entry.entryType === "folder") {
      onViewEntry(entry);
      return;
    }
    try {
      await api.open_file(entry.id);
      onOpened?.(entry);
      notify("success", `Opened ${entry.name} with your default app.`);
    } catch (err) {
      notify("error", errorMessage(err));
    }
  };

  const reveal = async (entry: FsEntry) => {
    try {
      await api.reveal_file(entry.id);
      notify("info", `Revealed ${entry.name} in your file manager.`);
    } catch (err) {
      notify("error", errorMessage(err));
    }
  };

  const onInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length > 0) setIndex((i) => (i + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length > 0) setIndex((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const entry = results[index];
      if (entry) void activate(entry);
    }
  };

  const trimmed = query.trim();

  return (
    <PanelFrame title="Search the archive" eyebrow="Search terminal" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <span className="kind-badge" style={{ background: "#3f6c8e", color: "#f4e4c1" }}>
            SRC
          </span>
          <input
            ref={inputRef}
            className="pixel-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Search file and folder names..."
            aria-label="Search files"
            spellCheck={false}
            autoComplete="off"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[19px] text-ink/60">
          <span>Try:</span>
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              className="border-2 border-ink/40 bg-ink/5 px-2 py-0.5 text-[18px] text-ink/80 hover:bg-amber/25"
              onClick={() => {
                setQuery(s);
                inputRef.current?.focus();
              }}
            >
              {s}
            </button>
          ))}
        </div>

        {error && <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />}

        {loading && (
          <div className="flex items-center gap-2 font-pixel text-[9px] uppercase text-ink/60">
            <span className="blink-slow inline-block h-2.5 w-2.5 bg-amber" />
            Searching the stacks...
          </div>
        )}

        {!loading && !error && trimmed.length > 0 && results.length === 0 && (
          <div className="pixel-inset p-4 text-[21px] text-ink/70">
            No files or folders match <span className="font-bold">“{trimmed}”</span>. Try a
            shorter word, or browse everything from the Files panel.
          </div>
        )}

        {!loading && trimmed.length === 0 && (
          <div className="pixel-inset p-4 text-[21px] leading-tight text-ink/70">
            Type part of a file or folder name. Use the arrow keys to pick a result,{" "}
            <span className="font-bold">Enter</span> opens it with your system app, and{" "}
            <span className="font-bold">View</span> inspects it here first.
          </div>
        )}

        {results.length > 0 && (
          <div
            ref={listRef}
            className="pixel-scroll max-h-[42vh] space-y-1.5 overflow-y-auto pr-1"
            role="listbox"
            aria-label="Search results"
          >
            {results.map((entry, i) => {
              const active = i === index;
              return (
                <div
                  key={entry.id}
                  data-idx={i}
                  role="option"
                  aria-selected={active}
                  className={`flex cursor-pointer items-center gap-2.5 border-[3px] px-2.5 py-2 transition-colors ${
                    active
                      ? "border-ink bg-amber/35"
                      : "border-transparent bg-ink/[0.04] hover:bg-amber/15"
                  }`}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => {
                    setIndex(i);
                    onViewEntry(entry);
                  }}
                >
                  <EntryKindBadge entry={entry} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-pixel text-[10px] leading-relaxed text-ink">
                      {entry.name}
                    </div>
                    <div className="truncate text-[18px] leading-tight text-ink/65">
                      {entry.relativePath || entry.name}
                    </div>
                  </div>
                  <div className="hidden shrink-0 text-right text-[16px] leading-tight text-ink/50 lg:block">
                    {formatDate(entry.modifiedAt)}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {entry.entryType === "file" ? (
                      <>
                        <button
                          type="button"
                          className="px-btn px-btn-xs px-btn-primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            void activate(entry);
                          }}
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          className="px-btn px-btn-xs"
                          onClick={(e) => {
                            e.stopPropagation();
                            void reveal(entry);
                          }}
                        >
                          Reveal
                        </button>
                      </>
                    ) : null}
                    <button
                      type="button"
                      className="px-btn px-btn-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        onViewEntry(entry);
                      }}
                    >
                      View
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t-[3px] border-ink/30 pt-3 text-[18px] text-ink/55">
          <span>
            <span className="keycap mr-1">↑</span>
            <span className="keycap mr-1">↓</span> move ·{" "}
            <span className="keycap mr-1">Enter</span> open ·{" "}
            <span className="keycap mr-1">Esc</span> close
          </span>
          <span>
            {trimmed ? `${results.length} result${results.length === 1 ? "" : "s"}` : "Ready"}
          </span>
        </div>
      </div>
    </PanelFrame>
  );
}
