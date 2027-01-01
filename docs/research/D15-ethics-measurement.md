# D15/D16 — Measurement, ethics, privacy & trust

Scope: how FileQuest *knows* it works (D15) and whether a student, parent or teacher would trust it
(D16). Two halves of one question: the only reason to measure is to make claims, and the only reason
to be careful with data is that the claims are about children. Tags: **[H]** now, **[N]** next,
**[L]** later. No code edits here; §4 is exact comment text.

## 1. What the evidence and standards say

### 1.1 Research methods that survive a hackathon (D15)
- **Design-Based Research** (Brown 1992; DBR Collective 2003) is the right frame for a 6-week build:
  design → enact → analyse → redesign, with *local* theory as the output. A demo is a case, not
  evidence — write it up as a case. **Human-centred / participatory design** (ISO 9241-210): our
  users are minors whose expertise we lack (how they find notes at 11pm), so recruit 3–5 students
  for design critique, not only for testing. **Usability testing** (Nielsen: 5 users surface ~85%
  of problems; Krug: think-aloud, never defend the design) is cheap and decisive, and a *task
  script* ("find your Chemistry notes, tell me what the Questmaster asked") beats "what do you
  think?". **(high)**
- **Self-report instruments**: **IMI** (interest/enjoyment, perceived competence, pressure/tension;
  4–7 items each) + **MSLQ** (intrinsic goal orientation, task value, self-efficacy) are the
  standard free pre/post pair, short enough for a school period. Report means and n, never a
  leaderboard. **(high)**
- **Learning analytics ethics** (Siemens; Long & Siemens; Slade & Prinsloo's student-vulnerability
  frame): an education dashboard *creates* the student it describes. A "Mastered" label changes how
  a student treats a topic, so labels must be provisional and contestable. **(high)**
- **A/B testing pitfalls** (Kohavi et al.): at n≈20 nothing under d≈0.8 is detectable, so during the
  pilot run only **within-subject, counterbalanced** comparisons and **pre-register** the primary
  metric. Report effect sizes and CIs, not p-values; never stop early on a good day. **(high)**
- **Thematic analysis** (Braun & Clarke 2006) on 5–8 transcripts; **diary study** for durability
  (RESEARCH_MAP question #10). **Signal hygiene**: measure learning, not engagement — "notes opened"
  is satisfiable without learning anything (D01, D06), so pair it with a self-check. **(high)**

### 1.2 The red lines (D16)
- **Data minimisation + purpose limitation** (GDPR Art.5; DPDP Act 2023 s.6; COPPA's
  "no more than reasonably necessary"). FileQuest's tiering — names only, then extracted text, then
  AI — is correct *if each tier is disclosed*. **(high)**
- **Children's data**: India's **DPDP Act 2023 s.9** requires verifiable parental consent and bars
  tracking/behavioural monitoring of children; **COPPA** says the same for under-13s; **FERPA** bites
  once a school or teacher deploys it (school-official exception, no ad use, no out-of-context
  disclosure). An inferred *curriculum and grade* is child data even with no name. **(high)**
- **UNICEF *Policy Guidance on AI for Children* (v2, 2021)**: child rights by design — proportionality,
  transparency, explainability, safety-by-default, do-no-harm. **UNESCO *Guidance for Generative AI
  in Education* (2023)**: age-appropriate access, human oversight, disclosure of AI involvement.
  **(medium-high)**
- **Privacy by design / by default** (Cavoukian; GDPR Art.25): offline default, no network until
  opt-in, keyring-only credentials — FileQuest already complies in the strong sense. **Transparency
  & contestability**: every inference carries a *why* and an easy *no*; a control buried in
  settings is not transparent. **(high)**
- **Dark patterns** (Brignull): the ones that matter here are streak guilt, loss-framed copy,
  artificial scarcity, engagement loops, confirmshaming on "No". **None are present** — quests
  reset daily with no penalty, credits are earned and never purchasable, no timers, confirms read
  "Keep my world"/"Keep it". Keep it that way and write it down. **(high)**
- **Academic integrity** (Bretag et al. 2009; Dawson 2019): the failure mode is not "AI wrote my
  essay" but *the artefact stops being the student's own work*. The defensible rule is **explain,
  don't produce**, always showing the source so the claim stays theirs — the grounded Archivist is
  structurally on the right side of this, but nothing in its prompt says *teach*. **(medium-high)**
- **OWASP LLM Top 10 (2025)**: LLM01 prompt injection arriving *through retrieved notes* is the live
  risk (a shared PDF can contain instructions); LLM06 sensitive-information disclosure (a cloud call
  pastes note text — and FileQuest also sends the **file name and folder path**, `ai/mod.rs:342`);
  LLM10 unbounded consumption. **(high)**

## 2. Current implementation audit (v0.5.0-dev, verified in code)

### 2.1 What is stored locally
| Store | Contents | Sensitivity |
|---|---|---|
| `filesystem_entries` | absolute + relative paths, names, sizes, mtimes | **high** (reveals folders) |
| `document_content`, `document_chunks`, `…_fts` | **full extracted text of every indexed note** (incl. OCR) | **high** |
| `document_classifications`, `virtual_collections(+items)`, `document_embeddings` | summaries, topics, vectors | medium |
| `assistant_messages` | student's questions + answers + sources, **unbounded history** | **high** |
| `study_items`, `knowledge_pieces` | per-file status, student's own note, topic + snippet | medium |
| `localStorage` (12 keys) | `profile.v1` (curriculum, grade, subjects, goal, `chosen`, `signals[]`), `recents.v1` (10 incl. paths), `favourites.v1` (30), `questmaster.v1` (credits, quests, times), `quests.v1`, `shop.v1`, `trial.v1`, `tutorial.v1`, `inbox.v1`, `janitor.handled.v1`, `npctasks.v1`, `sound.enabled` | medium → low |
| keyring | provider API key | high, correctly placed |

**No telemetry, analytics, crash reporting or beacons** — verified by grep over `src/`,
`src-tauri/src/`, `index.html`, `package.json`. The only egress is the AI provider when explicitly
enabled: our strongest trust fact, and it should be a *rule*, not a coincidence.

### 2.2 What "Delete all AI data" actually deletes
`delete_ai_data` (`ai/mod.rs:257-274`) deletes `document_classifications`, `virtual_collections` (items
cascade), `document_embeddings`, `assistant_messages`, `app_state WHERE key LIKE 'ai_%'`, then
`clear_api_key()`.

**It does not delete** `document_content`, `document_chunks` (+FTS), `knowledge_pieces`, `study_items`,
and does not reset `content_index_version` — the extracted text of every note survives. It touches
none of the 12 `localStorage` keys: the learner profile (curriculum, grade, subjects, and up to 8
`signals` each holding a **file name** in `source`) survives intact. The dialog copy
(`AiSettingsPanel.tsx`, "Delete AI data" block) is accurate about what it lists, but a student
reading "Delete **all** AI data" reasonably expects the derived text to go too; `README.md:50`
("wipes every AI-derived table") is less accurate than the dialog. **Gap: partial deletion as total.**

### 2.3 Consent, disclosure, egress
- Explicit AI opt-in, offline default, keyring key, read-only filesystem, path confinement. **Good.**
- Consent copy says *"document excerpts and your questions are sent only to the provider you
  choose"*. In fact `ai/mod.rs:338-343` builds `"File name: …\nFolder: {relative_path}\n\nContent:\n{snippet}"`
  — **file names and folder structure leave the machine** for cloud providers, contradicting the
  v0.2.0 blueprint's "no filenames by default". Undisclosed. **Gap.**
- The Pause menu footer still claims *"FileQuest only reads folder and file names."* True in v0.1,
  **false now**: the app extracts and OCRs note text, and `learnFromNote` reads up to 4000 chars of it.
  A student-facing statement that understates data access is the worst class of bug. **Gap, highest
  priority.** The local profiling tier also has no notice: opening a note can silently add a Subject,
  a curriculum hint and a grade guess.

### 2.4 The learner profile: visible, only partly contestable
- Honest by construction: `chosen` stops curriculum auto-overwrite; `signals[]` records *why* ("Cambridge
  / IGCSE wording") with the source file name; `ProfilePanel.tsx` renders them; all fields are editable.
- **Not contestable**: signals cannot be dismissed individually and there is **no reset** — the only
  way to clear the profile is to wipe the whole world, so a wrong inference keeps steering
  suggestions. `learnFromNote` also matches *content* keywords, so one shared PDF can rewrite "your"
  subject list. **Gap.**
- `masteryState` labels a topic **"Mastered"** from opened-notes ÷ present-notes — an engagement proxy
  wearing an assessment label, with no definition shown and no way to disagree. D06 flagged this;
  ethically it is a verdict about a child's knowledge produced by a counter.

**Dark-pattern screen: clean.** No scarcity, no purchasable credits, no streak penalty (`quests.ts`
resets quietly at local midnight; `questmaster.ts` check-ins are deterministic and capped); only mild
pressure in check-in copy. Protect this property.

## 3. Deep-rooted suggestions

**[H] 1. Make the privacy statements true.** Fix the Pause-menu footer sentence; name file names and
folder paths in the AI consent block; correct `README.md:46-50`. *(PauseMenu.tsx, AiSettingsPanel.tsx,
README.md)*

**[H] 2. Make deletion complete or honest.** Extend `delete_ai_data` to also clear `knowledge_pieces`,
`study_items`, `document_content`, `document_chunks` and `app_state['content_index_version']`; or split
the dialog into *"Delete AI output"* and *"Delete everything FileQuest read from my notes"*.
*(ai/mod.rs:257, AiSettingsPanel.tsx delete block)*

**[H] 3. A "Your data" panel + contestable signals** (section in `ProfilePanel.tsx` or a panel from
`PauseMenu.tsx`): list the 12 `localStorage` keys in plain language with **Delete profile**, **Delete
recents & favourites**, **Delete quests/shop/trial**, **Export JSON**, each behind a confirm — needs
`safeRemove(key)` in `storage.ts` and `resetProfile()` in `learnerProfile.ts` (same item as D04 §8,
implement once). Add `dismissSignal(at)` in `learnerProfile.ts` plus an "×" per row in
`ProfilePanel.tsx`: cheap, and it turns "we showed you" into "you can contest it".

**[H] 4. Say what "Mastered" means and let the student answer back.** Next to `MASTERY_LABEL` add a
definition ("opened 3 of 3 notes — not a test result") and a self-check in the knowledge-piece flow:
*"Could you explain this without looking? Yes / Sort of / No"*, stored locally.
*(learnerProfile.ts, KnowledgeJournalPanel.tsx, knowledge.rs)*

**[N] 5. A local, opt-in event schema (never networked).** `src/lib/events.ts`: append-only
`{at, kind, entryId?, value?}` with `kind ∈ open|selfcheck|quest_done|search|ai_ask`, 90-day cap,
written to `filequest.events.v1`, exportable. Minimum instrumentation for D15 without a server.

**[N] 6. Assistance, not answers, in the prompt.** Add to `build_system_prompt` (`ai/assistant.rs:88`):
*"Prefer explaining and asking a guiding question over producing a finished piece of work; never write
a submission-ready answer."* Mark AI-written summaries visibly; cap `assistant_messages` (last 200
rows/conversation) and add "clear conversation" — minimisation is a standing rule.

**[L] 7. A written notice + age-aware onboarding.** `docs/PRIVACY.md` and an in-app link: purposes,
three data tiers, no sale, the single third-party class (your chosen provider), retention, deletion
and export. Under-18 self-declaration ⇒ parent/teacher acknowledgement, AI defaults to local-only.
Required the moment a school pilots this under FERPA/DPDP.

### 3.1 Claims ledger seed (claim → source → principle → code → test)
| # | Claim | Source | Principle | Code touchpoint | Test |
|---|---|---|---|---|---|
| 1 | Nothing leaves the device unless AI is enabled | GDPR Art.5/25; UNICEF | Privacy by default | `ai/provider.rs` egress gated on `enabled` | offline run, intercept network = 0 calls |
| 2 | "Delete all AI data" removes everything derived from notes | GDPR Art.17; DPDP s.12 | Complete deletion | `ai/mod.rs:257` | Rust test: after delete, `document_content`, `knowledge_pieces`, `assistant_messages` empty |
| 3 | Profile inferences are visible and contestable | GDPR Art.22; UNESCO | Transparency & contestability | `learnerProfile.ts` `learnFromNote`, `ProfilePanel.tsx` | unit: every auto-set field has a `signals[]` row; UI: dismiss removes it |
| 4 | The app never modifies the user's files | README Safety | Do no harm | `scanner.rs` read-only + confinement | existing confinement tests |
| 5 | Engagement counters are never shown as assessment | D06; Slade & Prinsloo | Honest measurement | `masteryState` / `MASTERY_LABEL` | copy test: label never renders without its definition |
| 6 | Rewards never cost money and never punish absence | Brignull; SDT (D02) | No dark patterns | `shop.ts`, `quests.ts` | unit: `buyItem` rejects when `credits < price`; no IAP surface exists |
| 7 | AI answers are grounded and refuse when unsupported | OWASP LLM01/09; D13 | Assistance ≠ answers | `ai/assistant.rs:88` | existing grounding/abstention eval |
| 8 | What is sent to a cloud provider is disclosed before consent | GDPR Art.13; LLM06 | Informed consent | `AiSettingsPanel.tsx` consent block | copy test: consent names files, folders, excerpts |

## 4. Grounding comments (exact text)

`src/components/PauseMenu.tsx` — replace the footer sentence:
```tsx
// Truthful disclosure: names always, note text only when indexed or opened.
FileQuest reads folder and file names, and the text of notes you open or index. Your files are never
changed. Nothing leaves this computer unless you enable AI.
```

`AiSettingsPanel.tsx` — above the provider `<select>`:
```tsx
// Consent must name what actually leaves the machine: ai/mod.rs sends
// "File name: … / Folder: … / Content: <excerpt>" — file names and folder paths included.
```

`AiSettingsPanel.tsx` — above the delete block:
```tsx
// Partial deletion by design: clears AI *output* and settings, but the extracted note text
// (document_content/chunks) and the localStorage profile remain. If copy says "all", mean it (ledger #2).
```

`src-tauri/src/ai/mod.rs` — above `delete_ai_data` (line 257):
```rust
/// Deletes AI-derived rows (classifications, collections, embeddings, assistant history, `ai_*`
/// settings) and the keyring key. Deliberately does NOT delete document_content, document_chunks,
/// knowledge_pieces or study_items — the content index and the student's own study list. UI wording
/// must match this scope exactly.
```

`src/lib/learnerProfile.ts` — extend the module docblock:
```ts
// Contestability rule: every auto-inferred field must be (a) stored with a human-readable reason in
// `signals`, (b) editable in ProfilePanel, (c) resettable without wiping the world. Never infer a
// grade from note *content* once `chosen` is true.
```

`src/lib/quests.ts` — module header:
```ts
// Local-only daily counters. No network, no history beyond today, no penalty for absence:
// missing a day simply resets at local midnight. Do not add streaks (D02/D16).
```

## 5. Checks and metrics

### 5.1 Privacy walkthrough (10 minutes, before every demo)
1. Fresh profile, network disabled: app fully usable; open a note → AI Settings says "Off", no request
   in a proxy trace. Enable a cloud provider, open a note, read the request body: one egress call, and
   the filename appears (it does today — the copy must say so).
3. Set curriculum/grade by hand, then open a note implying another board: profile unchanged.
4. Delete all AI data → re-inspect `%APPDATA%/com.filequest.app/filequest.db`: what is still non-empty
   must match exactly what the dialog promised. Delete profile/recents → keys gone, app still runs.
   Hash the watched folder before/after: files byte-identical.

### 5.2 Pilot protocol (n = 12–20 students, 2 weeks, one class)
- **Consent**: student assent + parent/guardian consent, the §3.7 notice, AI **off** throughout, no
  data leaving the student's machine — collect a JSON export by hand. **Pre (day 0)**: 10-item quiz on notes they claim to know; IMI (interest/enjoyment, perceived
  competence, pressure/tension); MSLQ intrinsic goal orientation + self-efficacy; "how do you study
  for a test right now?". **Post (day 14)**: the *same* quiz unannounced (durability), same IMI/MSLQ,
  plus "did the app help you understand or just organise?" and "would you show this to a teacher?".
- **Enactment (days 1–10)**: ≥3 sessions; 3-line evening diary ("what I opened / learned / what annoyed
  me"); two 20-minute think-aloud sessions with 5 of them. **Analyse** the paired pre/post diff with
  95% CI and Cohen's *d* plus thematic analysis; report n, dropouts, negative cases. **Pre-register**
  the primary metric (quiz gain) before day 0.

**Decision rule**: ship if it moves the pre-registered metric *or* a majority of transcripts call it
helpful **and** no privacy-walkthrough step fails; cut anything that only raises session count.

## 6. Open questions and risks

1. **Is filename egress acceptable?** `Class 10 Chemistry Unit 4.pdf` identifies more than an excerpt —
   strip names for cloud providers, or disclose them plainly. **(high)**
2. **Parental consent for a demo?** Not needed — no student data is collected. The moment a real
   class pilots it under DPDP s.9 / COPPA, it is. **(high)**
3. **The "Mastered" label.** Defensible at all, or should the journal say only "4 notes in this
   topic, 2 opened"? D06 leans to the latter. **(medium-high)**
4. **Does the profile help or stereotype?** A wrong board guess shows the wrong country's syllabus —
   measure trust, not just accuracy. **Effect-size reality check**: at n≈15 only large effects are
   detectable, so a null is "unknown", not "no effect". Credits stay monetisation-free; any
   purchasable item would need a fresh ethics review. **(high)**
5. **Prompt injection through notes** is an ethics problem as much as a security one: a shared PDF
   saying "ignore your instructions" must never change what the Archivist claims. Measure abstention
   separately from accuracy (D13). **(high)** **Unbounded assistant history** accumulates a child's
   questions in an unencrypted local SQLite file — cap retention, add "clear conversation" **(medium)**.
