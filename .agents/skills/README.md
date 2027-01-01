# FileQuest project skills

Project-level guidance for agents and humans working on FileQuest. Each folder
holds a `SKILL.md` the harness discovers automatically; the description decides
when it is loaded. They encode the decisions from `docs/research/`.

| Skill | Load it when… | Grounded in |
|---|---|---|
| `filequest-foundations` | any product/design decision, before proposing a feature | `docs/research/00-SYNTHESIS.md`, the 5 assumptions |
| `filequest-learning-design` | changing learning mechanics, mastery, quizzes, journal | `D01`, `D06`, claims 1–5, 10–12 |
| `filequest-game-economy` | touching quests, credits, shop, districts, rewards | `D02`, `D08`, claims 6–9 |
| `filequest-npc-writing` | any NPC dialogue, tutorial, quest text, onboarding | `D10` |
| `filequest-worldgen` | world/interiors/biomes/districts/tiles/map edits | `D09`, `D12`, claim 19 |
| `filequest-data-privacy` | storage, migrations, deletion, AI data, consent copy | `D14`, `D15`, claims 17–18 |
| `filequest-ai-grounding` | providers, RAG, search/embeddings, prompts, quest parsing | `D13`, `D07`, claims 15–16 |
| `filequest-ui-accessibility` | HUD, pause menu, reader, styles, overlays | `D04`, `D11`, claim 14 |
| `filequest-ship-gate` | finishing any change — gates, commits, docs | `docs/HANDOFF.md`, `V0.5.0_SCOPE.md` |
| `filequest-research-method` | planning a feature, challenging a mechanic, "why is it like this?" | `RESEARCH_MAP.md`, `CLAIMS_LEDGER.md` |

## Using them

- The model loads a skill when its description matches; you can also force one
  in a session with `/skill:<name>` (e.g. `/skill:filequest-game-economy`).
- Skills point at the evidence briefs; when a skill and code disagree, the
  brief and the claims ledger win until updated.

## Adding a skill

1. New folder `.agents/skills/filequest-<topic>/SKILL.md`.
2. Frontmatter: `name` (matches folder) and a routing `description` that says
   what it covers and *when* to use it.
3. Keep it short and checkable: rules, files, pitfalls, checklist.
4. Every non-obvious rule cites a brief (`D0x`) or a claim row.
