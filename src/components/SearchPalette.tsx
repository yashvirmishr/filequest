import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { ContentHit, EmbeddingStatus, FsEntry } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage, formatDate } from "../lib/format";
import { recordQuestEvent } from "../lib/quests";
import { EntryKindBadge } from "./KindBadge";
import { PanelFrame } from "./PanelFrame";
import { ErrorBanner, type Notify } from "./Toasts";

const SUGGESTIONS = ["ia", "revision", "pdf", "notes", "draft"];
const INITIAL_VISIBLE = 50;
const FETCH_LIMIT = 200;

type SearchTab = "names" | "contents";

interface ResultRow extends ContentHit {}

export function SearchPalette({
  onClose,
  notify,
  onOpened,
  onViewEntry,
  onRevealInWorld,
}: {
  onClose: () => void;
  notify: Notify;
  onOpened?: (entry: FsEntry) => void;
  onViewEntry: (entry: FsEntry) => void;
  onRevealInWorld?: (entryId: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<SearchTab>("names");
  const [aiMode, setAiMode] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [embedding, setEmbedding] = useState<EmbeddingStatus | null>(null);
  const [allResults, setAllResults] = useState<ResultRow[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const requestRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const visible = showAll ? allResults : allResults.slice(0, INITIAL_VISIBLE);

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
      .get_embedding_status()
      .then((st) => {
        if (alive) setEmbedding(st);
      })
      .catch(() => {
        /* embedding hint is best-effort and never blocks search */
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      requestRef.current++;
      setAllResults([]);
      setShowAll(false);
      setLoading(false);
      setError(null);
      setIndex(0);
      return;
    }
    setLoading(true);
    const reqId = ++requestRef.current;
    let alive = true;
    const timer = setTimeout(() => {
      let promise: Promise<ResultRow[]>;
      if (aiMode) {
        promise = api.semantic_search(q, 50);
      } else if (tab === "contents") {
        promise = api.search_content(q, FETCH_LIMIT);
      } else {
        promise = api.search_files(q, FETCH_LIMIT).then((entries) =>
          entries.map((entry) => ({
            entry,
            snippet: entry.relativePath || entry.name,
            score: 0,
            source: "name" as const,
          })),
        );
      }
      promise
        .then((res) => {
          if (!alive || reqId !== requestRef.current) return;
          setAllResults(res);
          setShowAll(false);
          setError(null);
          setIndex(0);
          recordQuestEvent({ type: "search" });
        })
        .catch((err) => {
          if (!alive || reqId !== requestRef.current) return;
          setAllResults([]);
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
  }, [query, tab, aiMode, attempt]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${index}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [index, showAll]);

  /** Preview/browse a result in place without moving the player or opening the OS. */
  const viewResult = (entry: FsEntry) => {
    onViewEntry(entry);
  };

  /** Launch a file with the system's default app (folders browse in place). */
  const openExternally = async (entry: FsEntry) => {
    if (entry.entryType === "folder") {
      viewResult(entry);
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

  /** Deliberate jump from a search result to its spot on the world map. */
  const showInWorld = (entry: FsEntry) => {
    if (!onRevealInWorld) return;
    onRevealInWorld(entry.id);
    onClose();
  };

  const onInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (visible.length > 0) setIndex((i) => (i + 1) % visible.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (visible.length > 0) setIndex((i) => (i - 1 + visible.length) % visible.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = visible[index];
      if (row) viewResult(row.entry);
    }
  };

  const switchTab = (next: SearchTab) => {
    setTab(next);
    setAiMode(false);
  };

  const trimmed = query.trim();
  const embeddingHint = embedding
    ? embedding.state === "indexing"
      ? `Hybrid search: building embeddings (${embedding.embeddedChunks}/${embedding.totalChunks} chunks)...`
      : embedding.state === "unavailable"
        ? "Keyword search (enable an embedding-capable provider in AI Settings)"
        : embedding.state === "done" && !embedding.stale && embedding.embeddedChunks > 0
          ? `Hybrid search: semantic + keyword (${embedding.embeddedChunks} chunks embedded)`
          : embedding.embeddedChunks > 0
            ? `Keyword search (${embedding.embeddedChunks}/${embedding.totalChunks} chunks embedded — rebuild in AI Settings)`
            : "Keyword search (embeddings not built yet)"
    : null;

  return (
    <PanelFrame title="Search the archive" eyebrow="Search terminal" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={`border-[3px] px-3 py-1.5 font-pixel text-[9px] uppercase leading-none ${
              tab === "names" && !aiMode
                ? "border-ink bg-amber text-deep"
                : "border-ink/40 bg-ink/5 text-ink/85 hover:bg-amber/20"
            }`}
            onClick={() => switchTab("names")}
          >
            Names
          </button>
          <button
            type="button"
            className={`border-[3px] px-3 py-1.5 font-pixel text-[9px] uppercase leading-none ${
              tab === "contents" && !aiMode
                ? "border-ink bg-amber text-deep"
                : "border-ink/40 bg-ink/5 text-ink/85 hover:bg-amber/20"
            }`}
            onClick={() => switchTab("contents")}
          >
            Contents
          </button>
          {aiEnabled && (
            <button
              type="button"
              className={`ml-auto border-[3px] px-3 py-1.5 font-pixel text-[9px] uppercase leading-none ${
                aiMode
                  ? "border-ink bg-moss text-deep"
                  : "border-ink/50 bg-ink/5 text-ink/85 hover:bg-moss/25"
              }`}
              onClick={() => {
                setTab("contents");
                setAiMode((v) => !v);
                inputRef.current?.focus();
              }}
              title="Run AI semantic search"
            >
              AI Search
            </button>
          )}
        </div>

        {aiMode && embeddingHint && (
          <div className="text-[18px] leading-tight text-ink/70" aria-live="polite">
            {embeddingHint}
          </div>
        )}

        <div className="flex items-center gap-2">
          <span className="kind-badge" style={{ background: "#3f6c8e", color: "#f4e4c1" }}>
            {aiMode ? "AI" : tab === "contents" ? "TXT" : "SRC"}
          </span>
          <input
            ref={inputRef}
            className="pixel-input"
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowAll(false);
            }}
            onKeyDown={onInputKeyDown}
            placeholder={
              aiMode
                ? "Ask semantically: e.g. 'experiments about acids'..."
                : tab === "contents"
                  ? "Search inside document text..."
                  : "Search file and folder names..."
            }
            aria-label="Search files"
            spellCheck={false}
            autoComplete="off"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[19px] text-ink/75">
          <span>Try:</span>
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              className="border-2 border-ink/40 bg-ink/5 px-2 py-0.5 text-[18px] text-ink/85 hover:bg-amber/25"
              onClick={() => {
                setQuery(s);
                setShowAll(false);
                inputRef.current?.focus();
              }}
            >
              {s}
            </button>
          ))}
        </div>

        {error && <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />}

        {loading && (
          <div className="flex items-center gap-2 font-pixel text-[9px] uppercase text-ink/75">
            <span className="blink-slow inline-block h-2.5 w-2.5 bg-amber" />
            {aiMode ? "Consulting the AI index..." : "Searching the stacks..."}
          </div>
        )}

        {!loading && !error && trimmed.length > 0 && allResults.length === 0 && (
          <div className="pixel-inset p-4 text-[21px] text-ink/75">
            No results for <span className="font-bold">“{trimmed}”</span> in{" "}
            {aiMode ? "semantic search" : tab === "contents" ? "document contents" : "names"}.
            {tab === "names" && !aiMode
              ? " Try the Contents tab, or browse everything from the Files panel."
              : ""}
          </div>
        )}

        {!loading && trimmed.length === 0 && (
          <div className="pixel-inset p-4 text-[21px] leading-tight text-ink/75">
            {tab === "contents"
              ? "Search inside indexed documents. Pick a result to preview it here, or use Show in world to jump to it on the map."
              : "Type part of a file or folder name. Use the arrow keys to pick a result and press Enter to preview it here; Open launches a file in your system app, and Show in world jumps to it on the map."}
            {aiMode ? " AI semantic search is active." : ""}
          </div>
        )}

        {!loading && allResults.length > INITIAL_VISIBLE && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[19px] text-ink/75">
              Showing {visible.length} of {allResults.length} results
            </span>
            <button
              type="button"
              className="px-btn px-btn-xs"
              onClick={() => {
                setShowAll((v) => !v);
                setIndex(0);
              }}
            >
              {showAll ? `Show top ${INITIAL_VISIBLE}` : `Show all ${allResults.length}`}
            </button>
          </div>
        )}

        {visible.length > 0 && (
          <div
            ref={listRef}
            className="pixel-scroll max-h-[42vh] space-y-1.5 overflow-y-auto pr-1"
            role="listbox"
            aria-label="Search results"
          >
            {visible.map((row, i) => {
              const entry = row.entry;
              const active = i === index;
              return (
                <div
                  key={`${row.source}-${entry.id}`}
                  data-idx={i}
                  role="option"
                  aria-selected={active}
                  tabIndex={0}
                  className={`flex cursor-pointer items-center gap-2.5 border-[3px] px-2.5 py-2 transition-colors ${
                    active
                      ? "border-ink bg-amber/35"
                      : "border-transparent bg-ink/[0.04] hover:bg-amber/15"
                  }`}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => {
                    setIndex(i);
                    viewResult(entry);
                  }}
                  onKeyDown={(e) => {
                    // Only the row itself handles keys; nested action buttons activate themselves.
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      viewResult(entry);
                    }
                  }}
                >
                  <EntryKindBadge entry={entry} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-pixel text-[10px] leading-relaxed text-ink">
                        {entry.name}
                      </span>
                      <span
                        className="shrink-0 border-2 border-ink/50 px-1.5 py-0.5 font-pixel text-[7px] uppercase leading-none text-ink"
                        style={{
                          background:
                            row.source === "semantic"
                              ? "#8fbf6a"
                              : row.source === "content"
                                ? "#7fb3d1"
                                : "#e2cfa6",
                        }}
                      >
                        {row.source === "semantic"
                          ? "AI match"
                          : row.source === "content"
                            ? "Content"
                            : "Name"}
                      </span>
                    </div>
                    {tab === "contents" || aiMode ? (
                      <div className="mt-0.5 line-clamp-2 text-[18px] leading-tight text-ink/80">
                        {highlightSnippet(row.snippet, trimmed)}
                      </div>
                    ) : null}
                    <div className="truncate text-[18px] leading-tight text-ink/75">
                      {entry.relativePath || entry.name}
                    </div>
                  </div>
                  <div className="hidden shrink-0 text-right text-[16px] leading-tight text-ink/70 lg:block">
                    {formatDate(entry.modifiedAt)}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {entry.entryType === "file" ? (
                      <button
                        type="button"
                        className="px-btn px-btn-xs px-btn-primary"
                        title="Open with your system app"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openExternally(entry);
                        }}
                      >
                        Open
                      </button>
                    ) : null}
                    {onRevealInWorld ? (
                      <button
                        type="button"
                        className="px-btn px-btn-xs"
                        title="Leave search and highlight this item on the world map"
                        onClick={(e) => {
                          e.stopPropagation();
                          showInWorld(entry);
                        }}
                      >
                        Show in world
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="px-btn px-btn-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        viewResult(entry);
                      }}
                    >
                      {entry.entryType === "folder" ? "Browse" : "View"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t-[3px] border-ink/30 pt-3 text-[18px] text-ink/70">
          <span>
            <span className="keycap mr-1">↑</span>
            <span className="keycap mr-1">↓</span> move ·{" "}
            <span className="keycap mr-1">Enter</span> preview ·{" "}
            <span className="keycap mr-1">Esc</span> close
          </span>
          <span>
            {trimmed
              ? `${allResults.length} result${allResults.length === 1 ? "" : "s"}`
              : "Ready"}
          </span>
        </div>
      </div>
    </PanelFrame>
  );
}

function highlightSnippet(text: string, query: string): ReactNode {
  const trimmed = query.trim();
  const clipped = text.length > 200 ? `${text.slice(0, 200)}...` : text;
  if (!trimmed) return clipped;
  const tokens = trimmed
    .split(/\s+/)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return clipped;
  const regex = new RegExp(`(${tokens.join("|")})`, "gi");
  const parts = clipped.split(regex);
  return parts.map((part, i) =>
    regex.test(part) ? (
      <mark key={i} className="bg-amber/70 px-0.5 text-deep">
        {part}
      </mark>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}
