# Getting Started

## Prerequisites (Windows)

- **Node.js 24+**
- **Rust toolchain** with the MSVC target — pinned in `src-tauri/rust-toolchain.toml` (`stable-x86_64-pc-windows-msvc`)
- **Microsoft Visual C++ Build Tools**
- **WebView2 runtime** (preinstalled on Windows 11)

If `dlltool.exe not found` or SQLite build errors appear:

```bash
rustup toolchain install stable-x86_64-pc-windows-msvc
```

## Install and run

```bash
git clone https://github.com/yashvirmishr/filequest.git
cd filequest
npm install
npm run tauri dev
```

The desktop app starts Vite on `:1420` and launches the Tauri window.

### Browser-only UI preview

No Tauri required — the app falls back to a mock API with a fake "School" tree:

```bash
npm run dev:vite      # http://127.0.0.1:1420
```

## First run

1. **Welcome** → **Select folder** — pick the school/library folder you want to explore (read-only).
2. The app **scans** the folder into SQLite, then **generates** the world (overworld + one interior per top-level folder).
3. You land in the overworld. Walk around, enter buildings, open books, talk to the Archivist.

The first scan also starts the background **content index** (text extraction + FTS5). Embeddings are opt-in: **Pause → AI Settings → Build embeddings**.

## Production build

```bash
npm run tauri build   # installers in src-tauri/target/release/bundle/{msi,nsis}/
```

## Scripts

| Script | Purpose |
|---|---|
| `npm run tauri dev` | Run the desktop app |
| `npm run tauri build` | Build Windows installers (MSI + NSIS) |
| `npm run build:vite` | Typecheck + production web build |
| `npm test` | Vitest unit / contract tests |
| `npm run test:rust` | Rust backend tests |
| `node tools/fetch_assets.mjs` | Re-download the CC0 Kenney asset packs |
| `node tools/process_assets.mjs` | Regenerate runtime sprite sheets, manifest and icons |

## Where data lives

| What | Where |
|---|---|
| SQLite database | `%APPDATA%\com.filequest.app\filequest.db` |
| Override DB path | env `FILEQUEST_DB_PATH` |
| AI API key | Windows Credential Manager (or env `FILEQUEST_AI_API_KEY` as fallback) |
| Corrupt DB recovery | renamed to `filequest.db.corrupt-<ts>` and recreated automatically |

## Troubleshooting

- **Scanned PDF shows a notice** — image-only PDFs need Tesseract OCR. Install Tesseract and put `tesseract` on PATH, or set `FILEQUEST_TESSERACT` to `tesseract.exe`. Supported page images: JPEG and uncompressed/Flate bitmaps (JBIG2/CCITT/JPX-only PDFs are not OCR'd). Without Tesseract the preview and index show a clear "OCR is unavailable" message.
- **`dlltool.exe not found` / sqlite build errors** — see the MSVC toolchain note above.
- **AI key** — set via AI Settings (keyring) or `FILEQUEST_AI_API_KEY`.

Next: [Controls](Controls) · [Using AI](Search-and-AI)
