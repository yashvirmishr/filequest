//! Unit tests for the Google link spike. No network, no keyring, no browser:
//! only the pure pieces (PKCE, URL building, query parsing, API parsing, file
//! naming) are exercised. The live OAuth round-trip is a manual check, see
//! `docs/GOOGLE_LINK_SPIKE.md`.

use super::*;
use serde_json::json;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

#[test]
fn sha256_matches_the_standard_vectors() {
    assert_eq!(
        hex(&sha256(b"")),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        hex(&sha256(b"abc")),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    // 56 bytes: forces the two-block padding path.
    assert_eq!(
        hex(&sha256(
            b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
        )),
        "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
    );
}

#[test]
fn pkce_challenge_matches_the_rfc7636_example() {
    let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    assert_eq!(
        pkce_challenge(verifier),
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    );
}

#[test]
fn verifier_is_a_valid_rfc7636_length_and_charset() {
    let v = pkce_verifier();
    assert!((43..=128).contains(&v.len()), "verifier length {}", v.len());
    assert!(v
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.'));
    assert_ne!(v, pkce_verifier(), "each attempt needs a fresh verifier");
}

#[test]
fn state_is_random_per_call() {
    assert_ne!(random_state(), random_state());
    assert_eq!(random_state().len(), 22);
}

#[test]
fn auth_url_carries_every_parameter_the_consent_screen_needs() {
    let url = build_auth_url(
        "1234.apps.googleusercontent.com",
        "http://127.0.0.1:51234",
        "st4te",
        "challenge",
    );
    assert!(url.starts_with(AUTH_ENDPOINT));
    assert!(url.contains("client_id=1234.apps.googleusercontent.com"));
    assert!(url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A51234"));
    assert!(url.contains("response_type=code"));
    assert!(url.contains("code_challenge=challenge"));
    assert!(url.contains("code_challenge_method=S256"));
    assert!(url.contains("state=st4te"));
    assert!(url.contains("access_type=offline"));
    assert!(url.contains("prompt=consent"));
    // The scope list is space separated and url encoded.
    assert!(url.contains("scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive.readonly"));
    assert!(url.contains("%20"));
}

#[test]
fn query_parsing_reads_the_redirect_request_line() {
    let query = parse_query(
        "GET /?state=abc%2F1&code=4%2F0AeanS0&scope=https://www.googleapis.com/auth/drive.readonly HTTP/1.1",
    );
    assert_eq!(query.get("state").map(String::as_str), Some("abc/1"));
    assert_eq!(query.get("code").map(String::as_str), Some("4/0AeanS0"));
    assert!(parse_query("GET /favicon.ico HTTP/1.1").is_empty());
}

#[test]
fn url_decoding_handles_percent_and_plus() {
    assert_eq!(urldecode("a%20b+c%2F"), "a b c/");
    assert_eq!(urldecode("bad%ZZ"), "bad%ZZ");
}

#[test]
fn courses_parse_from_the_classroom_shape() {
    let value = json!({
        "courses": [
            {"id": "101", "name": "Biology 10", "section": "Period 2", "room": "204",
             "alternateLink": "https://classroom.google.com/c/101"},
            {"id": "102", "name": "Chemistry"}
        ]
    });
    let courses = parse_courses(&value);
    assert_eq!(courses.len(), 2);
    assert_eq!(courses[0].id, "101");
    assert_eq!(courses[0].name, "Biology 10");
    assert_eq!(courses[0].section.as_deref(), Some("Period 2"));
    assert!(courses[1].section.is_none());
    assert!(parse_courses(&json!({})).is_empty());
}

#[test]
fn coursework_keeps_titles_links_and_drive_attachments() {
    let value = json!({
        "courseWork": [
            {
                "id": "w1",
                "title": "Cell division worksheet",
                "alternateLink": "https://classroom.google.com/c/101/a/w1",
                "materials": [
                    {"driveFile": {"driveFile": {"id": "d1", "title": "worksheet.pdf",
                                                 "alternateLink": "https://drive.google.com/file/d/d1"}}},
                    {"youtubeVideo": {"id": "abc"}}
                ]
            }
        ]
    });
    let items = parse_coursework("101", "work", &value, "courseWork");
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].course_id, "101");
    assert_eq!(items[0].kind, "work");
    assert_eq!(items[0].title, "Cell division worksheet");
    assert_eq!(items[0].files.len(), 1);
    assert_eq!(items[0].files[0].id, "d1");
    assert_eq!(items[0].files[0].title, "worksheet.pdf");
}

#[test]
fn drive_file_list_parses() {
    let value = json!({
        "files": [
            {"id": "f1", "name": "Notes.pdf", "mimeType": "application/pdf",
             "modifiedTime": "2026-01-02T10:00:00.000Z"}
        ]
    });
    let files = parse_drive_files(&value);
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].name, "Notes.pdf");
    assert_eq!(files[0].mime_type, "application/pdf");
    assert_eq!(
        files[0].modified_time.as_deref(),
        Some("2026-01-02T10:00:00.000Z")
    );
}

#[test]
fn google_error_bodies_become_one_readable_line() {
    let body = r#"{"error":{"code":403,"message":"The caller does not have permission","status":"PERMISSION_DENIED"}}"#;
    assert_eq!(
        concise_error_body(body),
        "The caller does not have permission"
    );
    assert_eq!(
        concise_error_body(r#"{"error":"invalid_grant","error_description":"Bad Request"}"#),
        "Bad Request"
    );
    assert_eq!(concise_error_body("plain failure"), "plain failure");
}

#[test]
fn file_names_are_made_safe() {
    assert_eq!(safe_file_name("Cell Division!"), "Cell Division!");
    assert_eq!(safe_file_name("../../etc/passwd"), "-..-etc-passwd");
    assert_eq!(safe_file_name("   "), "google-file");
    assert_eq!(safe_file_name("a/b\\c:d"), "a-b-c-d");
    let long = "x".repeat(200);
    assert_eq!(safe_file_name(&long).len(), 120);
}

#[test]
fn extensions_are_added_only_when_missing() {
    assert_eq!(with_extension("notes", "md"), "notes.md");
    assert_eq!(with_extension("notes.md", "md"), "notes.md");
    assert_eq!(split_extension("notes.md"), ("notes".into(), ".md".into()));
    assert_eq!(split_extension("notes"), ("notes".into(), String::new()));
}

#[test]
fn import_never_overwrites_an_existing_file() {
    let dir = std::env::temp_dir().join(format!(
        "filequest_google_import_{}_{}",
        std::process::id(),
        now_ms()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let first = unique_path(&dir, "notes.md");
    assert_eq!(first, dir.join("notes.md"));
    std::fs::write(&first, "one").unwrap();
    let second = unique_path(&dir, "notes.md");
    assert_eq!(second, dir.join("notes-2.md"));
    std::fs::write(&second, "two").unwrap();
    let third = unique_path(&dir, "notes.md");
    assert_eq!(third, dir.join("notes-3.md"));

    let _ = std::fs::remove_dir_all(&dir);
}
