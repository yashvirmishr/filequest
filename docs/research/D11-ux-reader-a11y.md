# D11 — UX / UI, reading experience & accessibility

> Research brief for FileQuest v0.5.0. The question underneath everything: **can a tired student at 10pm open FileQuest, find one note and read it without friction?** Ordinary usability, not cleverness, decides whether every other layer lands. Evidence-based, tied to named files and lines. **No code edits were made.** Overlap with `D04-diversity-safeguarding.md` §2.2 is deliberate: D04 owns *who we are responsible to*; this brief owns *what the screen does at the moment of use*.

---

## 1. What the evidence says

| Claim | Source | Confidence |
|---|---|---|
| Nielsen's heuristics catch most defects here. The four that bite: **#1 visibility of system status** (no announced interaction prompt), **#2 match to the real world** (one key, three scopes), **#4 consistency** (three counter phrasings in one menu), **#8 aesthetic/minimalist design** (five lines of prose pinned over the world). | Nielsen, *10 Usability Heuristics* (1994; rev. 2020) | High as a lens, medium as predictor |
| People **scan and satisfice** — they take the first plausible thing. Labels must be self-evident, not self-explanatory, and any screen must pass the **trunk test** (where am I / what can I do / how do I leave) in 3 seconds. | Krug, *Don't Make Me Think, Revisited* (2014) ch. 3–5 | High |
| Every action needs a perceptible **signifier** and immediate **feedback**. A control the user cannot perceive as a control is a bug, not a style. | Norman, *The Design of Everyday Things* (1988/2013) ch. 1, 4 | High |
| Design from the **primary persona's goal**. The "10pm crammer with 40 downloaded PDFs" is not a corner case, it is the case; designs that serve every imagined user serve none. | Cooper et al., *About Face 4* (2014) ch. 3–5 | Medium-High |
| **Overview first, zoom and filter, then details on demand** — for the reader: show a note's shape before the wall of text. | Shneiderman, *The Eyes Have It* (1996) | High |
| **Paper still beats screen for comprehension**: meta-analysis, 54 studies, ~170k participants, screen penalty g ≈ −0.21 — larger for expository text and **under time pressure**. So the in-app reader is a *skimming and orientation* tool, and "Open with app" must stay equally loud: never trap long-form reading. | Delgado, Vargas, Ackerman & Salmerón (2018), *J. Research in Reading* 41(1) | High for the effect, medium for the size |
| The penalty shrinks with practice and with self-regulation — a reader that shows **position and length** helps rather than hurts. | Clinton (2019), review of screen-vs-paper reading | Medium |
| Comfortable measure **50–75 characters**; body line-height ≈ **1.5**; left-aligned ragged-right; no all-caps body or long italics; no pure black on pure white. | Bringhurst; Butterick, *Practical Typography*; BDA *Style Guide* | High |
| Dyslexia: **larger size + a plain sans** helps; no font is magic (OpenDyslexic has not reliably beaten Arial). All-caps, crowded monospaced and non-antialiased glyphs are the documented failures; wins come from **user control** of size and spacing. | Rello & Baeza-Yates (2013), *Good Fonts for Dyslexia*; British Dyslexia Association *Style Guide* | Medium-High |
| WCAG 2.2 AA clauses that apply to a game shell + reader: **1.4.3** 4.5:1 text, **1.4.4** resize 200 %, **1.4.11** 3:1 non-text, **1.4.12** text spacing, **2.1.1** keyboard, **2.1.2** no trap, **2.4.3** focus order, **2.4.7** focus visible, **2.4.11** focus not obscured, **2.5.8** target ≥ 24×24 (new in 2.2), **2.3.3** animation from interactions, **3.2.4** consistent identification, **4.1.3** status messages. | W3C, *WCAG 2.2* (Oct 2023) | High (normative) |
| A HUD is a **working-memory tax**; every always-on readout competes with the task, and redundancy (same number in HUD *and* journal) is a cost, not reinforcement. | Sweller, *Cognitive Load Theory*; Hobbs et al. on HUD clutter; W3C COGA (2021) | Medium-High |
| Interruption is expensive: a measurable **resumption lag**, and people rarely return to the exact place they were. Anything that discards a reading position taxes every re-entry. | Altmann & Trafton (2002); Iqbal & Horvitz (2007) | Medium-High |
| Microinteractions = trigger, rules, feedback, loops/modes — and "never animate something the user didn't cause". Motion must be caused, short, skippable. | Saffer, *Microinteractions* (2013) | Medium |
| Plain language is a **comprehension** criterion, not a score: short sentences, second person, one idea each — verified by **teach-back** ("what happens to your files if you press that?"), because scores do not detect misunderstanding. 24 px is a bare-minimum target; 32–44 px is comfortable. | W3C COGA; GDPR Recital 32 ("intelligible"); Willis, *Learner-Centred Design*; WCAG 2.5.8; Apple HIG | High for the rule, medium for the method |

**The tension to hold:** the dyslexia evidence says "give the student control of type"; the HUD evidence says "every extra control is a tax". Resolution: reading controls live *in the reader* (where the need is felt), and the HUD loses lines to pay for them.

---

## 2. Current implementation audit

### 2.1 Already right — keep it, don't regress it

| Present | Where | Why |
|---|---|---|
| HUD diet executed: zone chip top-left, **one** menu button top-right, one contextual prompt bottom-centre | `WorldScreen.tsx:1016-1160` | Scope §7. Biggest win already banked. |
| Reader is *paper*, not chrome; contrast excellent | `FileReader.tsx:52` `bg-[#fdf8ec]`; body `#2b1d2a` **15.1:1**, muted `#6b5a62` **6.07:1**, blockquote `#4a3a44` on `#f6ecd6` **9.03:1** (computed) | E6/E8; passes 1.4.3 with room. |
| "Open in app" + "Reveal" are first-class in the reader | `FileReader.tsx:69-88` | Honours E6 — the student is never trapped. |
| Dialogs get `role="dialog" aria-modal aria-label tabIndex=-1`, focus in, focus restored; Escape is a real LIFO stack with `stopImmediatePropagation` | `PanelFrame.tsx:47-77, 96-133` | Correct architecture — but one component forgot to join the stack (2.2A). |
| Destructive action separated, confirmed with honest copy ("Nothing on disk is touched") | `PauseMenu.tsx:185-212` | Nielsen #5, E14. |
| `prefers-reduced-motion` for DOM motion + typewriter; toasts are a live region; `KindBadge` never colour-alone | `styles.css:678-692`, `useTypewriter.ts:17-24`, `Toasts.tsx:36-51`, `KindBadge.tsx` | Partial but real; correct by construction. |

### 2.2 Where the 10pm student struggles

**A. The reader cannot be made readable — and it eats code.**
- **No typography control of any kind.** `FileReader.tsx` has no size, line-height, measure or theme control; every size is a fixed literal (`text-[17px] leading-[1.7]`, `:146`). `body` is `font-size: 22px` (`styles.css:44`) and children use `px`, so the OS default-font-size preference is **ignored**; `src-tauri/tauri.conf.json` never sets `zoomHotkeysEnabled`, so Ctrl-+ is unsupported too. A low-vision student has **no route to bigger text** (fails 1.4.4's intent).
- **Measure ≈ 90 characters.** `<article className="mx-auto max-w-[640px]">` (`:204`) with 17 px VT323 (advance ≈ 0.42 em) → ~90 chars/line, far outside the 50–75 band; and VT323's small x-height makes 17 px read like ~12 px of a normal sans.
- **`ReadableText` destroys structure** (`:143-204`): every line that is not `#`, a bullet or `>` is `paragraph.push(line.trim())` then joined with `" "` (`:200`). A `.py`/`.ts`/`.json` file — scope §6 explicitly lists "text/code" — becomes **one run-on paragraph**. Numbered lists, tables, equations and fenced blocks collapse; `**bold**` and `[x](url)` print raw. The reader promises a capability it lacks (Nielsen #1/#9).
- **Headings are `<div>`s, not `h1`–`h4`** (`:171-183`) → no outline, no heading navigation, no overview. **No position, no resume** — scroll offset is never stored (E12).
- **The empty state has no action in it**: `"No inline preview"` (`:118-129`) explains the problem; the "Open in app" button is far away at top-right.
- **Escape closes the wrong layer.** `FileReader.tsx:26-36` registers its own capture listener calling `stopPropagation()`, **not** `stopImmediatePropagation()`, and registers *after* `PanelFrame.useEscapeLayer`, which does call it (`PanelFrame.tsx:63`). Same node, same phase → registration order wins, so **one Esc from the reader closes the whole preview panel**. Verify with §5.2 step 8 before fixing.
- **Nested modal, un-inerted background.** The reader is a second `role="dialog" aria-modal="true"` (`:44-46`) inside `ModalShell`; the Phaser root and the panel beneath are never `inert`/`aria-hidden`, so Tab walks into visually covered controls — 2.4.11 / 1.3.1.
- **Cosmetic:** `.reader-scroll` (`:101`) is referenced but **undefined** in `styles.css` (0 hits) — the only scroll surface with a raw browser scrollbar on cream; `imageRendering: "pixelated"` is forced on every reader image (`:114`), mangling photos and scanned PDF pages.

**B. Typography: the controls are the least readable text in the app.** `body` is 22 px VT323 with **`line-height: 1.15`** and `-webkit-font-smoothing: none; font-smooth: never` (`styles.css:43-49`) — 1.15 is below 1.5 (1.4.12), and the smoothing strips antialiasing from already-thin strokes. **Press Start 2P ships caps-only**, so every pixel-font label loses word-shape cues (BDA: avoid all caps). Control-text sizes actually in use: `7px` (reader eyebrow, `FileReader.tsx:56`), `8px` (~40 occurrences), `9px` (`.px-btn-sm`, `styles.css:293` — **the entire pause menu**), `10px`, `11px` (`.px-btn`, `:207`). Contrast itself is mostly fine — measured: `text-ink/70` on parchment **5.32**, `text-parchment/65` on a hud-chip **6.61**, `text-ink/65` on parchment **4.58** (borderline, and it is 8–9 px pixel caps at `SearchPalette.tsx:352`), `rose #c65b6e` on `deep #1b1420` **4.39** (borders only). **The failure is size × face × case, not colour** — and hud-chips sit on a live canvas, so perceived contrast varies with the biome behind a 92 %-opaque chip. The **toast dismiss target is ~14 px tall** (`Toasts.tsx:68`: `border-2 px-1.5 text-[8px]`, no vertical padding) → fails **2.5.8**.

**C. HUD: the top-left chip is a paragraph.** `WorldScreen.tsx:1016-1060` pins, permanently: region name (11 px), `ThemeBadge`, a 19 px `objective` sentence, the **district hint** (18 px, `truncate`d, `title=` as the only — mouse-only — disclosure) and the **trial hint** (18 px label + 17 px sub-line). Five lines of prose competing with the world (E11). `Travelling...` blinks at 8 px; NPC task chips stack under the menu button. The chip is `pointer-events-auto` inside a `pointer-events-none` column, silently eating clicks meant for the world. **The interaction prompt is never announced** (`:1099-1160`, no live region) and a **250 ms `setInterval` proximity poll** (`:749-758`) can pull it away mid-reach. The `Esc` keycap (`:1071`) is only honest while the Phaser keyboard target has focus: after a panel closes, `ModalShell` restores focus to `body` or a button, and `Tab` is then **not** intercepted (`:768-773` gates on `body`/`CANVAS`/`.filequest-phaser-root`) — so `Tab` moves focus instead of opening search. Same key, invisible state, different behaviour.

**D. Pause menu: 15 flat buttons, no grouping, controls last.** `PauseMenu.tsx:117-145` — ten `px-btn-sm` buttons at **9 px** in one wrap-flex row, then Sync / AI Settings / Sound / Change folder, and only then **Controls** (`:218-228`). Three counter phrasings (`· 3 found` / `· 2 to go` / `· 1/3 goals`) fail 3.2.4; "how do I move?" is the last thing in the menu; the destructive action shares a row with Sound; ten 9 px caps wrap into a grid whose reading order changes with viewport width.

**E. Motion and sound.** `@media (prefers-reduced-motion: reduce)` (`styles.css:678-692`) covers nine DOM classes plus the typewriter — **nothing in the canvas**: `cam.pan(..., 350, "Sine.easeInOut", true)` (`WorldScene.ts:431`), five `tweens.add` (`:647, 788, 820, 832`), the dust emitter (`:906`), the 2 s region title card. No runtime preference exists and CSS cannot reach Phaser. Sound (`sound.ts`) is a **boolean toggle, default on**, no volume — square/sawtooth bursts at 0.03–0.04 gain including a 220 Hz sawtooth `error`. A student at 10pm in a quiet house meets sound unasked (E13).

---

## 3. Deep-rooted suggestions

**[H]** high impact, cheap, do now · **[N]** next, one design decision · **[L]** later, needs user testing first.

1. **[H] Reading controls inside the reader.** `FileReader.tsx` header: size S/M/L/XL (17/20/23/26 px), measure 46–62 ch, line-height 1.6–1.8, Paper/Night/Dim theme, and a "plain sans" toggle. Persist under one `filequest.reader.*` key; leave the default unchanged so the pixel identity survives.
2. **[H] Stop `ReadableText` destroying structure** (`FileReader.tsx:143-204`): emit real `h1`–`h4`; handle fenced code, ordered lists, tables; never join a line starting with `\d+\.` or indented ≥ 2 spaces; render `kind === "code"` with `white-space: pre-wrap` and a mono stack. An honesty fix more than a style fix.
3. **[H] One key, one level.** Export `useEscapeLayer` from `PanelFrame.tsx`, register the reader on it, delete the private listener (`FileReader.tsx:26-36`). Add a breadcrumb (`Files › Biology › Reading`) so the level is *visible* (Nielsen #1).
4. **[H] Cut the HUD chip to two lines** (`WorldScreen.tsx:1016-1060`): region name + `ThemeBadge` + **one** objective line. Move district and trial hints to the pause menu/Journal; surface only one, transiently, as a toast when it actually changes.
5. **[H] Announce the interaction prompt** (`:1099-1160`): wrap in `role="status" aria-live="polite"` with the object name only; no auto-dismiss while focused; replace the 250 ms `setInterval` with a Phaser tile-event proximity check.
6. **[H] Make the React↔Phaser focus seam explicit.** Give `.filequest-phaser-root` `tabIndex={0}` + `aria-label`; return focus to it when an overlay closes; make the `Tab` hotkey conditional on `document.activeElement === phaserRoot`; set `inert` (with `aria-hidden` fallback) on the world root while an overlay is open.
7. **[H] Toast dismiss target ≥ 24×24** (`Toasts.tsx:68`): `min-h-6 min-w-6 grid place-items-center`, or reuse `.px-btn-xs`.
8. **[N] Reader empty state carries its own action** — an "Open in app" button inside the "No inline preview" block (`FileReader.tsx:118-129`).
9. **[N] Re-entry: remember the place.** Persist `{entryId, scrollTop, at}` on close; add a **Continue reading** row at the top of the Files panel and in `SearchPalette` recents; add a thin scroll-progress bar in the reader header (E7).
10. **[N] Pause menu grouped by intent, controls first** (`PauseMenu.tsx:110-150`): *Study* (Journal, Study desk, Noticeboard, Search) / *Look after* (Map, Files, Add a note, Learner profile, Shop, Replay tutorial) / *Change* (Sync, AI settings, Sound, Change folder — alone). Normalise counters; promote **Controls** to the top.
11. **[N] A text-scale system, not 40 literals.** Add `--fq-text-scale: 1` on `:root` and convert `text-[Npx]` to `calc(var(--fq-text-scale) * Npx)` (or `rem` + root size); add a "Larger text" control in the pause menu; set `zoomHotkeysEnabled: true` in `src-tauri/tauri.conf.json` as a safety net (1.4.4).
12. **[N] Never below 10 px; stop using Press Start 2P for control labels.** Keep the pixel face for ≤ 4 decorative words per screen; move button and field labels to the body face at 15–16 px, or bundle one humanist sans for controls. Coordinate with D12.
13. **[N] Reduced motion must reach the canvas.** Add `src/lib/prefs.ts` with a `reducedMotion` flag seeded from `matchMedia`, overridable in the pause menu; pass it `PhaserGame → createGame → WorldScene` and skip `cam.pan`, camera easing, particles and the title card (`WorldScene.ts:431, 906`).
14. **[N] Sound defaults off on first run**, with a one-time "Sound on?" prompt and a 0–3 volume step in the pause menu (`sound.ts`).
15. **[N] Don't pixelate non-pixel images** — gate `imageRendering: pixelated` on a pixelArt flag; give reader images a real `alt` and a zoom / open-in-app affordance.
16. **[L] Overview-first reader** — a collapsible heading outline (Shneiderman's overview); depends on item 2.
17. **[L] Consent comprehension by teach-back** — after AI setup ask one question ("Which of these leaves your computer?") instead of adding a second paragraph.
18. **[L] Validate a "focus strip" (one-line-at-a-time) reader mode** before building it: the RSVP/focused-reading literature is weak and the gimmick risk is high.

---

## 4. Grounding comments (exact text, ready to paste)

`src/components/WorldScreen.tsx` — above the top-left HUD block; the interaction prompt; the `Tab` handler; `inputEnabled` on `PhaserGame`:
```ts
// HUD diet (D11): the 10pm question is "where am I and what next?". Keep the zone
// name and ONE objective line. District and trial hints live in the pause menu;
// anything else pinned here competes with the world the student came to look at.

// Announced, not just drawn: this region is a live region so a keyboard or
// screen-reader player learns a note is in reach. Never auto-dismiss while focused.

// Tab is the search hotkey ONLY from the game surface. If focus is on a control,
// Tab must move focus (WCAG 2.1.1) — never steal it, and never depend on invisible state.

// One rule: any overlay disables world input. And when the overlay closes, focus
// returns to the canvas — otherwise WASD works but Tab mysteriously doesn't.
```

`src/components/FileReader.tsx` — doc comment; above `ReadableText`; above the Escape listener; above the `<article>`:
```ts
// Reading controls belong here, not in a settings screen: a student at 10pm must be
// able to make a six-page PDF readable without hunting for a preferences page.

// Preserve the author's line structure. Code, numbered lists and tables must not be
// reflowed into prose — joining lines with spaces silently destroys them.

// Escape closes the READER, not the panel underneath it. If PanelFrame owns the
// escape stack, register there: one key must always mean one level.

// Measure target is 46–62 characters. 640px of 17px VT323 is ~90 — too long to track.
```

`src/components/PanelFrame.tsx` — above `escapeStack`; above the `ModalShell` focus effect:
```ts
// One key, one level. Layers are LIFO so Escape walks outward a single step at a
// time; every component that adds a dialog must push a layer here.

// Focus enters the dialog and returns to the element that opened it. This component
// cannot inert the Phaser canvas — the caller owns that (see WorldScreen).
```

`src/styles.css` — near `body`; above `.px-btn-sm`; inside the reduced-motion block:
```css
/* VT323 has a small x-height: 17px here reads like ~12px of a normal sans. */
/* Any control text below 12px is a defect, not a style. */

/* Press Start 2P ships caps-only, so every label loses word-shape cues.
   Keep pixel type for decoration; control labels use the body face. */

/* DOM motion is handled here. Canvas motion (camera pans, particles, tweens) needs
   a runtime flag from lib/prefs — CSS cannot reach the Phaser scene. */
```

`PhaserGame.tsx` (props) · `sound.ts` (top) · `SearchPalette.tsx` (above the listbox) · `PauseMenu.tsx` (above the "Go to" group) · `Toasts.tsx` (above the dismiss button) · `SetupScreen.tsx` (above the step header):
```ts
// `reducedMotion` comes from a user preference, not only the OS media query: some
// students only notice motion inside a game, and "animate everything by default" is
// the most common motion-sensitivity failure.

// Sound defaults to off on a fresh install: a 10pm study session in a quiet house
// should never be surprised by an oscillator. The pause menu turns it on and remembers.

// The input is the list's only tab stop (aria-activedescendant); making every row a
// tab stop turns leaving the dialog into forty key presses.

// Grouped by intent, not by feature: Study first, then Look after, then the one
// destructive action on its own row.

// WCAG 2.5.8: every target is at least 24×24 CSS px — including this one.

// Progress is announced, not just drawn: a step change is a status message.
```

---

## 5. Checks and metrics

**5.1 WCAG 2.2 AA run against today's code**

| Clause | Verdict | Evidence |
|---|---|---|
| 1.3.1 Info & relationships | Partial | Reader headings are `div`s (`FileReader.tsx:171-183`); nested modals without `inert`. |
| 1.4.3 Contrast (text) | **Pass** | Computed 15.10 / 9.03 / 6.07 / 5.32 on every reader and button surface. |
| 1.4.4 Resize 200 % | **Fail** | All `px` literals; no root scale; no `zoomHotkeysEnabled`. |
| 1.4.11 Non-text contrast | **Pass** | Borders/keys ≥ 3:1 (`amber` on `deep` = 6.74). |
| 1.4.12 Text spacing | **Fail** | `line-height: 1.15` on `body` (`styles.css:45`); no user spacing control. |
| 2.1.1 Keyboard | Partial | Real `<button>`s; world is keyboard-playable; `Tab` semantics depend on invisible focus state. |
| 2.1.2 No trap | **Pass** | `ModalShell` restores focus; escape stack closes layers. |
| 2.4.3 Focus order | Partial | Nested reader dialog not inerted, so order leaves the reader. |
| 2.4.7 Focus visible | **Pass** | `.px-btn:focus-visible` 3 px amber outline (`styles.css:233`). |
| 2.4.11 Focus not obscured | **Fail** | Covered panel controls stay tabbable behind the reader. |
| 2.5.8 Target size 24×24 | **Fail** | Toast dismiss ≈ 14 px tall (`Toasts.tsx:68`). |
| 2.3.3 Animation from interactions | **Fail (canvas)** | `cam.pan` / tweens ignore `prefers-reduced-motion`. |
| 3.2.4 Consistent identification | **Fail** | Three counter phrasings in one menu (`PauseMenu.tsx:126-134`). |
| 4.1.3 Status messages | Partial | Toasts yes; interaction prompt and step changes no. |

**5.2 Keyboard-only walkthrough** (script, then automate in Playwright)
1. Launch → `Tab` until the HUD `Menu` button has a visible ring (≤ 3 presses).
2. `Esc` → pause opens, focus lands inside the dialog.
3. `Tab` ×3 → a visible ring on every stop, never lost on the backdrop.
4. `Tab` to Search, `Enter` → input focused (`SearchPalette.tsx:49`).
5. Type `bio`, `↓ ↓`, `Enter` → preview opens, focus inside.
6. `Tab` to `Read`, `Enter` → reader opens; **assert focus is inside the reader**.
7. `Space` ×3 → the paper scrolls, not the panel beneath.
8. **`Esc` → ONLY the reader closes; the preview panel is still open** (catches 2.2A).
9. `Esc` → preview closes; **assert `document.activeElement` is the Phaser root**.
10. `Tab` → search opens (state recoverable), `Esc` closes.
11. `W A S D` → avatar moves; `E` on a book → the prompt appears **and** the `aria-live` text changes.
12. Relaunch with `prefers-reduced-motion: reduce` → no camera pan on zone change, no running CSS animation.

**5.3 Readability / typography metrics** (cheap, automatable)
- **Measure:** characters per rendered line in the reader (`Range.getClientRects()` on the first `<p>`): assert 46 ≤ n ≤ 75. **Body:** reader `<p>` computed font-size ≥ 18 px *and* face x-height ≥ 0.45 em (VT323 fails → drives item 12). **Line-height** computed ≥ 1.5 for all prose.
- **Small-type census:** `grep -o 'text-\[[0-9]\+px\]' src/components/*.tsx` → target **0 below 10 px** (today: 7 px ×1, 8 px ×≈40, 9 px ×≈20).
- **Contrast:** a 15-line node script over the `@theme` variables and `text-ink/N` opacity classes → every text pair ≥ 4.5, every border pair ≥ 3; add to CI.
- **Copy:** FKGL ≤ 8 over pause-menu labels, setup steps and error strings *as a flag only*, plus a manual check that no sentence exceeds 20 words (E14).
- **Targets:** Playwright bounding boxes for every `button` → `width ≥ 24 && height ≥ 24`.
- **Time-on-task (pilot, n ≈ 5–8, at night):** "find and open your Biology notes", "make the text bigger", "turn off the sound", "get back to where you were reading"; record seconds and errors; success = all four unaided.

---

## 6. Open questions and risks

- **Does the paper-vs-screen penalty even apply here?** These notes were downloaded *from* the screen and already read there. If so, the in-app reader is a net gain and Delgado tempers ambition rather than vetoing it. Needs a 3-question comprehension check: same note, reader vs OS app. Risk: over-correcting into "just open the PDF externally" and shipping nothing.
- **Which persona wins?** Cooper says pick one; "10pm crammer" and "weekend organiser" produce different HUDs. This brief assumes the crammer — resolve with five student interviews, one question each.
- **Reading controls vs the HUD diet** are in real tension. Reader-header placement is the bet; pause-menu placement rebuilds the clutter we just removed.
- **Font strategy** is the biggest readability win *and* the biggest identity risk (D12 owns the visual system). Decide once, together, not per component.
- **`inert` support in the Tauri WebView**: recent WebView2/WKWebView support it, not all; keep an `aria-hidden` + `tabIndex={-1}` fallback.
- **The world is fundamentally visual.** Full screen-reader parity for a pixel village is out of scope; the risk is *promising* it. Mitigation: a text route to the same content (room → notes) so the canvas is never the only door.
- **Interaction risk of the fixes.** The escape-stack change touches `PanelFrame`'s capture handler and `WorldScreen`'s fallback; the typography change breaks screenshot tests; the reader-structure change alters knowledge-piece text. Land each in its own commit so a revert is one line.
- **Readability formulas are a flag, never a gate** — a passing FKGL with a misunderstood consent sentence is exactly the failure we are trying to avoid.
