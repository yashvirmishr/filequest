# FileQuest — Research Map

> The knowledge landscape for building FileQuest well: what we must understand
> deeply, why each domain matters here, and how research becomes product decisions.
> Living document — extend as questions get answered.

---

## 0. How to use this map

Research is not reading lists — it is **turning evidence into decisions**:

```
Claim (with evidence tier)  →  Design principle  →  Product decision  →  Metric  →  Experiment / check
```

- **Evidence tiers:** RCT/meta-analysis › quasi-experiment › correlational › theory › expert consensus › anecdote.
- Every non-obvious product rule should trace to a row in a **claims ledger**
  (claim, source, confidence, where it is applied in code, how we would falsify it).
- Beware the popular-psychology graveyard: learning styles (no evidence),
  growth-mindset effect sizes (small, contested), "21-day habits" (myth),
  pure gamification (mixed, can undermine intrinsic motivation).
- Research questions are tagged: **[H]** hackathon-critical, **[N]** next,
  **[L]** long-horizon.

### The product's theory of change (the 5 assumptions that need proof)

1. **Visibility** — seeing your own files as a place (not a search list) makes a
   student engage with their notes more than they did before.
2. **Ownership & agency** — a village that grows from *their* knowledge, with
   their own folders as the map, creates relatedness and ownership that generic
   study apps lack.
3. **Structure over willpower** — quests, NPCs and a study desk convert a vague
   "I should revise" into one concrete, doable next action.
4. **Durable learning** — reading a note is not learning; retrieval, spacing,
   interleaving and feedback are what move knowledge into memory.
5. **Intrinsic motivation survives the game** — credits/shop must not crowd out
   curiosity; the game must reward understanding, not just clicking.

If any assumption fails, the product is a pretty file browser. Each domain
below exists to test, protect or strengthen one of these five.

---

## Layer 1 — The Learner (who is learning and how the mind works)

### D1. Learning science & cognitive psychology  [foundation for assumptions 4]
**Why here:** the product claims to be a *study companion*. Every mechanic
(open a note → "knowledge piece", quizzes, study list, quests) is an implicit
claim about learning. The knowledge-piece model is currently "opened the file".

**Deep questions**
- What counts as evidence that a student *knows* a note? (recall? explanation? transfer?)
- Which evidence-backed techniques should each surface implement?
- How do we avoid the illusion of fluency (rereading feels productive, isn't)?

**Core canon:** Dunlosky et al. 2013 (ten techniques; practice testing &
distributed practice high-utility; rereading/highlighting low); Roediger &
Karpicke (testing effect); Bjork (desirable difficulties, storage vs retrieval
strength, judgments of learning); Sweller (cognitive load theory;
worked examples; expertise reversal); Mayer (multimedia learning principles);
Paas & van Merriënboer (four-component instructional design); Chi (self-explanation,
ICAP framework: Interactive > Constructive > Active > Passive); Freeman et al.
(active learning meta-analysis); Hattie & Timperley (feedback); Black & Wiliam
(formative assessment); Vygotsky (ZPD); Collins & Brown (cognitive apprenticeship);
Wiggins & McTighe (understanding by design, backward design); Bloom/Krathwohl
(critiqued taxonomy); Pashler (learning-styles myth); Kirschner, Sweller & Clark
(minimally guided instruction critique).

**What it changes here:** redefine "knowledge piece" as a *mastery event* with
evidence (e.g. recall attempt, quiz, note in own words), design spacing and
interleaving into the study desk/NPC check-ins, add retrieval-first entry to
notes, make reading "active" (questions, cloze, predict-then-check).

**Code touchpoints:** `src-tauri/src/knowledge.rs`, `src/lib/studyPractice.ts`,
`KnowledgeJournalPanel.tsx`, `FileReader.tsx`, `virtual.ts` (collections).

### D2. Motivation & behavioural science  [protects assumption 5]
**Why here:** a study app lives or dies on whether a student comes back without
being nagged, and whether the reward system helps or hurts.

**Deep questions**
- Which needs does the village satisfy (autonomy, competence, relatedness)?
- Where is the line between a reward that scaffolds and a token economy that
  replaces interest (overjustification effect)?
- What motivates a student who is already anxious, behind, or bored?

**Core canon:** Deci & Ryan (self-determination theory; overjustification/
Deci, Koestner & Ryan 1999); Csikszentmihalyi (flow); Bandura (self-efficacy);
Locke & Latham (goal setting); Gollwitzer (implementation intentions);
Steel & König (temporal motivation theory, procrastination); Pekrun (control-value
theory of achievement emotions); Walton & Cohen (belonging); Dweck (mindset —
use with caution); Sailer & Homner (gamification meta-analysis); Hamari et al.
(gamification literature); Brignull (dark patterns); Kohn (punished by rewards);
Brophy (motivating students); Ryan & Deci (intrinsic motivation inventory).
Game-specific: Rigby & Ryan (PENS), Przybylski et al. (self-determination in games).

**What it changes here:** audit the credits/shop/streak-like mechanics against
overjustification; make progress feedback about *competence* (what you now
understand), not just counters; design NPC check-ins as autonomy-supportive
suggestions (not obligations); decide whether/how to use reminders.

**Code touchpoints:** `src/lib/shop.ts`, `src/lib/questmaster.ts`,
`src/lib/quests.ts`, `src/lib/npcTasks.ts`, `src/lib/districts.ts`.

### D3. Habit, self-regulation & wellbeing  [supports assumption 3]
**Why here:** the return loop is a behaviour-change problem, and the audience is
school students who already feel pressure.

**Deep questions**
- What is the smallest repeatable session that still learns something?
- How do we design a return trigger that respects the student (and avoids FOMO)?
- How should the app behave when a student is falling behind — nudge, stay
  silent, or support without guilt?

**Core canon:** Zimmerman & Pintrich (self-regulated learning: forethought,
performance, reflection); Gollwitzer (implementation intentions); Lally et al.
(habit formation, ~66 days median, wide variance); Wood & Neal (habit loops);
Duhigg (popular, weaker); Zeigarnik effect (and its shaky replication);
goal-gradient hypothesis; Koriat & Bjork (metacognitive illusions & calibration);
Dweck & Leggett; Duckworth (grit — contested); self-compassion research
(Neff); academic anxiety & test-anxiety interventions; sleep & learning
(consolidation); ADHD/executive-function research.

**What it changes here:** check-in cadence, session design (2–7 minute loops),
"one next action" from the Study Desk, graceful handling of missed days
(no loss-based guilt), trial/onboarding that builds one habit at a time.

**Code touchpoints:** `src/lib/trial.ts`, `useDailyQuests.ts`, `npcTasks.ts`,
`clerk.ts`, `janitor.ts`, `StudyDesk` in `WorldScreen.tsx`.

### D4. Developmental, diversity & safeguarding  [who we are responsible to]
**Why here:** the users are school students (often minors) on their own devices,
across curricula/countries, with different abilities, languages and neurotypes.

**Deep questions**
- Age bands we support and what reading level / tone is right for each?
- How do we support ADHD, dyslexia, autism, low vision, motor impairments?
- What are the safeguarding boundaries: no personal data leaving the device,
  no social comparison, no manipulative streaks, transparent AI?
- Localisation: Hindi/Devanagari, right-to-left, curriculum terminology.

**Core canon:** Universal Design for Learning (CAST); WCAG 2.2 AA; dyslexia-friendly
typography research; cognitive accessibility; Readability formulas;
Developmental psychology of adolescence (Erikson, Steinberg — reward sensitivity);
UN CRC digital rights; COPPA / GDPR / FERPA / India DPDP Act 2023;
neurodiversity-affirming practice; culturally responsive pedagogy (Gay).

**What it changes here:** reading-mode defaults, font/contrast choices,
consent and "what leaves the device" screens, learner profile tone (suggestion,
not verdict), no leaderboards, export/delete everything in one place.

---

## Layer 2 — The Knowledge (what the app knows about the subject)

### D5. Subject-matter & curriculum expertise  [grounds the map & profile]
**Why here:** FileQuest infers curriculum, grade and subject from filenames and
text (`learnerProfile.ts`) and must speak the student's dialect of school.

**Deep questions**
- For every supported curriculum/board: subjects, grade bands, topic
  taxonomies, paper structures, command words, assessment objectives?
- What is the prerequisite graph for common topics (e.g. algebra → calculus;
  moles → stoichiometry)?
- What do *good* notes for each subject look like (formula sheets, diagrams,
  case studies, mark schemes, past papers)?

**Core canon:** IB MYP/DP guides; Cambridge IGCSE/A-Level syllabi (0610, 0620,
0580, 0625, 0478, 9702, 9701, 9700, 9709); CBSE/NCERT & ICSE/ISC syllabi;
AQA/Edexcel/OCR specs; AP course descriptions; Shulman (pedagogical content
knowledge); Ball, Thames & Phelps (content knowledge for teaching);
variation theory (Gu, Marton); concrete–pictorial–abstract (Singapore math);
inquiry-based science education; knowledge organisers (Wiliam, "Principled
curriculum design"); threshold concepts (Meyer & Land); misconception research
(American Association for the Advancement of Science Project 2061).

**What it changes here:** curriculum detection rules, subject patterns, topic
trees for collections/quests, quest templates per subject, grade-appropriate
language and exemplars, the knowledge journal's vocabulary.

**Code touchpoints:** `src/lib/learnerProfile.ts`, `ProfilePanel.tsx`,
`src/lib/virtual.ts`, `src-tauri/src/knowledge.rs`.

### D6. Assessment, psychometrics & student modelling  [makes "knowledge" measurable]
**Why here:** the app claims to grow a village with knowledge. Without a defensible
measure, "knowledge pieces" are just clicks. Quests and practice already exist
(`studyPractice.ts`, `quests.ts`), but scoring and mastery are not modelled.

**Deep questions**
- What is the minimum evidence for "studied" vs "can recall" vs "can use"?
- How should practice items be generated (cloze from extracted text? prompts?)
  and validated for quality and ambiguity?
- How do we adapt (next item, spacing interval, difficulty) without over-testing?
- How do we report mastery honestly, avoiding false precision?

**Core canon:** Bloom (mastery learning, 2-sigma tutoring); Corbett & Anderson
(Bayesian knowledge tracing); Piech et al. / Deep Knowledge Tracing; VanLehn
(why tutoring works, interaction granularity); Koedinger et al. (assistance
dilemma, cognitive tutors); Ebbinghaus (forgetting curve); Cepeda et al.
(spacing meta-analysis); SM-2 / FSRS / Leitner schedulers; Rohrer & Taylor
(interleaving in maths); Hattie & Timperley (feedback); Wiliam (embedded
formative assessment); item response theory basics; distractor design;
calibration / confidence judgements; IRT vs simple mastery rules for small data.

**What it changes here:** quest completion rules, practice item generation and
filtering, spaced review cues from the Clerk, mastery labels in the journal,
credits weighted to *learning events* not clicks.

### D7. Knowledge organisation, personal information management & IR  [the library's brain]
**Why here:** FileQuest is also a file explorer and search tool over messy real
folders. Its quality depends on finding, clustering and deduplicating knowledge.

**Deep questions**
- How do students actually organise files (filers vs pilers — Malone 1983)?
- What is the right taxonomy/graph for one student's folder: folder tree,
  subject/topic, document type, exam board, date?
- How reliable are deterministic insights (topics, related docs, duplicates)
  and hybrid search (FTS5 + embeddings + RRF)? How do we evaluate them?
- How do we present browsing vs search vs spatial memory best?

**Core canon:** Malone (how people organise desks/folders); Jones (Keeping Found
Things Found); Lansdale (file naming); Abrami & Dalkir (taxonomies);
Manning, Raghavan & Schütze (IR) and Tunkelang/Solr (BM25, FTS5); Cormack et al.
(reciprocal rank fusion); Liang (semantic search); mimhash/simhash (dedupe);
Tang et al. (personal information retrieval); Bertin (visual vocabulary, for
map/legend design); Novak (concept mapping); Kiewra (note-taking);
Zettelkasten / evergreen notes community practice (weak evidence, useful
vocabulary).

**What it changes here:** collection clustering, duplicate finder, related
documents, document-type detection, topic taxonomy, search ranking and
"search → jump to object" mapping, knowledge journal structure.

**Code touchpoints:** `src-tauri/src/{extract,content,chunk,scanner,knowledge}.rs`,
`src/lib/virtual.ts`, `SearchPalette.tsx`, `NoticeboardPanel.tsx`.

---

## Layer 3 — The Game (must delight, must not mislead)

### D8. Game design: loops, systems, economy, progression  [attachment point for learning]
**Why here:** a village that grows is the emotional engine. Rewards, gating and
economies are where game design and motivation collide — the highest-risk
design surface in the product.

**Deep questions**
- Is the core loop "find → read → understand → village grows → one next action"?
  Where is the fun (novelty, ownership, competence, surprise)?
- Are credits a currency of learning or of clicking? Can players farm them?
  How should sources/sinks balance, and can we avoid "grind beats learning"?
- What is the progression curve for districts (thresholds 1/3/6/10), shop items,
  outfits? Does gating motivate or restrict?
- What should a *quest* look like so it is concrete, short, testable, and honest?

**Core canon:** Hunicke, LeBlanc & Zubek (MDA); Salen & Zimmerman (Rules of Play);
Schell (The Art of Game Design, lenses); Fullerton (Game Design Workshop);
Rouse (game design); Csikszentmihalyi (flow); Rigby & Ryan (PENS);
Hodent (The Gamer's Brain); Adams & Dormans (Game Mechanics: economy, loops);
Hamari, Koivisto & Sarsa (does gamification work?); Sailer & Homner;
Shneiderman (macrotheory for games — visionary but cautionary);
Deci et al. (rewards and intrinsic motivation); Hopkins (reward schedules);
Burgun (Game Design Theory); Juul (casual games); cozy-game analyses
(Animal Crossing, Stardew Valley, Cozy Grove, A Short Hike, Unpacking,
Spiritfarer), Bartle types (with caution).

**What it changes here:** quest schemas, credit formulas, shop catalog and
pricing, district thresholds, exemption from exploit loops, "life in the world"
ambient details, questmaster curation of one meaningful next action.

**Code touchpoints:** `src/lib/{shop,districts,questmaster,quests,clerk,janitor}.ts`,
`src-tauri/src/world.rs`.

### D9. World, level & interior design  [makes the map legible]
**Why here:** the user navigates their school life spatially. Layout is the
difference between "cozy" and "confusing".

**Deep questions**
- How do we build a legible map: landmarks, districts, paths, consistent
  building ↔ folder mapping, signs, portals?
- What makes an interior room feel like "Stardew cozy" while staying readable
  (density vs clutter, thematic per subject, seating, lighting, focal point)?
- Reachability & pacing: every book reachable (BFS), no dead zones, good
  circulation; how big before walking feels tedious?

**Core canon:** Kevin Lynch (The Image of the City: paths, edges, districts,
nodes, landmarks); Jenkins (narrative architecture); Partanen (spatial
navigation); Kelly (The Art of Level Design); Totten (Level Design);
architectural affordances (Gibson; Norman); lighting/colour psychology;
Stardew Valley / Undertale / EarthBound / Pokémon top-down map analysis;
procedural generation & determinism research (PCG book, Shaker et al.);
playtesting methodology in level design.

**What it changes here:** worldgen rules, building placement, district layout,
interior templates, room labels and signs, camera/zoom, transition pacing,
readability at small sprint scale.

**Code touchpoints:** `src-tauri/src/world.rs`, `src/game/scenes/WorldScene.ts`,
`src/game/tiles.ts`, `src/lib/villageDecor.ts`, `districts.ts`.

### D10. Narrative, character & dialogue design  [the app's voice]
**Why here:** the Archivist, Questmaster, Janitor and Clerk carry the learning
relationship, partly in a language students respond to (Undertale-style).

**Deep questions**
- Who are the four NPCs, what is their voice, and how do they differ in
  function (mentor, guide, tidy, organise)?
- How do we write dialogue that is warm, brief, never patronising, and
  optionally funny, at a reading level for the student?
- How do quests get reframed as narrative (the student's task becomes the
  village's story) without becoming a lecture?
- How does AI-generated quest text stay safe, in-voice, and non-hallucinatory?

**Core canon:** Salen & Zimmerman (games as narrative); Jenkins (Game Design as
Narrative Architecture); Crawford (Chris Crawford on Interactive Storytelling);
Murray (Hamlet on the Holodeck); Undertale dialogue conventions (typewriter,
skippable, unpunctuated emotional cues); Persona / Animal Crossing villagers
as archetype case studies; dialogue trees vs barks; character writing craft
(McKee on dialogue, Truby); tone & inclusive language guides; Norman (Emotional
Design); thresholds for age-appropriate content (COPPA/publisher guidance).

**What it changes here:** dialogue scripts and tone guides, NPC roles/tasks
(trial, check-ins, janitor/clerk jobs), typewriter timing, quest framing, the
Archivist tutorial's voice.

**Code touchpoints:** `src/components/{ArchivistTutorial,QuestMasterDialogue,JanitorDialogue,ClerkDialogue}.tsx`,
`src/lib/{questmaster,janitor,clerk,villageCharacters}.ts`, `useTypewriter.ts`.

### D11. UX/UI, reading experience & accessibility  [ordinary usability decides whether any of it lands]
**Why here:** the app must feel simple enough that a student opens it at 10pm
and reads a note without friction.

**Deep questions**
- What is the minimal HUD (location, quest chip, [E] prompt)? Is the pause
  menu the right home for everything else?
- How do we make a *clean reader* for PDF, DOCX, Markdown, code, images that
  beats or complements the user's own apps?
- How do we explain privacy/AI consent so students actually understand it?
- Keyboard-only, screen reader, reduced motion, colour-blindness, small
  screens: where are the gaps?

**Core canon:** Nielsen (usability heuristics); Norman (The Design of Everyday
Things); Krug (Don't Make Me Think); Wroblewski (mobile-first);
Saffer (microinteractions); Cooper (About Face, goal-directed design);
WCAG 2.2; Apple/Windows/Google accessibility guides; Shneiderman (visual
information seeking mantra); Tufte (data-ink, for journals); research on
reading on screens (Delgado et al. 2018 screen vs paper);
dyslexia typography (British Dyslexia Association); plain-language guides.

**What it changes here:** HUD, pause menu, reader typography (font size,
measure, dark/theme), focus management in Phaser↔React overlay, onboarding
instructions, error and empty states, toasts, motion preferences.

**Code touchpoints:** `src/components/{WorldScreen,PauseMenu,FileReader,SearchPalette,ProfilePanel}.tsx`,
`src/styles.css`, `src/game/PhaserGame.tsx`, `src/lib/sound.ts`.

### D12. Art direction, game feel & audio  [keeps the promise of "cozy"]
**Why here:** the visual identity is a hackathon first impression and the
emotional wrapper around learning.

**Deep questions**
- What is the visual system (palette, pixel grid, font, lighting, biome
  moods) and does every new sprite obey it?
- What feedback communicates progress and reward (juice)? Which cues signal
  "you know this now" without confetti noise?
- How do we source and credit CC0 art and keep the pipeline reproducible?
- Does sound support or distract (pause menu toggle already exists)?

**Core canon:** Swink (Game Feel); Jonasson & Purho (juice); Vlambeer's
"art of screenshake"; Fedkiw / game feel literature; palette & pixel-art
craft (Lospec, pixel art fundamentals); Kenney CC0 packs; audio design
(Sonnenschein, Game Audio); Sonnenschein on sound in games;
it's not a game, but audiovisual aesthetics of cozy games (Animal Crossing,
Stardew Valley); color theory for light/dark.

**What it changes here:** sprite/tile manifest, biome palettes, animation
curves, particle/motes, zone title cards, sound cue set, UI chrome.

**Code touchpoints:** `tools/process_assets.mjs`, `public/assets/`, `src/game/`,
`src/lib/worldTheme.ts`, `villageDecor.ts`.

---

## Layer 4 — The Machine (how the intelligence and system work)

### D13. AI, NLP & intelligent tutoring  [optional layer that must never break trust]
**Why here:** AI features are optional but prominent (Archivist answers, quest
parsing, summarisation, embeddings). The bar is grounding, honesty and safety,
and they must degrade to deterministic offline behaviour.

**Deep questions**
- What does a trustworthy RAG pipeline look like here (chunking, embeddings,
  FTS5 + RRF fusion, citation-grounded answers, refusal when unsupported)?
- Should the Archivist tutor (Socratic hints, never just answers) and how?
- How do we evaluate generated quests, summaries and quizzes for factuality,
  age-appropriateness and usefulness?
- Local-first AI: which models run on a student laptop (Ollama/LM Studio)?
  Cost, latency, memory, offline reality?
- When is AI *worse* than a deterministic rule here (offline guarantees)?

**Core canon:** Lewis et al. (RAG); Gao et al. (RAG survey); Cormack et al.
(RRF); Izacard & Grave (FiD); HyDE (Gao); Nogueira & Cho (reranking);
Khandelwal et al. (kNN-LM); Koedinger et al. (assistance dilemma, cognitive
tutors); Graesser (AutoTutor); VanLehn (hint/step-based tutoring); Shute
(adaptive learning); Wiggins & McTighe (item generation); LLM evaluation
(MT-Bench, RAGAS, faithfulness metrics); prompt injection / safety
(OWASP LLM Top 10); hallucination grounding & abstention; model cards;
privacy in LLM apps (data minimisation, no-PII); education-specific guidance
(UNESCO AI in education, UK DfE generative AI in education).

**What it changes here:** chunking/embedding strategy, grounding & citations
in Archivist answers, quest parser guardrails, deterministic fallbacks, offline
mode, "what gets sent" consent copy, evaluation harness for citations.

**Code touchpoints:** `src-tauri/src/ai/{mod,provider,embeddings,assistant}.rs`,
`src-tauri/src/{chunk,knowledge,extract}.rs`, `AssistantPanel.tsx`,
`QuestMasterDialogue.tsx`, `AiSettingsPanel.tsx`.

### D14. Local-first systems & engineering architecture  [protects trust and trustworthiness]
**Why here:** the safety story (read-only, local, no network unless opted in)
and the persistence/migration story (world layout versions, learner profile,
NPC tasks) depend on sound engineering.

**Deep questions**
- What does a robust schema and migration path look like for an app that
  must survive version upgrades without losing a student's world?
- How do we keep the "read-only, path-confined" guarantee provable and test it?
- Performance at 10k files: scanning, extraction, FTS, worldgen determinism,
  incremental resync, file watching?
- What is the contract between Rust and TS (types as source of truth), and
  how do tests verify parity (mockApi ↔ commands)?
- Crash-safe state, time-based tasks, timezone/day-boundary bugs, Windows
  specifics (Tauri 2, WebView2, MSVC).

**Core canon:** Kleppmann (DDIA); Nygard (Release It!); Hunt & Thomas
(Pragmatic Programmer); Tauri 2 docs; SQLite docs (FTS5, WAL);
Ousterhout (A Philosophy of Software Design); Feathers (Working Effectively
with Legacy Code); property-based testing (Claessen & Hughes);
test pyramid / testing trophy (Kent C. Dodds); worldgen determinism and
seeded PRNG; threat model for local data (read-only, path traversal,
symlink/permission issues).

**What it changes here:** world layout version migration, `app_state` keys,
incremental rescan algorithm, command surface, test strategy (contract parity,
worldgen reachability, e2e). This domain is the *enabler* rather than a product
feature — but its failure destroys everything else.

**Code touchpoints:** `src-tauri/src/{db,world,commands,scanner,lib}.rs`,
`src/contracts/*.ts`, `src/lib/{api,mockApi}.ts`, `tests/`, `e2e/`.

---

## Layer 5 — The Evidence (how we know it's working)

### D15. Learning analytics, measurement & research methods
**Why here:** we should be able to say what changed for a student, safely and
locally, and run honest experiments during a short build cycle.

**Deep questions**
- What local, privacy-preserving signals indicate learning and motivation
  (not just engagement)?
- How do we evaluate the five theory-of-change assumptions with a hackathon
  demo, a small pilot, and a diary study?
- What is the protocol for comparing two designs (quests, spacing, intro)
  without fooling ourselves?

**Core canon:** Design-Based Research (Brown 1992; Design-Based Research
Collective); human-centred design (IDEO, ISO 9241-210); participatory design
with students; think-aloud & usability testing (Nielsen, Krug);
self-report instruments (IMI, MSLQ, PANAS); learning analytics ethics
(Siemens, Long & Siemens); A/B testing basics and pitfalls (Kohavi);
pre-registration; effect sizes; qualitative coding; thematic analysis (Braun
& Clarke); diary studies.

**What it changes here:** session event schema (local only), self-check
prompts ("can you explain this without looking?"), pre/post quiz in a pilot,
usability test script for the demo flow, decision rules for "ship or cut".

### D16. Ethics, privacy, academic integrity & trust
**Why here:** the users are students; the data is their schoolwork; the AI can
do their homework. Trust is the product's most valuable asset.

**Deep questions**
- What are the red lines: no selling data, no cloud by default, transparent
  inferences, no social comparison, no surprise tracking?
- How does the app *help* a student understand rather than do the work for them
  (assistance ≠ answers)?
- How do we handle a minor's data, consent, and deletion ("Delete all AI data")?
- What does responsible AI look like when the provider is a third party?

**Core canon:** GDPR/COPPA/FERPA principles & India DPDP Act 2023;
UNICEF Policy Guidance on AI for Children; UNESCO AI in Education guidance;
IEEE Ethically Aligned Design; NIST AI RMF; academic integrity research
(Bretag et al.; Dawson); OWASP LLM Top 10; dark patterns (Brignull);
data minimisation & purpose limitation; privacy-by-design (Cavoukian);
transparency & contestability (algorithmic accountability).

**What it changes here:** consent copy, AI provider settings, data export and
delete, learner profile transparency, AI tutoring policy, the no-network
default, supply chain of prompts.

---

## Cross-cutting research questions (the ones FileQuest must answer)

1. **Mastery definition [H]** — What is the smallest defensible unit of
   "I know this note", and how does the journal show it?
2. **Village growth [H]** — Which world changes feel earned (lights, decor,
   districts) and which feel like arbitrary gates?
3. **Retrieval without dread [H]** — Can we make a quiz/flashcard feel like a
   conversation with a villager, not an exam?
4. **Quest quality [H]** — What makes the Questmaster's next action *right*
   (concrete, 5 minutes, verifiable) rather than vague or busywork?
5. **Reward honesty [N]** — Do credits and the shop increase returns or crowd
   out interest? What is the safe design?
6. **Reading mode [N]** — Does an in-app reader change how long students spend
   with a note vs "Open in system app"?
7. **Curriculum fit [N]** — How accurate and useful are inferred
   curriculum/grade/subject labels, and how do students react to them?
8. **Map legibility [N]** — After 5 minutes, can a student find *their* folder
   and explain the campus layout to someone else?
9. **Trust in AI [N]** — Do citations/grounding make answers more trusted, and
   do we abstain correctly when unsure?
10. **Durability [L]** — After 2 weeks, do students retain the notes they
    "learned" in the app, vs their usual method?

---

## Priority map (what to research first)

**Now (hackathon sprint, axis = demo + core loop):**
- D1 (retrieval practice, mastery unit) · D8 (loop, rewards) · D9 (map
  legibility) · D10 (NPC voice) · D11 (HUD + reader) · D12 (cozy first
  impression) · D14 (stability, tests) · D16 (privacy story).

**Next (after the demo, pilot with students):**
- D2/D3 (motivation audit, return loop), D6 (practice quality, spacing),
  D7 (collections/dedupe/search evaluation), D5 (curriculum depth),
  D13 (grounding eval, tutoring policy), D15 (piloting & measures).

**Long-horizon (product maturity):**
- D4 (neurodiversity, localisation, safeguarding), psychometrics,
  DBR programme, tutoring model (BKT/mastery), multi-platform.

---

## Research deliverables (what "researching a domain" produces here)

1. **Evidence brief** — 1–2 pages: top findings, confidence, tensions.
2. **Claims ledger row(s)** — claim → source → principle → code touchpoint → test.
3. **Design principle(s)** — e.g. "Every quest ends in a verifiable 5-minute action."
4. **Open questions / experiments** — what we still don't know and how to find out.
5. **Critique note** — where current product choices violate the evidence.

## Starter canon (one book/article per domain, if only one)

| Domain | Entry point |
|---|---|
| D1 Learning science | Dunlosky et al. 2013; Bjork *Desirable Difficulties*; Sweller CLT |
| D2 Motivation | Deci & Ryan SDT; Sailer & Homner 2020 gamification meta-analysis |
| D3 Habit/SRL | Zimmerman SRL; Lally et al. 2010; Gollwitzer 1999 |
| D4 Development/diversity | CAST UDL; WCAG 2.2; UNICEF AI for Children |
| D5 Curriculum | Shulman PCK; IB/Cambridge/CBSE/ICSE specs; Wiliam knowledge organisers |
| D6 Assessment | Bloom mastery learning; Corbett & Anderson BKT; Cepeda spacing |
| D7 PIM/IR | Malone 1983; Jones *Keeping Found Things Found*; Cormack RRF |
| D8 Game design | Hunicke MDA; Adams & Dormans; Hodent *The Gamer's Brain* |
| D9 World design | Lynch *Image of the City*; Kelly level design; Stardew map analysis |
| D10 Narrative | Jenkins *Narrative Architecture*; McKee *Dialogue* |
| D11 UX/a11y | Norman *Design of Everyday Things*; WCAG 2.2; Nielsen heuristics |
| D12 Art/feel | Swink *Game Feel*; Kenney CC0 packs; Lospec pixel art |
| D13 AI/Tutoring | Lewis RAG; Gao RAG survey; Koedinger assistance dilemma; Graesser AutoTutor |
| D14 Engineering | Kleppmann DDIA; Tauri 2 docs; SQLite FTS5 docs |
| D15 Measurement | Design-Based Research Collective; Braun & Clarke; Kohavi A/B |
| D16 Ethics | OWASP LLM Top 10; GDPR/DPDP basics; UNESCO AI in Education |

---

*Next research pass: pick a domain, write its evidence brief, and add one row
per claim to the claims ledger. Start with D1 + D6 (what "knowledge" means)
because every other loop — quests, credits, districts, journal — is only as
honest as the definition of mastery underneath it.*
