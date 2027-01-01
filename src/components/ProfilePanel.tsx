import { useCallback, useEffect, useState } from "react";
import type { KnowledgeJournal } from "../contracts/types";
import { api } from "../lib/api";
import { districtProgress } from "../lib/districts";
import { errorMessage } from "../lib/format";
import {
  CURRICULA,
  GRADE_OPTIONS,
  MASTERY_LABEL,
  PROFILE_EVENT,
  focusTopics,
  loadProfile,
  masteryBreakdown,
  profileCompleteness,
  profileSummary,
  suggestedResources,
  updateProfile,
  type Curriculum,
  type LearnerProfile,
} from "../lib/learnerProfile";
import { PanelFrame } from "./PanelFrame";
import { ErrorBanner, LoadingRow } from "./Toasts";

// Darkened so each bar/tag clears 3:1 against the panel (WCAG 1.4.11).
const STATE_COLOR: Record<string, string> = {
  unstarted: "#5c4b60",
  starting: "#8f4e08",
  growing: "#244d66",
  solid: "#2f6b3a",
  mastered: "#1e4f28",
};

/**
 * Learner profile + growth: what the local engine knows about the learner,
 * how their topics are progressing, and what to open next.
 */
export function ProfilePanel({ onClose }: { onClose: () => void }) {
  const [profile, setProfile] = useState<LearnerProfile>(() => loadProfile());
  const [journal, setJournal] = useState<KnowledgeJournal | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [newSubject, setNewSubject] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setProfile(loadProfile());
    window.addEventListener(PROFILE_EVENT, refresh);
    return () => window.removeEventListener(PROFILE_EVENT, refresh);
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .get_knowledge_journal()
      .then((j) => {
        if (alive) setJournal(j);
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

  const changeCurriculum = (value: Curriculum) => {
    const grades = GRADE_OPTIONS[value];
    const current = loadProfile();
    const grade = grades.includes(current.grade) ? current.grade : (grades[0] ?? "");
    setProfile(updateProfile({ curriculum: value, grade, chosen: true }));
  };

  const changeGrade = (grade: string) => {
    setProfile(updateProfile({ grade, chosen: true }));
  };

  const saveGoal = (goal: string) => {
    const current = loadProfile();
    if (goal === current.goal) return;
    setProfile(updateProfile({ goal }));
  };

  const addSubject = () => {
    const value = newSubject.trim();
    if (!value) return;
    const current = loadProfile();
    if (current.subjects.includes(value)) {
      setNewSubject("");
      return;
    }
    setProfile(updateProfile({ subjects: [...current.subjects, value].slice(0, 14) }));
    setNewSubject("");
  };

  const removeSubject = (subject: string) => {
    const current = loadProfile();
    setProfile(updateProfile({ subjects: current.subjects.filter((s) => s !== subject) }));
  };

  const copyLink = useCallback((url: string) => {
    void navigator.clipboard?.writeText(url).then(
      () => setCopied(url),
      () => setCopied(null),
    );
  }, []);

  const found = journal?.totalFound ?? 0;
  const growth = districtProgress(found);
  const completeness = profileCompleteness(profile);
  const mastered = masteryBreakdown(journal);
  const focus = focusTopics(journal, 3);
  const resources = suggestedResources(profile);

  return (
    <PanelFrame
      title="Learner Profile"
      eyebrow="Local personalisation · stays on this computer"
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
          <span>{profileSummary(profile)}</span>
          <span>Esc closes the profile</span>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="paper-note p-3 text-[19px] leading-tight text-ink/85">
          <span className="font-pixel text-[9px] uppercase text-[#7a4a1c]">
            How the engine learns
          </span>
          <p className="mt-1">
            Every note you open is read on this device. File names and topics suggest your
            subjects, and the board and grade below are only ever a suggestion you can
            change. As your notes grow, your village grows with them.
          </p>
        </div>

        {/* Who are you studying as */}
        <section className="pixel-inset p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-pixel text-[10px] uppercase text-ink">About you</h3>
            <span className="font-pixel text-[8px] uppercase text-ink/60">
              Profile {completeness}% complete
            </span>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                Curriculum / board
              </span>
              <select
                className="pixel-input mt-1.5 w-full"
                aria-label="Curriculum or board"
                value={profile.curriculum}
                onChange={(e) => changeCurriculum(e.target.value as Curriculum)}
              >
                {CURRICULA.map((c) => (
                  <option key={c} value={c}>
                    {c === "Other" ? "Other / general" : c}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                Grade / year
              </span>
              <select
                className="pixel-input mt-1.5 w-full"
                aria-label="Grade or year"
                value={GRADE_OPTIONS[profile.curriculum].includes(profile.grade) ? profile.grade : ""}
                onChange={(e) => changeGrade(e.target.value)}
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

          <label className="mt-3 block">
            <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
              Study goal (optional)
            </span>
            <input
              className="pixel-input mt-1.5 w-full"
              aria-label="Study goal"
              placeholder="e.g. Prepare for December mock exams"
              maxLength={120}
              defaultValue={profile.goal}
              onBlur={(e) => saveGoal(e.target.value)}
            />
          </label>

          <div className="mt-3">
            <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
              Subjects
            </span>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {profile.subjects.length === 0 && (
                <span className="text-[18px] text-ink/60">
                  None yet — they appear automatically as you open notes, or add one.
                </span>
              )}
              {profile.subjects.map((subject) => (
                <button
                  key={subject}
                  type="button"
                  className="px-btn px-btn-xs"
                  title={`Remove ${subject}`}
                  onClick={() => removeSubject(subject)}
                >
                  {subject} ×
                </button>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                className="pixel-input max-w-[240px] flex-1"
                aria-label="Add a subject"
                placeholder="Add a subject"
                maxLength={40}
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addSubject();
                  }
                }}
              />
              <button type="button" className="px-btn px-btn-xs" onClick={addSubject}>
                Add
              </button>
            </div>
          </div>

          {profile.signals.length > 0 && (
            <div className="mt-3 border-t-2 border-ink/15 pt-2">
              <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/70">
                Noticed in your notes
              </div>
              <ul className="mt-1 space-y-0.5 text-[18px] leading-tight text-ink/75">
                {profile.signals.slice(0, 4).map((signal, i) => (
                  <li key={`${signal.at}-${i}`}>
                    • {signal.text} <span className="text-ink/55">({signal.source})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* World growth */}
        <section className="pixel-inset p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-pixel text-[10px] uppercase text-ink">World growth</h3>
            <span className="font-pixel text-[8px] uppercase text-ink/60">
              {growth.unlocked}/{growth.total} districts · {found} knowledge pieces
            </span>
          </div>
          <div
            className="mt-2 h-2 w-full border-2 border-ink/40 bg-ink/10"
            role="progressbar"
            aria-label="Districts unlocked"
            aria-valuemin={0}
            aria-valuemax={growth.total}
            aria-valuenow={growth.unlocked}
          >
            <div
              className="h-full bg-moss"
              style={{
                width: `${Math.round((growth.unlocked / Math.max(1, growth.total)) * 100)}%`,
              }}
            />
          </div>
          <p className="mt-1.5 text-[18px] leading-tight text-ink/75">{growth.hint}</p>
        </section>

        {/* Mastery */}
        <section className="pixel-inset p-3">
          <h3 className="font-pixel text-[10px] uppercase text-ink">Topic mastery</h3>
          {loading && <LoadingRow label="Reading your journal..." />}
          {!loading && error && (
            <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />
          )}
          {!loading && !error && mastered.length === 0 && (
            <p className="mt-2 text-[19px] leading-tight text-ink/75">
              No topics yet. Open your first note and your mastery map starts here.
            </p>
          )}
          {!loading && !error && mastered.length > 0 && (
            <div className="mt-2 space-y-1.5">
              {mastered.slice(0, 12).map((topic) => (
                <div key={topic.title} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[19px] leading-tight text-ink/85">
                    {topic.title}
                  </span>
                  <div
                    className="h-2 w-24 border-2 border-ink/40 bg-ink/10"
                    role="progressbar"
                    aria-label={`${topic.title} opened`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={topic.percent}
                  >
                    <div
                      className="h-full"
                      style={{
                        width: `${topic.percent}%`,
                        background: STATE_COLOR[topic.state],
                      }}
                    />
                  </div>
                  <span className="w-[92px] shrink-0 text-right font-pixel text-[8px] uppercase text-ink/70">
                    {MASTERY_LABEL[topic.state]}
                  </span>
                </div>
              ))}
            </div>
          )}
          {!loading && !error && focus.length > 0 && (
            <div className="mt-3 border-t-2 border-ink/15 pt-2">
              <div className="font-pixel text-[8px] uppercase tracking-wider text-[#7a4a1c]">
                Focus next
              </div>
              <ul className="mt-1 space-y-0.5 text-[18px] leading-tight text-ink/80">
                {focus.map((topic) => (
                  <li key={topic.title}>
                    • {topic.title} — {topic.remaining} note
                    {topic.remaining === 1 ? "" : "s"} left to open
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Suggested places to look */}
        <section className="pixel-inset p-3">
          <h3 className="font-pixel text-[10px] uppercase text-ink">
            Suggested for {profile.curriculum === "Other" ? "your studies" : profile.curriculum}
          </h3>
          <p className="mt-1 text-[18px] leading-tight text-ink/70">
            Official syllabi and revision pages. Copy a link, read it in your browser, then
            save the useful parts as a note here.
          </p>
          <div className="mt-2 space-y-2">
            {resources.map((link) => (
              <div
                key={link.url}
                className="flex flex-wrap items-center justify-between gap-2 border-[3px] border-ink/15 bg-ink/[0.03] px-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-pixel text-[9px] uppercase leading-relaxed text-ink">
                    {link.label}
                  </div>
                  <div className="text-[17px] leading-tight text-ink/70">{link.note}</div>
                  <div className="truncate text-[15px] leading-tight text-ink/70">{link.url}</div>
                </div>
                <button
                  type="button"
                  className="px-btn px-btn-xs shrink-0"
                  onClick={() => copyLink(link.url)}
                >
                  {copied === link.url ? "Copied" : "Copy link"}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </PanelFrame>
  );
}
