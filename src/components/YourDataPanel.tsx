import { useEffect, useState } from "react";
import type { KnowledgeJournal } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { PanelFrame } from "./PanelFrame";

const KEY_PREFIX = "filequest.";

/** Settings the app keeps in this browser profile (quests, profile, shop, ...). */
function localKeys(): string[] {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(KEY_PREFIX)) keys.push(key);
    }
    return keys.sort();
  } catch {
    return [];
  }
}

function localSnapshot(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const key of localKeys()) {
    try {
      out[key] = window.localStorage.getItem(key);
    } catch {
      out[key] = null;
    }
  }
  return out;
}

/**
 * "Your data" — one honest screen for what FileQuest stores locally, what an AI
 * provider receives, and how to export or delete it. Research: docs/research/D15, D04.
 */
export function YourDataPanel({ onClose }: { onClose: () => void }) {
  const [journal, setJournal] = useState<KnowledgeJournal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keys, setKeys] = useState<string[]>(() => localKeys());
  const [confirm, setConfirm] = useState<"ai" | "local" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get_knowledge_journal()
      .then((next) => setJournal(next))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const exportData = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      about: "FileQuest local data export — no files were uploaded.",
      localSettings: localSnapshot(),
      knowledgeJournal: journal,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `filequest-data-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setMessage("Exported a JSON copy to your Downloads folder.");
  };

  const deleteAiData = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.delete_ai_data();
      setJournal(await api.get_knowledge_journal().catch(() => journal));
      setMessage(
        "Deleted AI-generated data: summaries, topics, embeddings, assistant history, AI settings and the saved API key.",
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const forgetLocal = () => {
    try {
      for (const key of localKeys()) window.localStorage.removeItem(key);
      setKeys(localKeys());
      setMessage(
        "Forgot this computer's FileQuest settings: quests, shop, profile, study notes and tutorial progress.",
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setConfirm(null);
    }
  };

  return (
    <PanelFrame
      title="Your data"
      eyebrow="What FileQuest keeps"
      onClose={onClose}
      className="w-[min(820px,100%)]"
    >
      <div className="space-y-4 text-[19px] leading-tight text-ink/85">
        <div className="pixel-inset p-3">
          <div className="font-pixel text-[9px] uppercase tracking-wider text-ink/75">
            On this computer
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>File and folder names, paths and sizes from the folder you chose.</li>
            <li>Text extracted from your notes (including OCR text) so they can be searched.</li>
            <li>
              Knowledge pieces, practice answers, study list, village map, quests, shop and
              your learner profile.
            </li>
            <li>{keys.length} settings entries in this browser profile.</li>
          </ul>
          <p className="mt-2 text-ink/70">
            {journal
              ? `${journal.totalFound} knowledge pieces found, ${journal.totalRecalled} recalled in practice.`
              : "Nothing is uploaded. There is no analytics and no telemetry."}
          </p>
        </div>

        <div className="pixel-inset p-3">
          <div className="font-pixel text-[9px] uppercase tracking-wider text-ink/75">
            When AI is turned on
          </div>
          <p className="mt-2">
            Your question, the note excerpts used to answer it, and the note's file name and
            folder path are sent to the AI provider you chose. A local provider keeps that on
            this computer; a cloud provider (OpenAI-compatible or Google) sends it to that
            company. Nothing is sent until you enable AI in AI Settings.
          </p>
          <p className="mt-2 text-ink/70">
            Under 18? Ask a parent or teacher before turning on a cloud AI provider.
          </p>
        </div>

        {message && <div className="pixel-inset-dark px-3 py-2 text-[18px] text-parchment/90">{message}</div>}
        {error && <div className="border-[3px] border-rose bg-rose/15 p-2 text-[18px] text-[#7d2a3d]">{error}</div>}

        <div className="flex flex-wrap gap-2">
          <button type="button" className="px-btn px-btn-sm" onClick={exportData}>
            Export my data
          </button>
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-danger"
            onClick={() => setConfirm("ai")}
            disabled={busy}
          >
            Delete AI-generated data
          </button>
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-danger"
            onClick={() => setConfirm("local")}
            disabled={busy}
          >
            Forget local settings
          </button>
        </div>

        {confirm === "ai" && (
          <div className="border-[3px] border-rose bg-rose/15 p-3">
            <div className="font-pixel text-[9px] uppercase leading-relaxed text-[#7d2a3d]">
              Delete AI-generated data?
            </div>
            <p className="mt-1">
              Removes summaries, topic collections, embeddings, assistant history, AI settings
              and the saved API key. Extracted note text and knowledge pieces stay until you
              re-index. Your original files are never touched.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="px-btn px-btn-sm px-btn-danger"
                onClick={() => void deleteAiData()}
                disabled={busy}
              >
                {busy ? "Deleting..." : "Yes, delete AI data"}
              </button>
              <button type="button" className="px-btn px-btn-sm" onClick={() => setConfirm(null)}>
                Keep it
              </button>
            </div>
          </div>
        )}

        {confirm === "local" && (
          <div className="border-[3px] border-rose bg-rose/15 p-3">
            <div className="font-pixel text-[9px] uppercase leading-relaxed text-[#7d2a3d]">
              Forget local settings?
            </div>
            <p className="mt-1">
              Forgets quests, shop, learner profile, study list and tutorial progress on this
              computer. Your notes, the index and your village stay where they are.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="px-btn px-btn-sm px-btn-danger"
                onClick={forgetLocal}
              >
                Yes, forget them
              </button>
              <button type="button" className="px-btn px-btn-sm" onClick={() => setConfirm(null)}>
                Keep them
              </button>
            </div>
          </div>
        )}
      </div>
    </PanelFrame>
  );
}
