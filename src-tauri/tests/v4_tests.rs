//! v0.4.0 knowledge-loop tests. All fixtures live in std::env::temp_dir.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use filequest_lib::db::Db;
use filequest_lib::models::{ContentState, ContentStatus, DocumentInsight, ScanStatus};
use filequest_lib::{ai, content, db, knowledge, scanner, world};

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
            "filequest_v4_{}_{}_{}",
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

fn temp_db(label: &str) -> (TempDir, Db) {
    let dir = TempDir::new(label);
    let db = Db::open(dir.path().join("knowledge.db")).unwrap();
    (dir, db)
}

fn add_folder(conn: &rusqlite::Connection, parent: Option<i64>, name: &str, rel: &str) -> i64 {
    let entry = db::NewEntry {
        parent_id: parent,
        name: name.to_string(),
        relative_path: rel.to_string(),
        absolute_path: format!("C:/Notes/{}", rel),
        extension: None,
        entry_type: "folder".to_string(),
        file_size: None,
        modified_at: Some(0),
        last_scanned_at: 0,
    };
    db::insert_entry_conn(conn, &entry).expect("insert folder")
}

fn add_file(conn: &rusqlite::Connection, parent: i64, name: &str, rel: &str) -> i64 {
    let extension = name.rsplit_once('.').map(|(_, ext)| ext.to_lowercase());
    let entry = db::NewEntry {
        parent_id: Some(parent),
        name: name.to_string(),
        relative_path: rel.to_string(),
        absolute_path: format!("C:/Notes/{}", rel),
        extension,
        entry_type: "file".to_string(),
        file_size: Some(42),
        modified_at: Some(0),
        last_scanned_at: 0,
    };
    db::insert_entry_conn(conn, &entry).expect("insert file")
}

fn save_insight(
    conn: &rusqlite::Connection,
    entry_id: i64,
    topics: &[&str],
    subject: Option<&str>,
    key_points: &[&str],
) {
    let insight = DocumentInsight {
        entry_id,
        summary: None,
        subject: subject.map(str::to_string),
        doc_type: Some("notes".to_string()),
        topics: topics.iter().map(|t| t.to_string()).collect(),
        key_points: key_points.iter().map(|p| p.to_string()).collect(),
        provider: Some("deterministic".to_string()),
        generated_at: Some(1),
    };
    content::save_insight_conn(conn, &insight).expect("save insight");
}

fn add_collection(conn: &rusqlite::Connection, title: &str, entry_ids: &[i64]) {
    conn.execute(
        "INSERT INTO virtual_collections (title, description, model, created_at)
         VALUES (?1, '', 'deterministic', 0)",
        [title],
    )
    .expect("insert collection");
    let id = conn.last_insert_rowid();
    for entry_id in entry_ids {
        conn.execute(
            "INSERT INTO virtual_collection_items (collection_id, entry_id) VALUES (?1, ?2)",
            rusqlite::params![id, entry_id],
        )
        .expect("insert collection item");
    }
}

#[test]
fn mark_file_found_records_once_and_validates() {
    let (_dir, db) = temp_db("once");
    let (folder, file) = db
        .with_connection_mut(|conn| {
            let folder = add_folder(conn, None, "Bio", "Bio");
            let file = add_file(conn, folder, "plant.txt", "Bio/plant.txt");
            Ok((folder, file))
        })
        .unwrap();

    // First open: classified on the spot (offline) and one piece stored.
    let first = knowledge::mark_file_found(&db, file).unwrap();
    assert!(first.is_new);
    assert_eq!(first.piece.entry_id, file);
    assert_eq!(first.piece.entry.name, "plant.txt");
    assert_eq!(first.piece.text, "Bio");
    assert_eq!(first.piece.kind, "subject");
    assert_eq!(first.topic, "Bio");
    assert_eq!(first.topic_found, 1);
    assert_eq!(first.topic_total, 1);
    assert!(first.piece.found_at > 0);

    // The on-the-spot classification was saved for the insight panel.
    let insight = ai::get_document_insight(&db, file).unwrap().unwrap();
    assert_eq!(insight.subject.as_deref(), Some("Bio"));

    // Second open: nothing new, same piece and timestamp.
    let second = knowledge::mark_file_found(&db, file).unwrap();
    assert!(!second.is_new);
    assert_eq!(second.piece.found_at, first.piece.found_at);
    assert_eq!(second.piece.text, first.piece.text);

    // Folders and unknown ids are rejected with readable errors.
    assert!(knowledge::mark_file_found(&db, folder).is_err());
    assert!(knowledge::mark_file_found(&db, 999_999).is_err());

    // Journal and progress show the one found piece.
    let journal = knowledge::get_knowledge_journal(&db).unwrap();
    assert_eq!(journal.total_found, 1);
    assert_eq!(journal.topics.len(), 1);
    assert_eq!(journal.topics[0].title, "Bio");
    assert_eq!(journal.topics[0].found, 1);
    assert_eq!(journal.topics[0].total, 1);
    assert_eq!(journal.topics[0].pieces.len(), 1);
    let progress = knowledge::get_topic_progress(&db).unwrap();
    assert_eq!(progress.len(), 1);
    assert_eq!(progress[0].title, "Bio");
    assert_eq!((progress[0].found, progress[0].total), (1, 1));

    // Removing the file from the index cascades its piece away.
    db.with_connection_mut(|conn| {
        conn.execute("DELETE FROM filesystem_entries WHERE id = ?1", [file])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
    .unwrap();
    let journal = knowledge::get_knowledge_journal(&db).unwrap();
    assert_eq!(journal.total_found, 0);
    assert!(journal.topics.is_empty());
}

#[test]
fn topics_follow_virtual_collections_and_keep_pieces_without_ai_data() {
    let (_dir, db) = temp_db("topics");
    let (f1, f2, _f3, f4) = db
        .with_connection_mut(|conn| {
            let bio = add_folder(conn, None, "Bio", "Bio");
            let f1 = add_file(conn, bio, "plant_0.txt", "Bio/plant_0.txt");
            let f2 = add_file(conn, bio, "plant_1.txt", "Bio/plant_1.txt");
            let f3 = add_file(conn, bio, "plant_2.txt", "Bio/plant_2.txt");
            let f4 = add_file(conn, bio, "breathing.txt", "Bio/breathing.txt");
            save_insight(conn, f1, &["photosynthesis"], Some("Bio"), &[]);
            save_insight(conn, f2, &["photosynthesis"], Some("Bio"), &[]);
            save_insight(conn, f3, &["photosynthesis"], Some("Bio"), &[]);
            save_insight(conn, f4, &["respiration"], Some("Bio"), &[]);
            add_collection(conn, "Photosynthesis Notes", &[f1, f2, f3]);
            Ok((f1, f2, f3, f4))
        })
        .unwrap();

    // A topic that matches a collection lands in that collection.
    let r1 = knowledge::mark_file_found(&db, f1).unwrap();
    assert!(r1.is_new);
    assert_eq!(r1.piece.topic, "Photosynthesis Notes");
    assert_eq!(r1.piece.text, "Photosynthesis");
    assert_eq!(r1.piece.kind, "topic");
    assert_eq!(r1.topic_found, 1);
    assert_eq!(r1.topic_total, 3);

    let r2 = knowledge::mark_file_found(&db, f2).unwrap();
    assert!(r2.is_new);
    assert_eq!(r2.topic_found, 2);
    assert_eq!(r2.topic_total, 3);

    // Re-opening f1 is not new and does not change the counts.
    let again = knowledge::mark_file_found(&db, f1).unwrap();
    assert!(!again.is_new);
    assert_eq!(again.topic_found, 2);

    // A note that matches no collection falls back to its subject.
    let r4 = knowledge::mark_file_found(&db, f4).unwrap();
    assert_eq!(r4.topic, "Bio");
    assert_eq!(r4.topic_found, 1);
    assert_eq!(r4.topic_total, 4);

    let journal = knowledge::get_knowledge_journal(&db).unwrap();
    assert_eq!(journal.total_found, 3);
    assert_eq!(journal.topics.len(), 2);
    let photo = journal
        .topics
        .iter()
        .find(|t| t.title == "Photosynthesis Notes")
        .expect("photosynthesis topic");
    assert_eq!((photo.found, photo.total), (2, 3));
    assert_eq!(photo.pieces.len(), 2);
    assert!(photo.pieces.iter().any(|p| p.entry_id == f1));
    let bio = journal
        .topics
        .iter()
        .find(|t| t.title == "Bio")
        .expect("subject topic");
    assert_eq!((bio.found, bio.total), (1, 4));

    let progress = knowledge::get_topic_progress(&db).unwrap();
    assert!(progress
        .iter()
        .any(|p| p.title == "Photosynthesis Notes" && p.found == 2 && p.total == 3));
    assert!(progress
        .iter()
        .any(|p| p.title == "Bio" && p.found == 1 && p.total == 4));

    // Deleting AI-derived data (classifications + collections) keeps the
    // student's pieces readable.
    db.with_connection_mut(|conn| {
        conn.execute("DELETE FROM document_classifications", [])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM virtual_collections", [])
            .map_err(|e| e.to_string())?;
        Ok(())
    })
    .unwrap();
    let journal = knowledge::get_knowledge_journal(&db).unwrap();
    assert_eq!(journal.total_found, 3);
    let photo = journal
        .topics
        .iter()
        .find(|t| t.title == "Photosynthesis Notes")
        .expect("kept topic");
    assert_eq!((photo.found, photo.total), (2, 2));
    assert_eq!(photo.pieces.len(), 2);

    // Clearing the whole index clears the knowledge loop too.
    db.clear_all().unwrap();
    let journal = knowledge::get_knowledge_journal(&db).unwrap();
    assert_eq!(journal.total_found, 0);
    assert!(journal.topics.is_empty());
}

fn scan_fixture(db: &Db, root: &Path) {
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    scanner::perform_scan(db, &root.to_string_lossy(), &status, &cancel).unwrap();
}

fn run_index(db: &Db) -> ContentStatus {
    let status = Arc::new(Mutex::new(ContentStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    content::run_content_index(db.path().to_path_buf(), status.clone(), cancel);
    let s = status.lock().unwrap().clone();
    s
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
    // Twelve unrelated documents keep the corpus large enough that TF-IDF
    // keeps "photosynthesis" (df = 3 of 15).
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

#[test]
fn knowledge_piece_from_indexed_content_matches_collection() {
    let fixture = make_content_fixture();
    let db_dir = TempDir::new("db_indexed");
    let db = Db::open(db_dir.path().join("indexed.db")).unwrap();
    scan_fixture(&db, fixture.path());
    assert_eq!(run_index(&db).state, ContentState::Done);

    // The deterministic pass builds topic collections from the indexed text.
    let collections = content::get_virtual_collections(&db).unwrap();
    let photo = collections
        .iter()
        .find(|c| c.title.eq_ignore_ascii_case("photosynthesis notes"))
        .expect("photosynthesis collection");
    assert!(photo.entry_ids.len() >= 3);

    let entry = db
        .search("plant_0", 10)
        .unwrap()
        .into_iter()
        .find(|e| e.entry_type == "file")
        .expect("plant_0 file");

    let found = knowledge::mark_file_found(&db, entry.id).unwrap();
    assert!(found.is_new);
    assert_eq!(found.piece.entry_id, entry.id);
    assert_eq!(found.piece.topic, "Photosynthesis Notes");
    assert_eq!(found.piece.text, "Photosynthesis");
    assert_eq!(found.piece.kind, "topic");
    assert_eq!(found.topic_found, 1);
    assert_eq!(found.topic_total as usize, photo.entry_ids.len());

    let journal = knowledge::get_knowledge_journal(&db).unwrap();
    assert_eq!(journal.total_found, 1);
    let section = journal
        .topics
        .iter()
        .find(|t| t.title == "Photosynthesis Notes")
        .expect("journal section");
    assert_eq!(section.found, 1);
    assert_eq!(section.total as usize, photo.entry_ids.len());
    assert_eq!(section.pieces.len(), 1);
    // Subject sections from other indexed notes appear greyed out (0 found).
    assert!(journal
        .topics
        .iter()
        .any(|t| t.title == "Bio" && t.found == 0 && t.total >= 3));
}

#[test]
fn knowledge_display_uses_building_collections_and_lights_slots() {
    let (_dir, db) = temp_db("display_collections");
    let (bio_file, chem_file, bio_region, chem_region, ow_region) = db
        .with_connection_mut(|conn| {
            let bio = add_folder(conn, None, "Bio", "Bio");
            let f1 = add_file(conn, bio, "plant_0.txt", "Bio/plant_0.txt");
            let f2 = add_file(conn, bio, "plant_1.txt", "Bio/plant_1.txt");
            let chem = add_folder(conn, None, "Chem", "Chem");
            let f3 = add_file(conn, chem, "acid.txt", "Chem/acid.txt");
            save_insight(conn, f1, &["photosynthesis"], Some("Bio"), &[]);
            save_insight(conn, f2, &["photosynthesis"], Some("Bio"), &[]);
            save_insight(conn, f3, &["acids"], Some("Chemistry"), &[]);
            add_collection(conn, "Photosynthesis Notes", &[f1, f2]);
            add_collection(conn, "Acids Notes", &[f3]);
            let ow = db::insert_region_conn(conn, "Campus", None, "overworld", "desc", true, 0)?;
            let bio_region = db::insert_region_conn(
                conn,
                "Bio Observatory",
                Some(bio),
                "observatory",
                "desc",
                false,
                0,
            )?;
            let chem_region = db::insert_region_conn(
                conn,
                "Chem Laboratory",
                Some(chem),
                "laboratory",
                "desc",
                false,
                0,
            )?;
            Ok((f1, f3, bio_region, chem_region, ow))
        })
        .unwrap();

    // Before any piece: the building's collection gives one unlit slot.
    let bio_display = knowledge::get_knowledge_display(&db, bio_region).unwrap();
    assert_eq!(bio_display.region_id, bio_region);
    assert_eq!(bio_display.region_name, "Bio Observatory");
    assert_eq!(bio_display.slots.len(), 1);
    assert_eq!(bio_display.slots[0].title, "Photosynthesis Notes");
    assert_eq!(
        (bio_display.slots[0].found, bio_display.slots[0].total),
        (0, 2)
    );
    assert!(!bio_display.slots[0].lit);

    // A piece found in the Chem building lights Chem's slot only.
    let chem_piece = knowledge::mark_file_found(&db, chem_file).unwrap();
    assert_eq!(chem_piece.topic, "Acids Notes");
    let chem_display = knowledge::get_knowledge_display(&db, chem_region).unwrap();
    assert_eq!(chem_display.slots.len(), 1);
    assert_eq!(chem_display.slots[0].title, "Acids Notes");
    assert!(chem_display.slots[0].lit);
    assert_eq!(
        (chem_display.slots[0].found, chem_display.slots[0].total),
        (1, 1)
    );
    assert!(
        !knowledge::get_knowledge_display(&db, bio_region)
            .unwrap()
            .slots[0]
            .lit
    );

    // A piece found in Bio lights the Bio slot and shows progress counts.
    let bio_piece = knowledge::mark_file_found(&db, bio_file).unwrap();
    assert_eq!(bio_piece.topic, "Photosynthesis Notes");
    let bio_display = knowledge::get_knowledge_display(&db, bio_region).unwrap();
    assert!(bio_display.slots[0].lit);
    assert_eq!(
        (bio_display.slots[0].found, bio_display.slots[0].total),
        (1, 2)
    );

    // The overworld has no building topics; unknown regions are an error.
    let ow_display = knowledge::get_knowledge_display(&db, ow_region).unwrap();
    assert!(ow_display.slots.is_empty());
    assert!(knowledge::get_knowledge_display(&db, 999_999).is_err());
}

#[test]
fn knowledge_display_falls_back_to_subjects_and_lights_from_anywhere() {
    let (_dir, db) = temp_db("display_subjects");
    let (_bio_note, other_note, bio_region, empty_region) = db
        .with_connection_mut(|conn| {
            let bio = add_folder(conn, None, "Bio", "Bio");
            let f1 = add_file(conn, bio, "plant_0.txt", "Bio/plant_0.txt");
            let f2 = add_file(conn, bio, "ferns.txt", "Bio/ferns.txt");
            let other = add_folder(conn, None, "Other", "Other");
            let f3 = add_file(conn, other, "ferns_2.txt", "Other/ferns_2.txt");
            let empty = add_folder(conn, None, "Empty", "Empty");
            save_insight(conn, f1, &["respiration"], Some("Bio"), &[]);
            save_insight(conn, f2, &["ferns"], Some("Botany"), &[]);
            save_insight(conn, f3, &["ferns"], Some("Botany"), &[]);
            let bio_region = db::insert_region_conn(
                conn,
                "Bio Observatory",
                Some(bio),
                "observatory",
                "desc",
                false,
                0,
            )?;
            let _other_region = db::insert_region_conn(
                conn,
                "Other Garden",
                Some(other),
                "garden",
                "desc",
                false,
                0,
            )?;
            let empty_region = db::insert_region_conn(
                conn,
                "Empty Archive",
                Some(empty),
                "archive",
                "desc",
                false,
                0,
            )?;
            Ok((f1, f3, bio_region, empty_region))
        })
        .unwrap();

    // No collection touches Bio, so the building's subjects become the slots.
    let before = knowledge::get_knowledge_display(&db, bio_region).unwrap();
    let titles: Vec<&str> = before.slots.iter().map(|s| s.title.as_str()).collect();
    assert_eq!(titles, vec!["Bio", "Botany"]);
    assert!(before.slots.iter().all(|s| !s.lit));
    assert_eq!((before.slots[0].found, before.slots[0].total), (0, 1));
    assert_eq!((before.slots[1].found, before.slots[1].total), (0, 2));

    // Finding a Bio piece lights only the Bio slot.
    let bio_piece = knowledge::mark_file_found(&db, _bio_note).unwrap();
    assert_eq!(bio_piece.topic, "Bio");
    let after_bio = knowledge::get_knowledge_display(&db, bio_region).unwrap();
    let bio_slot = after_bio.slots.iter().find(|s| s.title == "Bio").unwrap();
    let botany_slot = after_bio
        .slots
        .iter()
        .find(|s| s.title == "Botany")
        .unwrap();
    assert!(bio_slot.lit);
    assert_eq!((bio_slot.found, bio_slot.total), (1, 1));
    assert!(!botany_slot.lit);

    // A Botany piece found in another building still lights Bio's Botany slot.
    let other_piece = knowledge::mark_file_found(&db, other_note).unwrap();
    assert_eq!(other_piece.topic, "Botany");
    let after_other = knowledge::get_knowledge_display(&db, bio_region).unwrap();
    let botany_slot = after_other
        .slots
        .iter()
        .find(|s| s.title == "Botany")
        .unwrap();
    assert!(botany_slot.lit);
    assert_eq!((botany_slot.found, botany_slot.total), (1, 2));

    // A building with no notes, collections or subjects has no slots.
    let empty_display = knowledge::get_knowledge_display(&db, empty_region).unwrap();
    assert!(empty_display.slots.is_empty());
}

#[test]
fn every_building_interior_gets_one_knowledge_display() {
    let fixture = TempDir::new("display_world");
    let p = fixture.path();
    for subject in ["Math", "Physics"] {
        fs::create_dir_all(p.join(subject)).unwrap();
        fs::write(
            p.join(subject).join("note.txt"),
            format!("{} notes", subject),
        )
        .unwrap();
    }
    let db_dir = TempDir::new("display_world_db");
    let db = Db::open(db_dir.path().join("display.db")).unwrap();
    let status = Arc::new(Mutex::new(ScanStatus::default()));
    let cancel = Arc::new(AtomicBool::new(false));
    let root_str = p.to_string_lossy().to_string();
    let outcome = scanner::scan_root(&db, &root_str, &status, &cancel).unwrap();
    world::generate_world(
        &db,
        &root_str,
        &outcome.summary.root_name,
        outcome.root_entry_id,
    )
    .unwrap();
    let state = world::load_world_state(&db).unwrap().unwrap();

    assert!(state
        .overworld
        .objects
        .iter()
        .all(|o| o.object_type != "knowledge_display"));
    assert_eq!(state.regions.len(), 2);
    for region in &state.regions {
        let detail = world::load_region(&db, region.id).unwrap();
        let displays: Vec<_> = detail
            .objects
            .iter()
            .filter(|o| o.object_type == "knowledge_display")
            .collect();
        assert_eq!(displays.len(), 1, "one display in {}", region.name);
        let display = displays[0];
        assert_eq!(display.interaction_type, "open_journal");
        assert_eq!(display.name, "Topic Display");
        // The display is placed on a walkable interior tile, not on the portal.
        let tx = display.position_x as usize;
        let ty = display.position_y as usize;
        let tile = detail.map.tile_data[ty * detail.map.width as usize + tx];
        assert!(
            !matches!(tile, 4 | 8 | 9 | 10 | 11 | 12),
            "display on blocked tile {} in {}",
            tile,
            region.name
        );
        assert!(detail.objects.iter().all(|o| {
            o.id == display.id
                || (o.position_x, o.position_y) != (display.position_x, display.position_y)
        }));
        assert!(detail.objects.iter().any(|o| o.object_type == "portal"));
    }
}

/// Recall evidence (research: docs/research/D01, D06): opening a note is
/// "seen"; a correct practice answer is what makes it "recalled" and what
/// districts count.
#[test]
fn recall_evidence_advances_the_ladder_and_counts_for_districts() {
    let (_dir, db) = temp_db("recall");
    let (folder, file_a, file_b) = db
        .with_connection_mut(|conn| {
            let folder = add_folder(conn, None, "Bio", "Bio");
            let a = add_file(conn, folder, "plant.txt", "Bio/plant.txt");
            let b = add_file(conn, folder, "cell.txt", "Bio/cell.txt");
            Ok((folder, a, b))
        })
        .unwrap();

    // Opening notes gives knowledge pieces but no recall evidence.
    knowledge::mark_file_found(&db, file_a).unwrap();
    knowledge::mark_file_found(&db, file_b).unwrap();
    let journal = knowledge::get_knowledge_journal(&db).unwrap();
    assert_eq!(journal.total_found, 2);
    assert_eq!(journal.total_recalled, 0);
    assert_eq!(journal.topics[0].recalled, 0);

    // A wrong answer is stored but never counts as recall.
    let wrong = knowledge::record_recall(&db, file_a, false).unwrap();
    assert!(!wrong.correct);
    assert_eq!(wrong.recall_count, 0);
    assert_eq!(
        knowledge::get_knowledge_journal(&db)
            .unwrap()
            .total_recalled,
        0
    );

    // A correct answer is recall evidence: the piece and the topic advance.
    let right = knowledge::record_recall(&db, file_a, true).unwrap();
    assert!(right.correct);
    assert_eq!(right.recall_count, 1);
    assert_eq!(right.total_recalled, 1);
    let journal = knowledge::get_knowledge_journal(&db).unwrap();
    assert_eq!(journal.total_recalled, 1);
    assert_eq!(journal.topics[0].recalled, 1);
    let piece = journal.topics[0]
        .pieces
        .iter()
        .find(|p| p.entry_id == file_a)
        .unwrap();
    assert_eq!(piece.recall_count, 1);
    assert!(piece.first_recalled_at.is_some());
    assert_eq!(piece.first_recalled_at, piece.last_recalled_at);

    // Unknown ids are rejected with a readable error.
    assert!(knowledge::record_recall(&db, 999_999, true).is_err());
    // The helper behind district gating counts distinct recalled notes.
    let recalled = db
        .with_connection_mut(|conn| knowledge::count_recalled_pieces_conn(conn))
        .unwrap();
    assert_eq!(recalled, 1);
    let _ = folder;
}
