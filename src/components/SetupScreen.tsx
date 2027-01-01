import { useState } from "react";
import {
  CURRICULA,
  GRADE_OPTIONS,
  loadProfile,
  updateProfile,
  type Curriculum,
} from "../lib/learnerProfile";
import { safeGet, safeSet } from "../lib/storage";
import { AiSettingsPanel } from "./AiSettingsPanel";
import { ErrorBanner, type Notify } from "./Toasts";

const INBOX_KEY = "filequest.inbox.v1";

const TOOLS: Array<{ tag: string; color: string; title: string; body: string }> = [
  {
    tag: "CORE",
    color: "#6b9e5e",
    title: "The village engine",
    body: "Built in. The deterministic classifier, world generator and search work offline with no extra downloads.",
  },
  {
    tag: "OCR",
    color: "#e08a3c",
    title: "Tesseract OCR (optional)",
    body: "Lets FileQuest read scanned PDFs. Install it from tesseract-ocr.github.io if you need it — everything else works without it.",
  },
  {
    tag: "AI",
    color: "#3f6c8e",
    title: "An AI provider (optional)",
    body: "Unlocks summaries and free-form Archivist answers. Local models stay on your PC; cloud models send excerpts you ask about.",
  },
];

/**
 * First-run wizard: Gather tools → AI setup → Build your village.
 * Mirrors the "set-up loop" from the v0.5.0 scope.
 */
export function SetupScreen({
  chosenPath,
  lastRoot,
  picking,
  error,
  onChoose,
  onUseLastRoot,
  onScan,
  onBack,
  notify,
}: {
  chosenPath: string | null;
  lastRoot: string | null;
  picking: boolean;
  error: string | null;
  onChoose: () => void;
  onUseLastRoot: () => void;
  onScan: (inboxName: string) => void;
  onBack: () => void;
  notify: Notify;
}) {
  const [step, setStep] = useState(0);
  const [inbox, setInbox] = useState(() => safeGet(INBOX_KEY) ?? "Inbox");
  const [aiOpen, setAiOpen] = useState(false);
  const [profile, setProfile] = useState(() => loadProfile());

  const chooseCurriculum = (curriculum: Curriculum) => {
    const grades = GRADE_OPTIONS[curriculum];
    const grade = grades.includes(profile.grade) ? profile.grade : (grades[0] ?? "");
    setProfile(updateProfile({ curriculum, grade, chosen: true }));
  };
  const chooseGrade = (grade: string) => {
    setProfile(updateProfile({ grade, chosen: true }));
  };

  const stepTitles = ["Gather your tools", "Set up the Archivist's mind", "Build your village"];

  const confirmInbox = (value: string) => {
    setInbox(value);
    safeSet(INBOX_KEY, value.trim() || "Inbox");
  };

  return (
    <div className="screen-bg relative flex h-full w-full items-center justify-center overflow-hidden px-4 py-8">
      <div className="fade-up pixel-frame pixel-scroll max-h-full w-full max-w-3xl overflow-y-auto">
        <div className="border-b-[3px] border-ink bg-amber px-5 py-4">
          <div className="font-pixel text-[8px] uppercase tracking-wider text-deep/70">
            Step {step + 1} of 3 · {stepTitles[step]}
          </div>
          <div className="mt-2 flex items-center gap-2">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="h-2.5 w-8 border-2 border-deep"
                style={{ background: i <= step ? "#2b1d2a" : "transparent" }}
              />
            ))}
          </div>
        </div>

        <div className="space-y-5 p-5">
          {step === 0 && (
            <>
              <p className="text-[23px] leading-tight text-ink/85">
                Before the village rises, here is what FileQuest will use. Nothing needs to
                be downloaded for the core experience.
              </p>
              <div className="grid gap-3">
                {TOOLS.map((t) => (
                  <div key={t.tag} className="pixel-inset flex items-start gap-3 p-3">
                    <span
                      className="kind-badge mt-0.5"
                      style={{ background: t.color, color: "#1b1420", borderColor: "#2b1d2a" }}
                    >
                      {t.tag}
                    </span>
                    <div className="min-w-0">
                      <div className="font-pixel text-[9px] uppercase leading-relaxed text-ink">
                        {t.title}
                      </div>
                      <p className="mt-1 text-[19px] leading-tight text-ink/75">{t.body}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="pixel-inset p-3">
                <div className="font-pixel text-[9px] uppercase tracking-wider text-ink/75">
                  About you (optional)
                </div>
                <p className="mt-1 text-[18px] leading-tight text-ink/75">
                  This helps FileQuest suggest revision links and grow your village with you.
                  Notes you open later can also refine your subjects. Change it any time in
                  the Learner Profile.
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <label className="block">
                    <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/70">
                      Curriculum / board
                    </span>
                    <select
                      className="pixel-input mt-1 w-full"
                      aria-label="Curriculum or board"
                      value={profile.curriculum}
                      onChange={(e) => chooseCurriculum(e.target.value as Curriculum)}
                    >
                      {CURRICULA.map((c) => (
                        <option key={c} value={c}>
                          {c === "Other" ? "Other / general" : c}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/70">
                      Grade / year
                    </span>
                    <select
                      className="pixel-input mt-1 w-full"
                      aria-label="Grade or year"
                      value={
                        GRADE_OPTIONS[profile.curriculum].includes(profile.grade)
                          ? profile.grade
                          : ""
                      }
                      onChange={(e) => chooseGrade(e.target.value)}
                    >
                      <option value="">Not set</option>
                      {GRADE_OPTIONS[profile.curriculum].map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <p className="text-[23px] leading-tight text-ink/85">
                The Archivist works fully offline. If you want AI summaries and free-form
                answers, pick a provider here — or skip this and turn it on later from the
                menu.
              </p>
              <ol className="ml-5 list-decimal space-y-1.5 text-[20px] leading-tight text-ink/85">
                <li>Enable AI features (explicit consent).</li>
                <li>
                  Choose <span className="font-bold">Local</span> (Ollama / LM Studio), an{" "}
                  <span className="font-bold">OpenAI-compatible</span> endpoint, or{" "}
                  <span className="font-bold">Google Gemini</span>.
                </li>
                <li>Test the connection, then save.</li>
              </ol>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="px-btn" onClick={() => setAiOpen(true)}>
                  Open full AI setup
                </button>
              </div>
              {aiOpen && (
                <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#120c16]/70 p-4">
                  <div className="max-h-[88vh] w-full max-w-2xl overflow-y-auto">
                    <AiSettingsPanel onClose={() => setAiOpen(false)} notify={notify} />
                  </div>
                </div>
              )}
            </>
          )}

          {step === 2 && (
            <>
              <p className="text-[23px] leading-tight text-ink/85">
                Pick the folder that holds your schoolwork. Each top-level folder becomes a
                building in your village.
              </p>

              {error && <ErrorBanner message={error} />}

              <div className="pixel-inset-dark flex flex-col gap-2 p-3">
                <div className="font-pixel text-[8px] uppercase tracking-wider text-amber">
                  Chosen folder
                </div>
                {chosenPath ? (
                  <div className="break-all font-pixel text-[10px] leading-relaxed text-parchment">
                    {chosenPath}
                  </div>
                ) : (
                  <div className="text-[21px] text-parchment/75">
                    No folder chosen yet. Nothing will be scanned until you pick one.
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="px-btn px-btn-primary"
                  onClick={onChoose}
                  disabled={picking}
                >
                  {picking ? "Opening picker..." : "Choose your school folder"}
                </button>
                {lastRoot && !chosenPath && (
                  <button type="button" className="px-btn px-btn-sm" onClick={onUseLastRoot}>
                    Use last folder
                  </button>
                )}
              </div>

              <div className="pixel-inset p-3">
                <label className="block">
                  <span className="font-pixel text-[9px] uppercase tracking-wider text-ink/80">
                    Inbox folder for new notes
                  </span>
                  <input
                    className="pixel-input mt-1.5 w-full"
                    value={inbox}
                    maxLength={40}
                    onChange={(e) => confirmInbox(e.target.value)}
                    aria-label="Inbox folder name"
                  />
                </label>
                <p className="mt-2 text-[18px] leading-tight text-ink/75">
                  When new notes are downloaded into this folder (for example{" "}
                  <span className="font-bold">{inbox.trim() || "Inbox"}</span> inside your
                  school folder), FileQuest picks them up on the next sync and adds them to
                  the village.
                </p>
              </div>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t-[3px] border-ink/40 bg-ink/5 px-5 py-4">
          <button
            type="button"
            className="px-btn px-btn-sm"
            onClick={() => (step === 0 ? onBack() : setStep((s) => s - 1))}
          >
            Back
          </button>
          <div className="flex items-center gap-3">
            {step < 2 ? (
              <button
                type="button"
                className="px-btn px-btn-primary"
                onClick={() => setStep((s) => s + 1)}
              >
                Next
              </button>
            ) : (
              <button
                type="button"
                className="px-btn px-btn-moss"
                onClick={() => onScan(inbox.trim() || "Inbox")}
                disabled={!chosenPath}
              >
                Build the village
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
