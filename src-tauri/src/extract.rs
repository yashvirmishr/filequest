//! Deterministic, offline text extraction for common document types.

use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

pub const MAX_EXTRACT_BYTES: u64 = 1_500_000;

/// Extracted PDF text is capped at this many characters.
pub const MAX_PDF_CHARS: usize = 200_000;
/// PDFs larger than this are refused outright (they would stall indexing).
pub const MAX_PDF_BYTES: u64 = 64 * 1024 * 1024;
/// A single PDF may only occupy the indexer for this long.
pub const PDF_EXTRACT_TIMEOUT_SECS: u64 = 10;

#[derive(Debug, Clone)]
pub struct Extracted {
    pub mime: String,
    pub text: String,
    pub truncated: bool,
}

pub fn is_text_extension(ext: &str) -> bool {
    matches!(
        ext,
        "txt" | "md" | "markdown" | "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "java" | "c"
            | "cpp" | "h" | "hpp" | "cs" | "go" | "json" | "yaml" | "yml" | "toml" | "xml"
            | "html" | "htm" | "csv" | "log" | "css" | "scss" | "sql" | "sh" | "bat"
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
                Err(_) => Err("Could not extract PDF text: parser failed on a malformed PDF."
                    .to_string()),
            };
            let _ = tx.send(result);
        })
        .map_err(|e| format!("Could not start PDF extractor: {}", e))?;

    let text = match rx.recv_timeout(Duration::from_secs(PDF_EXTRACT_TIMEOUT_SECS)) {
        Ok(Ok(text)) => text,
        Ok(Err(e)) => return Err(e),
        Err(_) => {
            return Err(format!(
                "PDF text extraction timed out after {} seconds.",
                PDF_EXTRACT_TIMEOUT_SECS
            ))
        }
    };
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
        return Err(format!("Text extraction is not supported for .{} files.", ext));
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
