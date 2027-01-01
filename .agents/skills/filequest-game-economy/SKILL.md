---
name: filequest-game-economy
description: Change FileQuest's quests, credits, shop, districts, village level, daily goals or any reward number safely. Use when editing questmaster/quests/shop/districts logic, adding a reward, or debugging exploit or grind complaints.
---

# Game economy & progression rules

Evidence: `docs/research/D08-game-design.md`, `D02-motivation-habit.md`,
`D09-world-design.md`. Claims: rows 6–9 in `CLAIMS_LEDGER.md`.

## Hard invariants

1. **Progress is relative to accept time.** Capture a `baseline` (the counter
   value) when a quest is accepted; progress = `counter − baseline`. Absolute
   progress makes every same-kind quest complete from one action.
2. **A quest pays once per day.** Store `claimed: Record<questId, dayKey>` and
   check it in `announce()`.
3. **Cap active quests** (3). No unbounded list.
4. **Credits follow learning, not clicks.** A reward for "opened 3 files" is a
   click farm; pay for recall/successful practice instead.
5. **No reward vacuum.** Sources and sinks must balance for a student with 200
   notes, not just a demo. Today: districts top out at 10 pieces, village level
   at 25, the whole shop is ~165✦ (≈6 days) and is one-off.
6. **No loss.** No streak penalties, no expiry of unclaimed rewards, no FOMO.
7. **Quests must be concrete and verifiable**, with a short title and a target
   the student can actually reach this session.

## Known defects to fix before adding anything

| Defect | File | Symptom |
|---|---|---|
| Absolute progress | `src/lib/questmaster.ts::questProgress` | all quests complete together |
| Repeated payout | `QuestMasterDialogue.tsx::announce` | unbounded credits (~20✦/3 clicks) |
| Silent midnight reset | `src/lib/quests.ts::normalizeQuestState` | 4/5 becomes 0/5 with no message |
| Thresholds count opens | `districts.ts::DISTRICTS`, `world.rs::DISTRICTS` | 10 empty files unlock 4 districts |
| One-off shop | `src/lib/shop.ts::SHOP_ITEMS` | economy goes silent after ~6 days |

## Tuning rules of thumb

- Reward should be legible: the student can predict what a quest is worth.
- Time-to-first-reward < 5 minutes; time-to-first-upgrade < 1 session.
- Prefer **prestige/visual growth** (village changes) over currency accumulation.
- If a change could be farmed by clicking the same thing twice, it's wrong.
- Rewards should never make the student feel "I'm working for the app".

## Files to move together

- `src/lib/districts.ts` mirrors `src-tauri/src/world.rs::DISTRICTS`; the Rust
  tests hard-code `district_signature(1) == "1000"` and `(10) == "1111"`.
  Change both or the HUD and the world disagree.
- Credits are stored in `QuestmasterState` via `questmaster.ts`; the shop reads
  `loadQuestmasterState()`.
- If you change a counter, also check the daily reset boundary (local midnight)
  and any quests in flight.

## Checks to add with an economy change

- Assert progress never completes a quest accepted after the action.
- Assert `announce()` twice on the same quest pays once.
- Simulate a day: N actions → maximum affordable credits (no infinite loops).
- Assert district counts follow the chosen evidence (recall, not open).
- Add an explicit test for the midnight boundary (state at 23:59 → 00:01).
