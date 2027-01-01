# Controls

## In the world

| Input | Action |
|---|---|
| `W` `A` `S` `D` / arrow keys | Move the player |
| Click / tap the ground | Walk to that tile (BFS pathfinding around obstacles) |
| Click / tap a building | Walk to its entrance and enter |
| `E` | Interact with the nearest object within reach (door, book, shelf, noticeboard, terminal, NPC) |
| `Tab` | Open the search palette (Names / Contents / AI) |
| `M` | Toggle the campus map |
| `Esc` | Close the current panel, or open the pause menu |
| Click the **Study list** HUD chip | Open the Study Desk (study list, topics, recents) |
| Look at the overworld HUD | Shows `unlocked/total` districts and what the next one needs |

The highlight and `[E]` prompt over an object appear automatically when you stand within reach.

## Search palette

- `Tab` opens search from the game viewport. Inside the palette `Esc` closes the panel (or steps back one level from a nested view).
- Modes: **Names** (file/folder names), **Contents** (FTS5 full-text), **AI** (provider-backed Q&A grounded in your files).
- Selecting a result opens its preview; "jump to" highlights the matching object in the world.

## Pause menu (`Esc`)

| Item | Action |
|---|---|
| Resume | Back to the game |
| Sync changes | Incremental rescan — picks up added, changed and removed files without clearing the index |
| AI Settings | Enable AI, pick a provider, test the connection, build embeddings, delete AI data |
| Sound: On / Off | Toggle the small WebAudio interaction cues |
| Change folder | Confirmation flow: **Clear index & return** wipes the local index, resets the world, and takes you back to the folder picker. Nothing on disk is touched. |

## Touch

On touch displays, tapping the ground walks there and tapping a building enters it. In-world panels and prompts are tap-friendly.

## Study Desk & Archivist

- **Archivist NPC** (overworld): start or continue a conversation; conversation history persists between sessions. Sources are clickable citations.
- **Study Desk** (one per region and in the overworld): topic chips from your collections, recent documents and quick actions.

## Village characters (overworld plaza)

| Character | What they do |
|---|---|
| **Questmaster** | Gives quests for credits, tracks progress, and checks in periodically with a reminder about your quests and study list. |
| **Janitor Juniper** | Builds a read-only tidy-up plan from your library: duplicates, old notes, huge files, empty folders. You mark items handled; he never deletes, moves or renames a file. |
| **Clerk Quill** | Suggests what to study next from your quests, study list, topic collections and recents, and can add the pick to your study list. |
| **Archivist Wren** | Open conversation grounded in your files. |

Walk up and press `E` (or click them) to talk. No AI provider is needed for the Questmaster check-ins, the Janitor or the Clerk.
