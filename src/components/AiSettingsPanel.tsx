import { useCallback, useEffect, useState } from "react";
import type {
  AiConfig,
  AiProviderId,
  AiStatus,
  ContentStatus,
  EmbeddingStatus,
} from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { PanelFrame } from "./PanelFrame";
import { ErrorBanner, LoadingRow, type Notify } from "./Toasts";

const LOCAL_DEFAULT_ENDPOINT = "http://localhost:11434/v1";
const OPENAI_DEFAULT_ENDPOINT = "https://api.openai.com/v1";
const GOOGLE_DEFAULT_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/openai";
const GOOGLE_DEFAULT_MODEL = "gemini-3.5-flash-lite";

function defaultEndpoint(provider: AiProviderId): string {
  if (provider === "local") return LOCAL_DEFAULT_ENDPOINT;
  if (provider === "openai-compatible") return OPENAI_DEFAULT_ENDPOINT;
  if (provider === "google") return GOOGLE_DEFAULT_ENDPOINT;
  return "";
}

export function AiSettingsPanel({
  onClose,
  notify,
}: {
  onClose: () => void;
  notify: Notify;
}) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [contentStatus, setContentStatus] = useState<ContentStatus | null>(null);
  const [embeddingStatus, setEmbeddingStatus] = useState<EmbeddingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<AiProviderId>("none");
  const [endpoint, setEndpoint] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [indexBusy, setIndexBusy] = useState(false);

  const applyStatus = (st: AiStatus) => {
    setStatus(st);
    setEnabled(st.enabled);
    setProvider(st.provider);
    setEndpoint(st.endpoint ?? defaultEndpoint(st.provider));
    setModel(st.model ?? "");
  };

  const refreshContent = useCallback(async () => {
    try {
      const st = await api.get_content_status();
      setContentStatus(st);
    } catch {
      /* content status is best-effort */
    }
  }, []);

  const refreshEmbedding = useCallback(async () => {
    try {
      const st = await api.get_embedding_status();
      setEmbeddingStatus(st);
    } catch {
      /* embedding status is best-effort */
    }
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    Promise.all([
      api.get_ai_status(),
      api.get_content_status().catch(() => null),
      api.get_embedding_status().catch(() => null),
    ])
      .then(([ai, content, embedding]) => {
        if (!alive) return;
        applyStatus(ai);
        if (content) setContentStatus(content);
        if (embedding) setEmbeddingStatus(embedding);
      })
      .catch((err) => {
        if (alive) setError(errorMessage(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (contentStatus?.state !== "indexing") return;
    const iv = window.setInterval(() => {
      void refreshContent();
    }, 150);
    return () => clearInterval(iv);
  }, [contentStatus?.state, refreshContent]);

  useEffect(() => {
    if (embeddingStatus?.state !== "indexing") return;
    const iv = window.setInterval(() => {
      void refreshEmbedding();
    }, 400);
    return () => clearInterval(iv);
  }, [embeddingStatus?.state, refreshEmbedding]);

  const handleProviderChange = (next: AiProviderId) => {
    setProvider(next);
    if (next === "none") {
      setEnabled(false);
      setEndpoint("");
      return;
    }
    if (
      !endpoint.trim() ||
      endpoint === LOCAL_DEFAULT_ENDPOINT ||
      endpoint === OPENAI_DEFAULT_ENDPOINT ||
      endpoint === GOOGLE_DEFAULT_ENDPOINT
    ) {
      setEndpoint(defaultEndpoint(next));
    }
    if (next === "google" && !model.trim()) {
      setModel(GOOGLE_DEFAULT_MODEL);
    }
  };

  const toggleEnabled = () => {
    if (!enabled) {
      setEnabled(true);
      if (provider === "none") {
        setProvider("local");
        setEndpoint(LOCAL_DEFAULT_ENDPOINT);
      }
    } else {
      setEnabled(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const config: AiConfig = {
        enabled: enabled && provider !== "none",
        provider,
        endpoint: provider === "none" ? null : endpoint.trim() || null,
        model: provider === "none" ? null : model.trim() || null,
        apiKey:
          (provider === "openai-compatible" || provider === "google") && apiKey.trim()
            ? apiKey.trim()
            : null,
      };
      const next = await api.set_ai_config(config);
      applyStatus(next);
      setApiKey("");
      notify("success", next.message ?? "AI settings saved.");
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const next = await api.test_ai_connection();
      applyStatus(next);
      notify(
        next.connected ? "success" : "error",
        next.message ?? (next.connected ? "Connection succeeded." : "Connection failed."),
      );
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const handleDeleteAiData = async () => {
    setDeleting(true);
    try {
      await api.delete_ai_data();
      const next = await api.get_ai_status();
      applyStatus(next);
      await refreshContent();
      await refreshEmbedding();
      setConfirmDelete(false);
      notify(
        "success",
        "AI data and settings were deleted, including the saved API key. Re-index contents to rebuild summaries and topics.",
      );
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const handleStartIndex = async () => {
    setIndexBusy(true);
    try {
      await api.start_content_index();
      await refreshContent();
      notify("info", "Content indexing started.");
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setIndexBusy(false);
    }
  };

  const handleCancelIndex = async () => {
    try {
      await api.cancel_content_index();
      await refreshContent();
    } catch (err) {
      notify("error", errorMessage(err));
    }
  };

  const handleStartEmbeddings = async () => {
    try {
      await api.start_embedding_index();
      await refreshEmbedding();
      notify("info", "Embedding build started.");
    } catch (err) {
      notify("error", errorMessage(err));
    }
  };

  const handleCancelEmbeddings = async () => {
    try {
      await api.cancel_embedding_index();
      await refreshEmbedding();
    } catch (err) {
      notify("error", errorMessage(err));
    }
  };

  const indexing = contentStatus?.state === "indexing";
  const total = contentStatus?.totalFiles ?? 0;
  const indexed = contentStatus?.indexedFiles ?? 0;
  const pct = total > 0 ? Math.min(100, Math.round((indexed / total) * 100)) : 0;
  const embeddingIndexing = embeddingStatus?.state === "indexing";
  const embeddingTotal = embeddingStatus?.totalChunks ?? 0;
  const embeddingDone = embeddingStatus?.embeddedChunks ?? 0;
  const embeddingPct =
    embeddingTotal > 0
      ? Math.min(100, Math.round((embeddingDone / embeddingTotal) * 100))
      : embeddingStatus?.state === "done"
        ? 100
        : 0;

  return (
    <PanelFrame title="AI Settings" eyebrow="Intelligence & indexing" onClose={onClose}>
      {loading && <LoadingRow label="Checking AI status..." />}

      {!loading && error && <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />}

      {!loading && !error && (
        <div className="space-y-5">
          {/* Consent-first toggle */}
          <div className="pixel-inset p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-pixel text-[10px] uppercase text-ink">Enable AI features</div>
                <div className="mt-0.5 text-[18px] text-ink/75">
                  Currently: {status?.enabled ? "On" : "Off"}
                </div>
              </div>
              <button
                type="button"
                className={`px-btn px-btn-sm ${enabled ? "px-btn-moss" : ""}`}
                onClick={toggleEnabled}
                aria-pressed={enabled}
              >
                {enabled ? "Enabled" : "Disabled"}
              </button>
            </div>
            <p className="mt-2 text-[19px] leading-tight text-ink/80">
              When enabled, your question, the note excerpts used to answer it, and the
              note&apos;s file name and folder path are sent only to the provider you choose
              below. The local provider keeps everything on this computer. No AI features
              run until you turn this on.
            </p>
            <p className="mt-1 text-[18px] leading-tight text-ink/70">
              Under 18? Ask a parent or teacher before turning on a cloud provider.
            </p>
            {status?.message && (
              <div className="pixel-inset-dark mt-3 px-3 py-2 text-[18px] leading-tight text-parchment/90">
                <span className="font-pixel text-[8px] uppercase text-amber">Status: </span>
                {status.message}
                {status.connected != null && (
                  <span className="ml-2">
                    ({status.connected ? "connected" : "not connected"})
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Provider configuration */}
          <div className="space-y-3">
            <label className="block">
              <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/80">
                Provider
              </span>
              <select
                className="pixel-input mt-1"
                value={provider}
                onChange={(e) => handleProviderChange(e.target.value as AiProviderId)}
              >
                <option value="none">None (offline only)</option>
                <option value="local">Local (Ollama-compatible)</option>
                <option value="openai-compatible">OpenAI-compatible</option>
                <option value="google">Google Gemini (AI API)</option>
              </select>
            </label>

            {provider !== "none" && (
              <>
                <label className="block">
                  <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/80">
                    Endpoint
                  </span>
                  <input
                    className="pixel-input mt-1"
                    type="url"
                    value={endpoint}
                    onChange={(e) => setEndpoint(e.target.value)}
                    placeholder={defaultEndpoint(provider)}
                    spellCheck={false}
                  />
                </label>
                <label className="block">
                  <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/80">
                    Model
                  </span>
                  <input
                    className="pixel-input mt-1"
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={
                      provider === "local"
                        ? "e.g. llama3.1"
                        : provider === "google"
                          ? GOOGLE_DEFAULT_MODEL
                          : "e.g. gpt-4o-mini"
                    }
                    spellCheck={false}
                  />
                </label>
              </>
            )}

            {(provider === "openai-compatible" || provider === "google") && (
              <label className="block">
                <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/80">
                  API key {status?.hasApiKey ? "(saved — leave blank to keep)" : "(write-only)"}
                </span>
                <input
                  className="pixel-input mt-1"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={
                    status?.hasApiKey
                      ? "••••••••"
                      : provider === "google"
                        ? "AIza..."
                        : "sk-..."
                  }
                  autoComplete="off"
                  spellCheck={false}
                />
                {provider === "google" && (
                  <p className="mt-1 text-[17px] leading-tight text-ink/70">
                    Get a key from Google AI Studio. It is stored in the system keyring (or
                    set FILEQUEST_AI_API_KEY), never in the database.
                  </p>
                )}
              </label>
            )}

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="px-btn px-btn-sm"
                onClick={() => void handleTest()}
                disabled={testing || provider === "none"}
              >
                {testing ? "Testing..." : "Test connection"}
              </button>
              <button
                type="button"
                className="px-btn px-btn-sm px-btn-primary"
                onClick={() => void handleSave()}
                disabled={saving}
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>

          {/* Content indexing */}
          <div className="border-t-[3px] border-ink/30 pt-4">
            <div className="font-pixel text-[10px] uppercase text-ink">Document contents</div>
            <p className="mt-1 text-[19px] leading-tight text-ink/80">
              Extract text from documents so Contents search, insights and the Archivist can
              use them. Indexing only reads files.
            </p>

            {contentStatus && (
              <div className="pixel-inset mt-3 space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[19px] text-ink/85">
                  <span className="font-pixel text-[8px] uppercase tracking-wider">
                    State: {contentStatus.state}
                  </span>
                  <span>
                    {indexed} / {total} files
                  </span>
                </div>
                <div className="pixel-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                  <div
                    className={`h-full transition-[width] duration-150 ${
                      indexing ? "pixel-bar-fill" : ""
                    }`}
                    style={{
                      width: `${total > 0 ? pct : 0}%`,
                      background: indexing
                        ? undefined
                        : contentStatus.state === "error"
                          ? "#c65b6e"
                          : "#6b9e5e",
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[18px] text-ink/75">
                  <span>Skipped: {contentStatus.skippedFiles}</span>
                  <span>Failed: {contentStatus.failedFiles}</span>
                </div>
                {contentStatus.message && (
                  <div className="text-[18px] leading-tight text-ink/75">
                    {contentStatus.message}
                  </div>
                )}
                {contentStatus.currentPath && indexing && (
                  <div className="truncate text-[17px] text-ink/70">
                    {contentStatus.currentPath}
                  </div>
                )}
                {contentStatus.errors.length > 0 && (
                  <div className="text-[17px] leading-tight text-[#7d2a3d]">
                    {contentStatus.errors.length} extraction error
                    {contentStatus.errors.length === 1 ? "" : "s"}:{" "}
                    {contentStatus.errors.slice(0, 2).join(" · ")}
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-3">
              <button
                type="button"
                className="px-btn px-btn-sm"
                onClick={() => void handleStartIndex()}
                disabled={indexBusy || indexing}
              >
                {indexing ? "Indexing..." : "Re-index contents"}
              </button>
              {indexing && (
                <button
                  type="button"
                  className="px-btn px-btn-sm px-btn-danger"
                  onClick={() => void handleCancelIndex()}
                >
                  Cancel
                </button>
              )}
            </div>
          </div>

          {/* Semantic search (embeddings) */}
          <div className="border-t-[3px] border-ink/30 pt-4">
            <div className="font-pixel text-[10px] uppercase text-ink">
              Semantic search (embeddings)
            </div>
            <p className="mt-1 text-[19px] leading-tight text-ink/80">
              Hybrid search combines FTS5 keyword matches with vector embeddings for
              meaning-based results. When embeddings are unavailable or not built yet,
              search automatically falls back to lexical (keyword) matching.
            </p>

            {embeddingStatus ? (
              <div className="pixel-inset mt-3 space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[19px] text-ink/85">
                  <span className="font-pixel text-[8px] uppercase tracking-wider">
                    State: {embeddingStatus.state}
                  </span>
                  <span>
                    {embeddingDone} / {embeddingTotal} chunks embedded
                  </span>
                </div>
                <div
                  className="pixel-bar"
                  role="progressbar"
                  aria-label="Embedding index progress"
                  aria-valuenow={embeddingPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`h-full transition-[width] duration-150 ${
                      embeddingIndexing ? "pixel-bar-fill" : ""
                    }`}
                    style={{
                      width: `${embeddingPct}%`,
                      background: embeddingIndexing
                        ? undefined
                        : embeddingStatus.state === "error" ||
                            embeddingStatus.state === "unavailable"
                          ? "#c65b6e"
                          : "#6b9e5e",
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[18px] text-ink/75">
                  <span>
                    Provider: {embeddingStatus.provider ?? "none"}
                  </span>
                  <span>Model: {embeddingStatus.model ?? "none"}</span>
                </div>
                {embeddingStatus.stale && (
                  <div className="border-[2px] border-amber bg-amber/20 px-2 py-1.5 text-[18px] leading-tight text-[#7a4a1c]">
                    The active AI provider or model changed since these embeddings were
                    built. Rebuild embeddings to refresh semantic search.
                  </div>
                )}
                {embeddingStatus.state === "unavailable" && (
                  <div className="text-[18px] leading-tight text-ink/75">
                    Embeddings are unavailable right now — search falls back to keyword
                    matching.
                  </div>
                )}
                {embeddingStatus.message && (
                  <div className="text-[18px] leading-tight text-ink/75">
                    {embeddingStatus.message}
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-3 text-[18px] text-ink/70">
                Checking embedding status...
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-3">
              <button
                type="button"
                className="px-btn px-btn-sm"
                onClick={() => void handleStartEmbeddings()}
                disabled={embeddingIndexing || embeddingStatus?.state === "unavailable"}
              >
                {embeddingIndexing ? "Building embeddings..." : "Build embeddings"}
              </button>
              {embeddingIndexing && (
                <button
                  type="button"
                  className="px-btn px-btn-sm px-btn-danger"
                  onClick={() => void handleCancelEmbeddings()}
                >
                  Cancel
                </button>
              )}
            </div>
          </div>

          {/* Delete AI data */}
          <div className="border-t-[3px] border-ink/30 pt-4">
            {!confirmDelete ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-[19px] leading-tight text-ink/80">
                  Delete summaries, topics, embeddings, assistant history and virtual
                  collections. This also resets AI settings and removes the saved API
                  key. Extracted note text and knowledge pieces stay until you re-index.
                  Your files are never changed. See Your data in the pause menu to export
                  or delete everything.
                </div>
                <button
                  type="button"
                  className="px-btn px-btn-sm px-btn-danger"
                  onClick={() => setConfirmDelete(true)}
                  disabled={deleting}
                >
                  Delete all AI data
                </button>
              </div>
            ) : (
              <div className="border-[3px] border-rose bg-rose/15 p-3">
                <div className="font-pixel text-[9px] uppercase leading-relaxed text-[#7d2a3d]">
                  Delete all AI data and settings?
                </div>
                <p className="mt-1 text-[19px] leading-tight text-ink/85">
                  This removes summaries, topic collections, embeddings, assistant
                  history, AI settings and the saved API key. It cannot be undone. Your
                  original files are never affected.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="px-btn px-btn-sm px-btn-danger"
                    onClick={() => void handleDeleteAiData()}
                    disabled={deleting}
                  >
                    {deleting ? "Deleting..." : "Yes, delete AI data"}
                  </button>
                  <button
                    type="button"
                    className="px-btn px-btn-sm"
                    onClick={() => setConfirmDelete(false)}
                    disabled={deleting}
                  >
                    Keep it
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </PanelFrame>
  );
}
