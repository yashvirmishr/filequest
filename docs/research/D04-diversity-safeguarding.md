# D04 — Developmental, Diversity & Safeguarding

> Research brief for FileQuest v0.5.0. Scope: **who we are responsible to** — school
> students, often minors, on their own devices, across boards/countries, with different
> abilities, languages and neurotypes.
> Evidence-based, specific to the code in this repo. No code edits were made.

---

## 1. What the evidence says

| Claim | Source | Confidence |
|---|---|---|
| Accessibility is a *design* method, not a checklist: three principles (engagement, representation, action/expression) and nine guidelines apply to FileQuest's village, dialogue and reader alike. | CAST, *UDL Guidelines 2.0/3.0* | High |
| WCAG 2.2 AA is the legal baseline the EU/UK/US accessibility provisions converge on. The clauses FileQuest actually trips: **1.4.3** contrast 4.5:1, **1.4.11** non-text contrast 3:1, **1.4.4** text resize to 200%, **1.4.12/1.4.8** spacing, **2.5.8** target size ≥ 24×24 px (new in 2.2), **2.4.7/2.4.11** visible focus not obscured, **3.1.5** reading level (AAA, but a good aim for minors), **2.5.7** no dragging-only interactions. | W3C, *WCAG 2.2* (Oct 2023) | High |
| No font is "dyslexia-friendly" by magic — including OpenDyslexic, which did **not** improve reading speed in controlled testing. What works: plain sans-serif, generous line height (≈1.5), left-aligned ragged-right text, medium measure (50–75 chars), and *user control over size and spacing*. Reading preference is individual, so offer it, don't assume it. | Rello & Baeza-Yates (2013), *Good Fonts for Dyslexia*; British Dyslexia Association *Style Guide* | Medium-High |
| Pixel/monospace faces are the worst case for the users we most need to help: Press Start 2P has no lowercase, uniform advance widths and heavy strokes — letter crowding is a documented difficulty for dyslexic readers. Small, non-antialiased type (`-webkit-font-smoothing: none`) amplifies it. | BDA *Style Guide*; Rello & Baeza-Yates (2013); Stein/Crowding literature | Medium |
| Cognitive accessibility: plain language, one idea per sentence, no memory burden ("remember the 3 codes"), no time pressure, no unexplained numbers, visible state at all times. | W3C COGA TF, *Making Content Usable for People with Cognitive and Learning Disabilities* (2021 Note) | High |
| Adolescence is a **reward-sensitive** period (dual-systems model): reinforcement works, but so does over-justification — telling them "you'll get nothing" no, *giving* extrinsic rewards for what they'd do anyway can reduce interest; and comparison/leaderboards are the most reliable way to make a minority of teenagers feel bad. | Steinberg (2010) dual-systems; Casey & Jones (2010); Deci, Koestner & Ryan (1999); Orben & Przybylski (2019) on comparison | Medium-High |
| ADHD: reduce continuous distractors, keep feedback immediate, externalise time and location, minimise friction between "I want to study" and "I'm studying". Continuous ambient animation and non-dismissible motion are costs, not charm, for this group. | Barkley, *Taking Charge of Adult ADHD*; Dawson & Guare on executive function | Medium |
| Autism: predictability and control over sensory input (motion, sound, surprise). Unexplained audio cues and continuous particles are the standard failure. | Robertson & Simmons (2013), *The Sensory Profile in ASD*; W3C COGA | Medium |
| Reading level for ages 11–18: aim at a reading age of ~12–14, sentences under 20 words. Readability formulas (FKGL/SMOG) are crude and over-report on short UI copy — use them as a *flag*, not a gate. | W3C 3.1.5; Klare (review) | Medium |
| Minors' data: **COPPA** (US, <13, verifiable parental consent, data minimisation, no behavioural collection); **GDPR Art. 8** (age 13–16 by Member State, child-appropriate transparency under Art. 12 / Recital 38); **FERPA** (only bites if a school is the operator — file-local storage keeps FileQuest mostly out of scope); **India DPDP Act 2023 §9** — verifiable parental consent for *children* (<18), and §9(3) bars tracking, behavioural monitoring and targeted advertising aimed at children; §13 gives withdrawal, correction and erasure. | COPPA 16 CFR Part 312; GDPR; DPDP Act 2023 | High |
| UN CRC Art. 17 + General Comment 25: best interests, evolving capacities, and a child's right to expression/protection in the digital environment — parents should not be sole gatekeepers, but they must be able to consent. | UN CRC, GC25 (2021) | High |
| Culturally responsive pedagogy: the vocabulary of school (board, mark scheme, "MYP", "Class 10") and the language of the UI are part of who is included. A student's own note names are the primary content; the UI must not "correct" their words. | Gay (2010), *Culturally Responsive Teaching*; Ladson-Billings (1995) | Medium |
| Consent wording matters: describing *what* leaves the device, in the second person, at the moment of the decision, is what makes a consent valid (and is a recital-level requirement, not a nicety). | GDPR Art. 7 + Recital 32; DPDP §6 | High |

---

## 2. Current implementation audit

### 2.1 What already does the right thing (keep and protect)

| Present | Where | Why it matters |
|---|---|---|
| Profile is explicitly a *suggestion*, gated by a `chosen` flag | `src/lib/learnerProfile.ts:5-8, 234-268` | Matches "suggestion not verdict"; the engine stops guessing once the student decides. |
| Notes-derived signals are shown back with their source (`Noticed in your notes`) | `ProfilePanel.tsx:199-215` | Transparency: the student can see the inference, not just live with it. |
| Mastery states are words, not numbers or grades | `MASTERY_LABEL`, `learnerProfile.ts:274-280` | No percentage verdict on a child. |
| No streaks, leaderboards, friends, leagues or social comparison anywhere | `grep` over `src` for `leaderboard\|streak\|friend` → only unrelated hits | Removes the biggest documented wellbeing risk for this age group. |
| Keyboard play is first-class: WASD + arrows, `E` interact, `Tab` search, `Esc` close; `Tab` is deliberately *not* captured from inputs | `WorldScene.ts:296-330`, `WorldScreen.tsx:763-795` | A keyboard-only student can play without a mouse. |
| Focus moves into a dialog and is restored on close; `role="dialog"` `aria-modal` `aria-label` | `PanelFrame.tsx:98-133` | Screen-reader context and no lost focus. |
| File kinds are coded by glyph **+** `aria-label`, never colour alone | `KindBadge.tsx:6-15` | Correct pattern, already implemented. |
| Toasts are a live region (`role="status"`) | `Toasts.tsx:36-51` | The one path that announces success. |
| Typewriter and 9 CSS animation classes respect `prefers-reduced-motion` | `useTypewriter.ts:17-24`, `styles.css:678-692` | Partial but real — the DOM half of motion is handled. |
| AI is opt-in, off by default, says what is sent, key in keyring, one-button delete with confirm | `AiSettingsPanel.tsx:276-308, 388-389, 588-636` | Genuinely good consent design: off until asked, plain copy, reversible. |
| Fonts are bundled locally via `@fontsource` — no Google Fonts CDN call | `src/main.tsx:1-3` | No third-party leak of a minor's IP/UA on first paint. That is a *privacy* feature, not just offline. |
| Files are never modified; read-only model | README, `src-tauri` | Keeps the school-folder risk near zero. |

### 2.2 What fails these students today

**Typography and size (WCAG 1.4.4, cognitive load).**
- Body is `22px` VT323 but every panel then overrides it down: `text-[19px]`, `text-[18px]`, `text-[17px]` and `text-[15px]` are the actual reading sizes (`ProfilePanel.tsx:130,166,203`, `FileReader.tsx:146,176,189`). VT323 is a condensed pixel face — 17px VT323 has roughly the x-height of 11–12px of a normal sans.
- Labels are **Press Start 2P at 8–11px** with no lowercase (`.px-btn 11px` `styles.css:207`, `.px-btn-sm 9px` `:293`, `.px-btn-xs 8px` `:304`, `.world-hud-btn 9px` `:544`, `font-pixel text-[8px]` throughout `ProfilePanel`). "Biology ×", "Add", "Copy link", the HUD, and every field label are in this size. For a 13-year-old with low vision or dyslexia this is the hardest text in the app *and it is the text that controls the app*.
- `body { -webkit-font-smoothing: none; font-smooth: never }` (`styles.css:47-48`) is deliberate pixel crispness, but it removes antialiasing from already-thin strokes.
- Every size is a fixed `px` literal. The user's browser/OS font-size preference changes nothing, there is no in-app text-size control, and `src-tauri/tauri.conf.json` sets no `zoomHotkeysEnabled`, so Ctrl + / pinch zoom is not a supported escape hatch. Between those, low-vision students have **no supported way to enlarge text**.
- No reading-mode controls anywhere in `FileReader.tsx`: no size, no line-height, no letter-spacing, no dyslexia/plain-font choice, no dark/cream toggle. The reader is a single fixed style (`max-w-[640px]`, 17px body).

**Colour and contrast (WCAG 1.4.3 / 1.4.11).** Ratios computed against the actual CSS variables:

| Pair | Ratio | Verdict |
|---|---|---|
| `text-ink/45` URL on parchment — `ProfilePanel.tsx:262` | **2.65** | Fails badly at 15px |
| `text-ink/55` signal source — `ProfilePanel.tsx:208` | **3.44** | Fails 4.5:1 |
| `text-ink/60` — `ProfilePanel.tsx:143` | **3.96** | Fails |
| `text-deep/70` on amber header — `SetupScreen.tsx:95` | **3.99** | Fails |
| `.px-btn-danger` rose + parchment — `styles.css:264-269` | **3.26** | Fails — on *"Yes, delete AI data"* |
| `.px-btn:focus-visible` amber-bright on parchment — `styles.css:233-236` | **1.63** | Fails 1.4.11 (3:1) |
| `.pixel-input:focus` ring amber on `#fbf0d8` — `styles.css:336-340` | **2.36** | Fails 1.4.11 |
| `STATE_COLOR` on parchment: unstarted / starting / solid / mastered — `ProfilePanel.tsx:23-29` | 2.64 / 2.12 / 2.50 / 5.09 | 3 of 5 fail the 3:1 non-text rule |
| `moss` world-growth bar fill — `ProfilePanel.tsx:236` | 2.50 | Fails 3:1 |

`pixel-input { outline: none }` (`styles.css:329`) means the failing shadow ring is the *only* focus cue. A student tabbing through the profile on a bright laptop screen cannot see where they are.

**Motion (distractor / vestibular).** The CSS half is handled; the **game** half is not. `grep matchMedia src` returns exactly one hit, `useTypewriter.ts`. Meanwhile `WorldScene.ts:906` runs an always-on dust particle emitter, `:647/:788/:820/:832` run idle-wander tweens for every NPC, `:1543` runs a click-to-move tween, and the camera constantly follows the player. Under `prefers-reduced-motion: reduce` the village still moves. For ADHD (distraction) and autistic/vestibular users this is the wrong way round: the *decorative* DOM animations stop, the *continuous* canvas animation continues.

**Sound.** `sound.ts:14` defaults to **on** (`!== "off"`), with only a global on/off in the pause menu, no volume, and an `error` cue built from two sawtooth tones at 165–220 Hz (`sound.ts:81-84`). Sound should not be the default state of a study app a student opens at 10pm, and a harsh buzz is the worst possible cue for a sensory-sensitive or anxiety-prone user.

**Accessibility semantics still missing.**
- No focus trap. `PanelFrame` focuses the dialog and restores focus on close, but Tab walks straight out of the modal into the HUD behind it.
- Only 3 `aria-live` regions in the whole app. Quest completion, "knowledge piece gained", credits earned, and mastery changes are silent to screen readers.
- Both progress bars are `aria-hidden="true"` with no `role="progressbar"` / `aria-valuenow` (`ProfilePanel.tsx:233, 250`) — the only accessible value is a low-contrast 8px label.
- Two `aria-valuenow` usages exist in the whole repo (unrelated screens); the pattern is not applied to the profile, the most data-dense screen.
- The Phaser canvas is opaque to assistive tech. The real accessible path to content is `Tab` → search listbox → reader, and it *is* documented in one hint (`trial.ts:30`) — but nowhere on first run.
- Zero accessibility tests: no axe, no keyboard e2e, no reduced-motion screenshot test.

**Language and localisation.**
- `SUBJECT_PATTERNS` already recognises `हिंदी` (`learnerProfile.ts:69`), but nothing else is ready: `index.html:2` pins `lang="en"`, there is no per-string language marking, no `dir`/RTL support, and no bundled font covers Devanagari — Press Start 2P and VT323 are Latin-only, so a Hindi note title silently falls back to an arbitrary system font. `text-transform: uppercase` (`.px-btn`, `.font-pixel` labels) is a no-op in Devanagari and harmful in Arabic/Urdu.
- No i18n layer at all: every string is inline in JSX.

**Learner-profile tone.**
- Mostly right, two dings. (a) `Profile 38% complete` (`ProfilePanel.tsx:143`) scores a child's identity — "38%" reads as a verdict on them, and the completion max is unreachable without answering every field. (b) `updateProfile` sets `chosen: true` on *any* patch (`learnerProfile.ts:198`) and `SetupScreen` calls it on `onChange` of the selects (`SetupScreen.tsx:69-75`), so a student who clicks the board dropdown and accidentally lands on "IB" permanently switches off note-based suggestion — the profile can no longer correct itself.

**Safeguarding and minors' data.**
- No age field, no age band, no under-18 path anywhere. Enabling a **cloud** provider sends excerpts of the student's school files off the device (`AiSettingsPanel.tsx:293-297` says so, in fair terms) with no "if you are under 18, ask a parent or guardian" line — which is precisely what DPDP §9 and GDPR Art. 8 require before a minor's data is processed.
- 12 `localStorage` keys exist (`filequest.*`), including `recents`, `favourites` with full `absolutePath`, and the profile. There is **no single "your data" screen, no export, and no delete-my-profile**; `delete_ai_data` covers AI artefacts only. The erasure/portability right (§13 / Art. 15/17) is only half-implemented.
- The `goal` free-text field (120 chars, `ProfilePanel.tsx:170`) invites "Prepare for December mock exams" but never says *don't type your name or your school*. Same for subject chips and the note title field.
- The profile hands the student a **Google search URL built from their curriculum + subject** (`learnerProfile.ts:425-434`). It only copies a link, but the destination is a general search engine — for a 12-year-old a named, curated, offline-safe page (NCERT, BBC Bitesize, Khan Academy — all already in the list) is the better default; ideally make the search link opt-in rather than the generic fallback.
- `suggestedResources` is one click of "Copy link" away from a browser; nothing warns that the link embeds their subject string.
- No privacy notice file in `docs/` and no in-app privacy page — the guarantees live only in `README.md:49`.

---

## 3. Suggestions (prioritised, evidence-grounded)

### [H] Must fix in v0.5.0 — cheap, high impact, non-negotiable for a minors' product

1. **Add a reading/appearance control, starting with the reader.** `FileReader.tsx`: a 3-step size control (S/M/L), a line-height toggle (1.4 / 1.7), and a font toggle (pixel / plain system sans). Persist to a new `filequest.appearance.v1` key through `safeSet` in `storage.ts`. Evidence: WCAG 1.4.4 + 1.4.12; Rello & Baeza-Yates (2013) show the *typeface* is an individual preference, so ship the choice rather than picking one for the student.
2. **Raise the minimum text size.** `styles.css`: `.px-btn-xs` 8px → 10px, `.px-btn-sm` 9px → 10px, `.px-btn` 11px → 12px, `.world-hud-btn` 9px → 10px, and floor every `text-[15px]`/`[17px]` in `ProfilePanel.tsx` and `FileReader.tsx` at 18px (reader body 20px). In exchange, drop the pixel font from *labels* (use VT323 at 1.25× for field labels, keep Press Start 2P only for titles/wordmarks). Evidence: BDA *Style Guide*, WCAG 3.1.5.
3. **Fix the five contrast failures** listed in §2.2. The 30-second version: replace `text-ink/45`→`text-ink/70`, `ink/55`→`ink/70`, `ink/60`→`ink/70`, `deep/70`→`deep`, `.px-btn-danger` → `#e0596c`-family with ink text, and `.px-btn:focus-visible` → `outline: 3px solid var(--fq-ink); outline-offset: 3px` (dark ring on parchment = 12.7:1). Put the light focus ring and the dark focus ring both in `styles.css` so the pattern is one place.
4. **Add a "Reading & motion" section to the pause menu**, mirroring the existing `Sound: On/Off` row: *Text size · High contrast · Reduce motion · Sound*. Wire the three new prefs into `styles.css` as `body[data-reduce-motion]` / `body[data-contrast]` overrides and have `WorldScene.ts` read the same flag so dust/NPC tweens stop. Evidence: ADHD/autism sensory loading; WCAG 2.3.3.
5. **Make reduced motion cover the game.** In `WorldScene.ts`, guard the dust emitter (`:906`) and the wander tweens (`:647, 788, 820, 832`) with a single `reducedMotion()` helper that checks the stored pref *and* `matchMedia("(prefers-reduced-motion: reduce)")`. One helper, five call sites.
6. **Default sound to off, and soften the error cue.** `sound.ts:14` → treat missing key as off; change the sawtooth pair to a single short triangle. Add a volume row if time permits.
7. **Add the under-18 line to cloud-provider consent.** `AiSettingsPanel.tsx` near line 294: *"If you are under 18, ask a parent or guardian before turning this on."* One sentence, and it is the difference between a defensible and an indefensible consent flow (DPDP §9, GDPR Art. 8).
8. **One "Your data" screen.** New small panel (or a section in `ProfilePanel`) that (a) lists the 12 `filequest.*` keys with plain descriptions, (b) offers *Delete my profile*, *Delete my recents and favourites*, (c) links to the existing *Delete all AI data*. Persist nothing new; this is mostly `localStorage.removeItem` behind a confirm, matching the pattern already used in `AiSettingsPanel.tsx:607-636`.
9. **Focus trap + progressbar semantics.** `PanelFrame.tsx`: on Tab, wrap at the last/first focusable child. `ProfilePanel.tsx`: give both bars `role="progressbar"` + `aria-valuenow/min/max` + `aria-label` and drop `aria-hidden`.

### [N] Next — meaningful, slightly more work

10. **Announce state changes.** Add one `aria-live="polite"` region to `WorldScreen.tsx` (a sibling of the toast host) for "Quest complete", "New knowledge piece", "Credits earned". Today a screen-reader user gets no event feedback at all.
11. **Reading-level pass over the longest strings.** Target: ≤ 20 words per sentence, no clause stacking. Worst current strings are in `ProfilePanel.tsx:130-138` and `AiSettingsPanel.tsx:588-597`. Add a CI check that flags any JSX string > 25 words.
12. **Localisation scaffolding, even if only Hindi ships.** Add `src/lib/i18n.ts` with a `t()` that returns English by default, add `lang`/`dir` props to any dynamic string container, add a Devanagari-capable fallback to `--font-body` (e.g. `"Noto Sans Devanagari"` after `@fontsource`), and stop `text-transform: uppercase` on strings that may not be Latin. Evidence: D4 localisation question; Spanish/Arabic/Hindi are the realistic next three for a global hackathon audience.
13. **Make the profile correctable again.** Rework `updateProfile` so `chosen` is only set by an explicit "Use this" confirmation, not by any `onChange` (`learnerProfile.ts:198`, `ProfilePanel.tsx:83-95`, `SetupScreen.tsx:69-75`). Replace `Profile 38% complete` with a neutral `Profile set up` / `Using auto-detection` state.
14. **Replace the Google-search suggestion with curated links** (`learnerProfile.ts:425-434`), reusing the already-curated NCERT / Bitesize / Khan entries. If a search link stays, label it *"opens a search in your browser"* and make the query not include the grade.
15. **Say what not to type.** Add "Don't include your full name or school" to the `goal` field help text in `ProfilePanel.tsx:166-175`, and to the note-title field.
16. **Target size.** Audit every `.px-btn-xs` for the 24×24 minimum (WCAG 2.5.8): 8px font + 5px padding + 2px border is ~26px tall but the horizontal padding of 7px gives widths that can dip below 24px for one-character labels. Bump padding rather than font.
17. **A short in-app privacy notice verbatim in the pause menu** ("Your notes stay on this computer. Nothing is sent anywhere unless you turn on AI"), which is currently only in `README.md:49`. Cheap, and it is the single thing a parent will look for.

### [L] Later / nice to have

18. **Read-aloud for the reader** (Web Speech API, offline on Windows). Biggest single win for dyslexia, but the largest effort and WebView2 voice availability varies; prototype behind a flag.
19. **Age band at first run** (Under 13 / 13–17 / 18+), used only to change the consent copy (adds a guardian-consent step for the first band) — *not* to change tone or features. Keep it optional and local.
20. **Devanagari/RTL full pass** with a language switch, RTL layout mirroring, and mirrored sprites/prompts.
21. **A "quiet mode"** that suppresses all decorative motion and particles for a study session.

---

## 4. Grounding comments (paste-ready)

**`src/styles.css`** — above the `.px-btn` block:
```css
/* D04 (WCAG 1.4.3/1.4.11, BDA style guide): label text must not fall below 10px
   Press Start 2P and interactive text must clear 4.5:1 on its own background.
   Focus rings are ink-on-parchment (12.7:1) — amber rings fail 3:1. */
```

**`src/styles.css`** — above `.px-btn:focus-visible`:
```css
/* D04: this outline is the ONLY focus cue on parchment surfaces
   (.pixel-input sets outline:none). Amber-bright on parchment is 1.63:1 —
   below the 3:1 non-text minimum. Keep it ink. */
```

**`src/lib/learnerProfile.ts`** — on `PROFILE_KEY`:
```ts
/** D04: local-only learner data. 12 `filequest.*` localStorage keys exist —
 * a single "your data" screen must be able to list and delete all of them
 * (GDPR Art.17 / India DPDP Act 2023 s.13). No names, no school names. */
```

**`src/lib/learnerProfile.ts`** — on `profileCompleteness`:
```ts
/** D04: a completion score over a student's identity reads as a verdict.
 * Prefer binary "set up / auto-detecting" states; never a percentage. */
```

**`src/components/FileReader.tsx`** — above the article:
```tsx
{/* D04: reading is the core task. Sizes/spacing here are fixed px, so the
    OS font preference does nothing — the reader needs its own size,
    line-height and font controls (WCAG 1.4.4, 1.4.12; Rello 2013). */}
```

**`src/game/scenes/WorldScene.ts`** — above `setupInput` / the dust emitter:
```ts
// D04: prefers-reduced-motion is honored in CSS (styles.css) and in
// useTypewriter, but NOT here. Continuous dust/NPC tweens are a distractor
// for ADHD and a vestibular trigger. Check the stored pref + matchMedia.
```

**`src/lib/sound.ts`** — above `isSoundEnabled`:
```ts
/** D04: sound defaults to on. For a study app opened at 10pm by a
 * sensory-sensitive or anxious student, silence is the safer default;
 * opt in, and keep the error cue soft (single short triangle, no sawtooth). */
```

**`src/components/AiSettingsPanel.tsx`** — above the "When enabled, document excerpts…" paragraph:
```tsx
{/* D04/DPDP s.9 + GDPR Art.8: if the student is a minor, a guardian must
    consent before file excerpts leave the device. Say so in the copy —
    consent that a 13-year-old cannot legally give is not consent. */}
```

**`src/components/PanelFrame.tsx`** — above the focus effect:
```tsx
// D04: focus is moved in and restored, but Tab is not trapped — it escapes
// to the HUD behind the dialog (WCAG 2.4.3). Wrap at the last focusable child.
```

**`src/components/ProfilePanel.tsx`** — above `STATE_COLOR`:
```ts
/** D04: bars carry a text label too, so colour is not the only cue — but
 * unstarted (2.64:1), starting (2.12:1) and solid (2.50:1) fail the 3:1
 * non-text minimum on parchment. Darken, and add role="progressbar". */
```

---

## 5. Checks and metrics

**Automated (add to the existing gates).**
- `@axe-core/playwright` on five surfaces — Setup step 1, Learner Profile, Pause menu, FileReader, AiSettingsPanel — assert **0 critical/serious** violations. Fails CI on regressions.
- A tiny contrast unit test (`tests/contrast.test.ts`) that asserts the nine pairs in the §2.2 table against `getComputedStyle` in the e2e browser, or computes them from the CSS variables in Node. Fast, catches the exact regressions that matter.
- Keyboard-only e2e: `Tab` → search → open note → read → `Esc` → `Esc`, mouse never touched (Playwright `page.keyboard` only). Assert focus is visible at every step and that Tab cannot leave an open modal.
- Reduced-motion e2e: run with `reducedMotion: 'reduce'`, assert no `.sparkle`/wander tween is scheduled and no Phaser particle emitter is active.
- A guard test asserting **no `fetch`/`XMLHttpRequest`/`http(s)://` in `src/**` outside the AI provider layer** — protects the "nothing leaves the device" promise (also D16's job).
- Text-size floor test: a source scan for `text-\[(\d|1[0-6])px\]` and `font-size: ([0-9]|1[0-6])px` — fail on new sub-17px body text.
- Word-count test on JSX string literals: flag anything > 25 words (reading-level proxy; crude but catches bloat).

**Manual / human.**
- Colour-blind simulation (deuteranopia + protanopia) over the mastery and world-growth bars — the text label must remain sufficient.
- Walkthrough with Windows Narrator / NVDA on the Profile panel: can a student learn their curriculum, subjects, knowledge count and next topic without seeing the screen?
- Read-aloud test: a 200-word note read at default size vs. the new large size — time and comprehension (recall of 3 facts).
- **Consent comprehension check** with 4–5 students aged 12–16: show the AI-settings screen and ask two questions — "Does FileQuest send your notes anywhere?" and "Who can see your notes?" The measure is not opinion, it is whether the copy produced the right belief. Anything below 4/5 means the copy fails and needs rewriting.
- Guardian read-through of the "Your data" screen: can a parent find and delete everything in under a minute?

**Product metrics (local only, never uploaded).**
- Time-to-first-note with keyboard only; number of sessions with sound on; proportion of students who change text size from the default (a high number means the default is wrong for them); profile `chosen` rate vs. auto-detect acceptance.

---

## 6. Open questions and risks

1. **How much pixel identity can we spend?** Every accessibility fix above costs some of the 8-bit look (larger type, darker amber, a plain-sans option). We need an explicit decision on whether the *reading surface* may break the pixel style. Recommendation: the reader breaks it; the village does not.
2. **Do we ship an age band at all?** Adding one is a small step toward real compliance (guardian consent for <13 in the US, <18 in India) but it also creates a data point we must then delete. An alternative is to treat the app as *not directed at children under 13* in the COPPA sense — but our own D4 says school students, so the ambiguity is unresolved.
3. **No parent-facing artefact.** There is no letter, notice or export a parent can read. That is the single most likely thing a school or a judge asks for. `docs/` has no privacy policy.
4. **Google search URLs** in `suggestedResources` are a soft violation of the "nothing leaves the device" story, even if only copied, and they put a minor on a general search engine from an app that claims to be safe. It should not be the default fallback.
5. **The canvas is a fundamental accessibility ceiling.** Everything in the village (spatial navigation, the map, NPCs) is invisible to a screen reader. Accepting that the *accessible* path is Tab → search → reader means that path must be discoverable on first run — today it is one grey line in `trial.ts:30`. If it stays buried, we are only accessible on paper.
6. **Devanagari is one string deep** (`हिंदी` in `SUBJECT_PATTERNS`). Half-supporting Hindi is worse than not claiming it: a student in India sees their own note titles rendered in a fallback font with impossible uppercase labels. Either commit a font fallback + `lang` in v0.5.0 or remove the pretence.
7. **`chosen` flag brittleness** (`learnerProfile.ts:198`) means the "suggestion, not a verdict" promise can be silently voided by a mis-click. That is a trust bug with a legal-sounding name ("the profile is wrong and I can't fix it") and it is two lines to fix.
8. **Sound default-on** is a one-word change that affects every user's experience; it should be decided deliberately, not inherited.
9. **Over-justification risk in the reward system** sits here and in D02 — credits, the shop and daily quests are all fine, but a D4 reviewer should watch for pressure (a "3-day streak" appearing later). We currently have none; keep it that way.
