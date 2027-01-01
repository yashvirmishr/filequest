import { useState } from "react";
import type { ScanSummary } from "../contracts/types";
import { errorMessage } from "../lib/format";
import { isSoundEnabled, setSoundEnabled } from "../lib/sound";
import { PanelFrame } from "./PanelFrame";
import { type Notify } from "./Toasts";

const CONTROLS: Array<{ key: string; action: string }> = [
  { key: "W A S D", action: "Move around" },
  { key: "E", action: "Interact / talk to NPCs" },
  { key: "Tab", action: "Search all files" },
  { key: "M", action: "Open the world map" },
  { key: "Esc", action: "Pause / close panels" },
];

export function PauseMenu({
  onResume,
  onClear,
  onRescan,
  onOpenAi,
  onOpenGoogle,
  onOpenSearch,
  onOpenMap,
  onOpenFiles,
  onOpenJournal,
  onOpenStudyDesk,
  onOpenNoticeboard,
  onReplayTutorial,
  onOpenShop,
  onOpenProfile,
  onOpenNote,
  onOpenReview,
  onOpenData,
  reviewDue,
  studyOpen,
  journalFound,
  questsDone,
  questsTotal,
  notify,
}: {
  onResume: () => void;
  onClear: () => Promise<void>;
  onRescan: () => Promise<ScanSummary>;
  onOpenAi: () => void;
  onOpenGoogle: () => void;
  onOpenSearch: () => void;
  onOpenMap: () => void;
  onOpenFiles: () => void;
  onOpenJournal: () => void;
  onOpenStudyDesk: () => void;
  onOpenNoticeboard: () => void;
  onReplayTutorial: () => void;
  onOpenShop: () => void;
  onOpenProfile: () => void;
  onOpenNote: () => void;
  onOpenReview: () => void;
  onOpenData: () => void;
  reviewDue: number;
  studyOpen: number;
  journalFound: number;
  questsDone: number;
  questsTotal: number;
  notify: Notify;
}) {
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [soundOn, setSoundOn] = useState(() => isSoundEnabled());

  const handleRescan = async () => {
    setSyncing(true);
    try {
      const summary = await onRescan();
      const added = summary.added ?? 0;
      const updated = summary.updated ?? 0;
      const removed = summary.removed ?? 0;
      if (added + updated + removed === 0) {
        notify("success", "Everything is up to date.");
      } else {
        notify(
          "success",
          `Index synced: ${added} added, ${updated} changed, ${removed} removed.`,
        );
      }
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setSyncing(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      await onClear();
    } catch (err) {
      notify("error", errorMessage(err));
      setClearing(false);
    }
  };

  return (
    <PanelFrame
      title="Paused"
      eyebrow="Traveller's rest"
      onClose={onResume}
      footer={
        <div className="text-[18px] text-ink/75">
          {/* RESEARCH NOTE (docs/research/D16): honest copy — FileQuest extracts
              note text (read-only) and sends excerpts + names/paths only when AI
              is on. Details live in Your data. */}
          FileQuest reads your notes&apos; text and never changes your files. With AI on,
          excerpts and file paths go only to your chosen provider. See Your data.
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-3">
          <button type="button" className="px-btn px-btn-primary" onClick={onResume}>
            Resume
          </button>
        </div>

        <div className="pixel-inset p-3">
          <div className="font-pixel text-[9px] uppercase tracking-wider text-ink/75">
            Go to
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenSearch}>
              Search <span className="keycap">Tab</span>
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenMap}>
              Map <span className="keycap">M</span>
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenFiles}>
              Files
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenJournal}>
              Journal · {journalFound} found
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenStudyDesk}>
              Study desk{studyOpen > 0 ? ` · ${studyOpen} to go` : ""}
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenNoticeboard}>
              Noticeboard · {questsDone}/{questsTotal} goals
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenShop}>
              Shop
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenProfile}>
              Learner profile
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenNote}>
              Add a note
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenReview}>
              Review cards{reviewDue > 0 ? ` · ${reviewDue} due` : ""}
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onReplayTutorial}>
              Replay tutorial
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenData}>
              Your data
            </button>
            <button type="button" className="px-btn px-btn-sm" onClick={onOpenGoogle}>
              Google (experiment)
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className="px-btn"
            onClick={() => void handleRescan()}
            disabled={clearing || syncing}
            title="Pick up files that were added, changed or removed"
          >
            {syncing ? "Syncing..." : "Sync changes"}
          </button>
          <button type="button" className="px-btn" onClick={onOpenAi} disabled={clearing}>
            AI Settings
          </button>
          <button
            type="button"
            className="px-btn"
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              setSoundEnabled(next);
            }}
            title="Turn world and interaction sounds on or off"
          >
            Sound: {soundOn ? "On" : "Off"}
          </button>
          {!confirming && (
            <button
              type="button"
              className="px-btn"
              onClick={() => setConfirming(true)}
              disabled={clearing}
            >
              Change folder
            </button>
          )}
        </div>

        {confirming && (
          <div className="fade-up border-[3px] border-rose bg-rose/15 p-3">
            <div className="font-pixel text-[10px] uppercase leading-relaxed text-[#7d2a3d]">
              Clear index and change folder?
            </div>
            <p className="mt-1 text-[20px] leading-tight text-ink/85">
              This wipes the local index and takes you to the folder picker with your
              previous folder filled in. Nothing on disk is touched.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="px-btn px-btn-sm px-btn-danger"
                onClick={() => void handleClear()}
                disabled={clearing}
              >
                {clearing ? "Clearing..." : "Clear index & return"}
              </button>
              <button
                type="button"
                className="px-btn px-btn-sm"
                onClick={() => setConfirming(false)}
                disabled={clearing}
              >
                Keep my world
              </button>
            </div>
          </div>
        )}

        <div className="pixel-inset p-3">
          <div className="font-pixel text-[9px] uppercase tracking-wider text-ink/75">
            Controls
          </div>
          <div className="mt-2 space-y-1.5">
            {CONTROLS.map((c) => (
              <div key={c.key} className="flex items-center gap-3">
                <span className="keycap w-[92px] text-center">{c.key}</span>
                <span className="text-[20px] leading-tight text-ink/80">{c.action}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </PanelFrame>
  );
}
