//! Live validation harness: drives the real backend modules against a database
//! copy (used for product validation; not part of the shipped app).
//!
//! Usage:
//!   cargo run --example validate -- <db_path> <command> [args...]

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use filequest_lib::ai;
use filequest_lib::ai::provider::AiProvider;
use filequest_lib::db::Db;
use filequest_lib::models::{AiConfig, ContentStatus, EmbeddingStatus};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: validate <db_path> <command> [args...]");
        std::process::exit(2);
    }
    let db_path = &args[1];
    let cmd = args[2].as_str();
    let db = match Db::open(db_path.to_string()) {
        Ok(d) => d,
        Err(e) => {
            eprintln!("open db failed: {}", e);
            std::process::exit(1);
        }
    };
    let result: Result<(), String> = (|| -> Result<(), String> {
        match cmd {
            "status" => {
                let st = ai::get_ai_status(&db)?;
                let es = ai::get_embedding_status(&db)?;
                println!(
                    "ai: enabled={} provider={} model={:?} has_key={} connected={:?}",
                    st.enabled, st.provider, st.model, st.has_api_key, st.connected
                );
                println!("embeddings: state={:?} provider={:?} model={:?} embedded={}/{} stale={} msg={:?}",
                es.state, es.provider, es.model, es.embedded_chunks, es.total_chunks, es.stale, es.message);
                Ok(())
            }
            "set-local" => {
                let endpoint = args.get(3).cloned().unwrap_or_default();
                let model = args
                    .get(4)
                    .cloned()
                    .unwrap_or_else(|| "test-model".to_string());
                let cfg = AiConfig {
                    enabled: true,
                    provider: "local".to_string(),
                    endpoint: Some(endpoint),
                    model: Some(model),
                    api_key: None,
                };
                let st = ai::set_ai_config(&db, &cfg)?;
                println!(
                    "configured provider={} endpoint={:?} model={:?} connected={:?}",
                    st.provider, st.endpoint, st.model, st.connected
                );
                Ok(())
            }
            // Real Google provider: key is read from FILEQUEST_AI_API_KEY (never printed)
            // and stored in the OS keyring exactly like the app's AI Settings does.
            "set-google" => {
                let model = args.get(3).cloned();
                let key = std::env::var("FILEQUEST_AI_API_KEY")
                    .map_err(|_| "set FILEQUEST_AI_API_KEY in the environment first".to_string())?;
                let cfg = AiConfig {
                    enabled: true,
                    provider: "google".to_string(),
                    endpoint: None,
                    model,
                    api_key: Some(key),
                };
                let st = ai::set_ai_config(&db, &cfg)?;
                println!(
                    "configured provider={} model={:?} has_key={}",
                    st.provider, st.model, st.has_api_key
                );
                Ok(())
            }
            "chat" => {
                let q = args.get(3).cloned().unwrap_or_default();
                let cfg = ai::read_config(&db)?;
                let provider = ai::build_provider(&cfg);
                match provider.complete_json("Reply with a JSON object only.", &q) {
                    Ok(v) => println!("chat ok: {}", v),
                    Err(e) => println!("chat error: {}", e),
                }
                Ok(())
            }
            "disable" => {
                let cfg = AiConfig {
                    enabled: false,
                    provider: "none".to_string(),
                    endpoint: None,
                    model: None,
                    api_key: None,
                };
                let st = ai::set_ai_config(&db, &cfg)?;
                println!("disabled: provider={} enabled={}", st.provider, st.enabled);
                Ok(())
            }
            "test" => {
                let st = ai::test_ai_connection(&db)?;
                println!(
                    "test: connected={:?} message={:?}",
                    st.connected, st.message
                );
                Ok(())
            }
            "embed" => {
                let cancel_after: u64 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(0);
                let status = Arc::new(Mutex::new(EmbeddingStatus::default()));
                let cancel = Arc::new(AtomicBool::new(false));
                if cancel_after > 0 {
                    let c = cancel.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(cancel_after));
                        c.store(true, Ordering::SeqCst);
                    });
                }
                let t0 = std::time::Instant::now();
                ai::run_embedding_job(&db, status.clone(), cancel);
                let s = status.lock().unwrap().clone();
                println!(
                    "embed done in {} ms: state={:?} embedded={}/{} msg={:?}",
                    t0.elapsed().as_millis(),
                    s.state,
                    s.embedded_chunks,
                    s.total_chunks,
                    s.message
                );
                let after = ai::get_embedding_status(&db)?;
                println!(
                    "db status: state={:?} embedded={}/{} stale={}",
                    after.state, after.embedded_chunks, after.total_chunks, after.stale
                );
                Ok(())
            }
            "search" => {
                let q = args.get(3).cloned().unwrap_or_default();
                let limit: u32 = args.get(4).and_then(|s| s.parse().ok()).unwrap_or(5);
                let hits = ai::semantic_search(&db, &q, limit)?;
                println!("semantic_search({:?}) -> {} hits", q, hits.len());
                for h in &hits {
                    println!(
                        "  [{}] #{} {} | score={:.4} | {}",
                        h.source,
                        h.entry.id,
                        h.entry.name,
                        h.score,
                        h.snippet
                            .chars()
                            .take(90)
                            .collect::<String>()
                            .replace('\n', " ")
                    );
                }
                Ok(())
            }
            "content" => {
                let q = args.get(3).cloned().unwrap_or_default();
                let limit: u32 = args.get(4).and_then(|s| s.parse().ok()).unwrap_or(5);
                let hits = db.with_connection_mut(|conn| {
                    filequest_lib::content::search_content_conn(conn, &q, limit)
                })?;
                println!("content_search({:?}) -> {} hits", q, hits.len());
                for h in &hits {
                    println!(
                        "  #{} {} | {}",
                        h.entry.id,
                        h.entry.name,
                        h.snippet
                            .chars()
                            .take(90)
                            .collect::<String>()
                            .replace('\n', " ")
                    );
                }
                Ok(())
            }
            "ask" => {
                let q = args.get(3).cloned().unwrap_or_default();
                let reply = ai::ask_assistant_turn(&db, &q)?;
                println!(
                    "answer (mode={}, used_ai={}):\n{}",
                    reply.mode, reply.used_ai, reply.answer
                );
                println!("sources ({}):", reply.sources.len());
                for s in &reply.sources {
                    println!(
                        "  #{} {} — {} | {}",
                        s.entry_id,
                        s.name,
                        s.relative_path,
                        s.snippet
                            .chars()
                            .take(70)
                            .collect::<String>()
                            .replace('\n', " ")
                    );
                }
                // verify every source exists in the index
                for s in &reply.sources {
                    let exists = db.get_entry(s.entry_id)?.is_some();
                    println!("  source #{} exists_in_index={}", s.entry_id, exists);
                }
                Ok(())
            }
            "history" => {
                let h = ai::assistant_history(&db)?;
                println!("history: {} messages", h.len());
                for m in &h {
                    println!(
                        "  #{} {} ({}) {:?} sources={}",
                        m.id,
                        m.role,
                        if m.used_ai { "ai" } else { "offline" },
                        m.content.chars().take(80).collect::<String>(),
                        m.sources.len()
                    );
                }
                Ok(())
            }
            "clearhistory" => {
                ai::clear_assistant_history(&db)?;
                println!("history cleared");
                Ok(())
            }
            "reindex" => {
                let status = Arc::new(Mutex::new(ContentStatus::default()));
                let cancel = Arc::new(AtomicBool::new(false));
                let t0 = std::time::Instant::now();
                filequest_lib::content::run_content_index(
                    db.path().to_path_buf(),
                    status.clone(),
                    cancel,
                );
                let st = status.lock().unwrap().clone();
                println!(
                    "reindex in {} ms: state={:?} indexed={} skipped={} failed={}",
                    t0.elapsed().as_millis(),
                    st.state,
                    st.indexed_files,
                    st.skipped_files,
                    st.failed_files
                );
                Ok(())
            }
            "contentstatus" => {
                let _ = ContentStatus::default();
                Ok(())
            }
            "" => Ok(()),
            other => Err(format!("unknown command {}", other)),
        }
    })();
    if let Err(e) = result {
        eprintln!("error: {}", e);
        std::process::exit(1);
    }
}
