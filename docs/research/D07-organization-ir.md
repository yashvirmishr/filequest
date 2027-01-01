# D07 — Knowledge organisation, personal information management & IR

Scope: how students organise downloads, how FileQuest indexes / searches / clusters / de-duplicates them, and how to
*evaluate* that. Tags: **[H]** do now, **[N]** next, **[L]** later. No code edits here; §4 is comment text to paste.

## 1. What the evidence says

**Filers vs pilers.** Malone (1983, "How do people organize their desks?") split people into *filers* who maintain structure
and *pilers* who defer decisions — both rational; piles are cheap to create and expensive to search. Most students are
pilers with a `Downloads` folder and a thin veneer of folders. **High.** Barreau & Nardi (1995, "Finding and reminding"):
people prefer *location-based* access over content search for their own material. **High.** Jones (KFTF; Jones & Teevan
2007): keeping is a lifecycle (keep, manage, later find, remind) where the keep decision precedes retrieval — naming,
placing and reminder cues matter more than the algorithm. **High.** Bergman & Whittaker (2016): curation works because
people remember *where*, so structure must stay stable — our read-only model is a feature. Teevan et al. (2007,
"Information re-retrieval"): most personal queries are *repeats*; the goal is re-finding, not discovery. **High.**

**Names as metadata.** Lansdale (1988): people are inconsistent namers and retrieval is cue-based, so the filename is the
cheapest strong signal and is usually under-used. **Moderate–high.** Dumais et al. (2003, "Stuff I've Seen"): ranking on
**title and path first**, then content and recency, beat content-only retrieval by a wide margin. **High** — and it indicts
our content-only FTS (§2). Exam artefacts also encode board, grade and year in the name (`9702 P4 2019.pdf`, `cbse class
10 science sqp`) — spec-level, **moderate**; vocabularies in **D05**.

**Taxonomy design.** Abrami & Dalkir (2015): taxonomy work is an *audit loop* (collect → dedupe → group → label → test on
real queries → revise); the failure mode is a pretty tree nobody queries. **Moderate.** For one student a **faceted**
model beats a tree: `subject` (path), `doc_type` (extension), `board`+`grade` (name), `topic` (corpus terms), `recency`.

**Ranking.** Robertson & Zaragoza (2009): BM25 is the strongest untuned baseline; FTS5 defaults `k1=1.2`, `b=0.75`. **High.**
Thakur et al. (2021, BEIR): BM25 beats many dense retrievers out-of-domain — for an arbitrary student folder **lexical stays
the backbone.** **High.** FTS5 mechanics: `bm25()` is *negative* (lower is better); no stemming unless the tokenizer supplies
it; `snippet(..., N)` degrades for matches deeper than N tokens into the chunk. **High.**

**Hybrid + RRF.** Cormack, Clarke & Büttcher (2009): fusion by `1/(k+rank)`, `k=60`, robust with zero tuning. Bruch, Gai &
Ingber (2023, ACM TOIS): a *tuned convex combination* beats RRF once you have a labelled set — RRF first, weights later.
**High.** **Evaluation canon:** nDCG@10 (Järvelin & Kekäläinen 2002), MRR, precision@k; RBO (Webber et al. 2010) or Kendall
τ to compare ranked lists. Never "it looks better". **High.**

**Chunking.** 10–20% overlap is the baseline; ~200–500 tokens for vector retrieval, longer for lexical (snippet context);
Liu et al. (2023, "Lost in the Middle"): precision beats volume. **Moderate–high.** Never split mid-token, and **keep the
heading with the chunk**. **Moderate.**

**Dedupe.** Broder (1997) MinHash + k-shingles; Charikar (2002) SimHash; Manku, Jain & Sarma (2007) — 64-bit SimHash,
**Hamming ≤ 3**, banded bucketing to avoid O(n²). **High.** Student patterns: identical re-download (hash grouping catches
it), re-export with a new watermark, print-to-PDF with an extra header — the last two are **not** exact matches.
**Moderate.**

**Topics.** LDA (Blei et al. 2003), NMF, TF-IDF top-terms; coherence (Newman et al. 2010); Chang et al. (2009, "Reading
tea leaves") — humans rarely agree on labels, so judge label quality by *task success*. **Moderate–high.** Consequence: a
deterministic label set is defensible and testable; an LLM label belongs *on top of* a deterministic cluster.

**Related documents.** Classic *MoreLikeThis*: query the index with the document's own top TF-IDF terms, normalise, cap
the per-term contribution. **High.** A shared subject label is weak (every note in `Biology/` shares it) — tie-break only.

**Spatial memory / browsing.** Robertson et al. (1998, Data Mountain, UIST): placed thumbnails are *remembered*, and
retrieval plus preference beat a flat list. **Moderate–high** (small n, recurring effect). Whittaker, Bellotti & Gwizdka
(2006, "Amber"): activity-based re-access beats pure topical clustering — we have the data (study sessions, quest progress)
and don't use it. **Moderate.** Keep *both* search and browse first-class.

**Note-taking (light).** Kiewra (1985): organising beats verbatim note-taking; Mueller & Oppenheimer (2014) failed
replication (Urry et al. 2021), so don't build on it; Zettelkasten practice is **anecdotal (low)**.

## 2. Current implementation audit

**FTS5 — `content.rs`: `search_content_conn`, `fts_query`, `sanitize_fts_tokens`.** Real BM25 (`bm25(document_chunks_fts)`,
`ORDER BY rank ASC`, score negated); quoted phrases mandatory, tokens expanded to `(plural OR singular)`; AND → OR →
phrase-only → name-`LIKE` (score `0.1`); dot-folder paths filtered; 2 chunks per entry; 130-word `FTS_STOPWORDS`.
**Strengths:** deterministic, offline, well factored, genuinely unit-tested. **Weak spots:** (a) **names and paths are not
in the index at all** — the dominant personal-retrieval signal is only reached by a LIKE fallback that fires when content
search returns nothing; (b) `snippet(..., 14)` hides matches deeper than 14 tokens into a 1000-char chunk; (c) single
column, so no heading weighting; (d) **`MAX_INDEX_FILES = 500`** (`content.rs:22`, in `load_indexable_files`, ordered by
`relative_path`) — a 2000-note folder silently indexes the first 500 alphabetically, capping search, topics, collections and
dedupe alike; (e) the pool (`limit*50, min 500`) is applied after MATCH, so one huge document still distorts ordering;
(f) no typo tolerance, though the topic model already has the vocabulary for it.

**Chunking — `chunk.rs::chunk_text` (1000 chars / 150 overlap, `MAX_CHUNKS = 500`).** Deterministic, unicode-boundary safe,
hard-splits long units. Splitting on `.` fragments decimals, initials and `e.g.`; units are rejoined with a space so
**headings and paragraph breaks are lost**; no offset, so a hit cannot be mapped back to a page.

**Embeddings + RRF — `ai/embeddings.rs`: `hybrid_search_core`, `rrf_fuse`, `MIN_SEMANTIC_SIMILARITY`.** Genuine hybrid,
cosine + `1/(60+rank)`, 2 chunks per entry, query embedded **outside** the DB lock. **Confirmed defect (code-verified): the
two candidate lists use different keys** — `format!("l:{}:{}", entry.id, snippet)` vs `format!("c:{}", chunk_id)` — and
`ContentHit` has no `chunk_id`, so the same chunk in both lists is **never detected as agreement** and RRF degenerates into
reshuffling two disjoint lists. Fix before any tuning. Also `MIN_SEMANTIC_SIMILARITY = 0.10` is an absolute floor on
anisotropic models (unrelated pairs sit at 0.1–0.3), and `source` becomes `"semantic"` whenever a hit appears in the
semantic list, hiding which modality produced it.

**Topics — `content.rs::compute_topic_model`, `recompute_topics_conn`.** `tf * ln(N/df)`, `df ∈ [2, 35%·N]`, top 5,
stopwords + code identifiers filtered, tie-break alphabetical, versioned by `CONTENT_INDEX_VERSION` — deterministic and
idempotent. **Limits:** no stemming (`enzyme` ≠ `enzymes`), **no bigrams** (`collision theory` collapses to a head word), and
`is_topic_term` requires an ASCII lowercase first char, so **Devanagari / Hinglish terms are dropped** (D05 §1.2 says that
audience is large). `subject_for` uses the second path segment, so root-level and depth-1 files — everything dropped in the
watched **Inbox** — get **no subject**.

**Collections — `rebuild_virtual_collections_conn`, `knowledge.rs::choose_topic`.** DF gate 3..20%·N, min 3 docs, ≤6
collections, titled `"X Notes"`, stale-GC + idempotent. **Winner-take-all** hard-partitions soft data, and there is no evidence
surface: `VirtualCollectionPanel` prints `"N documents about <term>"` and nothing about confidence.

**Duplicates — `commands.rs::find_duplicates_conn` + `src/lib/janitor.ts::duplicateItem`.** Honest design: a 4096-char FNV
hash buckets candidates, then buckets split on **exact full text** before being reported (documented), 100-bucket cap.
**Weak spots:** exact match only — re-exports, OCR-vs-text and re-downloads with a new cover page are missed; nothing for
images; no SimHash/MinHash; primary copy = the *largest* file, an undocumented proxy for "most complete".

**Related documents — `ai/mod.rs::get_related_files`.** `2·shared_topics + 2·same_subject + 0.5·FTS hits per topic` (≤20
hits per topic). The FTS term is **unbounded** and swamps the rest, "same subject" fires for every sibling note, ties break
by entry id, there is no recency, and **no vector-neighbour list even when embeddings exist**.

**Janitor — `src/lib/janitor.ts::buildTidyPlan`.** Deterministic severity ladder (duplicate > huge > stale > empty), so
plans are stable; "stale" is mtime-only, so a 2019 syllabus is flagged while a never-opened download is not.

**UI.** `SearchPalette.tsx` (name/content tabs, AI-hybrid toggle, embedding-status hint, debounced with request-id
cancellation, 200-fetch / 50-visible, keyboard nav, snippet highlight) is genuinely good but has no filters
(type/subject/date), no did-you-mean, no zero-result coaching, no query history (what users actually repeat).
`FolderBrowserPanel.tsx` (breadcrumbs, name/size/modified sort, kind filter, 68 px virtualised rows via
`virtual.ts::getVirtualRange`) has no in-folder search, per-folder health summary or saved arrangement.
`catalog.ts::loadAllEntries` is a bounded BFS (2000) so Clerk/Janitor may see only a prefix of the tree.

**Evaluation gap (the biggest one).** Unit tests cover mechanics only: **no fixture corpus, no labelled query set, no
precision/MRR/nDCG, no duplicate-accuracy measure** — every ranking change to date has been unmeasurable.

## 3. Deep-rooted suggestions (prioritised)

**[H] 1. Fix RRF consensus — `ai/embeddings.rs::hybrid_search_core` + `models.rs::ContentHit`.** Add `chunk_id:
Option<i64>` to `ContentHit`; key *both* lists on `chunk_id` (fall back to `entry_id` for name-LIKE); keep a `sources`
list so the UI and the harness see the modality.

**[H] 2. Index name/path as a weighted FTS column — `db.rs` schema + `content.rs::index_one`.** Add `name`+`relative_path`
to the FTS table (or a small `entry_names_fts`) and weight it via `bm25(document_chunks_fts, 1.0, 4.0)`. Highest-leverage
change in this brief (Dumais 2003; Lansdale 1988); also lifts zero-result queries. Bump `CONTENT_INDEX_VERSION`.

**[H] 3. Build the §5 harness first.** ~50 fixture files and ~30 labelled queries make every later change decidable;
target `search_content_conn`, `hybrid_search_core`, `find_duplicates_conn`, `rebuild_virtual_collections_conn`.

**[H] 4. Calibrate the semantic floor.** Replace `MIN_SEMANTIC_SIMILARITY` with a relative cut (margin from the best
cosine, or a z-score cut) stored next to `embedding_model_for`, so a model change re-calibrates instead of flooding.

**[H] 5. Near-duplicates — `commands.rs::find_duplicates_conn` + new column.** 64-bit SimHash (Charikar 2002) of the full
text at index time, grouped by Manku et al. banding at Hamming ≤ 3; `DuplicateGroup.kind = exact | near` so
`duplicateItem` says "same notes, slightly different file"; dHash for PNG/JPG; raise and disclose the 100-bucket cap.

**[N] 6. Topic quality — `content.rs::tokenize_terms`, `compute_topic_model`.** Small Porter-style stemmer (reuse the plural
heuristic in `singular_candidate`), 2 bigrams per document, `topics_json` as `[{term, score}]` so the panel and
`choose_topic` show *why*, and drop the ASCII-only guard in `is_topic_term`.

**[N] 7. Soft collection membership — `rebuild_virtual_collections_conn`.** Allow a second collection when the runner-up
term scores ≥ 70% of the best; better labels ("Cell Division", not "Division Notes"); per-item confidence scores.

**[N] 8. Facets from the name — `content.rs::deterministic_classification`.** When `subject_for` is empty (depth ≤ 1, i.e.
the Inbox), fall back to filename tokens; parse `board`/`grade`/`year` via the D05 vocabularies so `SearchPalette` can
offer real filters.

**[N] 9. Meaningful chunks — `chunk.rs::chunk_text`.** Sentence splitting that ignores `.` between digits and after
abbreviations; join units with `\n` so headings survive; store `char_start` on `document_chunks` for `p. 3` snippets. Keep
1000 chars for FTS, try ~500 for embeddings (re-embeds all — only after §5 exists).

**[N] 10. Bounded, explainable related docs — `ai/mod.rs::get_related_files`.** Cap the FTS boost (`min(1.0, 0.15 × hits)`),
demote "same subject" to a tie-breaker (`0.5`), add a vector-neighbour list when embeddings exist, return two reasons max.

**[N] 11. Did-you-mean for free — `content.rs::search_content_conn`.** On zero hits, correct unknown tokens against
`TopicModel::df` keys (edit distance ≤ 2 or 3-gram overlap) and re-query with `source: "corrected"`.

**[L] 12. Spatial memory layer (Data Mountain).** Persist `entryId → (x,y)` per folder, render small cards in the browser
panel. Keep it out of `world.rs` — interior reachability must stay BFS-safe.

**[L] 13. Activity-based grouping (Amber).** Cluster by co-study-session and co-quest; study list and quest progress hold it.

**[L] 14. Model-change safety.** `get_embedding_status_conn` already counts stale-model vectors — surface it as a re-index
badge and keep the harness runnable before/after.

## 4. Grounding comments (exact text to paste)

`ai/embeddings.rs` above `hybrid_search_core`:
```
// RRF rewards chunks that BOTH lexical and semantic retrieval agree on, so both lists MUST be keyed on chunk_id —
// keyed on (entry, snippet) vs chunk_id, consensus is never detected and RRF only reshuffles two disjoint lists.
```
`ai/embeddings.rs` above `MIN_SEMANTIC_SIMILARITY`:
```
// Absolute cosine floor. Embedding models are anisotropic (unrelated pairs sit at 0.1-0.3), so a low constant admits
// nearly everything — prefer a relative cut against the best score, calibrated per model.
```
`content.rs` above `search_content_conn`:
```
// Lexical retrieval over chunk text only. Filenames and paths are NOT indexed, yet title/path is the strongest signal
// in personal re-finding (Dumais et al. 2003). Weight the name column above content before tuning anything else.
```
`content.rs` above `compute_topic_model`:
```
// Deterministic TF-IDF labels: tf * ln(N/df), df in [2, 35% of corpus], top 5 unigrams. No stemming and no bigrams, so
// "enzyme"/"enzymes" and "collision theory" fragment; an LLM label sits ON TOP of these, never replaces them.
```
`commands.rs` above `find_duplicates_conn`:
```
// Exact-duplicate detection only: a 4096-char FNV hash buckets candidates, then full text equality confirms.
// Re-exports, OCR-vs-text pairs and re-downloads with a different cover page are NOT caught; those need a SimHash
// band at Hamming <= 3 (Charikar 2002; Manku et al. 2007).
```
`ai/mod.rs` above `get_related_files`:
```
// Score: 2*topic overlap + 2*same subject + 0.5 per FTS hit per topic. The FTS term is unbounded (up to 20 hits per
// topic) and can swamp the rest, and "same subject" fires for every sibling note. Cap the boost; add vector neighbours.
```

## 5. Checks and metrics

**Fixture corpus** — `src-tauri/tests/fixtures/corpus/` (~50 small files, checked in): 5 subjects × ~8 notes plus planted
ground truth — 3 **exact** duplicates (different names), 3 **near** duplicates (whitespace change, a re-export, an extra
cover page), 1 empty file, 1 huge file, 1 empty folder, 1 depth-1 file with **no subject**, 2 files with Devanagari subject
names, 2 code files, and 2 planted topics with unambiguous vocabulary (`enzyme`/`substrate`; `resistor`/`capacitor`).

**Query set** — `src-tauri/tests/fixtures/queries.json`: ~30 entries `{query, expected_entry_ids, grades (0/1/2),
variant_of}` covering exact term, plural, quoted phrase, natural-language question, typo (`enzime`), name-only
(`9702 p4 2019`), and one no-answer query.

**Harness** — `src-tauri/tests/search_eval.rs`, in-memory rusqlite, calling the real `content::search_content_conn` and
`embeddings::hybrid_search_core`, reusing the existing `memory_db()` / `insert_doc()` helpers; a hash-projected stub
embedding keeps the RRF path testable offline.

| Area | Metric | Target |
|---|---|---|
| Lexical ranking | precision@5, MRR, nDCG@10 | nDCG@10 ≥ 0.70, MRR ≥ 0.60 |
| Name queries | right file in top 3 | 100% after [H]2 |
| Typo queries | top-1 correct | ≥ 60% after [N]11 |
| Hybrid vs lexical | nDCG@10 delta; RBO between lists | hybrid ≥ lexical (meaningful only after [H]1) |
| Duplicates | precision / recall on planted set | P = 1.0, R = 1.0 exact; R ≥ 0.6 near |
| Collections | purity vs planted topics | ≥ 0.8 |
| Topics | human-rated precision@3 on 10 documents | ≥ 0.7 |
| Robustness | no-answer query → 0 hits; 1-file corpus no panic | pass |
| Performance | p95 `search_content_conn` at 500 files | < 100 ms |

Every ranking change shows this table before/after; RBO or Kendall τ confirms a deliberate reorder is not accidental. JS
side: `tests/janitor.duplicates.test.ts` asserts a near-duplicate group yields one ClutterItem and `reclaimableBytes`
never goes negative.

## 6. Open questions / risks

1. **Index cap vs reality.** Is `MAX_INDEX_FILES = 500` a perf guard or a product limit? At 1–3k real files the
   organisation layer is a sample. Decide (raise under a time budget, or shard by folder) and disclose in the UI.
2. **Embeddings leak content.** Hosted providers send note text off-device — confirm the job counts as "AI explicitly
   enabled" and that the privacy copy says so.
3. **Topic labels on a small corpus.** With `df >= 2` and ≥3 docs per collection a small folder yields nothing. Is an
   empty Topics panel better than a wrong one? (Yes — and the empty state should say why.)
4. **Near-duplicate false positives.** Worksheets and mark schemes share boilerplate; 64-bit SimHash at Hamming ≤ 3 may
   merge distinct sheets. Calibrate on the fixture corpus first.
5. **User-editable taxonomy.** Renaming a collection or rejecting a topic is not a filesystem write (safe under
   read-only) and would build trust — needs persistence plus "reset to automatic".
6. **Snippet policy.** With `snippet(..., 14)` users may not see their match; check the e2e smoke before raising to 24–30.
7. **Language coverage.** Non-Latin corpora are partly unsearchable (ASCII-only topic terms, English stopwords) — for
   Hindi/Devanagari users a correctness bug, not a nice-to-have.
8. **Learning from clicks.** Teevan's repeats suggest a tiny local `query → chosen file` cache (localStorage) would beat
   static tuning: cheap and private, but a product decision about implicit signals.
