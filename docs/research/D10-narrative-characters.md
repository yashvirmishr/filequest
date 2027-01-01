# D10 — Narrative, character & dialogue design

**Question.** Do the four villagers read like *people with jobs and voices*, or four skins over the same helpful assistant? Is
the Archivist tutorial teaching or dumping? Does the *Undertale* frame (typewriter box, `*` lines, heart cursor) earn its
keep — and where does "cozy" start to patronise a 17-year-old at 10pm?

**Read for:** `src/components/{ArchivistTutorial,QuestMasterDialogue,JanitorDialogue,ClerkDialogue}.tsx`,
`src/components/useTypewriter.ts`, `src/lib/{questmaster,janitor,clerk,villageCharacters,npcTasks,regionTutors,trial}.ts`,
`src/styles.css:686-810`, `docs/wiki/Controls.md`. No code edited for this brief.
**Tags:** `[H]` do first · `[N]` needs a pilot/decision · `[L]` longer-horizon.

---

## 1. What the evidence and craft say

- **Story lives in architecture** (Jenkins, *Game Design as Narrative Architecture* 2004): evocative space (a building that *is* your Chemistry folder), enacted (pressing E on a book), embedded, emergent. FileQuest does all four spatially, then adds a fifth load — spoken exposition — in the tutorial. Jenkins' advice: let the space explain itself. *High as analysis, unfalsifiable.*
- **Dialogue carries want, not information** (McKee, *Dialogue* 2016; Truby 2007). On-the-nose speech kills the illusion; a speaker needs a **want**, an **obstacle** and a **voice** (diction, rhythm, what they refuse to say). Truby's *mentor* is a function: give a gift and a limit, then leave. **Interactive speech is a spotlight** (Crawford 2005; Murray 1997) — read in fragments at cursor speed, so budget *lines*, not words: 1–2 sentences per beat, one idea per beat, a choice on it.
- **Character is a function** (Propp 1928; Vogler 1992; Salen & Zimmerman 2004): each member owns one verb. Current mapping — Archivist/Questmaster = Mentor+Herald, Clerk = Herald, Janitor = Helper. **The Trickster is missing:** nobody adds friction. *High as craft consensus.*
- **Mentor research.** *Cognitive apprenticeship* (Collins, Brown & Newman 1989) prescribes modelling → coaching → scaffolding → **fading**; the fade is the pedagogy. *Wise-feedback* trials (Yeager et al., *PNAS* 2019, N≈12,000) show brief, personal, autonomy-supportive framing moves behaviour where "you must work harder" does not; controlling language predicts reactance. *High for the pattern, medium for effect size.*
- **Anthropomorphism works whether you intend it or not** (Nass, Steuer & Tauber 1994). Norman's *Emotional Design* (2004) splits visceral / behavioural / **reflective**: the 4px-white `.qm-box` is strong visceral, the `[E]` hints are behavioural, "the village grows with your knowledge" is the reflective hook — the only one that needs a *voice*. Komp Lindgaard et al. (2016): warmth without **competence** lowers adoption, and warmth *surprised by routine failure* reads as incompetent — exactly the risk in our error copy.
- **Undertale's conventions,** since we borrow the look: (1) `*` prefix, `* *` for player speech; (2) typewriter ~30–40 chars/s; (3) **instant skip on any input**; (4) `♥` cursor, never mouse-only; (5) emotion carried by breaks, ellipses, case; (6) beats of silence as punctuation; (7) short one-word names on a monochrome palette. We have (1), (4), (7); we lack (2)'s pace, (3) entirely, and (5)–(6).
- **Cozy has a ceiling.** Cozy (Animal Crossing, Stardew) works because stakes are *low but real* and the warmth is unconditional, **not flattering**. A world that praises everything reads as *edutainment* and tells a 16-year-old the product thinks they are 9. Cozy is a tone, not a licence to remove friction.
- **Tone / inclusive language (medium–high).** Plain, warm, concrete beats effusive praise; "you" for the player, "we" sparingly; no gendered endearments, no ability/class/diagnosis implications; hold the British/Indian English already in the build (`organise`, `colour`); keep *implementation* words out of UI copy. **Age-appropriateness (high):** the written risk is not inappropriate content but **talking down**.
- **Parasocial / ethical.** A character who "remembers your work" and "checks in" is a relationships-shaped surface. Two duties: **honesty** (the check-ins are templates, not understanding — the copy must never imply otherwise; it currently does not, keep it that way) and **no obligation** (no streak guilt; closing the app must never feel like disappointing a person). An AI-backed persona must never claim to have read files it has not.

---

## 2. Current implementation audit

**The scripts, verbatim.** `ArchivistTutorial.tsx` STEPS — 5 beats, 112 words:

> `* Ah — a new keeper of notes. Welcome to your village. I am Archivist Wren, and this is your first day.`
> `* Villagers live here too. The Clerk knows what to study next. The Janitor keeps the library tidy. The Questmaster hands out errands for credits.`
> `* I will not keep you long. I have one small trial for you — three simple deeds. Do them and the village will remember your first day.`

- `villageCharacters.ts` — the *entire* stated characterisation of two NPCs: `Janitor Juniper / "Keeps your library tidy — read-only, always"` and `Clerk Quill / "Knows what to study next"`.
- `questmaster.ts` check-ins: `You've finished "Turn three pages". Tell me, and I'll seal the credit for it.` · `Ah, traveller. Your notes are waiting, and today's pages are blank. What shall we do?` · `You've gathered 6 knowledge pieces; photosynthesis is the freshest.`
- `JanitorDialogue.tsx` / `npcTasks.ts`: `* Ah, hello there. I keep the library tidy — and I never touch a single file myself.` → `⚒ Hand Juniper the job: sweeping the plaza` → `* Right away! I'll sweep around and count every duplicate for you.`
- `ClerkDialogue.tsx` / `clerk.ts`: `* Welcome! I keep things in order around here. Here is what I would pick up next.` · `It is next on your study list, waiting patiently.` · `Put it on your study list before it gets buried again.`
- `regionTutors.ts`, never spoken in a box: `* Quiet in the stacks. I know these shelves well — shall I quiz you on what you've filed?`

**Voice distinctness — the weakest dimension.** Wren, Juniper and Quill share one shape: greet → describe self → offer. Swap the name and nothing breaks. The "Ah" tic opens **three of four** NPCs (`Ah — a new keeper`, `Ah, traveller`, `Ah, hello there`) — one writer's habit, not a voice. Juniper's read-only refrain (`I never touch a single file myself`, `that part stays in your hands`) is the only place anyone has a *want that resists the player*, and the best characterisation in the app. **Nobody has a refusal, a preoccupation or a quirk:** Quill never says a note is a bad idea; Juniper never mentions the folder you have ignored for months. `regionTutors.ts` is the best-written copy in the repo (specific, one line, real diction) and is never rendered in dialogue. And `Archivist Wren` vs `Questmaster Wren`: the scope says one person with two roles, but beat 4 speaks of "the Questmaster" as a third party and the reveal never happens — a lost beat that currently reads as a naming inconsistency.

**Warmth and register.** Genuinely good: no exclamation storms, no emoji, no "well done!!", praise is specific and quiet (`Your record is growing nicely.`). `pluralize()` / `joinList()` produce natural, non-generated sentences (`Today you've logged 2 notes read and 1 study item sealed.`) — the best craft decision in the codebase; keep it. Two leaks into **implementation register**: `about 4.2 MB reclaimable` in the Janitor choice subline, and `* My broom got stuck: {error}` / `* A ledger fell on my foot: {error}` — charming frame, raw jargon after the colon.

**Length and reading level** (Flesch-Kincaid over the real string tables):

| Script | words | FK grade | FRE | 3+ syll | longest line |
|---|---|---|---|---|---|
| Archivist tutorial (5 beats) | 112 | **3.3** | 84 | 7.1 % | **28 words** |
| Questmaster check-ins | 244 | 3.4 | 83 | 5.3 % | 18 |
| Janitor lines | 131 | 3.9 | 81 | 6.1 % | 24 |
| Clerk lines | 118 | 3.9 | 82 | 10.2 % | 19 |

**Reading level is not the problem; it is too low.** FK 3.3 is a grade-3 reading age, and low reading level + zero friction + brass-horn friendliness is the recipe for "this is for kids". Target **FK 5–7 / FRE 70–80** — effortless for an ESL reader, no longer childlike. Beat length is right except **beat 4**: a single 28-word sentence that pre-announces three NPCs the player has not met. That is the exposition dump — it *names* characters instead of letting the player meet them.

**Onboarding explanatory burden ≈ 9 surfaces** on first run: 5 tutorial beats + 3 hint bullets + a 3-item trial card + `WorldScreen`'s `Next: {trialStep.next.label}` hint. `trial.ts`'s own header states the correct principle — *"the player learns the core verbs by doing them instead of reading a tour"* — and the tutorial card contradicts it by listing all three steps up front. The order is inverted too: `note` → `region` → `villager` asks the harder verb before its prerequisite.

**Typewriter timing.** `useTypewriter(text, speedMs = 14)` = **71 chars/s**. Measured: tutorial's longest line 2.03 s, Juniper's greeting (154 chars, two `\n` lines as one string) 2.16 s, a check-in 1.4 s. Undertale runs 30–40 chars/s and general UI guidance 20–50, so we are 1.5–2× too fast to feel like a voice and 3–4× too slow to skip — the uncanny middle. **No skip**: nothing but `prefers-reduced-motion` completes the reveal, breaking an Undertale convention and WCAG 2.2.2 in spirit. **Applied inconsistently**: the hook appears in exactly 2 components (Janitor, Clerk); Wren's tutorial and the Questmaster — the most-read scripts — render instantly, so the signature feel is missing where it matters most. The hook keys on `text`, so the Janitor's `greeting` (recomputed whenever `handled` changes) **re-types itself in the background** after every "Mark handled". And there is no punctuation rhythm (no dwell after `.` `—` `…`).

**Quest framing — the largest structural gap.** `preMadeQuests` gives `Turn three pages` / `Open and read three different notes today.` / reward 15, and `Seal two notes` / `Finish two notes on your study list.` The verbs *are* nicely diegetic (turn, seal, ask the library), but there is **no stake and no reason**: why does the village need three pages turned? Jenkins would make the reward architectural — a lamp lit, a plot unlocked — and have Wren *say* the consequence. That sentence does not exist. `Trial of the First Note` is the best storytelling in the app and is only a `<div>` label plus a toast string (`WorldScreen.tsx:228`).

**Repetition.** `selectCheckIn` rotates deterministically and never repeats back-to-back — correct engineering. But the pool is ~12 templates and the strings are identity-free, so by the fifth conversation Wren has nothing new to say; `checkInCount` is persisted and unused for voice. Janitor and Clerk greetings have **exactly 2 forms each** (has-clutter / no-clutter), so visits two and three are verbatim identical — the most likely place a player notices "this is a script".

---

## 3. Deep-rooted suggestions (prioritised)

### [H] 1 — Give each villager a want, a refusal and a cadence — then write to the rule

| NPC | Want | Refusal / friction | Cadence |
|---|---|---|---|
| **Archivist Wren** | to see the village *remember* | will not praise a click; unfinished = "still waiting" | short declaratives, one em-dash, no `!` |
| **Questmaster Wren** | one thread at a time | refuses a 4th quest while 2 are open | archaic-village: settled, sealed |
| **Janitor Juniper** | to make things *findable* | physically never deletes — repeats it | blunt, physical; broom/plaza verbs |
| **Clerk Quill** | the *right* thing in front of you | admits when there is nothing to do | bookkeeping: filed, queued, on the ledger |

```
- "* Welcome! I keep things in order around here. Here is what I would pick up next."
+ "* Four things queued. I'd take the first — the rest can wait on the shelf."
- "It is next on your study list, waiting patiently."
+ "It's next on the list. Nothing dramatic. It's just next."
- "* Spotless! No duplicates, dusty old notes, huge files or empty folders. I'll just sweep the plaza."
+ "* Nothing to tidy. No copies, no dust, no bricks of a file. I'll sweep the plaza and leave you to it."
```

### [H] 2 — Typewriter: 32 ms/char, punctuation dwell, and *any input completes the line*

`useTypewriter.ts`: default `speedMs = 32` (≈31 chars/s) plus the map below; export `skip()` that `JanitorDialogue` /
`ClerkDialogue` call from `onKeyDown`/`onMouseDown` on `.qm-box`; then apply the hook to the **tutorial and Questmaster**
(~6 lines) — that is where the feel is missing.

```ts
// Extra dwell after punctuation so the box reads like a voice, not a printer.
const PAUSE_TICKS: Record<string, number> = { ".": 4, ",": 2, "—": 3, "…": 5, "?": 4, "!": 3 };
```

### [H] 3 — Cut the exposition beat; let the village teach (and fix the trial order)

Replace `ArchivistTutorial.tsx` STEPS[3], drop the `trialIntro` card so `WorldScreen`'s existing one-line hint carries it,
then reorder `TRIAL_STEPS` to `region` → `note` → `villager`. First-run surfaces drop from ~9 to ~5:

```
- "* Villagers live here too. The Clerk knows what to study next. The Janitor keeps the library tidy. The Questmaster hands out errands for credits."
+ "* Others live here too. You'll meet them — the one who knows what to read, the one who keeps things clean, and me, when I'm off duty."
```

### [H] 4 — Frame every quest with a consequence, not a count

```
+ why: "Three pages and the lamp on the west plot gets lit."
+ "* Do it and the village keeps the light on. I'll be here."
```

### [N] 5 — Make the Archivist → Questmaster transition *the* story beat

One tutorial line turns a naming inconsistency into the best moment in the game; the payoff slot already exists (the
trial-complete toast):

```
+ "* When you're ready, the errands are mine too. Same face, longer list. The Questmaster is what you'll call me then."
```

### [N] 6 — Vary greetings by visit count, and let one of them be friction

`checkInCount` is already persisted; key Janitor/Clerk greetings on `visit = 0 | 1 | 2+`:

```
janitorVisit2: "* Back again. The same three copies are still here — I'm not the one who gets to bin them."
```

### [N] 7 — Make error copy warm *and* competent

```
- "* My broom got stuck: {error}"
+ "* My broom got stuck — the shelves wouldn't open for me."
+   "({error}) Try again, or leave it until the plaza's quiet."
```

Same shape for `"A ledger fell on my foot: {error}"`; change `about 4.2 MB reclaimable` → `about 4.2 MB you could get back`.
And promote `regionTutors.ts` to spoken dialogue — the best-written copy in the repo is currently tooltip-level; render the
tutor's `greeting` in the `qm-box` before the drill, and let the drill be the beat after.

### [L] 8 — A voice guide (`docs/wiki/Voice.md`)

The §3.1 table, the FK 5–7 target, banned registers (edutainment praise, jargon, exclamation storms, streak guilt), the `*`
prefix rule (narrator `*`, player `* *`), the typewriter spec, three bad→good pairs. Every future string — human or AI — is
checked against it; the only suggestion here that keeps working after the demo code is refactored.

### [L] 9 — Keep AI quest text in voice by *composition*, not free generation

Keep `parsePlayerQuest` as the deterministic scaffold (title/kind/target/reward); let AI rewrite only the flavour line, ≤22
words, post-validated: reject `!`, reject second-person commands, reject any number that contradicts `target`. Mechanics
are then never AI-authored.

---

## 4. Grounding comments (paste-ready)

```ts
// src/components/useTypewriter.ts
/**
 * Undertale-style dialogue reveal. Two conventions are non-negotiable:
 *   1. ~30 chars/s with extra dwell on punctuation, so the box reads like a
 *      voice rather than a printer (Undertale runs 30-40 chars/s).
 *   2. ANY input completes the line instantly - a player who types ahead must
 *      never be made to wait for the animation (WCAG 2.2.2 in spirit).
 * prefers-reduced-motion still renders the full text on the first frame.
 */
```

```ts
// src/components/ArchivistTutorial.tsx  (above STEPS)
// First-run mentor script. One idea and <= 20 words per beat: the player is
// here to act, not to read (Jenkins 2004 - the space explains itself; McKee -
// speech carries want, not information). Wren models the verbs, hands out the
// trial, and FADES (Collins et al. 1989). If a beat needs a hint bullet to be
// understood, the beat is wrong.
```

```ts
// src/lib/questmaster.ts  (above checkInCandidates)
// Every string here is Wren speaking, and she must never sound like a
// notification. Invite, never oblige (no "you must" / "don't forget"); praise
// the act, not the person; no streak guilt - closing the app must not feel
// like disappointing someone. She never claims to *understand* the work: she
// counts it. Targets: FK grade 5-7, <= 20 words, one em-dash max.
```

```ts
// src/lib/janitor.ts  (above CLUTTER_LABEL)
// Juniper's vocabulary. Blunt, physical, proud of the broom; his one refusal
// is that he will never delete, move or rename a file, and he repeats that
// rather than apologising for it. Labels are shouted badge text - the spoken
// lines live in JanitorDialogue and stay under 20 words.
```

```ts
// src/components/{Janitor,Clerk}Dialogue.tsx  (above `greeting`)
// Two forms is the floor, not the target: key further variants on the
// persisted visit count so a third visit is not a verbatim repeat. Juniper is
// blunt and physical (plaza, broom, tidy); Quill uses bookkeeping verbs only
// (filed, queued, on the ledger). Neither re-explains the village.
```

```markdown
<!-- docs/wiki/Controls.md, under "Village characters" -->
> Tone note: villagers never scold and never flatter. They invite ("shall we…"),
> count what you did, and stop. Read new copy out loud before merging; if it
> sounds like a notification, rewrite it.
```

---

## 5. Checks and metrics

**Automated (fits the existing vitest surface):** (1) **Reading-level gate** — run `STEPS`, the Janitor/Clerk greetings,
`checkInCandidates` for a synthetic state and `TASK_DEFS` through a syllable counter; assert `5.0 <= FK <= 7.5`,
`FRE >= 70` (today's 3.3 passes only because the gate does not exist yet). (2) **Line-length gate** — every speaker line ≤
20 words and ≤ 2 sentences (beat 4 fails). (3) **Register lint** — no dialogue string matches
`/\b(must|you need to|don'?t forget|streak|hurry|failed)\b/i`, and no line contains two `!`. (4) **Voice-swap test** — each
greeting must contain a lexicon token unique to its speaker (`plaza|broom|tidy` / `list|ledger|queued|filed` /
`settled|sealed|trial`); if a line could be said by anyone, it fails. (5) **Typewriter contract** — mount, advance 3 ticks,
dispatch `keydown`, assert full text and cleared interval; assert reduced-motion renders complete text on frame 1; assert
no restart on unrelated state changes. (6) **Repetition guard** — over a synthetic 20-conversation run, assert no check-in
string repeats within N=4 and every candidate id is reachable.

**Manual, once per milestone (~30 min, two people):** (7) **Read-aloud test** — read every villager's lines out loud at a normal speaking pace, with a stopwatch. Flag any line you cannot say without breathing twice, any two characters you cannot tell apart *with the name covered*, and any line that makes you wince on the player's behalf. Cheap, brutal, the only test that catches tone. (8) **Box-fit** — at 880 px with VT323 22 px, does `{description} · reward {reward} ✦` stay within two lines?

**Playtest questions (ask verbatim, do not lead):** (9) "Who did you talk to? What is each one *for*?" (10) "Did anyone tell you something they didn't need to?" (11) "What did the Questmaster ask you to do, and *why* did it matter?" — expect "she gave me a number" (§3.4 unfixed). (12) "Did anyone mention something you'd done before?" (13) "Was there anything you wished the game hadn't said?" (14) "Did you ever have to wait for text?" (15) "Did the tutorial welcome you or lecture you?"

---

## 6. Open questions / risks

- **Is FK 5–7 right for an ESL-heavy audience?** Raising the level trades childlike for inaccessible; needs a read with a real 14–16-year-old. Safe default: *short sentences with slightly older words*, not *long sentences with simple words* (what we have). *Unresolved; a pilot question.*
- **Archivist and Questmaster share a name — feature or bug?** The scope says one person with two roles; `ShopPanel` says "Earn credits from Wren"; beat 4 denies it. Decide, then write one sentence. **[N]**
- **How much friction can cozy hold?** A nagging Juniper and a Wren who refuses a fourth quest trade demo warmth for character. A/B in a pilot, not a repo merge. **[N]**
- **How far before *Undertale* reads as imitation?** `*` lines + `♥` + black box is homage; adding the warp sound and the DT font would tip it. No legal exposure, but a portfolio-quality one (V0.5.0 §1.3).
- **Typewriter vs `prefers-reduced-motion`** gives some players a *different* experience (instant text) — correct per WCAG, but it opts the most likely neurodivergent users out of the signature feel. Offer a separate "instant text" setting. **[L]**
- **AI-voiced lines will drift.** Any AI-written check-in needs the style-guide prompt plus the §5.3 regex gates or the voice regresses within a week; `parsePlayerQuest` is the right deterministic core. **Nothing in §1 is empirically validated for *this* app** — it is craft consensus plus warmth/competence research, falsifiable only by §5.9–15. Treat this brief as a hypothesis list.
