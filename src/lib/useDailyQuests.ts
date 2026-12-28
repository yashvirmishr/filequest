import { useEffect, useState } from "react";
import {
  countCompletedQuests,
  listDailyQuests,
  loadQuestState,
  QUESTS_EVENT,
  type DailyQuest,
  type DailyQuestState,
} from "./quests";

/** Live daily-goal state for React panels. */
export function useDailyQuests(): {
  state: DailyQuestState;
  quests: DailyQuest[];
  completed: number;
} {
  const [state, setState] = useState<DailyQuestState>(() => loadQuestState());

  useEffect(() => {
    const refresh = () => setState(loadQuestState());
    refresh();
    window.addEventListener(QUESTS_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(QUESTS_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  return {
    state,
    quests: listDailyQuests(state),
    completed: countCompletedQuests(state),
  };
}
