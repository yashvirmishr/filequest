//! v0.2.0 intelligence-backend tests. All fixtures live in std::env::temp_dir.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use filequest_lib::db::Db;
use filequest_lib::models::{ContentState, ContentStatus, EmbeddingState, ScanStatus};
use filequest_lib::{ai, chunk, commands, content, db, extract, scanner, world};

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new(label: &str) -> TempDir {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let path = std::env::temp_dir().join(format!(
            "filequest_v2_{}_{}_{}",
            label,
            std::process::id(),
            nanos
        ));
        fs::create_dir_all(&path).expect("create temp dir");
        TempDir { path }
    }
    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn make_content_fixture() -> TempDir {
    let root = TempDir::new("content");
    let p = root.path();
    fs::create_dir_all(p.join("Bio")).unwrap();
    for i in 0..3 {
        let body = format!(
            "photosynthesis converts sunlight into chemical energy in plants. \
             photosynthesis happens in chloroplasts and releases oxygen. \
             Document number {} discusses photosynthesis and cellular respiration. {}",
            i,
            "photosynthesis ".repeat(20)
        );
        fs::write(p.join("Bio").join(format!("plant_{}.txt", i)), body).unwrap();
    }
    // Twelve unrelated documents keep the corpus large enough that the TF-IDF
    // pass keeps "photosynthesis" (df = 3 of 15: topical, but not boilerplate).
    let others = [
        (
            "History",
            "revolution",
            "cavalry logistics during the revolution",
        ),
        (
            "Maths",
            "derivative",
            "derivative calculus integrals limits",
        ),
        (
            "Physics",
            "pendulum",
            "pendulum oscillation harmonic motion",
        ),
        (
            "Chemistry",
            "titration",
            "titration reagents burette equivalence",
        ),
        ("Economics", "tariff", "tariff supply demand elasticity"),
        ("Literature", "sonnet", "sonnet stanza metaphor imagery"),
        ("Geography", "glacier", "glacier moraine erosion valley"),
        ("Law", "verdict", "verdict precedent statute tribunal"),
        ("Medicine", "antibody", "antibody antigen immune response"),
        ("Music", "symphony", "symphony orchestra tempo motif"),
        (
            "Statistics",
            "variance",
            "variance distribution sample mean",
        ),
        ("Computing", "compiler", "compiler parser syntax bytecode"),
    ];
    for (folder, _, text) in others {
        fs::create_dir_all(p.join(folder)).unwrap();
        fs::write(
            p.join(folder).join("notes.txt"),
            format!("{} {}", text, text),
        )
        .unwrap();
    }
    root
}

fn run_index(db: &Db) -> ContentStatus {
    let status = Arc::new(Mutex::new(ContentStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    content::run_content_index(db.path().to_path_buf(), status.clone(), cancel);
    let s = status.lock().unwrap().clone();
    s
}

fn scan_fixture(db: &Db, root: &Path) {
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    scanner::perform_scan(db, &root.to_string_lossy(), &status, &cancel).unwrap();
}

#[test]
fn extraction_and_chunking() {
    let dir = TempDir::new("extract");
    let txt = dir.path().join("a.txt");
    fs::write(&txt, "Hello extraction world").unwrap();
    let ex = extract::extract_text(&txt, "txt").unwrap();
    assert_eq!(ex.mime, "text/plain");
    assert!(ex.text.contains("Hello extraction"));
    assert!(!ex.truncated);

    let html = dir.path().join("a.html");
    fs::write(
        &html,
        "<html><body><p>Tag <b>free</b> text</p></body></html>",
    )
    .unwrap();
    let ex = extract::extract_text(&html, "html").unwrap();
    assert!(ex.text.contains("Tag"));
    assert!(!ex.text.contains("<b>"));

    // Tiny docx fixture built with the zip crate.
    let docx = dir.path().join("a.docx");
    {
        let file = fs::File::create(&docx).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default();
        zip.start_file("word/document.xml", options).unwrap();
        zip.write_all(
            b"<?xml version=\"1.0\"?><w:document><w:body><w:p><w:r><w:t>Docx text here</w:t></w:r></w:p></w:body></w:document>",
        )
        .unwrap();
        zip.finish().unwrap();
    }
    let ex = extract::extract_text(&docx, "docx").unwrap();
    assert!(ex.text.contains("Docx text here"));

    let pdf = dir.path().join("a.pdf");
    fs::write(&pdf, "%PDF-1.4").unwrap();
    assert!(extract::extract_text(&pdf, "pdf").is_err());

    // Chunker: multiple bounded chunks, overlap, cap.
    let long = "This is a sentence about testing chunking. ".repeat(120);
    let chunks = chunk::chunk_text(&long, 1000, 150);
    assert!(chunks.len() > 1);
    assert!(chunks.len() <= chunk::MAX_CHUNKS);
    for c in &chunks {
        assert!(c.len() <= 1150, "chunk too long: {}", c.len());
    }
    assert!(chunks[1].contains("chunking"));
}

#[test]
fn content_index_fts_incremental_collections_and_overlay() {
    let fixture = make_content_fixture();
    let db_dir = TempDir::new("db_content");
    let db = Db::open(db_dir.path().join("content.db")).unwrap();
    scan_fixture(&db, fixture.path());

    let status = run_index(&db);
    assert_eq!(status.state, ContentState::Done);
    assert_eq!(status.indexed_files, 15);
    assert_eq!(status.skipped_files, 0);

    let hits = db
        .with_connection_mut(|conn| content::search_content_conn(conn, "photosynthesis", 10))
        .unwrap();
    assert_eq!(hits.len(), 3);
    assert!(hits.iter().all(|h| h.source == "content"));
    assert!(hits.iter().any(|h| !h.snippet.is_empty()));

    // Incremental: unchanged files are skipped.
    let status2 = run_index(&db);
    assert_eq!(status2.state, ContentState::Done);
    assert_eq!(status2.indexed_files, 0);
    assert_eq!(status2.skipped_files, 15);

    // Deterministic virtual collection.
    let collections = content::get_virtual_collections(&db).unwrap();
    assert!(!collections.is_empty());
    let photo = collections
        .iter()
        .find(|c| c.title.eq_ignore_ascii_case("photosynthesis notes"))
        .expect("photosynthesis collection");
    assert!(photo.entry_ids.len() >= 3);

    // Overlay: Archivist npc + one cabinet_virtual per collection, idempotent.
    let state = world::load_world_state(&db).unwrap().unwrap();
    let npc: Vec<_> = state
        .overworld
        .objects
        .iter()
        .filter(|o| o.object_type == "npc")
        .collect();
    assert_eq!(npc.len(), 1);
    assert_eq!(npc[0].name, "Archivist");
    assert_eq!(npc[0].interaction_type, "open_assistant");
    let cabinets: Vec<_> = state
        .overworld
        .objects
        .iter()
        .filter(|o| o.object_type == "cabinet_virtual")
        .collect();
    assert_eq!(cabinets.len(), collections.len());
    assert!(cabinets
        .iter()
        .all(|c| c.interaction_type == "open_collection"));
    assert!(cabinets.iter().any(|c| c.collection_id == Some(photo.id)));
    let snapshot: Vec<(i64, i32, i32)> = state
        .overworld
        .objects
        .iter()
        .filter(|o| o.object_type == "npc" || o.object_type == "cabinet_virtual")
        .map(|o| (o.id, o.position_x, o.position_y))
        .collect();
    let base_snapshot: Vec<(String, i32, i32)> = state
        .overworld
        .objects
        .iter()
        .filter(|o| o.object_type != "npc" && o.object_type != "cabinet_virtual")
        .map(|o| (o.name.clone(), o.position_x, o.position_y))
        .collect();

    world::sync_overlay_db(&db).unwrap();
    let state2 = world::load_world_state(&db).unwrap().unwrap();
    let snapshot2: Vec<(i64, i32, i32)> = state2
        .overworld
        .objects
        .iter()
        .filter(|o| o.object_type == "npc" || o.object_type == "cabinet_virtual")
        .map(|o| (o.id, o.position_x, o.position_y))
        .collect();
    assert_eq!(snapshot, snapshot2);
    let base_snapshot2: Vec<(String, i32, i32)> = state2
        .overworld
        .objects
        .iter()
        .filter(|o| o.object_type != "npc" && o.object_type != "cabinet_virtual")
        .map(|o| (o.name.clone(), o.position_x, o.position_y))
        .collect();
    assert_eq!(base_snapshot, base_snapshot2);

    // Overlay tiles are walkable and overlay objects do not overlap each other.
    let mut positions = std::collections::HashSet::new();
    for o in state2
        .overworld
        .objects
        .iter()
        .filter(|o| o.object_type == "npc" || o.object_type == "cabinet_virtual")
    {
        assert!(positions.insert((o.position_x, o.position_y)));
        let t = state2.overworld.map.tile_data
            [(o.position_y * state2.overworld.map.width + o.position_x) as usize];
        assert!(!matches!(t, 4 | 8 | 9 | 12));
    }

    // File preview works and content insight is stored deterministically.
    let file_hit = &hits[0];
    let preview = content::build_preview(&file_hit.entry);
    assert_eq!(preview.kind, "text");
    assert!(preview.text.unwrap().contains("photosynthesis"));
    let insight = ai::get_document_insight(&db, file_hit.entry.id)
        .unwrap()
        .unwrap();
    assert_eq!(insight.subject.as_deref(), Some("Bio"));
    assert!(insight.topics.contains(&"photosynthesis".to_string()));
}

#[test]
fn ai_noop_flow_and_player_state_roundtrip() {
    let fixture = make_content_fixture();
    let db_dir = TempDir::new("db_ai");
    let db = Db::open(db_dir.path().join("ai.db")).unwrap();
    scan_fixture(&db, fixture.path());

    let status = ai::get_ai_status(&db).unwrap();
    assert!(!status.enabled);
    assert_eq!(status.provider, "none");
    assert!(status.connected.is_none());

    let entry = db.search("plant_0", 10).unwrap().remove(0);
    assert!(ai::summarize_file(&db, entry.id).is_err());
    // The legacy ungrounded `ask_assistant` command is gone; the Archivist
    // path (`ask_assistant_turn`) works offline without a provider.
    assert!(ai::ask_assistant_turn(&db, "What is photosynthesis?").is_ok());

    let tested = ai::test_ai_connection(&db).unwrap();
    assert_eq!(tested.connected, Some(false));

    let cfg = filequest_lib::models::AiConfig {
        enabled: false,
        provider: "none".to_string(),
        endpoint: None,
        model: None,
        api_key: None,
    };
    let after = ai::set_ai_config(&db, &cfg).unwrap();
    assert!(!after.enabled);
    assert_eq!(after.provider, "none");

    // Player state round-trip.
    let initial = db::get_player_state_db(&db).unwrap();
    assert!(initial.region_id.is_none());
    assert!(initial.discovered_region_ids.is_empty());
    let saved = filequest_lib::models::PlayerState {
        region_id: Some(42),
        tile_x: Some(20),
        tile_y: Some(14),
        discovered_region_ids: vec![1, 2, 3],
    };
    db::save_player_state_db(&db, &saved).unwrap();
    assert_eq!(db::get_player_state_db(&db).unwrap(), saved);
}

/// Ported from the deleted browser-mock `v2.test.ts`: the real backend covers
/// grounded assistant turns, conversation history, related files and
/// embedding status without any mock layer.
#[test]
fn assistant_turns_history_related_files_and_embedding_status() {
    let fixture = make_content_fixture();
    let db_dir = TempDir::new("db_v2_gap");
    let db = Db::open(db_dir.path().join("gap.db")).unwrap();
    scan_fixture(&db, fixture.path());
    let indexed = run_index(&db);
    assert_eq!(indexed.state, ContentState::Done);

    // Grounded offline assistant turn: real answer text and cited sources.
    let reply = ai::ask_assistant_turn(&db, "What is photosynthesis?").unwrap();
    assert!(!reply.answer.trim().is_empty());
    assert_eq!(reply.mode, "offline");
    assert!(!reply.used_ai);
    assert!(!reply.sources.is_empty());
    assert!(reply.sources.iter().all(|s| s.entry_id > 0));

    // History stores the user + assistant turns, and clear empties it.
    let history = ai::assistant_history(&db).unwrap();
    assert_eq!(history.len(), 2);
    assert_eq!(history[0].role, "user");
    assert_eq!(history[1].role, "assistant");
    assert_eq!(history[1].sources.len(), reply.sources.len());
    ai::clear_assistant_history(&db).unwrap();
    assert!(ai::assistant_history(&db).unwrap().is_empty());

    // Related files: another plant note shares the subject/topics.
    let entry = db.search("plant_0", 10).unwrap().remove(0);
    let related = ai::get_related_files(&db, entry.id, 5).unwrap();
    assert!(!related.is_empty());
    assert!(related.len() <= 5);
    assert!(related
        .iter()
        .all(|r| r.entry.id != entry.id && r.score > 0.0));
    // Folders are rejected as a related-files source.
    if let Some(folder) = db
        .search("Bio", 10)
        .unwrap()
        .into_iter()
        .find(|e| e.entry_type == "folder")
    {
        assert!(ai::get_related_files(&db, folder.id, 5).is_err());
    }

    // Without a provider that supports embeddings, the status reports unavailable
    // and nothing is embedded yet.
    let emb = ai::get_embedding_status(&db).unwrap();
    assert_eq!(emb.state, EmbeddingState::Unavailable);
    assert_eq!(emb.embedded_chunks, 0);
    assert!(!emb.stale);
}

/// Ported from the deleted browser-mock `v2.test.ts`: file preview kinds and
/// content-search limits, checked against the real backend.
#[test]
fn file_preview_kinds_and_content_search_limit() {
    let fixture = make_content_fixture();
    fs::write(
        fixture.path().join("Bio").join("weird.xyz"),
        [0u8, 1, 2, 3, 250],
    )
    .unwrap();
    let db_dir = TempDir::new("db_preview");
    let db = Db::open(db_dir.path().join("preview.db")).unwrap();
    scan_fixture(&db, fixture.path());
    run_index(&db);

    let text_entry = db.search("plant_0", 10).unwrap().remove(0);
    let preview = content::build_preview(&text_entry);
    assert_eq!(preview.kind, "text");
    assert!(preview.text.unwrap().contains("photosynthesis"));

    let bin_entry = db.search("weird", 10).unwrap().remove(0);
    let bin_preview = content::build_preview(&bin_entry);
    assert_eq!(bin_preview.kind, "binary");
    assert!(bin_preview.text.is_none());
    assert!(bin_preview.message.is_some());

    // Content search respects the limit and rejects blank queries.
    let one = db
        .with_connection_mut(|conn| content::search_content_conn(conn, "photosynthesis", 1))
        .unwrap();
    assert_eq!(one.len(), 1);
    let blank = db
        .with_connection_mut(|conn| content::search_content_conn(conn, "   ", 10))
        .unwrap();
    assert!(blank.is_empty());
}

fn stored_content_hash(db: &Db, name: &str) -> String {
    db.with_connection_mut(|conn| {
        conn.query_row(
            "SELECT dc.content_hash FROM document_content dc
             JOIN filesystem_entries e ON e.id = dc.entry_id
             WHERE e.name = ?1",
            [name],
            |row| row.get::<_, String>(0),
        )
        .map_err(|e| e.to_string())
    })
    .unwrap()
}

#[test]
fn duplicates_compare_full_text_not_only_the_first_4096_chars() {
    let root = TempDir::new("dups");
    let p = root.path();
    fs::create_dir_all(p.join("Notes")).unwrap();
    // Two different notes with the same first 4096 characters.
    let prefix = "A".repeat(4096);
    fs::write(
        p.join("Notes").join("long_one.txt"),
        format!("{} ending one", prefix),
    )
    .unwrap();
    fs::write(
        p.join("Notes").join("long_two.txt"),
        format!("{} ending two", prefix),
    )
    .unwrap();
    // One real copy pair.
    let body = "same body for both copies\n";
    fs::write(p.join("Notes").join("copy_one.txt"), body).unwrap();
    fs::write(p.join("Notes").join("copy_two.txt"), body).unwrap();
    fs::write(p.join("Notes").join("other.txt"), "unrelated notes").unwrap();

    let db_dir = TempDir::new("db_dups");
    let db = Db::open(db_dir.path().join("dups.db")).unwrap();
    scan_fixture(&db, p);
    assert_eq!(run_index(&db).state, ContentState::Done);

    // The stored hash only samples the first 4096 characters, so the two long
    // notes land in the same candidate bucket.
    assert_eq!(
        stored_content_hash(&db, "long_one.txt"),
        stored_content_hash(&db, "long_two.txt")
    );

    let groups = db
        .with_connection_mut(commands::find_duplicates_conn)
        .unwrap();
    assert_eq!(
        groups.len(),
        1,
        "only the real copy pair is a group: {:?}",
        groups
    );
    let mut names: Vec<String> = groups[0].entries.iter().map(|e| e.name.clone()).collect();
    names.sort();
    assert_eq!(names, vec!["copy_one.txt", "copy_two.txt"]);
    assert!(!names.iter().any(|n| n.starts_with("long_")));
}
