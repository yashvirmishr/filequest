---
name: filequest-ui-accessibility
description: Change FileQuest's UI — HUD, pause menu, reader, search palette, dialogs, styles — while keeping it accessible and readable. Use when editing any src/components/*.tsx, src/styles.css, PhaserGame.tsx, or adding a modal/overlay/reader feature.
---

# UI, reader & accessibility rules

Evidence: `docs/research/D11-ux-reader-a11y.md`, `D04-diversity-safeguarding.md`,
`D12-art-game-feel.md`. Claim 14 in `CLAIMS_LEDGER.md`.

## Accessibility baseline (WCAG 2.2 AA)

- **Contrast**: text ≥ 4.5:1 (large ≥ 3:1). Currently failing:
  `text-ink/45` 2.65:1, `.px-btn-danger` 3.26:1, focus ring 1.63:1,
  3 of 5 `STATE_COLOR` mastery colours, water-on-deep 3.21:1, title-card 3.96:1.
  Fix the token, not the instance.
- **Text resize**: everything is fixed `px`; add a root `--ui-scale` and/or
  enable Tauri zoom hotkeys (`zoomHotkeysEnabled` in `tauri.conf.json`).
- **Focus**: visible focus everywhere; a focus trap in `PanelFrame`; one Escape
  layer at a time — `FileReader.tsx` registers a listener *after*
  `PanelFrame.useEscapeLayer` (which calls `stopImmediatePropagation`) so one
  Esc can close the whole preview panel. Export `useEscapeLayer` and register
  the reader on the stack.
- **Keyboard path**: WASD/arrows, E, Tab, Esc; every panel reachable and closable by keyboard.
- **Reduced motion**: honoured in CSS and `useTypewriter`, but not in
  `src/game/` (dust emitter, NPC tweens, `cam.pan`). Add a check in the scene.
- **Sound**: `sound.ts` defaults to on with a harsh error cue — default off or
  ask on first run; keep the pause-menu toggle.
- **Semantics**: progress bars need `role="progressbar"` (currently `aria-hidden`);
  the interaction prompt is not announced; toasts dismiss at ~14px (too small).
- **Pixel fonts are display fonts**: Press Start 2P is caps-only and ~7–11px in
  controls. The reader should prioritise readable typography (system/sans,
  17–19px, ~60ch measure) over pixel aesthetic. The world keeps the pixel look.

## Reader rules (`FileReader.tsx`)

- Render code blocks with `<pre>` — `ReadableText` currently joins every
  non-heading line with a space, turning `.py/.ts/.json` into one paragraph.
- Measure ~60ch (currently ~90 at `max-w-[640px]` of 17px VT323).
- Headings should be real heading elements for navigation/outline.
- Both themes must meet contrast; keep "Open in system app" available.

## HUD diet (scope §7)

Keep on screen only: location title card, quest/study chip, `[E]` prompt,
menu button. Everything else lives in the pause menu. The chip currently pins
five lines of prose over the world and a 250 ms interval can move the prompt
mid-reach.

## Before you ship

- [ ] Contrast computed, not eyeballed (add a unit test for token pairs)
- [ ] Keyboard-only walkthrough: open, navigate, close (Esc does not over-close)
- [ ] `prefers-reduced-motion` respected in CSS **and** Phaser
- [ ] No text below ~12px for controls; text can be enlarged
- [ ] `@axe-core/playwright` on the main screens
- [ ] Reader shows code as code and measures ≤ ~70ch
