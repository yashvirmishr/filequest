//! v0.4.0 knowledge loop.
//!
//! The first time a note is previewed it gives one *knowledge piece*: a key
//! point, topic or subject taken from the offline document insight. Pieces are
//! stored once per file in `knowledge_pieces` and grouped into topics from the
//! existing virtual collections, with the note's subject as the fallback.
//!
//! RESEARCH NOTE (docs/research/D01,D06): "found" here means the note was
//! *opened*, not that it was learned. Retrieval practice beats rereading for
//! durable memory (Roediger & Karpicke 2006; Dunlosky et al. 2013), so mastery
//! must be coverage + recall evidence. Do not let downstream thresholds
//! (districts, village level) treat this count as knowledge; the ladder is
//! Seen -> Recognised -> Recalled -> Retained -> Used (`D06` §3).

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::content;
use crate::db::{self, Db};
use crate::models::{
    DocumentInsight, FsEntry, JournalTopic, KnowledgeDisplay, KnowledgeJournal, KnowledgePiece,
    KnowledgeSlot, MarkFileFoundResult, RecallResult, TopicProgress, VirtualCollection,
    WorldRegion,
};

/// Group key used when a note has no topic, subject or collection.
pub const OTHER_TOPIC: &str = "Other";

/* ------------------------------------------------------------------ */
/* Pure helpers (tested without a database)                            */
/* ------------------------------------------------------------------ */

/// Lowercase words separated by single spaces, for label comparisons.
fn normalise_label(text: &str) -> String {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| w.to_lowercase())
        .collect::<Vec<_>>()
        .join(" ")
}

/// A collection title without its trailing " Notes", so the collection
/// "Photosynthesis Notes" matches the topic "photosynthesis".
fn collection_core(title: &str) -> String {
    let norm = normalise_label(title);
    norm.strip_suffix(" notes").unwrap_or("").trim().to_string()
}

/// True when `label` contains the core words of a collection title as whole
/// words, e.g. label "photosynthesis" matches "Photosynthesis Notes".
fn label_matches_collection(label: &str, collection_title: &str) -> bool {
    let core = collection_core(collection_title);
    let label = normalise_label(label);
    if core.is_empty() || label.is_empty() {
        return false;
    }
    format!(" {} ", label).contains(&format!(" {} ", core))
}

/// Capitalise the first letter of a topic word for display.
fn display_topic(topic: &str) -> String {
    let mut chars = topic.chars();
    match chars.next() {
        Some(c) => format!("{}{}", c.to_uppercase(), chars.as_str()),
        None => String::new(),
    }
}

/// Pick the single piece a note gives.
/// Order: key point, first topic, subject, then a generic "opened" line.
pub fn choose_piece(insight: &DocumentInsight) -> (String, &'static str) {
    if let Some(point) = insight
        .key_points
        .iter()
        .map(|p| p.trim())
        .find(|p| !p.is_empty())
    {
        return (point.to_string(), "key_point");
    }
    if let Some(topic) = insight
        .topics
        .iter()
        .map(|t| t.trim())
        .find(|t| !t.is_empty())
    {
        return (display_topic(topic), "topic");
    }
    if let Some(subject) = insight
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return (subject.to_string(), "subject");
    }
    let doc_type = insight.doc_type.as_deref().map(str::trim).unwrap_or("");
    if doc_type.is_empty() {
        ("Opened a note".to_string(), "opened")
    } else {
        (format!("Opened a {}", doc_type), "opened")
    }
}

/// Group key for a note: a matching collection title, else its subject,
/// else its first topic, else `Other`.
pub fn choose_topic(insight: &DocumentInsight, collections: &[VirtualCollection]) -> String {
    let candidates: Vec<&str> = insight
        .topics
        .iter()
        .map(|t| t.trim())
        .chain(insight.subject.as_deref().map(str::trim))
        .filter(|t| !t.is_empty())
        .collect();
    for collection in collections {
        if candidates
            .iter()
            .any(|candidate| label_matches_collection(candidate, &collection.title))
        {
            return collection.title.clone();
        }
    }
    if let Some(subject) = insight
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return subject.to_string();
    }
    if let Some(topic) = insight
        .topics
        .iter()
        .map(|t| t.trim())
        .find(|t| !t.is_empty())
    {
        return display_topic(topic);
    }
    OTHER_TOPIC.to_string()
}

/* ------------------------------------------------------------------ */
/* Database reads and writes                                           */
/* ------------------------------------------------------------------ */

const PIECE_SELECT: &str = "SELECT e.id, e.parent_id, e.name, e.relative_path, e.absolute_path,
        e.extension, e.entry_type, e.file_size, e.modified_at,
        k.topic, k.text, k.kind, k.found_at,
        COALESCE(r.recall_count, 0), r.first_recalled_at, r.last_recalled_at
   FROM knowledge_pieces k
   JOIN filesystem_entries e ON e.id = k.entry_id
   LEFT JOIN (
       SELECT entry_id,
              SUM(CASE WHEN correct = 1 THEN 1 ELSE 0 END) AS recall_count,
              MIN(CASE WHEN correct = 1 THEN at END) AS first_recalled_at,
              MAX(CASE WHEN correct = 1 THEN at END) AS last_recalled_at
         FROM recall_events
        GROUP BY entry_id
   ) r ON r.entry_id = k.entry_id";

fn map_piece(row: &Row<'_>) -> rusqlite::Result<KnowledgePiece> {
    let entry = FsEntry {
        id: row.get(0)?,
        parent_id: row.get(1)?,
        name: row.get(2)?,
        relative_path: row.get(3)?,
        absolute_path: row.get(4)?,
        extension: row.get(5)?,
        entry_type: row.get(6)?,
        file_size: row.get(7)?,
        modified_at: row.get(8)?,
    };
    let recall_count: i64 = row.get(13)?;
    Ok(KnowledgePiece {
        entry_id: entry.id,
        entry,
        topic: row.get(9)?,
        text: row.get(10)?,
        kind: row.get(11)?,
        found_at: row.get(12)?,
        recall_count: recall_count.max(0) as u32,
        first_recalled_at: row.get(14)?,
        last_recalled_at: row.get(15)?,
    })
}

fn get_piece_conn(conn: &Connection, entry_id: i64) -> Result<Option<KnowledgePiece>, String> {
    let sql = format!("{} WHERE k.entry_id = ?1", PIECE_SELECT);
    conn.query_row(&sql, params![entry_id], map_piece)
        .optional()
        .map_err(|e| format!("Could not read the knowledge piece: {}", e))
}

fn list_pieces_conn(conn: &Connection) -> Result<Vec<KnowledgePiece>, String> {
    let sql = format!("{} ORDER BY k.found_at DESC, k.entry_id ASC", PIECE_SELECT);
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("Could not prepare the knowledge journal: {}", e))?;
    let rows = stmt
        .query_map([], map_piece)
        .map_err(|e| format!("Could not read the knowledge journal: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Could not read a knowledge piece: {}", e))?);
    }
    Ok(out)
}

fn load_entry_or_err(conn: &Connection, entry_id: i64) -> Result<FsEntry, String> {
    let entry = db::get_entry_conn(conn, entry_id)?
        .ok_or_else(|| "The selected file was not found in the index.".to_string())?;
    if entry.entry_type != "file" {
        return Err("Only files can give knowledge pieces.".to_string());
    }
    Ok(entry)
}

/// Load the stored insight, or classify the note on the spot (offline,
/// deterministic) when the content index has not reached it yet.
fn load_or_classify_insight(conn: &Connection, entry: &FsEntry) -> Result<DocumentInsight, String> {
    if let Some(insight) = content::get_insight_conn(conn, entry.id)? {
        return Ok(insight);
    }
    let insight = content::deterministic_classification(entry, "", "");
    content::save_insight_conn(conn, &insight)?;
    Ok(insight)
}

struct Group {
    title: String,
    total: u32,
    collection_entry_ids: Option<HashSet<i64>>,
    pieces: Vec<KnowledgePiece>,
    /// 0 = virtual collection, 1 = subject, 2 = other piece topic.
    rank: u8,
}

impl Group {
    fn found(&self) -> u32 {
        self.pieces.len() as u32
    }
}

fn build_journal_conn(conn: &Connection) -> Result<KnowledgeJournal, String> {
    let collections = content::list_virtual_collections_conn(conn)?;
    let pieces = list_pieces_conn(conn)?;

    let mut existing_files: HashSet<i64> = HashSet::new();
    {
        let mut stmt = conn
            .prepare("SELECT id FROM filesystem_entries WHERE entry_type = 'file'")
            .map_err(|e| format!("Could not list files for the journal: {}", e))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, i64>(0))
            .map_err(|e| format!("Could not list files for the journal: {}", e))?;
        for row in rows {
            existing_files.insert(row.map_err(|e| format!("Could not read a file id: {}", e))?);
        }
    }

    let mut groups: Vec<Group> = Vec::new();

    // 1. Virtual collections as topic sections.
    for collection in &collections {
        let total = collection
            .entry_ids
            .iter()
            .filter(|id| existing_files.contains(id))
            .count() as u32;
        groups.push(Group {
            title: collection.title.clone(),
            total,
            collection_entry_ids: Some(collection.entry_ids.iter().copied().collect()),
            pieces: Vec::new(),
            rank: 0,
        });
    }

    // 2. Subjects as topic sections (skipping subjects a collection already names).
    let mut subject_counts: Vec<(String, u32)> = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT TRIM(c.subject), COUNT(*)
                   FROM document_classifications c
                   JOIN filesystem_entries e ON e.id = c.entry_id AND e.entry_type = 'file'
                  WHERE c.subject IS NOT NULL AND TRIM(c.subject) <> ''
                  GROUP BY TRIM(c.subject)
                  ORDER BY TRIM(c.subject) COLLATE NOCASE ASC",
            )
            .map_err(|e| format!("Could not list subjects for the journal: {}", e))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
            })
            .map_err(|e| format!("Could not list subjects for the journal: {}", e))?;
        for row in rows {
            let (subject, count) =
                row.map_err(|e| format!("Could not read a subject row: {}", e))?;
            subject_counts.push((subject, count.max(0) as u32));
        }
    }
    for (subject, count) in subject_counts {
        if collections
            .iter()
            .any(|c| label_matches_collection(&subject, &c.title))
        {
            continue;
        }
        groups.push(Group {
            title: subject,
            total: count,
            collection_entry_ids: None,
            pieces: Vec::new(),
            rank: 1,
        });
    }

    // 3. File each piece under one group. Pieces with a topic that matches no
    //    collection or subject get their own group with total = found.
    let total_found = pieces.len() as u32;
    // Recall evidence: a note counts as recalled once a correct practice answer
    // exists for it (research: docs/research/D06).
    let total_recalled = pieces.iter().filter(|p| p.recall_count > 0).count() as u32;
    for piece in pieces {
        let mut target: Option<usize> = None;
        for (index, group) in groups.iter().enumerate() {
            match group.rank {
                0 => {
                    let title_hit = group.title.eq_ignore_ascii_case(&piece.topic);
                    let member_hit = group
                        .collection_entry_ids
                        .as_ref()
                        .map(|ids| ids.contains(&piece.entry_id))
                        .unwrap_or(false);
                    if title_hit || member_hit {
                        target = Some(index);
                        break;
                    }
                }
                _ => {
                    if group.title.eq_ignore_ascii_case(&piece.topic) {
                        target = Some(index);
                        break;
                    }
                }
            }
        }
        let index = match target {
            Some(index) => index,
            None => {
                groups.push(Group {
                    title: piece.topic.clone(),
                    total: 0,
                    collection_entry_ids: None,
                    pieces: Vec::new(),
                    rank: 2,
                });
                groups.len() - 1
            }
        };
        groups[index].pieces.push(piece);
    }

    for group in &mut groups {
        if group.total < group.found() {
            group.total = group.found();
        }
    }
    groups.sort_by(|a, b| {
        a.rank
            .cmp(&b.rank)
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });

    let topics: Vec<JournalTopic> = groups
        .into_iter()
        .map(|group| {
            let found = group.found();
            let recalled = group.pieces.iter().filter(|p| p.recall_count > 0).count() as u32;
            JournalTopic {
                title: group.title,
                total: group.total,
                found,
                recalled,
                pieces: group.pieces,
            }
        })
        .collect();

    Ok(KnowledgeJournal {
        topics,
        total_found,
        total_recalled,
    })
}

/// Record that a note was opened. The first call stores one knowledge piece and
/// returns `is_new = true`; later calls return the stored piece unchanged.
pub fn mark_file_found_conn(
    conn: &Connection,
    entry_id: i64,
) -> Result<MarkFileFoundResult, String> {
    let entry = load_entry_or_err(conn, entry_id)?;
    let mut is_new = false;

    if get_piece_conn(conn, entry_id)?.is_none() {
        let insight = load_or_classify_insight(conn, &entry)?;
        let collections = content::list_virtual_collections_conn(conn)?;
        let (text, kind) = choose_piece(&insight);
        let topic = choose_topic(&insight, &collections);
        let now = db::unix_ms();
        let inserted = conn
            .execute(
                "INSERT OR IGNORE INTO knowledge_pieces (entry_id, topic, text, kind, found_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![entry.id, topic, text, kind, now],
            )
            .map_err(|e| format!("Could not save the knowledge piece: {}", e))?;
        is_new = inserted == 1;
    }

    let piece = get_piece_conn(conn, entry_id)?
        .ok_or_else(|| "Could not read back the knowledge piece.".to_string())?;
    let journal = build_journal_conn(conn)?;
    let (topic_found, topic_total) = journal
        .topics
        .iter()
        .find(|t| t.title.eq_ignore_ascii_case(&piece.topic))
        .map(|t| (t.found, t.total))
        .unwrap_or((1, 1));
    let topic = piece.topic.clone();
    Ok(MarkFileFoundResult {
        is_new,
        piece,
        topic,
        topic_found,
        topic_total,
    })
}

/* ------------------------------------------------------------------ */
/* In-world topic display (§2.6)                                       */
/* ------------------------------------------------------------------ */

/// Journal found/total counts for a topic label. A label that matches a
/// collection title routes to that collection, just like `choose_topic` and the
/// journal grouping do.
fn topic_counts_for_label(
    journal: &KnowledgeJournal,
    collections: &[VirtualCollection],
    label: &str,
) -> (u32, u32) {
    if let Some(topic) = journal
        .topics
        .iter()
        .find(|t| t.title.eq_ignore_ascii_case(label))
    {
        return (topic.found, topic.total);
    }
    if let Some(collection) = collections
        .iter()
        .find(|c| label_matches_collection(label, &c.title))
    {
        if let Some(topic) = journal
            .topics
            .iter()
            .find(|t| t.title.eq_ignore_ascii_case(&collection.title))
        {
            return (topic.found, topic.total);
        }
    }
    (0, 0)
}

fn build_knowledge_display_conn(
    conn: &Connection,
    region: &WorldRegion,
) -> Result<KnowledgeDisplay, String> {
    let mut slots: Vec<KnowledgeSlot> = Vec::new();
    let folder_id = match region.source_entry_id {
        Some(id) if !region.is_overworld => id,
        _ => {
            return Ok(KnowledgeDisplay {
                region_id: region.id,
                region_name: region.name.clone(),
                slots,
            })
        }
    };

    let files = db::get_files_under_conn(conn, folder_id, 1_000_000)?;
    let building_ids: HashSet<i64> = files.iter().map(|f| f.id).collect();
    let collections = content::list_virtual_collections_conn(conn)?;
    let journal = build_journal_conn(conn)?;

    // 1. Topics from the collections that include notes in this building.
    let mut seen: HashSet<String> = HashSet::new();
    for collection in &collections {
        let in_building = collection
            .entry_ids
            .iter()
            .filter(|id| building_ids.contains(id))
            .count();
        if in_building == 0 {
            continue;
        }
        if !seen.insert(collection.title.to_lowercase()) {
            continue;
        }
        let (found, total) = topic_counts_for_label(&journal, &collections, &collection.title);
        let total = total.max(in_building as u32).max(found);
        slots.push(KnowledgeSlot {
            title: collection.title.clone(),
            found,
            total,
            lit: found > 0,
        });
    }

    // 2. Fall back to the building's subjects when no collection includes it.
    if slots.is_empty() {
        let mut subject_counts: HashMap<String, (String, u32)> = HashMap::new();
        {
            let mut stmt = conn
                .prepare(
                    "SELECT c.entry_id, TRIM(c.subject)
                       FROM document_classifications c
                      WHERE c.subject IS NOT NULL AND TRIM(c.subject) <> ''",
                )
                .map_err(|e| format!("Could not list subjects for the display: {}", e))?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(|e| format!("Could not list subjects for the display: {}", e))?;
            for row in rows {
                let (entry_id, subject) =
                    row.map_err(|e| format!("Could not read a subject row: {}", e))?;
                if !building_ids.contains(&entry_id) {
                    continue;
                }
                let entry = subject_counts
                    .entry(subject.to_lowercase())
                    .or_insert_with(|| (subject.clone(), 0));
                entry.1 += 1;
            }
        }
        for (_, (subject, count)) in subject_counts {
            let (found, total) = topic_counts_for_label(&journal, &collections, &subject);
            let total = total.max(count).max(found);
            slots.push(KnowledgeSlot {
                title: subject,
                found,
                total,
                lit: found > 0,
            });
        }
    }

    slots.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    Ok(KnowledgeDisplay {
        region_id: region.id,
        region_name: region.name.clone(),
        slots,
    })
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

pub fn mark_file_found(db: &Db, entry_id: i64) -> Result<MarkFileFoundResult, String> {
    db.with_connection_mut(|conn| mark_file_found_conn(conn, entry_id))
}

/// Distinct notes with at least one correct recall. Districts gate on this,
/// not on the number of notes merely opened (research: docs/research/D01, D08).
pub fn count_recalled_pieces_conn(conn: &Connection) -> Result<u32, String> {
    conn.query_row(
        "SELECT COUNT(DISTINCT entry_id) FROM recall_events WHERE correct = 1",
        [],
        |row| row.get::<_, i64>(0),
    )
    .map(|count| count.max(0) as u32)
    .map_err(|e| format!("Could not count recalled notes: {}", e))
}

/// Record one practice attempt (quiz answer) for a note. Correct answers are
/// recall evidence; wrong answers are kept too so attempts are honest, but only
/// correct answers advance the ladder.
pub fn record_recall_conn(
    conn: &Connection,
    entry_id: i64,
    correct: bool,
) -> Result<RecallResult, String> {
    load_entry_or_err(conn, entry_id)?;
    // A saved note can be reviewed before anyone opens it. Create its
    // knowledge piece so the journal and mastery ladder show the recall
    // evidence (mockApi.record_recall creates the piece the same way).
    if get_piece_conn(conn, entry_id)?.is_none() {
        mark_file_found_conn(conn, entry_id)?;
    }
    let now = db::unix_ms();
    conn.execute(
        "INSERT INTO recall_events (entry_id, correct, at) VALUES (?1, ?2, ?3)",
        params![entry_id, if correct { 1 } else { 0 }, now],
    )
    .map_err(|e| format!("Could not save the recall attempt: {}", e))?;

    let (recall_count, last_recalled_at): (i64, Option<i64>) = conn
        .query_row(
            "SELECT SUM(CASE WHEN correct = 1 THEN 1 ELSE 0 END),
                    MAX(CASE WHEN correct = 1 THEN at END)
               FROM recall_events WHERE entry_id = ?1",
            params![entry_id],
            |row| Ok((row.get::<_, Option<i64>>(0)?.unwrap_or(0), row.get(1)?)),
        )
        .map_err(|e| format!("Could not read recall progress: {}", e))?;

    Ok(RecallResult {
        entry_id,
        correct,
        recall_count: recall_count.max(0) as u32,
        last_recalled_at: last_recalled_at.unwrap_or(now),
        total_recalled: count_recalled_pieces_conn(conn)?,
    })
}

pub fn record_recall(db: &Db, entry_id: i64, correct: bool) -> Result<RecallResult, String> {
    db.with_connection_mut(|conn| record_recall_conn(conn, entry_id, correct))
}

pub fn get_knowledge_journal(db: &Db) -> Result<KnowledgeJournal, String> {
    db.with_connection_mut(|conn| build_journal_conn(conn))
}

pub fn get_topic_progress(db: &Db) -> Result<Vec<TopicProgress>, String> {
    let journal = get_knowledge_journal(db)?;
    Ok(journal
        .topics
        .into_iter()
        .map(|topic| TopicProgress {
            title: topic.title,
            total: topic.total,
            found: topic.found,
        })
        .collect())
}

/// Topic slots for the knowledge_display of one building.
pub fn get_knowledge_display(db: &Db, region_id: i64) -> Result<KnowledgeDisplay, String> {
    let region = db
        .get_region(region_id)?
        .ok_or_else(|| "That building is not part of the world yet.".to_string())?;
    db.with_connection_mut(|conn| build_knowledge_display_conn(conn, &region))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn insight(
        key_points: &[&str],
        topics: &[&str],
        subject: Option<&str>,
        doc_type: Option<&str>,
    ) -> DocumentInsight {
        DocumentInsight {
            entry_id: 1,
            summary: None,
            subject: subject.map(str::to_string),
            doc_type: doc_type.map(str::to_string),
            topics: topics.iter().map(|t| t.to_string()).collect(),
            key_points: key_points.iter().map(|p| p.to_string()).collect(),
            provider: None,
            generated_at: None,
        }
    }

    fn collection(title: &str, entry_ids: Vec<i64>) -> VirtualCollection {
        VirtualCollection {
            id: 1,
            title: title.to_string(),
            description: String::new(),
            entry_ids,
            model: "deterministic".to_string(),
            created_at: 0,
        }
    }

    #[test]
    fn piece_order_is_key_point_then_topic_then_subject_then_opened() {
        let full = insight(
            &["ATP is made here"],
            &["respiration"],
            Some("Bio"),
            Some("notes"),
        );
        assert_eq!(
            choose_piece(&full),
            ("ATP is made here".to_string(), "key_point")
        );

        let topic_only = insight(&[], &["photosynthesis"], Some("Bio"), Some("notes"));
        assert_eq!(
            choose_piece(&topic_only),
            ("Photosynthesis".to_string(), "topic")
        );

        let subject_only = insight(&[], &[], Some("Bio"), Some("notes"));
        assert_eq!(choose_piece(&subject_only), ("Bio".to_string(), "subject"));

        let bare = insight(&[], &[], None, Some("document"));
        assert_eq!(
            choose_piece(&bare),
            ("Opened a document".to_string(), "opened")
        );

        let nothing = insight(&[], &[], None, None);
        assert_eq!(
            choose_piece(&nothing),
            ("Opened a note".to_string(), "opened")
        );
    }

    #[test]
    fn topic_prefers_matching_collection_then_subject_then_topic() {
        let collections = vec![
            collection("Photosynthesis Notes", vec![1, 2, 3]),
            collection("Cell Division Notes", vec![4, 5]),
        ];

        let matching = insight(
            &[],
            &["photosynthesis", "light"],
            Some("Bio"),
            Some("notes"),
        );
        assert_eq!(
            choose_topic(&matching, &collections),
            "Photosynthesis Notes"
        );

        // Subject matching a collection title also routes to the collection.
        let by_subject = insight(&[], &[], Some("cell division"), Some("notes"));
        assert_eq!(
            choose_topic(&by_subject, &collections),
            "Cell Division Notes"
        );

        let no_collection = insight(&[], &["respiration"], Some("Bio"), Some("notes"));
        assert_eq!(choose_topic(&no_collection, &collections), "Bio");

        let topic_only = insight(&[], &["respiration"], None, Some("notes"));
        assert_eq!(choose_topic(&topic_only, &collections), "Respiration");

        let bare = insight(&[], &[], None, None);
        assert_eq!(choose_topic(&bare, &collections), OTHER_TOPIC);
    }
}
