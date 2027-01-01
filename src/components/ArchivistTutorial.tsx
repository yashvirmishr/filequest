import { useEffect, useState } from "react";
import { safeGet, safeSet } from "../lib/storage";
import { TRIAL_STEPS } from "../lib/trial";

export const TUTORIAL_KEY = "filequest.tutorial.v1";

export function tutorialSeen(): boolean {
  return safeGet(TUTORIAL_KEY) === "1";
}

export function markTutorialSeen(): void {
  safeSet(TUTORIAL_KEY, "1");
}

const STEPS: Array<{ line: string; hints?: string[] }> = [
  {
    line: "* Ah — a new keeper of notes. Welcome to your village. I am Archivist Wren, and this is your first day.",
  },
  {
    line: "* Your school folder became this campus. Every building is one of your folders. Step into a doorway to explore it.",
    hints: ["Move with W A S D or click the ground", "Press E to interact", "Press Tab to search everything"],
  },
  {
    line: "* Inside a building, every book is one of your notes. Open one and it gives you a knowledge piece for your journal.",
    hints: ["Books = notes and files", "The Journal from the menu tracks every topic"],
  },
  {
    line: "* Villagers live here too. The Clerk knows what to study next. The Janitor keeps the library tidy. The Questmaster hands out errands for credits.",
    hints: ["Walk up to a villager and press E to talk", "They walk around the campus on their own"],
  },
  {
    line: "* I will not keep you long. I have one small trial for you — three simple deeds. Do them and the village will remember your first day.",
  },
];

/** Undertale-style first-run Archivist tutorial that hands out a trial task. */
export function ArchivistTutorial({ onFinish }: { onFinish: () => void }) {
  const [index, setIndex] = useState(0);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;
  const trialIntro = index === STEPS.length - 2;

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
          <div className="qm-avatar qm-avatar-archivist" aria-hidden="true" />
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
            {trialIntro && (
              <div className="mt-3 border-2 border-[#ffe06655] px-3 py-2">
                <div className="font-pixel text-[8px] uppercase tracking-wider text-[#ffe066]">
                  Trial of the First Note
                </div>
                <ul className="mt-1.5 space-y-1">
                  {TRIAL_STEPS.map((t) => (
                    <li key={t.id} className="text-[18px] leading-tight text-[#d8d0e0]">
                      <span className="mr-1 text-[#ffe066]">☐</span>
                      {t.label}
                    </li>
                  ))}
                </ul>
              </div>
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
                  {last ? "Begin the trial" : "Next"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
