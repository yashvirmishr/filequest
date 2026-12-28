# Search & AI

Everything on this page works **offline** unless an AI provider is explicitly enabled.

## Content indexing

FileQuest extracts text from your files so they can be searched and understood:

| Format | How |
|---|---|
| `txt`, `md`, code, `csv`, `json`, `html` | direct text read |
| `docx` | document XML text |
| PDF (text layer) | native text extraction |
| PDF (scanned / image-only) | **Tesseract OCR** when available |
| Images | inline previews (no text extraction) |

OCR is optional: set `FILEQUEST_TESSERACT` to the `tesseract.exe` path, or put `tesseract` on PATH. Supported page images are JPEG and uncompressed/Flate bitmaps. Without Tesseract, scanned PDFs fail cleanly with a message explaining how to enable OCR.

Indexing runs in the background with live status (`start_content_index`, `get_content_status`, `cancel_content_index`) and resumes automatically when the app restarts if documents are still missing content or classifications.

## Search

- **Names** — `search_files` over `filesystem_entries` (case-insensitive, files first, capped by `limit`).
- **Contents** — SQLite **FTS5** over chunked document text (`search_content`) with ranked matches and snippets. Quoted phrases are supported.
- **Hybrid semantic search** — when embeddings exist, `semantic_search` fuses vector similarity with FTS5 results using **reciprocal rank fusion** and a cosine floor. If embeddings are unavailable it falls back to keyword search.

### Building embeddings

1. Configure a provider in **Pause → AI Settings**.
2. Click **Build embeddings** (`start_embedding_index`). A progress status is available via `get_embedding_status`.
3. Chunks are embedded and stored in `document_embeddings` (migration v3).

Embedding model defaults are provider-agnostic: `nomic-embed-text` for local, `gemini-embedding-001` for Google, `text-embedding-3-small` for OpenAI-compatible. Override with the `FILEQUEST_EMBEDDING_MODEL` environment variable.

## Deterministic document insight (no AI key)

`get_document_insight` computes, offline:

- document type and subject
- topics and key points
- **related documents** by topic and name similarity (`get_related_files`)

This powers the file preview's insight card even with AI turned off.

## AI providers (optional)

Open **Pause (Esc) → AI Settings** (or the gear in the HUD), tick **Enable AI features** (explicit consent), then pick a provider:

| Provider | What it is | Example settings |
|---|---|---|
| `none` | Default. No AI actions; everything offline still works. | — |
| `local` | Ollama or LM Studio (OpenAI-compatible) | endpoint `http://localhost:11434/v1`, model e.g. `llama3.1` |
| `openai-compatible` | Any OpenAI-compatible endpoint | your endpoint + model + API key |
| `google` | Google Gemini via Google AI Studio | endpoint `https://generativelanguage.googleapis.com/v1beta/openai`, model `gemini-3.5-flash-lite` (both editable) |

1. **Test connection** (`test_ai_connection`), then **Save**.
2. AI-powered actions become available: **Summarise this document** in a file preview, the **AI** tab in search, and the Archivist NPC.

API keys are stored in the **Windows Credential Manager** — never in SQLite or the frontend. The `FILEQUEST_AI_API_KEY` environment variable works as a fallback.

### What leaves your PC?

- `none` / not enabled: **nothing** — the app makes no network requests.
- `local`: requests go only to the localhost endpoint you configure.
- `openai-compatible` / `google`: the prompts and retrieved document excerpts needed to answer are sent to the endpoint you choose, only when you trigger an AI action.

## The Archivist (grounded assistant)

The **Archivist** NPC answers questions grounded in retrieved excerpts from your indexed files.

- **Multi-turn** — follow-up questions keep context; history is stored in `assistant_messages` and restored between sessions (`ask_assistant_turn`, `get_assistant_history`, `clear_assistant_history`).
- **Citations** — every answer references validated, clickable source files.
- **Offline fallback** — with no AI provider, the Archivist still answers with a deterministic library search and shows a **Library (offline)** badge.

## AI Collections & Study Desk

- **AI Collections** are topic clusters (virtual collections) computed from your indexed files. They appear in the noticeboard list and as glowing `cabinet_virtual` objects in the overworld.
- **Study Desk** appears once per region and in the overworld: a focused revision workspace with topic chips drawn from your collections, recent documents and quick actions.

## Deleting AI data

**Delete all AI data** (`delete_ai_data`) wipes every AI-derived table (content, chunks, FTS, classifications, collections, embeddings, assistant history) and restores the v0.1 world layout. Your files and the filesystem index are untouched.
