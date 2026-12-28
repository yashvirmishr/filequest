import { useEffect, useState } from "react";
import { safeGet, safeSet } from "../lib/storage";

export const TUTORIAL_KEY = "filequest.tutorial.v1";

export function tutorialSeen(): boolean {
  return safeGet(TUTORIAL_KEY) === "1";
}

export function markTutorialSeen(): void {
  safeSet(TUTORIAL_KEY, "1");
}

const STEPS: Array<{ line: string; hints?: string[] }> = [
  {
    line: "* Ah — a new keeper of notes. Welcome to your village. I am the Archivist, and I will show you around.",
  },
  {
    line: "* Every building in this village is one of your folders. Walk into a doorway to step inside.",
    hints: ["Buildings = folders", "Walk with W A S D or click the ground", "Press E to interact"],
  },
  {
    line: "* Inside each room, every book is one of your files. Stand near a book and press E to read it.",
    hints: ["Books = notes and files", "Rugs and lamps mark the cosy corners", "Open in app if you prefer your own reader"],
  },
  {
    line: "* Reading a note gives you a knowledge piece. Watch the topic display in the main hall light up as you learn.",
    hints: ["Open the Journal from the menu", "Each note gives one piece, once"],
  },
  {
    line: "* When you are ready to study, come find me. I keep the quests, and quests earn credits for your village.",
    hints: ["Talk to me for quests", "Say what you want to study in your own words"],
  },
  {
    line: "* That is all for now. The pages are yours to turn, traveller. I shall be waiting by the campus.",
  },
];

/** Undertale-style first-run Archivist tutorial. */
export function ArchivistTutorial({ onFinish }: { onFinish: () => void }) {
  const [index, setIndex] = useState(0);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        markTutorialSeen();
        onFinish();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onFinish]);

  const finish = () => {
    markTutorialSeen();
    onFinish();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-[#0a0610]/70 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Archivist tutorial"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) finish();
      }}
    >
      <div className="qm-box w-[min(880px,100%)]">
        <div className="flex items-start gap-4">
          <div className="qm-avatar" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <div className="font-pixel text-[9px] uppercase tracking-[0.2em] text-[#ffe066]">
                Archivist Wren
              </div>
              <div className="font-pixel text-[8px] uppercase text-[#9a8fa4]">
                {index + 1} / {STEPS.length}
              </div>
            </div>
            <p className="qm-text mt-2">{step.line}</p>
            {step.hints && (
              <ul className="mt-2 space-y-1">
                {step.hints.map((h) => (
                  <li key={h} className="flex items-start gap-2 text-[18px] leading-tight text-[#d8d0e0]">
                    <span className="text-[#ffe066]">*</span>
                    {h}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <button type="button" className="qm-btn" onClick={finish}>
                Skip
              </button>
              <div className="flex items-center gap-2">
                {index > 0 && (
                  <button
                    type="button"
                    className="qm-btn"
                    onClick={() => setIndex((i) => Math.max(0, i - 1))}
                  >
                    Back
                  </button>
                )}
                <button
                  type="button"
                  className="qm-btn qm-btn-primary"
                  onClick={() => (last ? finish() : setIndex((i) => i + 1))}
                >
                  {last ? "Begin" : "Next"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
