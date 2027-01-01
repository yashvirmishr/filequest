# FileQuest — Claims Ledger (seed)

One row per belief the product depends on. A claim without a source and a test
is a guess. Add rows as they are verified or falsified.

| # | Claim | Source (confidence) | Principle | Code touchpoint | Would be falsified if… |
|---|---|---|---|---|---|
| 1 | Retrieval practice beats rereading for durable memory | Roediger & Karpicke 2006; Dunlosky et al. 2013 (high) | Ask, then show. A "knowledge piece" needs a recall event | `knowledge.rs`; `studyPractice.ts`; `lesson.ts` | a recall-first flow shows no better retention at 1 week than open-only |
| 2 | Spacing beats massed practice | Cepeda et al. 2006 (high) | Review items on a schedule, not on demand | new `src/lib/review.ts`; `questmaster.ts` due check-ins | students ignore due reviews or they do not improve retention |
| 3 | Interleaving aids discrimination between similar items | Rohrer & Taylor; Bjork (moderate) | Mix topics in a session rather than one file at a time | `studyPractice.ts` session builder | mixed sessions produce worse accuracy with no later gain |
| 4 | Confidence/judgement of learning is poorly calibrated | Koriat & Bjork 1997 (high) | Ask for self-grade; never trust "feels familiar" | quiz `Got it / Missed it` | self-grade tracks accuracy (then it is unnecessary friction) |
| 5 | Feedback must be specific and timely | Hattie & Timperley 2007; Black & Wiliam 1998 (high) | Explain why an answer is wrong, immediately | quiz explanation string; tutor hints | explanation length/quality has no effect on retry success |
| 6 | Extrinsic rewards can crowd out intrinsic motivation | Deci, Koestner & Ryan 1999 (moderate; context-dependent) | Never pay for the behaviour you want to be intrinsic; reward competence | `shop.ts`, `questmaster.ts` credits | players with credits show *higher* voluntary study time than players without |
| 7 | Autonomy, competence, relatedness drive sustained motivation | Deci & Ryan (high, theory+correlational) | Suggestions, not commands; show growth; NPCs as companions | NPC dialogue; check-in tone | forced quests produce equal return rates to chosen ones |
| 8 | Implementation intentions increase goal follow-through | Gollwitzer 1999; Gollwitzer & Sheeran 2006 (d≈0.65) | Ask "when will you do this?" once when a quest is accepted | `QuestMasterDialogue.tsx` issued phase | adding the plan field does not change completion rate |
| 9 | Goal-gradient: effort accelerates near a goal; resets demotivate | Kivetz, Urminsky & Zheng 2006 (moderate) | Never silently reset progress | `quests.ts` midnight reset | players return equally after a silent reset |
| 10 | Mastery learning with tutoring produces large gains | Bloom 1984 (large but contested) | Mastery is evidence-based, not time-based | mastery ladder; district thresholds | mastery gates do not predict quiz/post-test performance |
| 11 | Cognitive load limits how much explanation helps novices | Sweller (high) | One instruction surface at a time; just-in-time tutorials | `trial.ts`; `ArchivistTutorial.tsx` | more first-run instructions improve day-2 retention |
| 12 | Learning styles have no evidence | Pashler et al. 2008 (high) | Never profile learners by modality | learner profile | — (do not build this) |
| 13 | Typewriter text without skip frustrates; with skip it paces voice | Undertale/visual-novel craft; usabilty heuristics (moderate) | Skip on input, default fast | `useTypewriter.ts` across dialogues | players skip nothing and report pacing annoyance |
| 14 | WCAG 2.2 AA contrast/size/keyboard rules are necessary for accessibility | W3C (normative) | Enforce in tokens and tests | `styles.css`; `PanelFrame.tsx` | any axe/contrast check fails |
| 15 | Retrieval-augmented answers must be grounded in cited excerpts | Lewis et al. 2020; Gao survey (high for quality) | No source, no claim; abstain when unsure | `ai/assistant.rs`; `ai/mod.rs` | citation precision < 0.9 on the fixture corpus |
| 16 | Prompt injection from file content is a real attack surface | OWASP LLM Top 10 (high) | Treat note text as untrusted; delimit and escape | `ai/assistant.rs` `<excerpt>`; `ask_assistant` | an injection test can change the model's instructions |
| 17 | Deleting "AI data" must mean all derived data, or the label is misleading | GDPR/DPDP data-minimisation (normative) | One honest "Your data" screen: export, delete, what leaves | `ai/mod.rs::delete_ai_data`; `PauseMenu.tsx` | a user deletes AI data and still finds derived text in the DB |
| 18 | Students' files are private and must stay local by default | COPPA/GDPR/DPDP; product promise | No network without explicit opt-in; disclose names/paths | provider config; consent copy | any request is observed when AI is disabled |
| 19 | A legible map needs landmarks, districts and consistent mapping | Lynch 1960 (high, design theory) | Folder ↔ building identity must be stable and visible | `world.rs`; `MapOverlay.tsx` | users cannot find their folder within 60 s |
| 20 | Cozy games work through ownership, safety, low sting, routine | Genre analysis (moderate, observational) | No loss, no urgency, no fail states | world, NPCs, rewards | playtests report pressure or hurry |

## How to use a row

When a change rests on a row: cite the row number in the code comment (e.g.
`L1`), and add the falsification test to `tests/` or the playtest script.
If a row's confidence is "contested" (6, 10), prefer the safer design and say
so in the comment.
