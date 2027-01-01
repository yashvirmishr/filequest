//! Google Drive + Google Classroom linking (experimental spike).
//!
//! One question: can a student connect their own Google account and pull
//! classroom material into the village's Inbox folder without any server?
//!
//! Everything runs on the device:
//! * OAuth 2.0 authorization-code flow with **PKCE** and the **loopback**
//!   redirect (a "Desktop app" OAuth client from Google Cloud Console).
//! * The client id is ordinary config (in `app_state`); the tokens live in the
//!   Windows Credential Manager — never in SQLite, never in the frontend.
//! * Nothing talks to Google until the user presses *Connect*.
//!
//! This module only covers the spike: connect, list courses, list a course's
//! materials, list recent Drive files, copy one Drive file into the Inbox.
//! It is deliberately self-contained: no new crate dependencies (SHA-256 and
//! the base64url PKCE encoding are implemented here and unit-tested).

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::db::Db;
use crate::AppState;

pub const AUTH_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
pub const USERINFO_ENDPOINT: &str = "https://www.googleapis.com/oauth2/v3/userinfo";
pub const DRIVE_API: &str = "https://www.googleapis.com/drive/v3";
pub const CLASSROOM_API: &str = "https://classroom.googleapis.com/v1";

pub const SCOPE_DRIVE_READONLY: &str = "https://www.googleapis.com/auth/drive.readonly";
pub const SCOPE_COURSES_READONLY: &str =
    "https://www.googleapis.com/auth/classroom.courses.readonly";
pub const SCOPE_COURSEWORK_READONLY: &str =
    "https://www.googleapis.com/auth/classroom.coursework.me.readonly";
pub const SCOPE_MATERIALS_READONLY: &str =
    "https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly";

/// Scopes asked for at connect time. `drive.readonly` is a *restricted* scope:
/// the consent screen will show the "unverified app" warning unless the Cloud
/// project has been through Google's verification. That is expected in the
/// spike: keep the OAuth consent screen in **Testing** and add your own
/// account as a test user (see `docs/GOOGLE_LINK_SPIKE.md`).
pub const SCOPES: [&str; 4] = [
    SCOPE_DRIVE_READONLY,
    SCOPE_COURSES_READONLY,
    SCOPE_COURSEWORK_READONLY,
    SCOPE_MATERIALS_READONLY,
];

pub fn scope_string() -> String {
    SCOPES.join(" ")
}

const KEYRING_SERVICE: &str = "filequest";
const KEYRING_USER: &str = "google_oauth";
const CLIENT_ID_KEY: &str = "google_client_id";
/// How long to wait for the browser to come back with the authorization code.
const REDIRECT_TIMEOUT: Duration = Duration::from_secs(300);

// ------------------------------------------------------------------ wire types

#[derive(Debug, Clone, Serialize, Default)]
pub struct GoogleStatus {
    pub connected: bool,
    pub email: Option<String>,
    pub has_client_id: bool,
    pub client_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct GoogleCourse {
    pub id: String,
    pub name: String,
    pub section: Option<String>,
    pub room: Option<String>,
    pub link: Option<String>,
}

/// One file a piece of coursework points at.
#[derive(Debug, Clone, Serialize)]
pub struct GoogleFileRef {
    pub id: String,
    pub title: String,
    pub link: Option<String>,
}

/// One piece of coursework or course material.
#[derive(Debug, Clone, Serialize)]
pub struct GoogleMaterial {
    pub id: String,
    pub course_id: String,
    pub title: String,
    pub kind: String,
    pub link: Option<String>,
    pub files: Vec<GoogleFileRef>,
}

#[derive(Debug, Clone, Serialize)]
pub struct GoogleDriveFile {
    pub id: String,
    pub name: String,
    pub mime_type: String,
    pub modified_time: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StoredTokens {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at_ms: u64,
    pub email: Option<String>,
}

// ------------------------------------------------------------------ small pure helpers

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn base64url(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/// Plain SHA-256 (FIPS 180-4). Only used for the PKCE `S256` challenge.
pub fn sha256(data: &[u8]) -> [u8; 32] {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

/// PKCE `S256` challenge for a verifier (RFC 7636 §4.2).
pub fn pkce_challenge(verifier: &str) -> String {
    base64url(&sha256(verifier.as_bytes()))
}

/// Best-effort random bytes with no extra dependency: `RandomState` is seeded
/// from the OS by std, and is re-mixed with the clock and a counter.
fn random_bytes(n: usize) -> Vec<u8> {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut out = Vec::with_capacity(n + 8);
    let mut counter: u64 = 0;
    while out.len() < n {
        let state = RandomState::new();
        let mut h = state.build_hasher();
        h.write_u64(counter);
        h.write_u128(now_ms() as u128);
        h.write_u64(&state as *const _ as usize as u64);
        out.extend_from_slice(&h.finish().to_le_bytes());
        counter += 1;
    }
    out.truncate(n);
    out
}

/// A 43-character RFC 7636 verifier (32 random bytes, base64url, no padding).
pub fn pkce_verifier() -> String {
    base64url(&random_bytes(32))
}

/// 128 bits of state, base64url encoded, to tie the redirect to this attempt.
pub fn random_state() -> String {
    base64url(&random_bytes(16))
}

/// The URL the browser is opened at to start the consent screen.
pub fn build_auth_url(client_id: &str, redirect_uri: &str, state: &str, challenge: &str) -> String {
    format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        AUTH_ENDPOINT,
        urlencode(client_id),
        urlencode(redirect_uri),
        urlencode(&scope_string()),
        urlencode(challenge),
        urlencode(state),
    )
}

pub fn urlencode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for b in value.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

pub fn urldecode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                match u8::from_str_radix(hex, 16) {
                    Ok(b) => {
                        out.push(b);
                        i += 3;
                    }
                    Err(_) => {
                        out.push(b'%');
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            other => {
                out.push(other);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

/// Parse the query string of an HTTP request line (`GET /?code=..&state=.. HTTP/1.1`).
pub fn parse_query(request_line: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let target = request_line.split_whitespace().nth(1).unwrap_or("");
    let query = match target.split_once('?') {
        Some((_, q)) => q,
        None => return map,
    };
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            map.insert(urldecode(k), urldecode(v));
        }
    }
    map
}

// ------------------------------------------------------------------ keyring / config

fn keyring_entry() -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()
}

pub fn load_tokens() -> Option<StoredTokens> {
    let entry = keyring_entry()?;
    let raw = entry.get_password().ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    serde_json::from_str::<StoredTokens>(trimmed).ok()
}

pub fn save_tokens(tokens: &StoredTokens) -> Result<(), String> {
    let entry = keyring_entry().ok_or_else(|| "System keyring is unavailable.".to_string())?;
    let raw = serde_json::to_string(tokens)
        .map_err(|e| format!("Could not encode the Google session: {}", e))?;
    entry.set_password(&raw).map_err(|e| {
        format!(
            "Could not store the Google session in the system keyring: {}",
            e
        )
    })
}

pub fn clear_tokens() {
    if let Some(entry) = keyring_entry() {
        let _ = entry.delete_credential();
    }
}

fn client_id_from(db: &Db) -> Option<String> {
    db.get_state(CLIENT_ID_KEY)
        .ok()
        .flatten()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub fn status(db: &Db) -> GoogleStatus {
    let client_id = client_id_from(db);
    let tokens = load_tokens();
    GoogleStatus {
        connected: tokens.is_some(),
        email: tokens.and_then(|t| t.email),
        has_client_id: client_id.is_some(),
        client_id,
    }
}

// ------------------------------------------------------------------ http

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(20))
        .build()
}

fn http_error(context: &str, err: ureq::Error) -> String {
    match err {
        ureq::Error::Status(code, resp) => {
            let body = resp.into_string().unwrap_or_default();
            let detail = concise_error_body(&body);
            if detail.is_empty() {
                format!("{} failed (HTTP {}).", context, code)
            } else {
                format!("{} failed (HTTP {}): {}", context, code, detail)
            }
        }
        other => format!("{} failed: {}", context, other),
    }
}

/// Trim a Google error body down to something a student can read.
fn concise_error_body(body: &str) -> String {
    if let Ok(value) = serde_json::from_str::<Value>(body) {
        if let Some(msg) = value
            .pointer("/error/message")
            .and_then(|v| v.as_str())
            .or_else(|| value.get("error_description").and_then(|v| v.as_str()))
            .or_else(|| value.get("error").and_then(|v| v.as_str()))
        {
            return msg.chars().take(200).collect();
        }
    }
    body.trim().chars().take(200).collect()
}

fn get_json(url: &str, token: &str) -> Result<Value, String> {
    let resp = agent()
        .get(url)
        .set("Authorization", &format!("Bearer {}", token))
        .call()
        .map_err(|e| http_error("Google request", e))?;
    let text = resp
        .into_string()
        .map_err(|e| format!("Could not read the Google response: {}", e))?;
    serde_json::from_str(&text).map_err(|e| format!("Google sent unexpected data: {}", e))
}

fn get_bytes(url: &str, token: &str) -> Result<Vec<u8>, String> {
    let resp = agent()
        .get(url)
        .set("Authorization", &format!("Bearer {}", token))
        .call()
        .map_err(|e| http_error("Google download", e))?;
    let mut buf: Vec<u8> = Vec::new();
    resp.into_reader()
        .read_to_end(&mut buf)
        .map_err(|e| format!("Could not read the downloaded file: {}", e))?;
    Ok(buf)
}

// ------------------------------------------------------------------ oauth flow

struct TokenResponse {
    tokens: StoredTokens,
}

fn parse_token_response(value: &Value) -> Result<TokenResponse, String> {
    let access = value
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Google did not return an access token.".to_string())?
        .to_string();
    let refresh = value
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let expires_in = value
        .get("expires_in")
        .and_then(|v| v.as_u64())
        .unwrap_or(3600);
    Ok(TokenResponse {
        tokens: StoredTokens {
            access_token: access,
            refresh_token: refresh,
            expires_at_ms: now_ms() + expires_in.saturating_mul(1000),
            email: None,
        },
    })
}

fn token_request(params: &[(&str, &str)]) -> Result<StoredTokens, String> {
    let resp = agent()
        .post(TOKEN_ENDPOINT)
        .send_form(params)
        .map_err(|e| http_error("Google sign-in", e))?;
    let text = resp
        .into_string()
        .map_err(|e| format!("Could not read the Google reply: {}", e))?;
    let value: Value = serde_json::from_str(&text)
        .map_err(|e| format!("Google sent unexpected sign-in data: {}", e))?;
    Ok(parse_token_response(&value)?.tokens)
}

fn fetch_email(access_token: &str) -> Option<String> {
    get_json(USERINFO_ENDPOINT, access_token)
        .ok()
        .and_then(|v| v.get("email").and_then(|e| e.as_str()).map(String::from))
}

/// Open the browser and block until Google redirects back to the loopback
/// listener with the authorization code (or the user gives up).
pub fn wait_for_code(
    listener: &TcpListener,
    expected_state: &str,
    timeout: Duration,
) -> Result<String, String> {
    let deadline = now_ms() + timeout.as_millis() as u64;
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(code) = handle_redirect(stream, expected_state)? {
                    return Ok(code);
                }
                // A stray request (favicon, pre-flight): keep waiting.
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {}
            Err(e) => return Err(format!("Could not listen for the Google redirect: {}", e)),
        }
        if now_ms() > deadline {
            return Err("Google sign-in timed out. Try connecting again.".to_string());
        }
        std::thread::sleep(Duration::from_millis(120));
    }
}

/// Handle one HTTP connection on the loopback listener. Returns `Ok(Some(code))`
/// when this was the redirect we were waiting for.
fn handle_redirect(mut stream: TcpStream, expected_state: &str) -> Result<Option<String>, String> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut buf = [0u8; 4096];
    let n = stream.read(&mut buf).unwrap_or(0);
    let request = String::from_utf8_lossy(&buf[..n]).to_string();
    let request_line = request.lines().next().unwrap_or("").to_string();
    let query = parse_query(&request_line);
    let (status, body) = if let Some(err) = query.get("error") {
        (
            "400 Bad Request",
            format!(
                "<h1>FileQuest could not sign you in</h1><p>{}</p>",
                escape_html(err)
            ),
        )
    } else if query.get("state").map(|s| s.as_str()) != Some(expected_state) {
        (
            "400 Bad Request",
            "<h1>FileQuest ignored that sign-in</h1><p>The request came from somewhere else.</p>"
                .to_string(),
        )
    } else if let Some(code) = query.get("code") {
        let body = "<h1>FileQuest is connected.</h1><p>You can close this tab and go back to the village.</p>".to_string();
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        return Ok(Some(code.clone()));
    } else {
        ("404 Not Found", "<h1>Nothing here</h1>".to_string())
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        status,
        body.len(),
        body
    );
    Ok(None)
}

fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Exchange an authorization code for tokens (PKCE, no client secret).
pub fn exchange_code(
    client_id: &str,
    redirect_uri: &str,
    code: &str,
    verifier: &str,
) -> Result<StoredTokens, String> {
    token_request(&[
        ("client_id", client_id),
        ("code", code),
        ("code_verifier", verifier),
        ("grant_type", "authorization_code"),
        ("redirect_uri", redirect_uri),
    ])
}

fn refresh_access_token(client_id: &str, tokens: &StoredTokens) -> Result<StoredTokens, String> {
    if tokens.refresh_token.trim().is_empty() {
        return Err("Google needs you to sign in again (no refresh token was kept).".to_string());
    }
    let mut fresh = token_request(&[
        ("client_id", client_id),
        ("refresh_token", tokens.refresh_token.as_str()),
        ("grant_type", "refresh_token"),
    ])?;
    // Google does not resend the refresh token on refresh: keep the old one.
    fresh.refresh_token = tokens.refresh_token.clone();
    fresh.email = tokens.email.clone();
    save_tokens(&fresh)?;
    Ok(fresh)
}

/// A usable access token, refreshed when it is about to expire.
pub fn live_access_token(db: &Db) -> Result<String, String> {
    let tokens = load_tokens()
        .ok_or_else(|| "Connect a Google account first (Menu → Google → Connect).".to_string())?;
    if tokens.expires_at_ms > now_ms() + 60_000 {
        return Ok(tokens.access_token);
    }
    let client_id = client_id_from(db)
        .ok_or_else(|| "The Google client id is missing. Connect again.".to_string())?;
    let fresh = refresh_access_token(&client_id, &tokens)?;
    Ok(fresh.access_token)
}

// ------------------------------------------------------------------ api parsing

fn str_at(value: &Value, pointer: &str) -> Option<String> {
    value
        .pointer(pointer)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
}

pub fn parse_courses(value: &Value) -> Vec<GoogleCourse> {
    value
        .get("courses")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| {
                    let id = str_at(c, "/id")?;
                    let name = str_at(c, "/name")?;
                    Some(GoogleCourse {
                        id,
                        name,
                        section: str_at(c, "/section"),
                        room: str_at(c, "/room"),
                        link: str_at(c, "/alternateLink"),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Pull the Drive attachments out of a Classroom `materials` array.
fn parse_materials_files(materials: &Value) -> Vec<GoogleFileRef> {
    let mut out = Vec::new();
    if let Some(arr) = materials.as_array() {
        for item in arr {
            if let Some(df) = item.pointer("/driveFile/driveFile") {
                if let Some(id) = str_at(df, "/id") {
                    out.push(GoogleFileRef {
                        id,
                        title: str_at(df, "/title").unwrap_or_else(|| "Untitled".to_string()),
                        link: str_at(df, "/alternateLink"),
                    });
                }
            }
        }
    }
    out
}

pub fn parse_coursework(
    course_id: &str,
    kind: &str,
    value: &Value,
    key: &str,
) -> Vec<GoogleMaterial> {
    value
        .get(key)
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let id = str_at(item, "/id")?;
                    let title = str_at(item, "/title")
                        .or_else(|| str_at(item, "/description"))
                        .unwrap_or_else(|| "Untitled".to_string());
                    let files = item
                        .get("materials")
                        .map(parse_materials_files)
                        .unwrap_or_default();
                    Some(GoogleMaterial {
                        id,
                        course_id: course_id.to_string(),
                        title,
                        kind: kind.to_string(),
                        link: str_at(item, "/alternateLink"),
                        files,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_drive_files(value: &Value) -> Vec<GoogleDriveFile> {
    value
        .get("files")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|f| {
                    let id = str_at(f, "/id")?;
                    let name = str_at(f, "/name")?;
                    Some(GoogleDriveFile {
                        mime_type: str_at(f, "/mimeType").unwrap_or_default(),
                        modified_time: str_at(f, "/modifiedTime"),
                        id,
                        name,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

// ------------------------------------------------------------------ commands

/// Where a connected account stands. Read-only; never touches the network.
#[tauri::command]
pub fn google_link_status(state: State<'_, AppState>) -> Result<GoogleStatus, String> {
    Ok(status(&state.db))
}

/// Run the loopback OAuth flow. Blocks until the browser comes back with the
/// authorization code (or the user gives up after five minutes).
#[tauri::command]
pub fn google_connect(
    state: State<'_, AppState>,
    client_id: String,
) -> Result<GoogleStatus, String> {
    let client_id = client_id.trim().to_string();
    if client_id.is_empty() {
        return Err("Paste your Google OAuth client id first.".to_string());
    }
    state.db.set_state(CLIENT_ID_KEY, &client_id)?;

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Could not open the sign-in listener: {}", e))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Could not prepare the sign-in listener: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Could not read the sign-in port: {}", e))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{}", port);

    let verifier = pkce_verifier();
    let challenge = pkce_challenge(&verifier);
    let state_token = random_state();
    let url = build_auth_url(&client_id, &redirect_uri, &state_token, &challenge);
    open::that(&url).map_err(|e| format!("Could not open your browser: {}", e))?;

    let code = wait_for_code(&listener, &state_token, REDIRECT_TIMEOUT)?;
    let mut tokens = exchange_code(&client_id, &redirect_uri, &code, &verifier)?;
    tokens.email = fetch_email(&tokens.access_token);
    save_tokens(&tokens)?;
    Ok(status(&state.db))
}

#[tauri::command]
pub fn google_disconnect(state: State<'_, AppState>) -> Result<GoogleStatus, String> {
    clear_tokens();
    Ok(status(&state.db))
}

#[tauri::command]
pub fn google_classroom_courses(state: State<'_, AppState>) -> Result<Vec<GoogleCourse>, String> {
    let token = live_access_token(&state.db)?;
    let url = format!(
        "{}/courses?studentId=me&courseStates=ACTIVE&pageSize=30",
        CLASSROOM_API
    );
    Ok(parse_courses(&get_json(&url, &token)?))
}

/// Coursework and course materials for one course, newest-looking first.
#[tauri::command]
pub fn google_course_materials(
    state: State<'_, AppState>,
    course_id: String,
) -> Result<Vec<GoogleMaterial>, String> {
    let token = live_access_token(&state.db)?;
    let id = urlencode(&course_id);
    let mut out = Vec::new();

    let work_url = format!("{}/courses/{}/courseWork?pageSize=30", CLASSROOM_API, id);
    match get_json(&work_url, &token) {
        Ok(value) => out.extend(parse_coursework(&course_id, "work", &value, "courseWork")),
        Err(err) => {
            if !err.contains("HTTP 403") && !err.contains("HTTP 404") {
                return Err(err);
            }
        }
    }
    let mat_url = format!(
        "{}/courses/{}/courseWorkMaterials?pageSize=30",
        CLASSROOM_API, id
    );
    match get_json(&mat_url, &token) {
        Ok(value) => out.extend(parse_coursework(
            &course_id,
            "material",
            &value,
            "courseWorkMaterial",
        )),
        Err(err) => {
            if !err.contains("HTTP 403") && !err.contains("HTTP 404") {
                return Err(err);
            }
        }
    }
    Ok(out)
}

/// Recent Drive files (name search when a query is given).
#[tauri::command]
pub fn google_drive_files(
    state: State<'_, AppState>,
    query: Option<String>,
) -> Result<Vec<GoogleDriveFile>, String> {
    let token = live_access_token(&state.db)?;
    let mut q = String::from("trashed=false");
    if let Some(term) = query {
        let term = term.trim();
        if !term.is_empty() {
            let escaped = term.replace(char::from(92), "").replace('\'', "");
            q.push_str(&format!(" and name contains '{}'", escaped));
        }
    }
    let url = format!(
        "{}/files?pageSize=25&orderBy=modifiedTime+desc&fields=files(id,name,mimeType,modifiedTime)&q={}",
        DRIVE_API,
        urlencode(&q)
    );
    Ok(parse_drive_files(&get_json(&url, &token)?))
}

/// Copy one Drive file into `<root>/<Inbox>` so it appears in the village.
/// Never overwrites: a numbered suffix is added instead. Returns the written path.
#[tauri::command]
pub fn google_import_file(
    state: State<'_, AppState>,
    file_id: String,
    name: Option<String>,
    folder_name: Option<String>,
) -> Result<String, String> {
    let root = state
        .db
        .get_state("root_path")?
        .filter(|p| !p.is_empty())
        .ok_or_else(|| "Choose and scan a school folder first.".to_string())?;
    let root_path = crate::scanner::strip_verbatim_prefix(std::path::PathBuf::from(&root));
    if !root_path.is_dir() {
        return Err("The school folder is not available any more.".to_string());
    }

    let token = live_access_token(&state.db)?;
    let meta_url = format!(
        "{}/files/{}?fields=id,name,mimeType",
        DRIVE_API,
        urlencode(&file_id)
    );
    let meta = get_json(&meta_url, &token)?;
    let mime = str_at(&meta, "/mimeType").unwrap_or_default();
    let display_name = name
        .filter(|n| !n.trim().is_empty())
        .or_else(|| str_at(&meta, "/name"))
        .unwrap_or_else(|| "google-file".to_string());

    let (bytes, file_name) = if mime == "application/vnd.google-apps.document" {
        // Google Docs have no bytes of their own: export them as markdown.
        let url = format!(
            "{}/files/{}/export?mimeType={}",
            DRIVE_API,
            urlencode(&file_id),
            urlencode("text/markdown")
        );
        (
            get_bytes(&url, &token)?,
            with_extension(&display_name, "md"),
        )
    } else if mime.starts_with("application/vnd.google-apps.") {
        return Err(
            "This Google file type (folder, form, quiz...) cannot be downloaded as a file."
                .to_string(),
        );
    } else {
        let url = format!("{}/files/{}?alt=media", DRIVE_API, urlencode(&file_id));
        (
            get_bytes(&url, &token)?,
            with_extension(&display_name, "bin"),
        )
    };

    let folder = safe_file_name(folder_name.as_deref().unwrap_or("Inbox"));
    let dir = root_path.join(&folder);
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Could not create the {} folder: {}", folder, e))?;
    let path = unique_path(&dir, &safe_file_name(&file_name));
    std::fs::write(&path, &bytes).map_err(|e| format!("Could not save the file: {}", e))?;
    Ok(path.to_string_lossy().to_string())
}

// ------------------------------------------------------------------ local helpers

/// A conservative file name: path separators and control characters removed.
pub fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '|' | '?' | '*' => '-',
            c if c == char::from(92) => '-',
            c if (c as u32) < 32 => '-',
            c => c,
        })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').to_string();
    if cleaned.is_empty() {
        "google-file".to_string()
    } else {
        cleaned.chars().take(120).collect()
    }
}

fn with_extension(name: &str, fallback_ext: &str) -> String {
    if name
        .rsplit_once('.')
        .map(|(_, e)| !e.is_empty())
        .unwrap_or(false)
    {
        name.to_string()
    } else {
        format!("{}.{}", name, fallback_ext)
    }
}

fn split_extension(name: &str) -> (String, String) {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem.to_string(), format!(".{}", ext)),
        _ => (name.to_string(), String::new()),
    }
}

fn unique_path(dir: &std::path::Path, file_name: &str) -> std::path::PathBuf {
    let first = dir.join(file_name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = split_extension(file_name);
    for n in 2..1000 {
        let candidate = dir.join(format!("{}-{}{}", stem, n, ext));
        if !candidate.exists() {
            return candidate;
        }
    }
    first
}

#[cfg(test)]
mod tests;
