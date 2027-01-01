//! Integration tests for the FileQuest backend. These never touch user data:
//! every fixture is created inside `std::env::temp_dir()`.

use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use filequest_lib::commands::{classify_kind, is_path_inside_root};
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
    assert_eq!(
        outcome.summary.root_name,
        fixture.path().file_name().unwrap().to_string_lossy()
    );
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
    let rels: Vec<&str> = math_files
        .iter()
        .map(|f| f.relative_path.as_str())
        .collect();
    assert_eq!(
        rels,
        vec!["Math/calculus.pdf", "Math/IA/essay.txt", "Math/IA/notes.md"]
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
    assert_eq!(
        db.get_state("root_path").unwrap().as_deref(),
        Some("/tmp/School")
    );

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
    assert!(hits[1].id != outcome.root_entry_id);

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
        let regions =
            world::generate_world(&db, &root_path, &root_name, outcome.root_entry_id).unwrap();
        assert_eq!(regions, 2); // Math and Science
        let state = world::load_world_state(&db).unwrap().unwrap();
        (db, state, db_dir)
    };

    let (db_a, state_a, _keep_a) = build("world_a");
    let (_db_b, state_b, _keep_b) = build("world_b");

    // Same root path -> identical tiles, object coordinates and seeds.
    assert_eq!(state_a.seed, state_b.seed);
    assert_eq!(
        state_a.overworld.map.tile_data,
        state_b.overworld.map.tile_data
    );
    assert_eq!(state_a.overworld.map.width, 72);
    assert_eq!(state_a.overworld.map.height, 52);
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
            state_a
                .overworld
                .objects
                .iter()
                .any(|o| o.object_type == kind),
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
        assert_eq!(detail.map.width, 34);
        assert_eq!(detail.map.height, 24);
        assert!(detail
            .objects
            .iter()
            .any(|o| o.object_type == "portal" && o.interaction_type == "enter_overworld"));
        // Nested folders are rooms: one door per subfolder, labelled with its
        // note count.
        let rooms: Vec<_> = detail
            .objects
            .iter()
            .filter(|o| o.object_type == "door")
            .collect();
        assert_eq!(rooms.len(), detail.subfolders.len().min(8));
        for room in &rooms {
            assert!(room.linked_entry_id.is_some());
            assert_eq!(room.interaction_type, "open_folder");
            assert!(room
                .subtitle
                .as_deref()
                .unwrap_or_default()
                .starts_with("Room ·"));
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
            assert!(
                tile != 4 && tile != 8 && tile != 9 && tile != 12,
                "book on blocked tile {}",
                tile
            );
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
    let start = (36i32, 29i32);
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

    type RegionSnapshot = (String, Vec<u8>, Vec<(String, i32, i32)>);
    let snapshot = |state: &filequest_lib::models::WorldState, db: &Db| {
        let mut regions: Vec<RegionSnapshot> = Vec::new();
        for region in &state.regions {
            let detail = world::load_region(db, region.id).unwrap();
            let coords: Vec<(String, i32, i32)> = detail
                .objects
                .iter()
                .map(|o| {
                    (
                        format!("{:?}:{}", o.object_type, o.name),
                        o.position_x,
                        o.position_y,
                    )
                })
                .collect();
            regions.push((region.name.clone(), detail.map.tile_data, coords));
        }
        regions.sort_by(|a, b| a.0.cmp(&b.0));
        let ow_coords: Vec<(String, i32, i32)> = state
            .overworld
            .objects
            .iter()
            .map(|o| {
                (
                    format!("{:?}:{}", o.object_type, o.name),
                    o.position_x,
                    o.position_y,
                )
            })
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
    assert_eq!(
        db.search("calculus", 10).unwrap().remove(0).id,
        calc_stable.id
    );
    assert_eq!(
        world::load_world_state(&db).unwrap().unwrap().root_entry_id,
        state_before.root_entry_id
    );
}

#[test]
fn layout_upgrade_keeps_region_ids_and_saved_player_region() {
    // A dominant top-level folder with several subject folders becomes one
    // region per subject in the current layout. Older worlds used the
    // top-level folders themselves, so the one-time upgrade must move the old
    // region ids onto the new regions instead of dropping them.
    let root = TempDir::new("upgrade_fixture");
    let p = root.path();
    for subject in ["Math", "Physics", "Chemistry"] {
        fs::create_dir_all(p.join("Textbooks").join(subject)).unwrap();
        for i in 0..3 {
            fs::write(
                p.join("Textbooks")
                    .join(subject)
                    .join(format!("note_{}.txt", i)),
                format!("{} notes {}", subject, i),
            )
            .unwrap();
        }
    }
    fs::create_dir_all(p.join("Notes")).unwrap();
    fs::write(p.join("Notes").join("readme.md"), "general notes").unwrap();

    let db_dir = TempDir::new("db_upgrade");
    let db = Db::open(db_dir.path().join("upgrade.db")).unwrap();
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let root_str = p.to_string_lossy().to_string();
    scanner::perform_scan(&db, &root_str, &status, &cancel).unwrap();

    let modern = world::load_world_state(&db).unwrap().unwrap();
    assert_eq!(modern.regions.len(), 3, "subject regions");
    let textbooks = db
        .search("Textbooks", 10)
        .unwrap()
        .into_iter()
        .find(|e| e.entry_type == "folder")
        .unwrap();
    let notes = db
        .search("Notes", 10)
        .unwrap()
        .into_iter()
        .find(|e| e.entry_type == "folder")
        .unwrap();

    // Rewrite the world to look like it was built by the old layout: one
    // region per top-level folder, with older ids.
    db.with_connection_mut(|conn| {
        conn.execute_batch(
            "DELETE FROM world_objects; DELETE FROM world_maps; DELETE FROM world_regions;",
        )
        .map_err(|e| e.to_string())?;
        let overworld_id = filequest_lib::db::insert_region_with_id_conn(
            conn,
            900,
            "Root Campus",
            None,
            "overworld",
            "desc",
            true,
            0,
        )?;
        filequest_lib::db::insert_map_conn(conn, overworld_id, 40, 28, &vec![0u8; 40 * 28], 1)?;
        for (id, name, entry_id, theme) in [
            (901, "Textbooks Archive", textbooks.id, "archive"),
            (902, "Notes Garden", notes.id, "garden"),
        ] {
            filequest_lib::db::insert_region_with_id_conn(
                conn,
                id,
                name,
                Some(entry_id),
                theme,
                "desc",
                false,
                0,
            )?;
            filequest_lib::db::insert_map_conn(conn, id, 34, 24, &vec![0u8; 34 * 24], 1)?;
        }
        filequest_lib::db::set_state_conn(conn, "world_layout_version", "1")?;
        Ok(())
    })
    .unwrap();
    let saved = filequest_lib::models::PlayerState {
        region_id: Some(901),
        tile_x: Some(5),
        tile_y: Some(6),
        discovered_region_ids: vec![900, 901, 902],
    };
    filequest_lib::db::save_player_state_db(&db, &saved).unwrap();

    // Loading the world runs the one-time layout upgrade.
    let upgraded = world::load_world_state(&db).unwrap().unwrap();
    assert_eq!(
        db.get_state("world_layout_version").unwrap().as_deref(),
        Some("7")
    );
    assert_eq!(upgraded.overworld.region.id, 900, "overworld id kept");
    assert_eq!(upgraded.regions.len(), 3, "subject regions after upgrade");
    assert!(upgraded
        .regions
        .iter()
        .all(|r| r.name != "Textbooks Archive"));
    let ids: std::collections::HashSet<i64> = upgraded.regions.iter().map(|r| r.id).collect();
    assert!(ids.contains(&901), "old Textbooks id kept: {:?}", ids);
    assert!(ids.contains(&902), "old Notes id kept: {:?}", ids);
    let player = filequest_lib::db::get_player_state_db(&db).unwrap();
    assert_eq!(player.region_id, Some(901), "saved region kept");
    assert!(ids.contains(&901));
    assert!(player
        .discovered_region_ids
        .iter()
        .all(|id| *id == 900 || ids.contains(id)));

    // Running the upgrade again keeps the same region ids and saved region.
    db.set_state("world_layout_version", "1").unwrap();
    let again = world::load_world_state(&db).unwrap().unwrap();
    let again_ids: std::collections::HashSet<i64> = again.regions.iter().map(|r| r.id).collect();
    assert_eq!(ids, again_ids);
    assert_eq!(
        filequest_lib::db::get_player_state_db(&db)
            .unwrap()
            .region_id,
        Some(901)
    );
}

#[test]
fn incremental_cleanup_drops_noise_entries_and_keeps_player_state() {
    // The boot cleanup (one-time removal of old noise entries) must run as an
    // incremental refresh: entry ids, region ids and the saved player region
    // stay intact while the noise rows are removed.
    let root = TempDir::new("cleanup_fixture");
    let p = root.path();
    fs::create_dir_all(p.join("Notes").join("node_modules").join("pkg")).unwrap();
    fs::write(p.join("Notes").join("a.md"), "real note").unwrap();
    fs::write(
        p.join("Notes")
            .join("node_modules")
            .join("pkg")
            .join("index.js"),
        "noise",
    )
    .unwrap();

    let db_dir = TempDir::new("db_cleanup");
    let db = Db::open(db_dir.path().join("cleanup.db")).unwrap();
    let root_str = p.to_string_lossy().to_string();
    let root_name = scanner::root_display_name(p);

    // Simulate an index built before noise folders were skipped: the noise
    // entries still exist in filesystem_entries.
    let root_entry_id = db
        .with_connection_mut(|conn| {
            let now = filequest_lib::db::unix_ms();
            let insert = |conn: &rusqlite::Connection,
                          parent: Option<i64>,
                          name: &str,
                          rel: &str,
                          kind: &str|
             -> Result<i64, String> {
                conn.execute(
                    "INSERT INTO filesystem_entries
                        (parent_id, name, relative_path, absolute_path, extension, entry_type,
                         file_size, modified_at, last_scanned_at)
                     VALUES (?1, ?2, ?3, ?4, NULL, ?5, NULL, NULL, ?6)",
                    rusqlite::params![parent, name, rel, p.join(rel).to_string_lossy(), kind, now],
                )
                .map_err(|e| e.to_string())?;
                Ok(conn.last_insert_rowid())
            };
            let root_id = insert(conn, None, &root_name, "", "folder")?;
            let notes_id = insert(conn, Some(root_id), "Notes", "Notes", "folder")?;
            insert(conn, Some(notes_id), "a.md", "Notes/a.md", "file")?;
            let nm_id = insert(
                conn,
                Some(notes_id),
                "node_modules",
                "Notes/node_modules",
                "folder",
            )?;
            let pkg_id = insert(conn, Some(nm_id), "pkg", "Notes/node_modules/pkg", "folder")?;
            insert(
                conn,
                Some(pkg_id),
                "index.js",
                "Notes/node_modules/pkg/index.js",
                "file",
            )?;
            filequest_lib::db::set_state_conn(conn, "root_path", &root_str)?;
            filequest_lib::db::set_state_conn(conn, "root_entry_id", &root_id.to_string())?;
            Ok(root_id)
        })
        .unwrap();

    world::generate_world(&db, &root_str, &root_name, root_entry_id).unwrap();
    let before = world::load_world_state(&db).unwrap().unwrap();
    let notes_before = before
        .regions
        .iter()
        .find(|r| r.name.starts_with("Notes"))
        .cloned()
        .expect("Notes region");
    let saved = filequest_lib::models::PlayerState {
        region_id: Some(notes_before.id),
        tile_x: Some(4),
        tile_y: Some(5),
        discovered_region_ids: vec![before.overworld.region.id, notes_before.id],
    };
    filequest_lib::db::save_player_state_db(&db, &saved).unwrap();
    let note_entry = db.search("a.md", 10).unwrap().remove(0);

    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let summary = scanner::perform_incremental_scan(&db, &status, &cancel).unwrap();
    assert_eq!(
        summary.removed, 3,
        "noise folder, its subfolder and the file are removed"
    );
    assert!(db.search("node_modules", 10).unwrap().is_empty());
    assert!(db.search("index.js", 10).unwrap().is_empty());
    assert_eq!(
        db.search("a.md", 10).unwrap().remove(0).id,
        note_entry.id,
        "real entry id kept"
    );

    let after = world::load_world_state(&db).unwrap().unwrap();
    assert_eq!(after.overworld.region.id, before.overworld.region.id);
    let notes_after = after
        .regions
        .iter()
        .find(|r| r.id == notes_before.id)
        .expect("region id preserved");
    assert!(notes_after.name.starts_with("Notes"));
    assert_eq!(filequest_lib::db::get_player_state_db(&db).unwrap(), saved);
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
    assert_eq!(
        before.overworld.map.tile_data,
        after.overworld.map.tile_data
    );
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
    let err =
        scanner::perform_scan(&db, &file_root.to_string_lossy(), &status, &cancel).unwrap_err();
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
    assert!(
        err.to_lowercase().contains("corrupt"),
        "unexpected error: {}",
        err
    );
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
    let traversal = fixture
        .path()
        .join("..")
        .join(outside_dir.path().file_name().unwrap())
        .join("secret.txt");
    assert!(!is_path_inside_root(fixture.path(), &traversal));

    // Non-existent candidate is rejected.
    assert!(!is_path_inside_root(
        fixture.path(),
        &fixture.path().join("nope.txt")
    ));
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
    let folder = db
        .search("Math", 10)
        .unwrap()
        .into_iter()
        .find(|e| e.entry_type == "folder")
        .unwrap();

    // Add a file to the study list with a note.
    let item =
        filequest_lib::db::set_study_item_db(&db, essay.id, "todo", Some("revise chapter 2"))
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
    let item =
        filequest_lib::db::set_study_item_db(&db, essay.id, "done", Some("finished")).unwrap();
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
    assert!(filequest_lib::db::list_study_items_db(&db)
        .unwrap()
        .is_empty());

    filequest_lib::db::set_study_item_db(&db, essay.id, "todo", None).unwrap();
    db.clear_all().unwrap();
    assert!(filequest_lib::db::list_study_items_db(&db)
        .unwrap()
        .is_empty());
}

#[test]
fn removed_folder_leaves_a_derelict_building() {
    let fixture = make_fixture();
    let db_dir = TempDir::new("db_derelict");
    let db = Db::open(db_dir.path().join("derelict.db")).unwrap();
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let root_str = fixture.path().to_string_lossy().to_string();

    scanner::perform_scan(&db, &root_str, &status, &cancel).unwrap();

    let state = world::load_world_state(&db).unwrap().unwrap();
    let overworld_id = state.overworld.region.id;
    let before = world::load_region(&db, overworld_id).unwrap();
    assert!(
        before
            .objects
            .iter()
            .all(|o| o.variant.as_deref() != Some("derelict")),
        "a fresh world has no derelict buildings"
    );
    assert!(before
        .objects
        .iter()
        .any(|o| o.object_type == "building" && o.name.starts_with("Math")));

    // The whole Math folder leaves the disk.
    fs::remove_dir_all(fixture.path().join("Math")).unwrap();
    scanner::perform_incremental_scan(&db, &status, &cancel).unwrap();

    // Its region is gone...
    let state = world::load_world_state(&db).unwrap().unwrap();
    assert!(!state.regions.iter().any(|r| r.name.starts_with("Math")));
    // ...but the house stays, boarded up and no longer enterable.
    let after = world::load_region(&db, overworld_id).unwrap();
    let ruins = after
        .objects
        .iter()
        .find(|o| o.object_type == "building" && o.name.starts_with("Math"))
        .expect("the removed folder keeps a derelict shell");
    assert_eq!(ruins.variant.as_deref(), Some("derelict"));
    assert_eq!(ruins.interaction_type, "inspect");
    assert!(ruins.target_region_id.is_none());
    assert!(ruins.linked_entry_id.is_none());
    assert!(ruins
        .subtitle
        .as_deref()
        .unwrap_or_default()
        .contains("no longer on disk"));

    // Rescanning again never stacks duplicate shells.
    scanner::perform_incremental_scan(&db, &status, &cancel).unwrap();
    let again = world::load_region(&db, overworld_id).unwrap();
    assert_eq!(
        again
            .objects
            .iter()
            .filter(|o| o.variant.as_deref() == Some("derelict"))
            .count(),
        1
    );

    // When the folder comes back the shell is swept away.
    fs::create_dir_all(fixture.path().join("Math")).unwrap();
    fs::write(fixture.path().join("Math").join("back.md"), "# back").unwrap();
    scanner::perform_incremental_scan(&db, &status, &cancel).unwrap();
    let restored = world::load_region(&db, overworld_id).unwrap();
    assert!(
        restored
            .objects
            .iter()
            .all(|o| o.variant.as_deref() != Some("derelict")),
        "a returning folder is not a ruin any more"
    );
}

#[test]
fn recall_on_unopened_note_creates_piece_and_counts_for_mastery_and_districts() {
    // A saved note can be reviewed (flashcards) before anyone opens it. Its
    // recall evidence must still create the knowledge piece so mastery and
    // district progress include it.
    let fixture = make_fixture();
    let db_dir = TempDir::new("db_recall_link");
    let db = Db::open(db_dir.path().join("recall.db")).unwrap();
    let outcome = run_scan(&db, fixture.path());
    world::generate_world(
        &db,
        &outcome.summary.root_path,
        &outcome.summary.root_name,
        outcome.root_entry_id,
    )
    .unwrap();
    let note = db
        .get_files_under(outcome.root_entry_id, 500)
        .unwrap()
        .into_iter()
        .find(|e| e.name == "notes.md")
        .expect("notes.md is indexed");

    let before = filequest_lib::knowledge::get_knowledge_journal(&db).unwrap();
    assert_eq!(before.total_found, 0, "note was never opened");
    assert_eq!(before.total_recalled, 0);

    // A missed flashcard ("Again") is stored but is not recall evidence.
    let miss = filequest_lib::knowledge::record_recall(&db, note.id, false).unwrap();
    assert!(!miss.correct);
    assert_eq!(miss.total_recalled, 0);
    assert_eq!(
        filequest_lib::knowledge::get_knowledge_journal(&db)
            .unwrap()
            .total_recalled,
        0
    );

    // A recalled flashcard creates the piece and counts everywhere.
    let hit = filequest_lib::knowledge::record_recall(&db, note.id, true).unwrap();
    assert!(hit.correct);
    assert_eq!(hit.recall_count, 1);
    assert_eq!(hit.total_recalled, 1);

    let journal = filequest_lib::knowledge::get_knowledge_journal(&db).unwrap();
    assert_eq!(journal.total_found, 1);
    assert_eq!(journal.total_recalled, 1);
    let piece = journal
        .topics
        .iter()
        .flat_map(|t| t.pieces.iter())
        .find(|p| p.entry_id == note.id)
        .expect("the recalled note has a knowledge piece");
    assert_eq!(piece.recall_count, 1);
    assert!(piece.first_recalled_at.is_some());
    assert!(piece.last_recalled_at.is_some());
    assert_eq!(journal.topics.iter().map(|t| t.recalled).sum::<u32>(), 1);

    // District gating reads the same recalled count.
    let recalled = db
        .with_connection_mut(|conn| filequest_lib::knowledge::count_recalled_pieces_conn(conn))
        .unwrap();
    assert_eq!(recalled, 1);
}
