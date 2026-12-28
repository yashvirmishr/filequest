//! Integration tests for the FileQuest backend. These never touch user data:
//! every fixture is created inside `std::env::temp_dir()`.

use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use filequest_lib::commands::{is_path_inside_root, classify_kind};
use filequest_lib::db::Db;
use filequest_lib::models::{ScanState, ScanStatus};
use filequest_lib::scanner;
use filequest_lib::world;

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
            "filequest_test_{}_{}_{}",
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

/// Build the fixture tree:
/// School/Math/IA/essay.txt, School/Math/IA/notes.md, School/Math/calculus.pdf,
/// School/Science/lab_report.docx, School/root_readme.md
fn make_fixture() -> TempDir {
    let root = TempDir::new("fixture");
    let p = root.path();
    fs::create_dir_all(p.join("Math").join("IA")).unwrap();
    fs::create_dir_all(p.join("Science")).unwrap();
    fs::write(p.join("Math").join("IA").join("essay.txt"), "essay body").unwrap();
    fs::write(p.join("Math").join("IA").join("notes.md"), "# notes").unwrap();
    fs::write(p.join("Math").join("calculus.pdf"), "%PDF-1.4").unwrap();
    fs::write(p.join("Science").join("lab_report.docx"), "docx").unwrap();
    fs::write(p.join("root_readme.md"), "hello").unwrap();
    root
}

fn run_scan(db: &Db, root: &Path) -> scanner::ScanOutcome {
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let root_str = root.to_string_lossy().to_string();
    scanner::scan_root(db, &root_str, &status, &cancel).expect("scan should succeed")
}

#[test]
fn scanner_indexes_fixture_tree() {
    let fixture = make_fixture();
    let db_dir = TempDir::new("db_scan");
    let db = Db::open(db_dir.path().join("scan.db")).unwrap();

    let outcome = run_scan(&db, fixture.path());
    assert_eq!(outcome.summary.root_name, fixture.path().file_name().unwrap().to_string_lossy());
    // 4 folders (root, Math, Math/IA, Science) and 5 files.
    assert_eq!(outcome.summary.folders, 4);
    assert_eq!(outcome.summary.files, 5);
    assert!(outcome.summary.errors.is_empty());

    let root_entry = db.get_entry(outcome.root_entry_id).unwrap().unwrap();
    assert_eq!(root_entry.entry_type, "folder");
    assert_eq!(root_entry.relative_path, "");

    // Direct children folders first, alphabetical.
    let children = db.get_children(outcome.root_entry_id).unwrap();
    let names: Vec<&str> = children.iter().map(|c| c.name.as_str()).collect();
    assert_eq!(names, vec!["Math", "Science", "root_readme.md"]);

    // Relative paths use forward slashes.
    let math = children.iter().find(|c| c.name == "Math").unwrap();
    let math_children = db.get_children(math.id).unwrap();
    let ia = math_children.iter().find(|c| c.name == "IA").unwrap();
    let essay = db
        .get_children(ia.id)
        .unwrap()
        .into_iter()
        .find(|c| c.name == "essay.txt")
        .unwrap();
    assert_eq!(essay.relative_path, "Math/IA/essay.txt");
    assert_eq!(essay.extension.as_deref(), Some("txt"));
    assert_eq!(essay.file_size, Some(10));
    assert_eq!(essay.entry_type, "file");
    assert!(essay.modified_at.is_some());

    // Recursive file listing under Math capped correctly.
    let math_files = db.get_files_under(math.id, 500).unwrap();
    let rels: Vec<&str> = math_files.iter().map(|f| f.relative_path.as_str()).collect();
    assert_eq!(
        rels,
        vec![
            "Math/calculus.pdf",
            "Math/IA/essay.txt",
            "Math/IA/notes.md"
        ]
    );

    // Empty query returns nothing; non-empty finds files/folders.
    let hits = db.search("math", 20).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].name, "Math");
}

#[test]
fn db_round_trip() {
    let db_dir = TempDir::new("db_roundtrip");
    let db = Db::open(db_dir.path().join("nested").join("round.db")).unwrap();
    db.set_state("root_path", "/tmp/School").unwrap();
    assert_eq!(db.get_state("root_path").unwrap().as_deref(), Some("/tmp/School"));

    let fixture = make_fixture();
    let outcome = run_scan(&db, fixture.path());
    let fetched = db.get_entry(outcome.root_entry_id).unwrap().unwrap();
    assert_eq!(fetched.id, outcome.root_entry_id);
    assert_eq!(fetched.name, outcome.summary.root_name);

    db.clear_all().unwrap();
    assert!(db.get_entry(outcome.root_entry_id).unwrap().is_none());
    assert!(db.get_state("root_path").unwrap().is_none());
    assert!(db.get_children(outcome.root_entry_id).unwrap().is_empty());
}

#[test]
fn search_returns_matches_and_escapes_wildcards() {
    let fixture = make_fixture();
    let db_dir = TempDir::new("db_search");
    let db = Db::open(db_dir.path().join("search.db")).unwrap();
    run_scan(&db, fixture.path());

    // Case-insensitive match on files.
    let hits = db.search("ESSAY", 10).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].name, "essay.txt");
    assert_eq!(hits[0].entry_type, "file");

    // Files before folders when both match.
    fs::write(fixture.path().join("Math").join("math_notes.txt"), "x").unwrap();
    db.clear_all().unwrap();
    let outcome = run_scan(&db, fixture.path());
    let hits = db.search("math", 10).unwrap();
    assert_eq!(hits.len(), 2); // file "math_notes.txt" and folder "Math"
    assert_eq!(hits[0].name, "math_notes.txt");
    assert_eq!(hits[0].entry_type, "file");
    assert_eq!(hits[1].name, "Math");
    assert_eq!(hits[1].entry_type, "folder");
    assert_eq!(hits[1].id != outcome.root_entry_id, true);

    // limit == 0 returns an empty list.
    let hits = db.search("a", 0).unwrap();
    assert!(hits.is_empty());
    // Large limits are clamped, not rejected.
    assert!(!db.search("a", 10000).unwrap().is_empty());

    // Escaping: "%" must be treated literally, not as a wildcard.
    assert!(db.search("%", 10).unwrap().is_empty());
    // "_" is matched literally, so only the three files containing an underscore match.
    let hit_under = db.search("_", 10).unwrap();
    assert!(!hit_under.is_empty());
    assert!(hit_under.iter().all(|e| e.name.contains('_')));
    assert!(hit_under.iter().any(|e| e.name == "lab_report.docx"));
    let hit_report = db.search("lab_report", 10).unwrap();
    assert_eq!(hit_report.len(), 1);
}

#[test]
fn worldgen_is_deterministic_and_links_real_entries() {
    let fixture = make_fixture();

    let build = |label: &str| {
        let db_dir = TempDir::new(label);
        let db = Db::open(db_dir.path().join("world.db")).unwrap();
        let outcome = run_scan(&db, fixture.path());
        let root_path = outcome.summary.root_path.clone();
        let root_name = outcome.summary.root_name.clone();
        let regions = world::generate_world(&db, &root_path, &root_name, outcome.root_entry_id)
            .unwrap();
        assert_eq!(regions, 2); // Math and Science
        let state = world::load_world_state(&db).unwrap().unwrap();
        (db, state, db_dir)
    };

    let (db_a, state_a, _keep_a) = build("world_a");
    let (_db_b, state_b, _keep_b) = build("world_b");

    // Same root path -> identical tiles, object coordinates and seeds.
    assert_eq!(state_a.seed, state_b.seed);
    assert_eq!(state_a.overworld.map.tile_data, state_b.overworld.map.tile_data);
    assert_eq!(state_a.overworld.map.width, 40);
    assert_eq!(state_a.overworld.map.height, 28);
    let coords = |state: &filequest_lib::models::WorldState| -> Vec<(String, i32, i32)> {
        state
            .overworld
            .objects
            .iter()
            .map(|o| (format!("{:?}", o.object_type), o.position_x, o.position_y))
            .collect()
    };
    assert_eq!(coords(&state_a), coords(&state_b));

    // A building for every top-level folder, entering its region.
    let buildings: Vec<_> = state_a
        .overworld
        .objects
        .iter()
        .filter(|o| o.object_type == "building")
        .collect();
    assert_eq!(buildings.len(), 2);
    let building_names: Vec<&str> = buildings.iter().map(|b| b.name.as_str()).collect();
    assert!(building_names.contains(&"Math Observatory"));
    assert!(building_names.contains(&"Science Laboratory"));
    for b in &buildings {
        assert_eq!(b.interaction_type, "enter_region");
        assert!(b.linked_entry_id.is_some());
        assert!(b.target_region_id.is_some());
    }

    // Overworld region has no source folder and no 500-file listing.
    assert!(state_a.overworld.region.is_overworld);
    assert!(state_a.overworld.region.source_entry_id.is_none());
    assert!(state_a.overworld.files.is_empty());
    assert!(state_a.overworld.subfolders.is_empty());

    // Overworld fixtures exist.
    for kind in ["noticeboard", "computer", "fountain", "sign"] {
        assert!(
            state_a.overworld.objects.iter().any(|o| o.object_type == kind),
            "missing overworld object: {}",
            kind
        );
    }
    let decor = state_a
        .overworld
        .objects
        .iter()
        .filter(|o| o.interaction_type == "inspect")
        .count();
    assert!(decor >= 10, "expected >= 10 decorations, got {}", decor);

    // Every region has portal, bookshelf/cabinet per subfolder and books linked to real files.
    assert_eq!(state_a.regions.len(), 2);
    for region in &state_a.regions {
        let detail = world::load_region(&db_a, region.id).unwrap();
        assert_eq!(detail.map.width, 28);
        assert_eq!(detail.map.height, 20);
        assert!(detail
            .objects
            .iter()
            .any(|o| o.object_type == "portal" && o.interaction_type == "enter_overworld"));
        let shelves: Vec<_> = detail
            .objects
            .iter()
            .filter(|o| o.object_type == "bookshelf" || o.object_type == "cabinet")
            .collect();
        assert_eq!(shelves.len(), detail.subfolders.len().min(8));
        for shelf in &shelves {
            assert!(shelf.linked_entry_id.is_some());
            assert_eq!(shelf.interaction_type, "open_folder");
        }
        let books: Vec<_> = detail
            .objects
            .iter()
            .filter(|o| o.object_type == "book")
            .collect();
        assert!(!books.is_empty());
        for book in &books {
            let linked = book.linked_entry_id.expect("book must link a real entry");
            let entry = db_a.get_entry(linked).unwrap().expect("entry exists");
            assert_eq!(entry.entry_type, "file");
            assert_eq!(book.interaction_type, "open_file");
            // Books sit on walkable tiles.
            let tile = detail.map.tile_data
                [(book.position_y * detail.map.width + book.position_x) as usize];
            assert!(tile != 4 && tile != 8 && tile != 9 && tile != 12, "book on blocked tile {}", tile);
        }
        // Interior determinism.
        let other_region = state_b
            .regions
            .iter()
            .find(|r| r.name == region.name)
            .unwrap();
        let detail_b = world::load_region(&_db_b, other_region.id).unwrap();
        assert_eq!(detail.map.tile_data, detail_b.map.tile_data);
        let pos_a: Vec<(i32, i32)> = detail
            .objects
            .iter()
            .map(|o| (o.position_x, o.position_y))
            .collect();
        let pos_b: Vec<(i32, i32)> = detail_b
            .objects
            .iter()
            .map(|o| (o.position_x, o.position_y))
            .collect();
        assert_eq!(pos_a, pos_b);
    }

    // Path connectivity: BFS from plaza centre reaches every building entrance.
    let map = &state_a.overworld.map;
    let walkable = |id: u8| !matches!(id, 4 | 8 | 9 | 12);
    let w = map.width;
    let h = map.height;
    let start = (20i32, 14i32);
    let mut visited = vec![false; (w * h) as usize];
    let mut queue = VecDeque::new();
    visited[(start.1 * w + start.0) as usize] = true;
    queue.push_back(start);
    while let Some((x, y)) = queue.pop_front() {
        for (dx, dy) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
            let nx = x + dx;
            let ny = y + dy;
            if nx < 0 || ny < 0 || nx >= w || ny >= h {
                continue;
            }
            let i = (ny * w + nx) as usize;
            if visited[i] || !walkable(map.tile_data[i]) {
                continue;
            }
            visited[i] = true;
            queue.push_back((nx, ny));
        }
    }
    for b in &buildings {
        let i = (b.position_y * w + b.position_x) as usize;
        assert!(
            visited[i],
            "building {} at ({},{}) is not reachable from the plaza",
            b.name, b.position_x, b.position_y
        );
    }

    // Root files exposed for the noticeboard.
    let root_file_names: Vec<&str> = state_a.root_files.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(root_file_names, vec!["root_readme.md"]);

    // Scan status workflow.
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let root_str = fixture.path().to_string_lossy().to_string();
    scanner::scan_root(&db_a, &root_str, &status, &cancel).unwrap();
    assert_eq!(status.lock().unwrap().state, ScanState::Done);
}

#[test]
fn rescan_same_db_is_deterministic() {
    let fixture = make_fixture();
    let db_dir = TempDir::new("db_rescan");
    let db = Db::open(db_dir.path().join("rescan.db")).unwrap();
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let root_str = fixture.path().to_string_lossy().to_string();

    let first = scanner::perform_scan(&db, &root_str, &status, &cancel).unwrap();
    assert_eq!(first.regions, 2);
    let state1 = world::load_world_state(&db).unwrap().unwrap();

    let snapshot = |state: &filequest_lib::models::WorldState, db: &Db| {
        let mut regions: Vec<(String, Vec<u8>, Vec<(String, i32, i32)>)> = Vec::new();
        for region in &state.regions {
            let detail = world::load_region(db, region.id).unwrap();
            let coords: Vec<(String, i32, i32)> = detail
                .objects
                .iter()
                .map(|o| (format!("{:?}:{}", o.object_type, o.name), o.position_x, o.position_y))
                .collect();
            regions.push((region.name.clone(), detail.map.tile_data, coords));
        }
        regions.sort_by(|a, b| a.0.cmp(&b.0));
        let ow_coords: Vec<(String, i32, i32)> = state
            .overworld
            .objects
            .iter()
            .map(|o| (format!("{:?}:{}", o.object_type, o.name), o.position_x, o.position_y))
            .collect();
        (state.overworld.map.tile_data.clone(), ow_coords, regions)
    };
    let snap1 = snapshot(&state1, &db);

    // Second scan on the SAME database: ids change, layout must not.
    let second = scanner::perform_scan(&db, &root_str, &status, &cancel).unwrap();
    assert_eq!(second.regions, 2);
    let state2 = world::load_world_state(&db).unwrap().unwrap();
    let snap2 = snapshot(&state2, &db);
    assert_eq!(snap1, snap2);

    // Entry ids really did change (AUTOINCREMENT), proving layout is id-independent.
    assert_ne!(state1.root_entry_id, state2.root_entry_id);
    assert_ne!(state1.overworld.region.id, state2.overworld.region.id);
}

#[test]
fn incremental_rescan_picks_up_added_changed_and_removed() {
    let fixture = make_fixture();
    let db_dir = TempDir::new("db_incremental");
    let db = Db::open(db_dir.path().join("incremental.db")).unwrap();
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let root_str = fixture.path().to_string_lossy().to_string();

    let first = scanner::perform_scan(&db, &root_str, &status, &cancel).unwrap();
    assert_eq!(first.regions, 2);
    let state_before = world::load_world_state(&db).unwrap().unwrap();
    let math_before = state_before
        .regions
        .iter()
        .find(|r| r.name.starts_with("Math"))
        .cloned()
        .expect("Math region");
    let calc_before = db.search("calculus", 10).unwrap().remove(0);
    let essay_before = db.search("essay", 10).unwrap().remove(0);
    let notes_before = db.search("notes", 10).unwrap().remove(0);

    // Simulate content-index rows for the essay so invalidation is observable.
    db.with_connection_mut(|conn| {
        conn.execute(
            "INSERT INTO document_content
                (entry_id, content_hash, mime, text, char_count, file_size, modified_at, extracted_at, state)
             VALUES (?1, 'h', 'text/plain', 'old body', 8, ?2, ?3, 0, 'ok')",
            rusqlite::params![essay_before.id, essay_before.file_size, essay_before.modified_at],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO document_chunks (entry_id, chunk_index, text) VALUES (?1, 0, 'old body')",
            rusqlite::params![essay_before.id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
    .unwrap();

    // Change on disk: modify one file, add a file, add a folder with a file,
    // remove a file. All folders keep covering the tree except deleted file.
    fs::write(
        fixture.path().join("Math").join("IA").join("essay.txt"),
        "essay body with much more text",
    )
    .unwrap();
    fs::write(
        fixture.path().join("Math").join("IA").join("new.txt"),
        "brand new file",
    )
    .unwrap();
    fs::create_dir_all(fixture.path().join("Math").join("Extra")).unwrap();
    fs::write(
        fixture.path().join("Math").join("Extra").join("extra.md"),
        "extra",
    )
    .unwrap();
    fs::remove_file(fixture.path().join("Math").join("IA").join("notes.md")).unwrap();

    let second = scanner::perform_incremental_scan(&db, &status, &cancel).unwrap();
    assert_eq!(status.lock().unwrap().state, ScanState::Done);
    // added: new.txt + Extra folder + Extra/extra.md = 3; updated: essay.txt = 1;
    // removed: notes.md = 1.
    assert_eq!(second.added, 3, "added");
    assert_eq!(second.updated, 1, "updated");
    assert_eq!(second.removed, 1, "removed");
    assert_eq!(second.regions, 2);
    assert_eq!(second.files, 6);
    assert_eq!(second.folders, 5);

    // Unchanged entry keeps its id.
    let calc_after = db.search("calculus", 10).unwrap().remove(0);
    assert_eq!(calc_after.id, calc_before.id);
    // Changed entry keeps its id, takes the new size, and loses derived rows.
    let essay_after = db.search("essay", 10).unwrap().remove(0);
    assert_eq!(essay_after.id, essay_before.id);
    assert_ne!(essay_after.file_size, essay_before.file_size);
    let (content_left, chunks_left): (i64, i64) = db
        .with_connection_mut(|conn| {
            let content: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM document_content WHERE entry_id = ?1",
                    rusqlite::params![essay_before.id],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            let chunks: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM document_chunks WHERE entry_id = ?1",
                    rusqlite::params![essay_before.id],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            Ok((content, chunks))
        })
        .unwrap();
    assert_eq!(content_left, 0, "stale content row must be cleared");
    assert_eq!(chunks_left, 0, "stale chunks must be cleared");

    // Removed entry is gone from the index.
    assert_eq!(db.search("notes", 10).unwrap().len(), 0);
    assert!(db.get_entry(notes_before.id).unwrap().is_none());

    // New folder is linked correctly.
    let extra = db
        .search("Extra", 10)
        .unwrap()
        .into_iter()
        .find(|e| e.entry_type == "folder")
        .expect("Extra folder");
    let extra_children = db.get_children(extra.id).unwrap();
    assert_eq!(extra_children.len(), 1);
    assert_eq!(extra_children[0].relative_path, "Math/Extra/extra.md");

    // World refreshed: region id is preserved and the new file is listed.
    let state_after = world::load_world_state(&db).unwrap().unwrap();
    assert_eq!(state_after.root_entry_id, state_before.root_entry_id);
    let math_after = state_after
        .regions
        .iter()
        .find(|r| r.id == math_before.id)
        .expect("Math region id must be preserved");
    assert_eq!(math_after.name, math_before.name);
    let detail = world::load_region(&db, math_after.id).unwrap();
    assert!(detail.files.iter().any(|f| f.name == "new.txt"));
    assert!(!detail.files.iter().any(|f| f.name == "notes.md"));
    // Overlay objects (Archivist NPC + study desk) are present after refresh.
    assert!(state_after
        .overworld
        .objects
        .iter()
        .any(|o| o.object_type == "npc"));
    assert!(detail.objects.iter().any(|o| o.object_type == "study_desk"));

    // Second incremental run with no disk changes reports zero changes and
    // keeps every entry id stable.
    let calc_stable = db.search("calculus", 10).unwrap().remove(0);
    let third = scanner::perform_incremental_scan(&db, &status, &cancel).unwrap();
    assert_eq!((third.added, third.updated, third.removed), (0, 0, 0));
    assert_eq!(third.regions, 2);
    assert_eq!(db.search("calculus", 10).unwrap().remove(0).id, calc_stable.id);
    assert_eq!(world::load_world_state(&db).unwrap().unwrap().root_entry_id, state_before.root_entry_id);
}

#[test]
fn incremental_rescan_requires_existing_index() {
    let db_dir = TempDir::new("db_incremental_empty");
    let db = Db::open(db_dir.path().join("empty.db")).unwrap();
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let err = scanner::perform_incremental_scan(&db, &status, &cancel).unwrap_err();
    assert!(err.contains("full scan"), "unexpected error: {}", err);
}

#[test]
fn cancelled_or_invalid_scan_preserves_previous_index() {
    let fixture = make_fixture();
    let db_dir = TempDir::new("db_cancel");
    let db = Db::open(db_dir.path().join("cancel.db")).unwrap();
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let root_str = fixture.path().to_string_lossy().to_string();

    scanner::perform_scan(&db, &root_str, &status, &cancel).unwrap();
    let before = world::load_world_state(&db).unwrap().unwrap();
    let before_files = db.search("essay", 10).unwrap();
    assert_eq!(before_files.len(), 1);

    // Cancelled scan: must return Err, roll back, and keep the old world intact.
    cancel.store(true, Ordering::SeqCst);
    let err = scanner::perform_scan(&db, &root_str, &status, &cancel).unwrap_err();
    assert_eq!(err, "Scan cancelled");
    assert_eq!(status.lock().unwrap().state, ScanState::Cancelled);
    let after = world::load_world_state(&db).unwrap().unwrap();
    assert_eq!(before.root_entry_id, after.root_entry_id);
    assert_eq!(before.overworld.map.tile_data, after.overworld.map.tile_data);
    assert_eq!(db.search("essay", 10).unwrap().len(), 1);

    // Invalid root (relative path): error status, old index still intact.
    cancel.store(false, Ordering::SeqCst);
    let err = scanner::perform_scan(&db, "relative/path", &status, &cancel).unwrap_err();
    assert!(err.contains("absolute"));
    assert_eq!(status.lock().unwrap().state, ScanState::Error);
    assert!(status.lock().unwrap().message.is_some());
    assert_eq!(db.search("essay", 10).unwrap().len(), 1);

    // Non-directory root also errors and keeps the index.
    let file_root = fixture.path().join("root_readme.md");
    let err = scanner::perform_scan(
        &db,
        &file_root.to_string_lossy(),
        &status,
        &cancel,
    )
    .unwrap_err();
    assert!(err.contains("not a directory"));
    assert_eq!(status.lock().unwrap().state, ScanState::Error);
    assert_eq!(db.search("essay", 10).unwrap().len(), 1);
}

#[test]
fn malformed_map_json_returns_error() {
    let fixture = make_fixture();
    let db_dir = TempDir::new("db_badmap");
    let db = Db::open(db_dir.path().join("badmap.db")).unwrap();
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let root_str = fixture.path().to_string_lossy().to_string();
    scanner::perform_scan(&db, &root_str, &status, &cancel).unwrap();
    let state = world::load_world_state(&db).unwrap().unwrap();
    let map_id = state.overworld.map.id;
    db.with_connection_mut(|conn| {
        conn.execute(
            "UPDATE world_maps SET tile_data = 'not-json[' WHERE id = ?1",
            rusqlite::params![map_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })
    .unwrap();
    let err = db.get_map(map_id).unwrap_err();
    assert!(err.to_lowercase().contains("corrupt"), "unexpected error: {}", err);
    assert_eq!(status.lock().unwrap().state, ScanState::Done);
}

#[test]
fn long_paths_scan_and_validate() {
    let fixture = TempDir::new("longpath");
    // Build a 320+ character deep path, creating it through the verbatim prefix.
    let base = fixture.path().to_string_lossy().to_string();
    let mut long_path = PathBuf::from(format!(r"\\?\{}", base));
    for i in 0..5 {
        long_path.push(format!("long_segment_{}_{}", i, "x".repeat(55)));
    }
    fs::create_dir_all(&long_path).expect("create long dir");
    fs::write(long_path.join("deepfile.txt"), "deep").expect("write long file");

    let db_dir = TempDir::new("db_long");
    let db = Db::open(db_dir.path().join("long.db")).unwrap();
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let root_str = fixture.path().to_string_lossy().to_string();
    let summary = scanner::perform_scan(&db, &root_str, &status, &cancel).unwrap();
    assert_eq!(summary.files, 1);
    // Display summary path must not contain the verbatim prefix.
    assert!(!summary.root_path.starts_with(r"\\?\"));

    let hits = db.search("deepfile", 10).unwrap();
    assert_eq!(hits.len(), 1);
    let entry = &hits[0];
    assert!(
        entry.absolute_path.len() > 320,
        "expected a >320 char stored path, got {}",
        entry.absolute_path.len()
    );
    // Containment validation works for the long path.
    assert!(is_path_inside_root(
        fixture.path(),
        Path::new(&entry.absolute_path)
    ));
}

#[test]
fn path_containment_rejects_outside_paths() {
    let fixture = make_fixture();
    let outside_dir = TempDir::new("outside");
    let outside_file = outside_dir.path().join("secret.txt");
    fs::write(&outside_file, "secret").unwrap();

    let inside_file = fixture.path().join("Math").join("calculus.pdf");
    assert!(is_path_inside_root(fixture.path(), &inside_file));
    assert!(is_path_inside_root(fixture.path(), fixture.path()));
    assert!(!is_path_inside_root(fixture.path(), &outside_file));
    assert!(!is_path_inside_root(fixture.path(), outside_dir.path()));

    // Traversal attempt with ".." still resolves outside the root.
    let traversal = fixture.path().join("..").join(outside_dir.path().file_name().unwrap()).join("secret.txt");
    assert!(!is_path_inside_root(fixture.path(), &traversal));

    // Non-existent candidate is rejected.
    assert!(!is_path_inside_root(fixture.path(), &fixture.path().join("nope.txt")));
}

#[test]
fn theme_detection_and_kind_classification() {
    assert_eq!(world::detect_theme("Mathematics").0, "observatory");
    assert_eq!(world::detect_theme("Physics").1, "Observatory");
    assert_eq!(world::detect_theme("Biology").0, "laboratory");
    assert_eq!(world::detect_theme("History").0, "archive");
    assert_eq!(world::detect_theme("Sanskrit").0, "garden");
    assert_eq!(world::detect_theme("English Literature").0, "district");
    assert_eq!(world::detect_theme("Random Stuff").0, "village");
    assert_eq!(world::detect_theme("Random Stuff").1, "District");

    assert_eq!(classify_kind("folder", None), "folder");
    assert_eq!(classify_kind("file", Some("pdf")), "document");
    assert_eq!(classify_kind("file", Some("png")), "image");
    assert_eq!(classify_kind("file", Some("mp3")), "audio");
    assert_eq!(classify_kind("file", Some("mp4")), "video");
    assert_eq!(classify_kind("file", Some("zip")), "archive");
    assert_eq!(classify_kind("file", Some("rs")), "code");
    assert_eq!(classify_kind("file", Some("xyz")), "other");
}


#[test]
fn study_list_roundtrip_validation_and_clear() {
    let fixture = make_fixture();
    let db_dir = TempDir::new("db_study");
    let db = Db::open(db_dir.path().join("study.db")).unwrap();
    run_scan(&db, fixture.path());

    let essay = db.search("essay", 10).unwrap().into_iter().next().unwrap();
    let folder = db.search("Math", 10).unwrap().into_iter().find(|e| e.entry_type == "folder").unwrap();

    // Add a file to the study list with a note.
    let item = filequest_lib::db::set_study_item_db(&db, essay.id, "todo", Some("revise chapter 2"))
        .expect("add study item");
    assert_eq!(item.entry_id, essay.id);
    assert_eq!(item.status, "todo");
    assert_eq!(item.note, "revise chapter 2");
    assert_eq!(item.entry.name, "essay.txt");

    // Changing status without a note keeps the existing note.
    let item = filequest_lib::db::set_study_item_db(&db, essay.id, "doing", None).unwrap();
    assert_eq!(item.status, "doing");
    assert_eq!(item.note, "revise chapter 2");

    // A new note replaces it.
    let item = filequest_lib::db::set_study_item_db(&db, essay.id, "done", Some("finished")).unwrap();
    assert_eq!(item.status, "done");
    assert_eq!(item.note, "finished");

    // Invalid status, folders and missing ids are rejected with readable errors.
    assert!(filequest_lib::db::set_study_item_db(&db, essay.id, "later", None).is_err());
    assert!(filequest_lib::db::set_study_item_db(&db, folder.id, "todo", None).is_err());
    assert!(filequest_lib::db::set_study_item_db(&db, 999_999, "todo", None).is_err());

    // The list returns the item joined with its entry.
    let list = filequest_lib::db::list_study_items_db(&db).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].entry_id, essay.id);
    assert_eq!(list[0].status, "done");

    // Removing works, and clearing the index also clears the study list.
    filequest_lib::db::remove_study_item_db(&db, essay.id).unwrap();
    assert!(filequest_lib::db::list_study_items_db(&db).unwrap().is_empty());

    filequest_lib::db::set_study_item_db(&db, essay.id, "todo", None).unwrap();
    db.clear_all().unwrap();
    assert!(filequest_lib::db::list_study_items_db(&db).unwrap().is_empty());
}
