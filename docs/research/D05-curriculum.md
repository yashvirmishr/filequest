# D05 — Subject-matter & curriculum expertise

Scope: what FileQuest must know about *school* — boards, grade bands, subject taxonomies, topic trees, prerequisite edges, exam conventions, and the pedagogy behind a good quest. Tags: **[H]** do now, **[N]** next, **[L]** later. No code changes here; §4 gives exact comment text to paste.

## 1. What the evidence and the specifications say

### 1.1 Curricula, grade bands, syllabus codes

- **IB MYP** — Years 1–5 (11–16); criteria A–D scored 0–8; eAssessment in Y5; 8 subject groups (Lang & Lit, Lang Acquisition, Individuals & Societies, Sciences, Maths, Arts, Design, PHE). Tokens: `MYP 3`, `MYP4`, `IBMYP`.
- **IB DP** — DP 1–2 (16–19); 6 groups + TOK/EE/CAS; 3 HL / 3 SL; grades 1–7; the IA is 20–25% of most sciences; Maths AA (Analysis & Approaches) vs AI (Applications & Interpretation). Tokens: `DP1`, `IB DP2`, `HL`, `SL`, `IA`, `EE`, `TOK`.
- **Cambridge IGCSE** — usually Y9–Y11; Core vs Extended tier; 9–1 grading (from 2017) alongside A*–G. Codes: `0610` Bio, `0620` Chem, `0625` Phys, `0580` Maths, `0478`/`0984` CS, `0500` First Language English, `0455` Econ, `0450` Business, `0460` Geography, `0470` History.
- **Cambridge Intl AS/A Level** — AS (Y12) + A2 (Y13); Paper 1/2 theory, 3 MCQ, 4/5 practical, Paper 5 = planning/analysis/design at A2. Codes: `9700` Bio, `9701` Chem, `9702` Phys, `9709` Maths, `9618` CS, `9708` Econ, `9706` Accounting, `9609` Business, `9699` Sociology, `9093` English Language.
- **CBSE / NCERT** — Class 6–12; Science and Social Science stay *combined* to Class 10, then split. Since 2023–24 papers are ~50% competency-focused: MCQ, assertion–reason, case study. Artefacts: `SQP` (Sample Question Paper), marking scheme, `NCERT Ch 2`.
- **ICSE / ISC (CISCE)** — ICSE = Class 10, ISC = Class 12; internal assessment and practicals ~20%.
- **AQA / Edexcel / OCR** — GCSE 9–1 (Y10–11) and A-level (Y12–13). AQA Sciences AOs ≈ AO1 knowledge 40% / AO2 application 40% / AO3 analysis 20%. Codes: Edexcel `1MA1`, `9CH0`, `9BI0`, `9PH0`; OCR `J560`; AQA `8461`/`8462`/`8463`.
- **Grade words are not interchangeable.** IGCSE `Year 11` ≈ CBSE `Class 10` (age 15–16), **not** `Class 11`. Year 12 ≈ Class 11 ≈ AS. A flat grade list silently mixes age bands.
- **Overlap traps.** `GCSE` alone is usually AQA/Edexcel, not Cambridge IGCSE. `paper 4` is both an IGCSE and an A-level component. `class 9/10/12` is generic ("masterclass 10 tips"). `internal assessment` is IB *and* ICSE. A bare `IB` token needs a word boundary.

### 1.2 Subject taxonomies

Keep 12–16 stable subjects with an id, label, aliases and per-board variants. Missing today but common in real
folders: **combined Science** (CBSE ≤10), **Social Science**, **Further/Additional Mathematics**, **Accountancy**,
**Sociology**, **Political Science / Global Perspectives**, **Environmental Systems**, **Design & Technology**,
**Art & Design**, **Music**, **Physical Education**, **French / Spanish / Sanskrit**, **ICT**, and **English
Language vs Literature**. Devanagari subject names appear constantly in Indian boards: भौतिक विज्ञान, रसायन विज्ञान,
जीव विज्ञान, गणित, इतिहास, भूगोल, अर्थशास्त्र, हिन्दी, कक्षा 10.

### 1.3 Pedagogy that shapes the content, not just the labels

- **Shulman (1986/87) PCK**; **Ball, Thames & Phelps (2008)**: knowing the board is not enough — you need the canonical wrong answer, the standard representation and the example set.
- **Variation theory (Marton & Booth; Gu, Huang & Marton 2004).** Progress comes from variation, not repetition: *procedural variation* = same method, one feature changed across five items; *conceptual variation* = one problem solved several ways. That is the right template for a maths/science drill quest.
- **CPA / Bruner** (enactive → iconic → symbolic; Singapore Concrete–Pictorial–Abstract; Sfard's reification): a maths quest must not skip the diagram stage. **Inquiry science / IB Nature of Science**: "design an experiment", "identify the variable", "evaluate the method" — knowledge shapes the app has no representation for.
- **Threshold concepts (Meyer & Land 2003)** — where students stall and which unlock the rest: the mole, equilibrium, entropy, limit/derivative, natural selection, opportunity cost, correlation ≠ causation, recursion, oxidation–reduction, p.d. vs current. These deserve their own quest type and mastery label.
- **Misconceptions (Driver; AAAS Project 2061; Hestenes FCI)**: force implies motion; current is "used up"; heavier
  falls faster; photosynthesis and respiration as opposites; mutation is "needed"; `p ⇒ q` means `q ⇒ p`. A
  misconception-aware flashcard beats "which file contains this line" by far. Related: **knowledge organisers**
  (Wiliam 2013; retrieval practice) — the one-page per-topic summary the journal should be able to assemble.

### 1.4 Exams: command words, mark schemes, paper patterns

- **Command words** scale the mark count and the scheme: State/Define (1 mark, no reason) → Describe (one mark per
  point) → Explain (mark for the reason) → Calculate (show working; CAIE usually 2 s.f. unless stated) →
  Deduce/Determine → Show that → Suggest (apply to an unseen context) → Evaluate/Justify (both sides + judgement).
  Cambridge, AQA and Edexcel each publish their own list; students are taught to read it.
- **Mark schemes** award B1/M1/A1, allow error-carried-forward (ecf), and use accept / ignore / reject wording — so a self-marking quest is a real technique, not a gimmick. **Paper patterns**: sessions May/June and Oct/Nov; component weights; MCQ papers at IGCSE and at A-level.
- **Prerequisite chains to encode**: fractions → ratio → proportion → linear equations → quadratics → functions →
  calculus; indices → logarithms → exponential modelling; kinematics → Newton's laws → momentum/energy; wave equation
  → optics; atomic structure → bonding → structure → **mole** → stoichiometry → equilibrium → energetics; cell
  structure → membrane transport → enzymes → respiration/photosynthesis; genetics → expression → evolution;
  variables/loops → functions → arrays → complexity → data structures; scarcity → demand/supply → elasticity → market
  failure → macro.

## 2. Current implementation audit

**`src/lib/learnerProfile.ts`**
- `CURRICULA = ["IB","IGCSE","CBSE","ICSE","A-Level","Other"]` — IB lumps MYP and DP into one option; no AQA/Edexcel/OCR/AP/state-board path except free-text "Other".
- `GRADE_OPTIONS`: IB = MYP 1–5 + DP 1–2 (good); IGCSE = Year 9–11 (no Y12/Y13 bridge); CBSE/ICSE = Class 8–12 (**Class 6–7 missing** — most of middle school); A-Level = `["AS","A2"]`. Grade vocabularies are unnormalised, so `Year 11` and `Class 11` can coexist in one profile while meaning different ages.
- `CURRICULUM_RULES` is **first-max-wins with one weight per rule**, no accumulation. Confirmed defect: `"A Level Physics 9702 Paper 4"` scores IGCSE 3 (`paper 4`) and A-Level 3 (`9702`) and returns **IGCSE**, because IGCSE is listed first.
- `GRADE_RULES` sets `grade = match[0].toUpperCase()` for the A-Level rule, so `"AS level mechanics"` yields `"AS LEVEL"`, which is **not** in `GRADE_OPTIONS["A-Level"]`; the `includes(...)` guard then drops it — AS is never learned.
- `SUBJECT_PATTERNS` is 12 broad regexes over a whitespace-joined string. Because `detectSubjectsInText` replaces `[_\-./]+` with spaces *before* matching, `micro_organisms` → `micro organisms` → **Economics**; `base and height` → **Chemistry**; `economics essay` → **English**; a CS note on *memory management* → **Psychology**. No hit counts, no confidence, no negative guards.
- **Devanagari never matches.** JS `\b` is ASCII-based, so `/\b(hindi|sanskrit|हिंदी)\b/` on `"हिंदी नोट्स"` returns `false` (verified): the Hindi alias is dead code, and there are no Devanagari curriculum words at all.
- `detectCurriculum` does not split camelCase (`IGCSEBiology`), has no numeric-boundary protection for codes, and returns one winner with no confidence. On null there is no "ask once" path — the user just stays at "Other".

**`src-tauri/src/content.rs` (the other half of the taxonomy)**
- `subject_for(relative_path)` returns the **second path segment** (first when there are two), underscores → spaces, root name unused. So `Bio/plant_0.txt` → `Bio`, `IB Y1/Physics/notes.md` → `Physics`, but `Notes/2025/Bio/x.md` → `2025` and `Downloads/0610_biology.pdf` → nothing. Subject accuracy is a function of folder hygiene.
- `deterministic_classification` leaves `topics` empty; topics come only from TF-IDF (`compute_topic_model`, df 2…35%, max 5/doc); collections from df 3…20%, max 6, titled `"<Topic> Notes"`.
- `is_topic_term` requires `^[a-z][a-z0-9_-]{3,}$` — **total length ≥ 4, ASCII only**. So `ATP`, `DNA`, `RNA`, `pH`, `GCD`, `IMF`, `OCR`, `TCP` can *never* be topics, and non-Latin terms are dropped outright.
- Syllabus codes (`0610`, `9702`) start with a digit, so they are never topics and never collections — a folder of past papers ends up with almost no topics.

**`src-tauri/src/knowledge.rs`**
- `choose_topic` prefers a collection title, then `insight.subject`, then the first topic, then `"Other"` — so the journal is organised by *folder names*, unnormalised: `Bio`, `biology`, `Biology`, `BIO` become four journal groups (`eq_ignore_ascii_case` only helps within one title).
- `label_matches_collection` strips a trailing `" notes"` only; no plural or punctuation normalisation, so `"photosynthesis"` matches `"Photosynthesis Notes"` but `"cell-division"` vs `"Cell Division Notes"` depends on the earlier regex pass.

**`src/lib/questmaster.ts` and `studyPractice.ts`**
- `preMadeQuests` and `parsePlayerQuest` are **purely count-based** ("read 3 notes", "finish 2 notes", "1 search").
  Neither takes a `LearnerProfile`, a subject or a curriculum; nothing in the quest loop knows the student is doing
  IGCSE 0625. `parsePlayerQuest`'s keyword sets ignore subject and command-word language entirely: `explain`,
  `define`, `describe`, `evaluate`, `past paper`, `mark scheme`, `diagram`, `flashcards` are not recognised.
- `buildFlashcards` / `buildQuiz` produce only file-identity items ("Which file contains this line?", "Which file is about X?") — location recall, not knowledge recall.
- `src/lib/virtual.ts` is **not** topic clustering; it is a fixed-row-height virtual-list helper. Topic clusters live in `content.rs::rebuild_virtual_collections_conn`.
- `districts.ts` / `world.rs` unlock plots by *count* of knowledge pieces (1/3/6/10); nothing is per-subject, so "districts unlock as subjects grow" is not yet backed.

## 3. Deep-rooted suggestions (prioritised)

**[H] 1 — Accumulate curriculum evidence instead of first-match.** Replace the `best` loop in `learnerProfile.ts`
with `scoreCurricula(text)` returning a ranked `{curriculum, score, reasons[]}` list plus `confidence`. Guard
ambiguous tokens: `paper 4` must not add IGCSE weight unless an IGCSE code or "igcse"/"cambridge" is present; same
for `class N` without "cbse"/"icse". Callers require top ≥ 2× second.

**[H] 2 — One syllabus-code table (board ↔ subject is bijective).** Add `SYLLABUS_CODES: Record<string, {curriculum,
subject, label, band}>` covering §1.1 (`0610→IGCSE/Biology`, `9702→A-Level/Physics`, `0580→IGCSE/Mathematics`,
`9709→A-Level/Mathematics`, `0478/0984→IGCSE/Computer Science`, …). A 4-digit code in a filename is the
highest-precision signal we have: board + subject + plausible band in one step, essentially no false positives.
Match `(?:^|\s)(\d{4})(?:\s|$)` and reject the 19xx/20xx year range.

**[H] 3 — Fix and generalise the grade vocabulary.** Map the A-Level rule to `"AS"`/`"A2"` verbatim and restore Class 6/7. Add a canonical grade key plus `gradeBand()` returning `"11-14" | "14-16" | "16-19"`, so `IGCSE Year 11`, `CBSE Class 10` and `IGCSE Year 10` are comparable and `ProfilePanel.tsx` can warn when a profile holds `IGCSE Year 11` + `CBSE Class 12`.

**[H] 4 — Make `SUBJECT_PATTERNS` a data table with hit counting.** Use `{id, label, aliases[], weakAliases[],
curriculumHints, prerequisites}`; have `detectSubjectsInText` return `{subject, hits, strong}` and accept a subject
only with ≥1 strong hit or ≥2 weak hits. Move `base`, `memory`, `essay`, `demand`, `supply`, `micro`, `macro`,
`acid`, `mole` into `weakAliases`. Add the missing subjects from §1.2 and the Devanagari aliases, matched with
`hay.includes("हिंदी")` rather than `\b`.

**[N] 5 — Normalise the two subject vocabularies into one.** Add `normalise_subject(raw)` in `content.rs`
(lowercase, strip trailing "notes", `bio→biology`, `phy/phys→physics`, `chem→chemistry`, `maths/math→mathematics`,
`cs/comp sci/ict→computer science`, `sci→science`) and use it in `subject_for` and `knowledge.rs::choose_topic`.
Otherwise the profile says "Biology" while the journal says "Bio", and `focusTopics` recommends labels the student
never wrote.

**[N] 6 — A seeded topic taxonomy, not just TF-IDF.** Ship a static `topic_taxonomy` (~60–120 curated syllabus
chapter terms per subject: `osmosis`, `stoichiometry`, `differentiation`, `electrolysis`, `kinematics`, `opportunity
cost`, …) and map TF-IDF terms onto it — a bag-of-words journal becomes a syllabus-aligned tree and `focusTopics`
gets something real to order. Relax `is_topic_term` too: allow total length 3 via allowlist (`atp`, `dna`, `ph`,
`ocr`, `gcd`) and accept `\p{L}` for non-ASCII. Add a generic academic stopword list (`chapter`, `questions`,
`paper`, `marks`, `answers`, `revision`, `notes`).

**[N] 7 — Prerequisite graph drives the "what next" advice.** Add `src/lib/prerequisites.ts` with the edges from §1.4; in `focusTopics()` rank by (a) unopened, (b) prerequisites satisfied — surfacing "*Stoichiometry needs moles — you haven't opened that yet*" instead of the topic with the largest `remaining`. Cheapest change that makes the app feel like a teacher rather than a file counter.

**[N] 8 — Curriculum-aware quest templates in `questmaster.ts`.** Keep the deterministic fallback; add
`subjectQuests(profile, journal)` returning 2 templates by curriculum/subject: command-word ladder ("Describe how X
works — 2 marks. Then explain it — 3 marks."); mark-scheme self-check ("write a 4-mark answer, then check your
wording against the mark-scheme keywords for `photosynthesis`"); IB ("Criterion B — outline a method (4 marks)",
"TOK: one knowledge question + a real-life situation"; HL may `evaluate`); CBSE ("one competency-based case-study
question from Chapter N", "write an assertion–reason question and justify"); maths (procedural variation: five
problems, same method, one thing changes); science (inquiry: name the independent, dependent and control variable).
Extend `parsePlayerQuest` with `explain|define|describe|evaluate|past paper|mark scheme|diagram|flashcard` and map
"explain X" to a `study` quest naming the command word.

**[N] 9 — Replace file-identity quiz items with subject-aware items.** In `studyPractice.ts` generate (a) cloze
items from topic terms with the term masked, (b) "define" items pairing a term with its best sentence, (c) numeric
items for calculation-heavy topics; keep the file-identity item only as a fallback. Add a `subjectPack` hook so item
shape varies by subject (calculation for physics/chem, diagram label for biology, case study for
business/economics).

**[N] 10 — Make collections show the band.** For a homogeneous cluster, title it `"IGCSE 0610 · Photosynthesis"` instead of `"Photosynthesis Notes"` — free, and the journal becomes visibly curriculum-aware. Update `label_matches_collection` (strips only a trailing " notes") in the same commit.

**[L] 11 — Grade-appropriate voice, and abstain honestly.** Read `profile.grade` when writing quest and hint copy
(Year 11 → short sentences, concrete examples; DP/A2 → "evaluate", "justify", "to what extent" — suggestion, not
verdict, per the D4 safeguarding line). Add `सीबीएसई`, `आईसीएसई`, `कक्षा 10` to the vocabulary, and when
`detectCurriculum` returns null ask *once* in `ProfilePanel.tsx` ("Which board is this from?") rather than leaving
the profile at "Other" — one tap beats every inferred wrong answer.

## 4. Grounding comments (exact text to paste)

`src/lib/learnerProfile.ts`, above `CURRICULUM_RULES`:
```ts
// Curricula and grade bands we recognise (v0.5.0 scope).
// IB: MYP 1-5 (ages 11-16, criteria A-D) and DP 1-2 (16-19, 6 groups + TOK/EE/CAS, grades 1-7, HL/SL).
// IGCSE: Cambridge 0610/0620/0625/0580/0478, Year 9-11, Core vs Extended, 9-1.
// CBSE/NCERT: Class 6-12; Science and Social Science stay combined to Class 10.
// ICSE/ISC (CISCE): Class 10 = ICSE, Class 12 = ISC.   A-Level: AS (Y12) + A2 (Y13), 9700/9701/9702/9709.
// Grade words are NOT interchangeable: IGCSE Year 11 ~= CBSE Class 10, not Class 11.
```

`src/lib/learnerProfile.ts`, above `SUBJECT_PATTERNS`:
```ts
// Subject detection is evidence, not a verdict: weak words ("base", "memory", "essay",
// "demand", "micro", "acid") must count twice before a subject is accepted. Devanagari
// aliases must be matched with `includes`, because JS `\b` is ASCII-only and never
// matches a non-Latin word (see DEVANAGARI_SUBJECTS).
```

`src/lib/learnerProfile.ts`, above `GRADE_RULES`:
```ts
// A 4-digit syllabus code (0610, 9702, 0580) is the highest-precision signal we have: it
// names the board AND the subject. Never trust "paper 4" or "class 10" alone - both
// appear on several boards.
```

`src-tauri/src/content.rs`, above `is_topic_term` / `subject_for`:
```rust
/// A topic term is a lowercase ASCII token of at least 4 characters. That drops ATP/DNA/pH/OCR
/// and every non-Latin token, so a biology corpus loses its canonical keywords and a Hindi
/// folder yields no topics at all.
/// Folder names are the user's, not ours: Bio / bio / Biology are three different subjects here.
/// Normalise through `normalise_subject` before storage, and fall back to the second path
/// segment only when it looks like a subject, not a year ("2025", "Unit 1", "Downloads").
```

`src-tauri/src/knowledge.rs`, above `choose_topic`:
```rust
/// Journal grouping order: collection title > insight.subject > first topic > "Other". The
/// subject comes from the folder path, so a badly organised folder silently creates a new
/// journal group. Keep this order but compare on normalised labels.
```

`src/lib/questmaster.ts`, above `preMadeQuests`:
```ts
// Pre-made quests are count-based on purpose: they must work with no AI, no profile and no
// journal. Curriculum-aware templates live in subjectQuests() and are additive - never
// replace these two.
```

## 5. Checks and metrics

- **Fixture corpus**: `tests/fixtures/curriculum-fixtures.json`, ~120 entries `{name, snippet, expect: {curriculum, subject, grade, topics[]}}` built from real folder names: `0610_s22_qp_42.pdf`, `NCERT_Class10_Science_Ch2.pdf`, `IB_DP1_Bio_IA_draft.docx`, `ICSE_Physics_Practical.docx`, `AQA_8461_Biology_P1.docx`, `photosynthesis_notes.md`, `holiday packing list.txt`.
- **Assertions** (new `tests/curriculumFixtures.test.ts`): per-board precision ≥ 0.95, recall ≥ 0.9, subject accuracy ≥ 0.85, grade accuracy ≥ 0.8, and **abstention** — every negative fixture returns `null`, not a guess.
- **Confusion pairs to assert**: IGCSE↔A-Level via `paper N`; CBSE↔ICSE via `class N`; IB↔generic via `IA`.
- **Regression guards that must be tests**: `"हिंदी नोट्स"` → Hindi; `"A Level Physics 9702 Paper 4"` → A-Level/Physics; `"AS level mechanics"` → grade `AS`; `"micro_organisms"` → Biology not Economics; `"base and height"` → not Chemistry; `"economics essay"` → Economics not English.
- **Corpus coverage metrics** (cheap, log-only): % of files with a non-empty subject; % with ≥1 topic; % of journal topics mapping to a canonical syllabus node; mean topics per file (past papers score ~0 today).
- **Invariants**: `detectCurriculum` stays pure/deterministic; all 6 existing cases in `tests/learnerProfile.test.ts` keep passing unchanged.

## 6. Open questions and risks

- **Does a wrong curriculum label cost anything today?** It only changes `suggestedResources()` links and wording. Fixing detection is cheap but low-impact — invest heavily only once topics/quests read the profile.
- **What does "IGCSE" mean?** Many students write "GCSE" and are on AQA/Edexcel. Add three more board options (tripling the detection surface) or accept the mislabel?
- **Grade collision**: IB "Level 7", GCSE "grade 7" and CBSE "A1" cannot be disambiguated without the board, so the board must always be read first.
- **Unifying subject vocabularies** touches `label_matches_collection` and the `"<Topic> Notes"` title contract (compared with `eq_ignore_ascii_case` plus collection-membership fallbacks) — change both sides in one commit.
- **Non-Latin topics** need `\p{L}` + the `u` flag everywhere, and a check that stored text survives JSON → SQLite → TS as UTF-8 (it does today).
- **Ragged real folders** (`Downloads`, `Desktop`) give `subject_for` nothing; the filename-only `detectSubjectsInText` is then the weakest signal. Consider a nudge: "your folders look unsorted — want to name a subject?".
- **AI-based curriculum inference** would ship note snippets to a provider. Keep it opt-in and off by default, per the local-only promise in the profile header.
