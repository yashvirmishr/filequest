//! Deterministic, offline text extraction for common document types.

use std::fs;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const MAX_EXTRACT_BYTES: u64 = 1_500_000;

/// Extracted PDF text is capped at this many characters.
pub const MAX_PDF_CHARS: usize = 200_000;
/// PDFs larger than this are refused outright (they would stall indexing).
pub const MAX_PDF_BYTES: u64 = 64 * 1024 * 1024;
/// A single PDF may only occupy the indexer for this long.
pub const PDF_EXTRACT_TIMEOUT_SECS: u64 = 10;
/// A PDF with fewer meaningful text-layer characters than this is treated as
/// scanned (image-only) and goes through OCR when available.
pub const PDF_OCR_TEXT_LAYER_MIN_CHARS: usize = 24;
/// OCR budget for one PDF (all pages together).
pub const PDF_OCR_TIMEOUT_SECS: u64 = 60;
/// Timeout for one page image passed to Tesseract.
pub const PDF_OCR_PAGE_TIMEOUT_SECS: u64 = 20;
/// Maximum number of page images sent to OCR for one PDF.
pub const PDF_OCR_MAX_IMAGES: usize = 8;
/// Maximum decoded pixel count for a single page image.
const PDF_OCR_MAX_PIXELS: i64 = 30_000_000;

/// Clear fallback text shown when a scanned PDF needs OCR but Tesseract is not
/// installed.
pub const OCR_UNAVAILABLE_MESSAGE: &str = "OCR is unavailable: Tesseract was not found. \
Install Tesseract OCR (https://tesseract-ocr.github.io/) and add `tesseract` to PATH, \
or set FILEQUEST_TESSERACT to the tesseract executable path.";

#[derive(Debug, Clone)]
pub struct Extracted {
    pub mime: String,
    pub text: String,
    pub truncated: bool,
}

pub fn is_text_extension(ext: &str) -> bool {
    matches!(
        ext,
        "txt"
            | "md"
            | "markdown"
            | "rs"
            | "ts"
            | "tsx"
            | "js"
            | "jsx"
            | "py"
            | "java"
            | "c"
            | "cpp"
            | "h"
            | "hpp"
            | "cs"
            | "go"
            | "json"
            | "yaml"
            | "yml"
            | "toml"
            | "xml"
            | "html"
            | "htm"
            | "csv"
            | "log"
            | "css"
            | "scss"
            | "sql"
            | "sh"
            | "bat"
    )
}

pub fn mime_for_extension(ext: &str) -> &'static str {
    match ext {
        "md" | "markdown" => "text/markdown",
        "html" | "htm" => "text/html",
        "json" => "application/json",
        "xml" => "application/xml",
        "csv" => "text/csv",
        "yaml" | "yml" => "application/yaml",
        "toml" => "application/toml",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pdf" => "application/pdf",
        _ => "text/plain",
    }
}

fn read_limited(path: &Path, max: u64) -> Result<(Vec<u8>, bool), String> {
    let file = File::open(path).map_err(|e| format!("Could not read file: {}", e))?;
    let mut buf = Vec::new();
    file.take(max + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("Could not read file: {}", e))?;
    let truncated = buf.len() as u64 > max;
    if truncated {
        buf.truncate(max as usize);
    }
    Ok((buf, truncated))
}

fn strip_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len() / 2);
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => {
                in_tag = true;
            }
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .replace("&#39;", "'")
}

fn extract_docx(path: &Path) -> Result<Extracted, String> {
    let file = File::open(path).map_err(|e| format!("Could not open docx: {}", e))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Invalid docx archive: {}", e))?;
    let xml = {
        let mut entry = archive
            .by_name("word/document.xml")
            .map_err(|_| "Not a valid docx document (missing word/document.xml).".to_string())?;
        let mut raw = Vec::new();
        entry
            .by_ref()
            .take(MAX_EXTRACT_BYTES)
            .read_to_end(&mut raw)
            .map_err(|e| format!("Could not read docx content: {}", e))?;
        String::from_utf8_lossy(&raw).to_string()
    };
    // Turn paragraph boundaries into newlines before stripping tags.
    let with_breaks = xml
        .replace("</w:p>", "\n")
        .replace("<w:br/>", "\n")
        .replace("<w:tab/>", " ");
    let text = strip_tags(&with_breaks);
    Ok(Extracted {
        mime: mime_for_extension("docx").to_string(),
        text: text.trim().to_string(),
        truncated: false,
    })
}

/// Cheap structural sanity check: a usable PDF starts with `%PDF-` and has an
/// `%%EOF` marker in its tail. Malformed files are rejected before the parser
/// ever sees them.
fn pdf_looks_valid(path: &Path) -> Result<(), String> {
    let mut file = File::open(path).map_err(|e| format!("Could not open PDF: {}", e))?;
    let mut head = [0u8; 5];
    let read = file
        .read(&mut head)
        .map_err(|e| format!("Could not read PDF: {}", e))?;
    if read < 5 || &head != b"%PDF-" {
        return Err("Not a valid PDF file (missing %PDF- header).".to_string());
    }
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let tail_len = len.min(2048);
    let mut tail = vec![0u8; tail_len as usize];
    use std::io::{Seek, SeekFrom};
    file.seek(SeekFrom::Start(len - tail_len))
        .map_err(|e| format!("Could not read PDF: {}", e))?;
    let n = file
        .read(&mut tail)
        .map_err(|e| format!("Could not read PDF: {}", e))?;
    tail.truncate(n);
    if !tail.windows(5).any(|w| w == b"%%EOF") {
        return Err("Not a valid PDF file (missing %%EOF trailer).".to_string());
    }
    Ok(())
}

/// Extract text from a PDF using the pure-Rust `pdf-extract` crate. The work
/// happens on a worker thread so a huge or pathological document cannot stall
/// the indexer past `PDF_EXTRACT_TIMEOUT_SECS`. Errors (malformed, encrypted,
/// timed out) are returned as clean per-file failures — never a panic.
fn extract_pdf(path: &Path) -> Result<Extracted, String> {
    extract_pdf_with_ocr(path, &mut |p| ocr_pdf_text(p))
}

/// Native text-layer extraction on a worker thread with a timeout.
fn extract_pdf_text_layer(path: &Path) -> Result<String, String> {
    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    let owned = path.to_path_buf();
    std::thread::Builder::new()
        .name("pdf-extract".to_string())
        .spawn(move || {
            // A panic inside the parser must not take the process down; the
            // worker turns it into a clean error for this one file.
            let result = match std::panic::catch_unwind(|| pdf_extract::extract_text(&owned)) {
                Ok(Ok(text)) => Ok(text),
                Ok(Err(e)) => Err(format!("Could not extract PDF text: {}", e)),
                Err(_) => {
                    Err("Could not extract PDF text: parser failed on a malformed PDF.".to_string())
                }
            };
            let _ = tx.send(result);
        })
        .map_err(|e| format!("Could not start PDF extractor: {}", e))?;

    match rx.recv_timeout(Duration::from_secs(PDF_EXTRACT_TIMEOUT_SECS)) {
        Ok(result) => result,
        Err(_) => Err(format!(
            "PDF text extraction timed out after {} seconds.",
            PDF_EXTRACT_TIMEOUT_SECS
        )),
    }
}

/// Extract a PDF with a text layer, falling back to OCR for scanned
/// (image-only) PDFs. `ocr` is injectable so tests can exercise both the
/// success and the unavailable path without Tesseract installed.
fn extract_pdf_with_ocr(
    path: &Path,
    ocr: &mut dyn FnMut(&Path) -> Result<String, String>,
) -> Result<Extracted, String> {
    let size = std::fs::metadata(path)
        .map_err(|e| format!("Could not read PDF: {}", e))?
        .len();
    if size == 0 {
        return Err("PDF file is empty.".to_string());
    }
    if size > MAX_PDF_BYTES {
        return Err(format!(
            "PDF is too large to index ({:.1} MB).",
            size as f64 / (1024.0 * 1024.0)
        ));
    }
    pdf_looks_valid(path)?;

    let native = extract_pdf_text_layer(path);
    let native_text = match &native {
        Ok(t) => t.replace('\u{0}', " "),
        Err(_) => String::new(),
    };
    let meaningful = native_text
        .chars()
        .filter(|c| !c.is_whitespace() && !c.is_control())
        .count();

    let mut text = native_text.clone();
    if meaningful < PDF_OCR_TEXT_LAYER_MIN_CHARS {
        match ocr(path) {
            Ok(ocr_text) if !ocr_text.trim().is_empty() => {
                text = ocr_text;
            }
            Ok(_) => {
                // OCR ran but recognised nothing. Keep any tiny text layer.
                if text.trim().is_empty() {
                    if let Err(native_err) = native {
                        return Err(native_err);
                    }
                    return Err(
                        "This PDF has no text layer and OCR found no readable text.".to_string()
                    );
                }
            }
            Err(ocr_err) => {
                if text.trim().is_empty() {
                    if let Err(native_err) = native {
                        // Malformed PDF: keep the parser error, not an OCR hint.
                        return Err(native_err);
                    }
                    return Err(format!(
                        "This PDF has no text layer (probably scanned). {}",
                        ocr_err
                    ));
                }
                // A small text layer (e.g. only page numbers) still wins.
            }
        }
    }

    let cleaned = text.replace('\u{0}', " ");
    let truncated = cleaned.chars().count() > MAX_PDF_CHARS;
    let text: String = if truncated {
        cleaned.chars().take(MAX_PDF_CHARS).collect()
    } else {
        cleaned
    };
    Ok(Extracted {
        mime: mime_for_extension("pdf").to_string(),
        text: text.trim().to_string(),
        truncated,
    })
}

// ------------------------------------------------------------------ PDF OCR

/// Find the Tesseract executable: `FILEQUEST_TESSERACT`, then PATH, then the
/// default Windows install folders.
pub fn ocr_engine() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("FILEQUEST_TESSERACT") {
        let custom = custom.trim();
        if !custom.is_empty() {
            let path = PathBuf::from(custom);
            if path.is_file() {
                return Some(path);
            }
        }
    }
    let names: &[&str] = if cfg!(target_os = "windows") {
        &["tesseract.exe", "tesseract"]
    } else {
        &["tesseract"]
    };
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            for name in names {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        for base in [
            r"C:\Program Files\Tesseract-OCR",
            r"C:\Program Files (x86)\Tesseract-OCR",
        ] {
            let candidate = PathBuf::from(base).join("tesseract.exe");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// True when a Tesseract executable is available for OCR.
pub fn ocr_available() -> bool {
    ocr_engine().is_some()
}

fn ocr_pdf_text(path: &Path) -> Result<String, String> {
    let engine = ocr_engine().ok_or_else(|| OCR_UNAVAILABLE_MESSAGE.to_string())?;
    ocr_pdf_text_with_runner(path, |image, out_base, timeout_secs| {
        run_tesseract(&engine, image, out_base, timeout_secs)
    })
}

struct PreparedImage {
    extension: &'static str,
    bytes: Vec<u8>,
}

/// Run the OCR pipeline with an injectable page runner (image path, output
/// base path, timeout seconds -> recognised text).
fn ocr_pdf_text_with_runner<F>(path: &Path, mut run: F) -> Result<String, String>
where
    F: FnMut(&Path, &Path, u64) -> Result<String, String>,
{
    let doc =
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| lopdf::Document::load(path)))
            .map_err(|_| "Could not open the PDF for OCR: parser failed.".to_string())?
            .map_err(|e| format!("Could not open the PDF for OCR: {}", e))?;

    let mut images: Vec<PreparedImage> = Vec::new();
    for stream in collect_page_image_streams(&doc) {
        if let Some(image) = prepare_ocr_image(&doc, stream) {
            images.push(image);
            if images.len() >= PDF_OCR_MAX_IMAGES {
                break;
            }
        }
    }
    if images.is_empty() {
        return Err(
            "No OCR-able page images were found (supported: JPEG, or uncompressed / \
             Flate-compressed bitmaps)."
                .to_string(),
        );
    }

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("filequest_ocr_{}_{}", std::process::id(), nanos));
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create OCR work folder: {}", e))?;

    let result = (|| -> Result<String, String> {
        let started = Instant::now();
        let mut parts: Vec<String> = Vec::new();
        for (i, image) in images.iter().enumerate() {
            let elapsed = started.elapsed().as_secs();
            if elapsed >= PDF_OCR_TIMEOUT_SECS {
                break;
            }
            let remaining = PDF_OCR_TIMEOUT_SECS - elapsed;
            let image_path = dir.join(format!("page_{}.{}", i, image.extension));
            fs::write(&image_path, &image.bytes)
                .map_err(|e| format!("Could not write OCR page image: {}", e))?;
            let out_base = dir.join(format!("page_{}", i));
            let text = run(
                &image_path,
                &out_base,
                remaining.min(PDF_OCR_PAGE_TIMEOUT_SECS),
            )?;
            let trimmed = text.trim();
            if !trimmed.is_empty() {
                parts.push(trimmed.to_string());
            }
        }
        Ok(parts.join("\n\n"))
    })();
    let _ = fs::remove_dir_all(&dir);
    result
}

/// Run Tesseract on one page image. Output goes to a file next to the temp
/// image (not a pipe) so a chatty OCR run cannot deadlock the child process.
fn run_tesseract(
    engine: &Path,
    image: &Path,
    out_base: &Path,
    timeout_secs: u64,
) -> Result<String, String> {
    let stderr_path = out_base.with_extension("stderr");
    let stderr_file =
        File::create(&stderr_path).map_err(|e| format!("Could not prepare OCR output: {}", e))?;
    let mut cmd = Command::new(engine);
    cmd.arg(image)
        .arg(out_base)
        .arg("--psm")
        .arg("3")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(stderr_file));
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: never flash a console window from the background job.
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| {
        format!(
            "Could not start Tesseract OCR ({}): {}",
            engine.display(),
            e
        )
    })?;
    let deadline = Instant::now() + Duration::from_secs(timeout_secs.max(1));
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "Tesseract OCR timed out after {} seconds.",
                        timeout_secs.max(1)
                    ));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("Tesseract OCR failed: {}", e));
            }
        }
    };
    if !status.success() {
        let detail = fs::read_to_string(&stderr_path).unwrap_or_default();
        let detail: String = detail.trim().chars().take(300).collect();
        return Err(if detail.is_empty() {
            format!("Tesseract OCR failed ({}).", status)
        } else {
            format!("Tesseract OCR failed: {}", detail)
        });
    }
    let text_path = out_base.with_extension("txt");
    fs::read_to_string(&text_path)
        .map_err(|e| format!("Tesseract OCR produced no text output: {}", e))
}

/// Collect image XObject streams in page order (falls back to document order).
fn collect_page_image_streams(doc: &lopdf::Document) -> Vec<&lopdf::Stream> {
    let mut streams: Vec<&lopdf::Stream> = Vec::new();
    let mut seen: std::collections::HashSet<lopdf::ObjectId> = std::collections::HashSet::new();
    let is_image = |stream: &lopdf::Stream| -> bool {
        stream
            .dict
            .get(b"Subtype")
            .and_then(|o| o.as_name_str())
            .map(|name| name == "Image")
            .unwrap_or(false)
    };

    for (_page_num, page_id) in doc.get_pages() {
        let (direct_res, res_ids) = match doc.get_page_resources(page_id) {
            Ok(v) => v,
            Err(_) => continue,
        };
        let mut resource_dicts: Vec<&lopdf::Dictionary> = Vec::new();
        if let Some(d) = direct_res {
            resource_dicts.push(d);
        }
        for id in res_ids {
            if let Ok(d) = doc.get_dictionary(id) {
                resource_dicts.push(d);
            }
        }
        for res in resource_dicts {
            let xobjects = match res.get(b"XObject") {
                Ok(lopdf::Object::Dictionary(d)) => Some(d),
                Ok(lopdf::Object::Reference(id)) => doc.get_dictionary(*id).ok(),
                _ => None,
            };
            let Some(xobjects) = xobjects else { continue };
            for (_name, value) in xobjects.iter() {
                match value {
                    lopdf::Object::Reference(id) => {
                        if !seen.insert(*id) {
                            continue;
                        }
                        if let Ok(stream) = doc.get_object(*id).and_then(|o| o.as_stream()) {
                            if is_image(stream) {
                                streams.push(stream);
                            }
                        }
                    }
                    lopdf::Object::Stream(stream) => {
                        if is_image(stream) {
                            streams.push(stream);
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    if streams.is_empty() {
        let mut ids: Vec<lopdf::ObjectId> = doc.objects.keys().copied().collect();
        ids.sort();
        for id in ids {
            if let Ok(stream) = doc.get_object(id).and_then(|o| o.as_stream()) {
                if is_image(stream) {
                    streams.push(stream);
                }
            }
        }
    }
    streams
}

fn dict_i64(dict: &lopdf::Dictionary, key: &[u8]) -> Option<i64> {
    dict.get(key).ok().and_then(|o| o.as_i64().ok())
}

#[derive(Clone, Copy)]
enum OcrColor {
    Gray,
    Rgb,
    Cmyk,
}

fn resolve_colorspace(doc: &lopdf::Document, obj: &lopdf::Object) -> Option<OcrColor> {
    match obj {
        lopdf::Object::Name(name) => match name.as_slice() {
            b"DeviceGray" | b"G" | b"CalGray" => Some(OcrColor::Gray),
            b"DeviceRGB" | b"RGB" | b"CalRGB" => Some(OcrColor::Rgb),
            b"DeviceCMYK" | b"CMYK" => Some(OcrColor::Cmyk),
            _ => None,
        },
        lopdf::Object::Reference(id) => {
            let target = doc.get_object(*id).ok()?;
            resolve_colorspace(doc, target)
        }
        lopdf::Object::Array(arr) => match arr.first()? {
            lopdf::Object::Name(name) if name == b"ICCBased" => {
                let components = match arr.get(1)? {
                    lopdf::Object::Reference(id) => doc
                        .get_object(*id)
                        .ok()
                        .and_then(|o| o.as_stream().ok())
                        .and_then(|s| dict_i64(&s.dict, b"N")),
                    lopdf::Object::Stream(s) => dict_i64(&s.dict, b"N"),
                    _ => None,
                };
                match components? {
                    1 => Some(OcrColor::Gray),
                    3 => Some(OcrColor::Rgb),
                    4 => Some(OcrColor::Cmyk),
                    _ => None,
                }
            }
            lopdf::Object::Name(name) => match name.as_slice() {
                b"DeviceGray" | b"G" | b"CalGray" => Some(OcrColor::Gray),
                b"DeviceRGB" | b"RGB" | b"CalRGB" => Some(OcrColor::Rgb),
                b"DeviceCMYK" | b"CMYK" => Some(OcrColor::Cmyk),
                _ => None,
            },
            _ => None,
        },
        _ => None,
    }
}

/// Turn one PDF image XObject into a Tesseract-readable file: JPEG is passed
/// through; raw bitmaps become PNM (PGM/PPM) images. Unsupported encodings
/// (JBIG2, CCITT, JPX, indexed colour, predictors) return `None` and are
/// simply skipped; if every image is skipped the caller reports a clear
/// "no OCR-able page images" fallback.
fn prepare_ocr_image(doc: &lopdf::Document, stream: &lopdf::Stream) -> Option<PreparedImage> {
    if stream
        .dict
        .get(b"ImageMask")
        .and_then(|o| o.as_bool())
        .unwrap_or(false)
    {
        return None;
    }
    let width = dict_i64(&stream.dict, b"Width")?;
    let height = dict_i64(&stream.dict, b"Height")?;
    if width < 16 || height < 16 || width > 10_000 || height > 10_000 {
        return None;
    }
    if width.saturating_mul(height) > PDF_OCR_MAX_PIXELS {
        return None;
    }
    let bpc = dict_i64(&stream.dict, b"BitsPerComponent").unwrap_or(8);
    if bpc != 8 && bpc != 1 {
        return None;
    }
    let colorspace = stream
        .dict
        .get(b"ColorSpace")
        .ok()
        .and_then(|cs| resolve_colorspace(doc, cs))?;
    if bpc == 1 && !matches!(colorspace, OcrColor::Gray) {
        return None;
    }

    let filters = stream.filters().ok().unwrap_or_default();
    let last_filter = filters.last().map(|s| s.as_str()).unwrap_or("");
    if last_filter == "DCTDecode" {
        if filters.len() != 1 {
            return None;
        }
        let bytes = &stream.content;
        if bytes.len() < 4 || bytes.len() > 25 * 1024 * 1024 || &bytes[..2] != b"\xFF\xD8" {
            return None;
        }
        return Some(PreparedImage {
            extension: "jpg",
            bytes: bytes.clone(),
        });
    }
    if !matches!(last_filter, "" | "FlateDecode") || filters.len() > 1 {
        return None;
    }
    // PNG-style predictors change the byte layout; skip them rather than feed
    // garbled pixels to OCR.
    let predictor = stream
        .dict
        .get(b"DecodeParms")
        .ok()
        .and_then(|o| match o {
            lopdf::Object::Dictionary(d) => dict_i64(d, b"Predictor"),
            lopdf::Object::Array(a) => a
                .iter()
                .find_map(|item| item.as_dict().ok().and_then(|d| dict_i64(d, b"Predictor"))),
            _ => None,
        })
        .unwrap_or(1);
    if predictor > 1 {
        return None;
    }

    let raw: Vec<u8> = if last_filter == "FlateDecode" {
        let decoder = flate2::read::ZlibDecoder::new(stream.content.as_slice());
        let mut out = Vec::new();
        decoder.take(64 * 1024 * 1024).read_to_end(&mut out).ok()?;
        out
    } else {
        stream.content.clone()
    };

    let inverted = matches!(
        stream.dict.get(b"Decode"),
        Ok(lopdf::Object::Array(a))
            if a.len() >= 2
                && a[0].as_i64().ok() == Some(1)
                && a[1].as_i64().ok() == Some(0)
    );

    let w = width as usize;
    let h = height as usize;

    if bpc == 1 {
        let row_bytes = (w + 7) / 8;
        let needed = row_bytes.saturating_mul(h);
        if raw.len() < needed {
            return None;
        }
        let mut body = Vec::with_capacity(w * h);
        for y in 0..h {
            let row = &raw[y * row_bytes..(y + 1) * row_bytes];
            for x in 0..w {
                let bit = (row[x / 8] >> (7 - (x % 8))) & 1;
                let white = if inverted { bit == 0 } else { bit == 1 };
                body.push(if white { 255 } else { 0 });
            }
        }
        let mut bytes = format!("P5\n{} {}\n255\n", w, h).into_bytes();
        bytes.extend_from_slice(&body);
        return Some(PreparedImage {
            extension: "pnm",
            bytes,
        });
    }

    // 8 bits per component.
    match colorspace {
        OcrColor::Gray => {
            let needed = w.saturating_mul(h);
            if raw.len() < needed {
                return None;
            }
            let mut bytes = format!("P5\n{} {}\n255\n", w, h).into_bytes();
            if inverted {
                bytes.extend(raw[..needed].iter().map(|v| 255 - *v));
            } else {
                bytes.extend_from_slice(&raw[..needed]);
            }
            Some(PreparedImage {
                extension: "pnm",
                bytes,
            })
        }
        OcrColor::Rgb => {
            let needed = w.saturating_mul(h).saturating_mul(3);
            if raw.len() < needed {
                return None;
            }
            let mut bytes = format!("P6\n{} {}\n255\n", w, h).into_bytes();
            bytes.extend_from_slice(&raw[..needed]);
            Some(PreparedImage {
                extension: "pnm",
                bytes,
            })
        }
        OcrColor::Cmyk => {
            let needed = w.saturating_mul(h).saturating_mul(4);
            if raw.len() < needed {
                return None;
            }
            let mut bytes = format!("P6\n{} {}\n255\n", w, h).into_bytes();
            bytes.reserve(w * h * 3);
            for px in raw[..needed].chunks_exact(4) {
                let c = px[0] as u32;
                let m = px[1] as u32;
                let y = px[2] as u32;
                let k = px[3] as u32;
                bytes.push(((255 - c) * (255 - k) / 255) as u8);
                bytes.push(((255 - m) * (255 - k) / 255) as u8);
                bytes.push(((255 - y) * (255 - k) / 255) as u8);
            }
            Some(PreparedImage {
                extension: "pnm",
                bytes,
            })
        }
    }
}

/// Extract text content from `path` based on its lowercase extension.
pub fn extract_text(path: &Path, ext: &str) -> Result<Extracted, String> {
    let ext = ext.to_lowercase();
    if ext == "docx" {
        return extract_docx(path);
    }
    if ext == "pdf" {
        return extract_pdf(path);
    }
    if !is_text_extension(&ext) {
        return Err(format!(
            "Text extraction is not supported for .{} files.",
            ext
        ));
    }
    let (buf, truncated) = read_limited(path, MAX_EXTRACT_BYTES)?;
    let raw = String::from_utf8_lossy(&buf).to_string();
    let text = if ext == "html" || ext == "htm" {
        strip_tags(&raw)
    } else {
        raw
    };
    Ok(Extracted {
        mime: mime_for_extension(&ext).to_string(),
        text,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "filequest_extract_{}_{}_{}",
            label,
            std::process::id(),
            nanos
        ));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    /// Build a minimal, structurally valid single-page PDF showing `text`.
    fn build_pdf(text: &str) -> Vec<u8> {
        let content = format!("BT /F1 12 Tf 20 100 Td ({}) Tj ET", text);
        let objects = vec![
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R \
             /Resources << /Font << /F1 5 0 R >> >> >>"
                .to_string(),
            format!(
                "<< /Length {} >>\nstream\n{}\nendstream",
                content.len(),
                content
            ),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
        ];
        let mut out = String::from("%PDF-1.4\n");
        let mut offsets: Vec<usize> = Vec::new();
        for (i, obj) in objects.iter().enumerate() {
            offsets.push(out.len());
            out.push_str(&format!("{} 0 obj\n{}\nendobj\n", i + 1, obj));
        }
        let xref_pos = out.len();
        out.push_str(&format!(
            "xref\n0 {}\n0000000000 65535 f \n",
            objects.len() + 1
        ));
        for off in &offsets {
            out.push_str(&format!("{:010} 00000 n \n", off));
        }
        out.push_str(&format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n",
            objects.len() + 1,
            xref_pos
        ));
        out.into_bytes()
    }

    #[test]
    fn pdf_text_is_extracted() {
        let dir = temp_dir("pdf_ok");
        let path = dir.join("sample.pdf");
        fs::write(&path, build_pdf("Photosynthesis converts sunlight")).unwrap();
        let ex = extract_text(&path, "pdf").unwrap();
        assert_eq!(ex.mime, "application/pdf");
        assert!(
            ex.text.contains("Photosynthesis") && ex.text.contains("sunlight"),
            "unexpected pdf text: {:?}",
            ex.text
        );
        assert!(!ex.truncated);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn malformed_and_encrypted_pdfs_error_without_panicking() {
        let dir = temp_dir("pdf_bad");
        let path = dir.join("bad.pdf");
        // Wrong shape entirely.
        fs::write(&path, b"not a pdf at all").unwrap();
        assert!(extract_text(&path, "pdf").is_err());
        // Truncated header only (the case the old test used).
        fs::write(&path, b"%PDF-1.4").unwrap();
        assert!(extract_text(&path, "pdf").is_err());
        // Header + trailer but garbage body: parser error, not a panic.
        fs::write(&path, b"%PDF-1.4\n1 0 obj\n<< /Broken >>\nendobj\n%%EOF\n").unwrap();
        assert!(extract_text(&path, "pdf").is_err());
        // Empty file.
        fs::write(&path, b"").unwrap();
        assert!(extract_text(&path, "pdf").is_err());
        // Missing file.
        assert!(extract_text(&dir.join("missing.pdf"), "pdf").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    /// Build a structurally valid single-page PDF whose page holds only one
    /// embedded Flate-compressed grayscale image (a scanned page, no text).
    fn build_image_only_pdf(width: u16, height: u16) -> Vec<u8> {
        use flate2::write::ZlibEncoder;
        use flate2::Compression;
        use std::io::Write;

        let w = width as usize;
        let h = height as usize;
        // Dark text-like stripes on a white background.
        let mut pixels = vec![250u8; w * h];
        for y in (h / 4..3 * h / 4).step_by(4) {
            for x in (w / 4..3 * w / 4).step_by(2) {
                pixels[y * w + x] = 20;
            }
        }
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(&pixels).unwrap();
        let compressed = enc.finish().unwrap();

        let content = "q 120 0 0 120 20 40 cm /Im1 Do Q";
        let image_dict = format!(
            "<< /Type /XObject /Subtype /Image /Width {} /Height {} \
             /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length {} >>\nstream\n",
            width,
            height,
            compressed.len()
        );
        let mut objects: Vec<Vec<u8>> = Vec::new();
        objects.push(b"<< /Type /Catalog /Pages 2 0 R >>".to_vec());
        objects.push(b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec());
        objects.push(
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>".to_vec(),
        );
        let mut content_obj = format!("<< /Length {} >>\nstream\n", content.len()).into_bytes();
        content_obj.extend_from_slice(content.as_bytes());
        content_obj.extend_from_slice(b"\nendstream");
        objects.push(content_obj);
        let mut image_obj = image_dict.into_bytes();
        image_obj.extend_from_slice(&compressed);
        image_obj.extend_from_slice(b"\nendstream");
        objects.push(image_obj);

        let mut out: Vec<u8> = b"%PDF-1.4\n".to_vec();
        let mut offsets: Vec<usize> = Vec::new();
        for (i, obj) in objects.iter().enumerate() {
            offsets.push(out.len());
            out.extend_from_slice(format!("{} 0 obj\n", i + 1).as_bytes());
            out.extend_from_slice(obj);
            out.extend_from_slice(b"\nendobj\n");
        }
        let xref_pos = out.len();
        out.extend_from_slice(
            format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes(),
        );
        for off in &offsets {
            out.extend_from_slice(format!("{:010} 00000 n \n", off).as_bytes());
        }
        out.extend_from_slice(
            format!(
                "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n",
                objects.len() + 1,
                xref_pos
            )
            .as_bytes(),
        );
        out
    }

    #[test]
    fn image_only_pdf_without_tesseract_has_clear_fallback() {
        let dir = temp_dir("ocr_fallback");
        let path = dir.join("scan.pdf");
        fs::write(&path, build_image_only_pdf(64, 64)).unwrap();
        // Force the unavailable path deterministically (ignore a machine install).
        let mut ocr =
            |_p: &Path| -> Result<String, String> { Err(OCR_UNAVAILABLE_MESSAGE.to_string()) };
        let err = extract_pdf_with_ocr(&path, &mut ocr).unwrap_err();
        assert!(
            err.contains("no text layer"),
            "fallback must explain the PDF is scanned: {}",
            err
        );
        assert!(
            err.contains("Tesseract") && err.contains("FILEQUEST_TESSERACT"),
            "fallback must explain how to enable OCR: {}",
            err
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn image_only_pdf_uses_ocr_text_when_available() {
        let dir = temp_dir("ocr_ok");
        let path = dir.join("scan.pdf");
        fs::write(&path, build_image_only_pdf(64, 64)).unwrap();
        let mut ocr = |_p: &Path| -> Result<String, String> {
            Ok("Photosynthesis converts sunlight into chemical energy".to_string())
        };
        let ex = extract_pdf_with_ocr(&path, &mut ocr).unwrap();
        assert_eq!(ex.mime, "application/pdf");
        assert!(ex.text.contains("Photosynthesis"));
        assert!(!ex.truncated);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn text_pdf_does_not_call_ocr() {
        let dir = temp_dir("no_ocr_call");
        let path = dir.join("native.pdf");
        fs::write(&path, build_pdf("Photosynthesis converts sunlight")).unwrap();
        let mut called = false;
        let mut ocr = |_p: &Path| -> Result<String, String> {
            called = true;
            Ok("should not be used".to_string())
        };
        let ex = extract_pdf_with_ocr(&path, &mut ocr).unwrap();
        assert!(ex.text.contains("Photosynthesis"));
        assert!(!called, "native text PDFs must not invoke OCR");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ocr_pipeline_decodes_flate_page_image_to_pnm() {
        let dir = temp_dir("ocr_pnm");
        let path = dir.join("scan.pdf");
        fs::write(&path, build_image_only_pdf(64, 64)).unwrap();
        let mut seen_bytes: Vec<u8> = Vec::new();
        let result = ocr_pdf_text_with_runner(&path, |image_path, _base, _timeout| {
            seen_bytes = fs::read(image_path).map_err(|e| e.to_string())?;
            Ok(format!(
                "recognized text from {}",
                image_path.extension().unwrap().to_string_lossy()
            ))
        });
        let text = result.unwrap();
        assert!(text.contains("recognized text from pnm"), "got {:?}", text);
        // PGM header: P5, 64x64, maxval 255, then 64*64 pixels.
        assert!(
            seen_bytes.starts_with(b"P5\n64 64\n255\n"),
            "unexpected PNM header"
        );
        assert_eq!(seen_bytes.len(), "P5\n64 64\n255\n".len() + 64 * 64);
        // The dark stripes must survive decoding (some pixels are dark).
        assert!(seen_bytes.iter().skip(13).any(|b| *b < 50));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ocr_pipeline_reports_missing_engine_clearly() {
        let dir = temp_dir("ocr_no_engine");
        let path = dir.join("scan.pdf");
        fs::write(&path, build_image_only_pdf(32, 32)).unwrap();
        let err = ocr_pdf_text_with_runner(&path, |_img, _base, _timeout| {
            Err(format!(
                "Could not start Tesseract OCR (missing): not found"
            ))
        })
        .unwrap_err();
        assert!(err.contains("Tesseract"), "unexpected error: {}", err);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ocr_pipeline_without_supported_images_has_clear_fallback() {
        // A valid PDF with no image XObjects at all: OCR has nothing to read.
        let dir = temp_dir("ocr_no_images");
        let path = dir.join("empty.pdf");
        fs::write(&path, build_pdf("hi")).unwrap();
        let err = ocr_pdf_text_with_runner(&path, |_img, _base, _timeout| Ok("x".to_string()))
            .unwrap_err();
        assert!(
            err.contains("No OCR-able page images"),
            "unexpected error: {}",
            err
        );
        // Malformed PDF through the public path keeps its original parser error.
        let bad = dir.join("bad.pdf");
        fs::write(&bad, b"%PDF-1.4\n1 0 obj\n<< /Broken >>\nendobj\n%%EOF\n").unwrap();
        assert!(extract_text(&bad, "pdf").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pdf_text_is_capped() {
        let dir = temp_dir("pdf_cap");
        let path = dir.join("long.pdf");
        // One long line of text far beyond the cap.
        let long: String = "lorem ipsum dolor sit amet ".repeat(20_000);
        fs::write(&path, build_pdf(&long)).unwrap();
        let ex = extract_text(&path, "pdf").unwrap();
        assert!(ex.text.chars().count() <= MAX_PDF_CHARS);
        assert!(ex.truncated);
        let _ = fs::remove_dir_all(&dir);
    }
}
