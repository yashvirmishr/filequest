import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { QUESTS_EVENT } from "../lib/quests";
import {
  MAX_ACTIVE_QUESTS,
  applyCheckIn,
  isCheckInDue,
  isClaimedToday,
  isQuestDone,
  loadQuestmasterState,
  markClaimed,
  parsePlayerQuest,
  preMadeQuests,
  questProgress,
  saveQuestmasterState,
  selectCheckIn,
  startQuest,
  touchLastTalk,
  type CheckInContext,
  type CheckInSuggestion,
  type QuestmasterQuest,
  type QuestmasterState,
} from "../lib/questmaster";
import { loadQuestState } from "../lib/quests";
import { countDue } from "../lib/review";

/**
 * Undertale-style Questmaster conversation.
 *
 * A black dialogue box with a thick white frame, a pixel avatar on the left,
 * dialogue text, and numbered choices. The Questmaster offers two pre-made
 * quests plus "I want to do something else", which opens a typed text box.
 */
export function QuestMasterDialogue({
  onClose,
  onOpenAssistant,
  onOpenReview,
}: {
  onClose: () => void;
  onOpenAssistant: () => void;
  /** Open the Review cards panel from a due-review check-in. */
  onOpenReview?: () => void;
}) {
  const [qm, setQm] = useState<QuestmasterState>(() => loadQuestmasterState());
  const [daily, setDaily] = useState(() => loadQuestState());
  const [phase, setPhase] = useState<"talk" | "typing" | "issued">("talk");
  const [typed, setTyped] = useState("");
  const [followUps, setFollowUps] = useState(0);
  const [followUpPrompt, setFollowUpPrompt] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [lastIssued, setLastIssued] = useState<QuestmasterQuest | null>(null);
  const [checkIn, setCheckIn] = useState<CheckInSuggestion | null>(null);

  const refresh = useCallback(() => {
    setDaily(loadQuestState());
    setQm(loadQuestmasterState());
  }, []);

  useEffect(() => {
    window.addEventListener(QUESTS_EVENT, refresh);
    return () => window.removeEventListener(QUESTS_EVENT, refresh);
  }, [refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const preMade = useMemo(() => preMadeQuests(daily), [daily.day, daily.reviewedFiles.length, daily.studyDone.length, daily.searches]);

  const commit = (next: QuestmasterState) => {
    setQm(next);
    saveQuestmasterState(next);
  };

  const accept = (quest: QuestmasterQuest) => {
    const exists = qm.active.some((q) => q.id === quest.id);
    if (!exists) {
      if (qm.active.length >= MAX_ACTIVE_QUESTS) {
        setMessage("I can only watch three quests at once - finish one, then we'll take another.");
        return;
      }
      // Baseline = today's counter now, so only actions after this count.
      commit({ ...qm, active: [...qm.active, startQuest(quest, daily)] });
    }
    setLastIssued(quest);
    setPhase("issued");
    setMessage(`Quest taken: ${quest.title}`);
  };

  const submitTyped = () => {
    const result = parsePlayerQuest(typed, followUps);
    if (result.followUp && followUps < 2) {
      setFollowUpPrompt(result.followUp);
      setFollowUps((n) => n + 1);
      setTyped("");
      return;
    }
    const quest: QuestmasterQuest = {
      id: `qm-player-${Date.now()}`,
      title: result.title || typed.trim().slice(0, 60),
      description: result.description,
      kind: result.kind,
      target: result.target,
      reward: result.reward,
      createdAt: Date.now(),
      issuedBy: "player",
    };
    accept(quest);
    setFollowUpPrompt(null);
    setFollowUps(0);
    setTyped("");
  };

  const announce = (quest: QuestmasterQuest) => {
    const done = isQuestDone(quest, daily);
    if (!done) return;
    if (isClaimedToday(qm, quest.id)) {
      // A quest pays at most once per day, even if the same object is re-announced.
      setMessage("That one is already sealed today. Tomorrow's pages are fresh.");
      return;
    }
    const next: QuestmasterState = markClaimed(
      {
        ...qm,
        credits: qm.credits + quest.reward,
        active: qm.active.filter((q) => q.id !== quest.id),
        completed: [...qm.completed, { ...quest, completedAt: Date.now() }],
      },
      quest.id,
    );
    commit(next);
    setMessage(`Quest complete! +${quest.reward} credits earned.`);
  };

  // On opening: gather optional context (study list, knowledge journal) and
  // deliver a contextual check-in if one is due. Never requires AI.
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const [studyResult, journalResult] = await Promise.allSettled([
        api.list_study_items(),
        api.get_knowledge_journal(),
      ]);
      if (cancelled) return;

      const latestPiece = journalResult.status === "fulfilled"
        ? journalResult.value.topics
            .flatMap((topic) => topic.pieces)
            .reduce<(typeof journalResult.value.topics)[number]["pieces"][number] | null>(
              (latest, piece) => (!latest || piece.foundAt > latest.foundAt ? piece : latest),
              null,
            )
        : null;

      const context: CheckInContext = {
        daily: loadQuestState(),
        dueReviews: countDue(),
        studyItems:
          studyResult.status === "fulfilled"
            ? studyResult.value.map((item) => ({
                title: item.entry?.name ?? "",
                status: item.status,
                note: item.note,
              }))
            : undefined,
        knowledge:
          journalResult.status === "fulfilled"
            ? {
                totalFound: journalResult.value.totalFound,
                latestTopic: latestPiece?.topic ?? null,
              }
            : undefined,
      };

      const current = loadQuestmasterState();
      if (isCheckInDue(current, context)) {
        const suggestion = selectCheckIn(current, context);
        const next = applyCheckIn(current, suggestion, context);
        setQm(next);
        saveQuestmasterState(next);
        setCheckIn(suggestion);
      } else {
        const next = touchLastTalk(current);
        setQm(next);
        saveQuestmasterState(next);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-[#0a0610]/70 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Questmaster"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="qm-box w-[min(880px,100%)]">
        <div className="flex items-start gap-4">
          <div className="qm-avatar" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <div className="font-pixel text-[9px] uppercase tracking-[0.2em] text-[#ffe066]">
                Questmaster Wren
              </div>
              <div className="font-pixel text-[8px] uppercase text-[#ffe066]">
                ✦ {qm.credits} credits
              </div>
            </div>

            {phase === "talk" && !followUpPrompt && (
              <>
                {checkIn ? (
                  <>
                    <p className="qm-text mt-2">* {checkIn.text}</p>
                    <div className="qm-choices mt-3">
                      {checkIn.kind === "review" && onOpenReview && (
                        <button
                          type="button"
                          className="qm-choice"
                          onClick={() => {
                            setCheckIn(null);
                            onOpenReview();
                          }}
                        >
                          <span className="qm-heart">♥</span>
                          <span className="font-pixel text-[9px] uppercase">
                            Clear my due cards
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="qm-choice"
                        onClick={() => {
                          setCheckIn(null);
                          setMessage(null);
                        }}
                      >
                        <span className="qm-heart">♥</span>
                        <span className="font-pixel text-[9px] uppercase">
                          Give me a new quest
                        </span>
                      </button>
                      <button
                        type="button"
                        className="qm-choice"
                        onClick={() => {
                          setCheckIn(null);
                          setPhase("typing");
                          setMessage(null);
                        }}
                      >
                        <span className="qm-heart">*</span>
                        <span className="font-pixel text-[9px] uppercase">
                          I want to do something else
                        </span>
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="qm-text mt-2">
                      * Ah, traveller. Your notes are waiting, and today's pages are blank. What
                      shall we do?
                    </p>
                    <div className="qm-choices mt-3">
                      {preMade.map((quest, i) => {
                        const taken = qm.active.some((q) => q.id === quest.id);
                        return (
                          <button
                            key={quest.id}
                            type="button"
                            className="qm-choice"
                            disabled={taken}
                            onClick={() => accept(quest)}
                          >
                            <span className="qm-heart">♥</span>
                            <span>
                              <span className="font-pixel text-[9px] uppercase">
                                {i + 1}. {quest.title}
                              </span>
                              <span className="block text-[18px] leading-tight text-[#d8d0e0]">
                                {quest.description} · reward {quest.reward} ✦
                              </span>
                            </span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        className="qm-choice"
                        onClick={() => {
                          setPhase("typing");
                          setMessage(null);
                        }}
                      >
                        <span className="qm-heart">*</span>
                        <span className="font-pixel text-[9px] uppercase">
                          3. I want to do something else
                        </span>
                      </button>
                    </div>
                  </>
                )}
              </>
            )}

            {phase === "typing" && (
              <div className="mt-2">
                {followUpPrompt && (
                  <p className="qm-text mb-2 text-[#ffe066]">* {followUpPrompt}</p>
                )}
                <p className="qm-text">
                  {followUpPrompt
                    ? "* Go on, tell me a little more."
                    : "* Then tell me, in your own words, what you want to study."}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <span className="font-pixel text-[10px] text-[#ffe066]">*</span>
                  <input
                    autoFocus
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && typed.trim()) submitTyped();
                    }}
                    className="qm-input"
                    placeholder="e.g. revise my chemistry notes, 3 files"
                    aria-label="Tell the Questmaster what to study"
                  />
                  <button
                    type="button"
                    className="qm-btn"
                    disabled={!typed.trim()}
                    onClick={submitTyped}
                  >
                    Say it
                  </button>
                  <button
                    type="button"
                    className="qm-btn"
                    onClick={() => {
                      setPhase("talk");
                      setFollowUpPrompt(null);
                      setFollowUps(0);
                      setTyped("");
                    }}
                  >
                    Back
                  </button>
                </div>
              </div>
            )}

            {phase === "issued" && lastIssued && (
              <div className="mt-2">
                <p className="qm-text">
                  * Then it is settled: <span className="text-[#ffe066]">{lastIssued.title}</span>.
                  {lastIssued.description ? ` ${lastIssued.description}` : ""}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="qm-btn"
                    onClick={() => {
                      setPhase("talk");
                      setMessage(null);
                    }}
                  >
                    What else?
                  </button>
                  <button
                    type="button"
                    className="qm-btn"
                    onClick={() => {
                      setPhase("typing");
                      setTyped("");
                      setFollowUpPrompt(null);
                      setFollowUps(0);
                    }}
                  >
                    I want to do something else
                  </button>
                </div>
              </div>
            )}

            {message && (
              <div className="mt-2 font-pixel text-[9px] uppercase text-[#9ee37d]">
                * {message}
              </div>
            )}
          </div>
        </div>

        {qm.active.length > 0 && (
          <div className="qm-active mt-4">
            <div className="font-pixel text-[8px] uppercase tracking-wider text-[#ffe066]">
              Your quests
            </div>
            <div className="mt-1.5 space-y-1.5">
              {qm.active.map((quest) => {
                const prog = Math.min(questProgress(quest, daily), quest.target);
                const done = prog >= quest.target;
                return (
                  <div
                    key={quest.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-2 border-[#ffffff40] px-2.5 py-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-pixel text-[9px] uppercase text-[#ffffff]">
                        {quest.title}
                      </div>
                      <div className="text-[17px] leading-tight text-[#cfc8d6]">
                        {prog}/{quest.target} · {quest.description}
                      </div>
                    </div>
                    {done ? (
                      <button
                        type="button"
                        className="qm-btn"
                        onClick={() => announce(quest)}
                      >
                        Announce completion (+{quest.reward} ✦)
                      </button>
                    ) : (
                      <span className="font-pixel text-[8px] uppercase text-[#9a8fa4]">
                        In progress
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            className="qm-btn"
            onClick={onOpenAssistant}
            title="Ask the Archivist a question about your notes"
          >
            Ask the Archivist
          </button>
          <button type="button" className="qm-btn qm-btn-primary" onClick={onClose}>
            Leave
          </button>
        </div>
      </div>
    </div>
  );
}
