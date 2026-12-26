//! Deterministic, offline text extraction for common document types.

use std::fs::File;
use std::io::Read;
use std::path::Path;

pub const MAX_EXTRACT_BYTES: u64 = 1_500_000;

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

/// Extract text content from `path` based on its lowercase extension.
pub fn extract_text(path: &Path, ext: &str) -> Result<Extracted, String> {
    let ext = ext.to_lowercase();
    if ext == "docx" {
        return extract_docx(path);
    }
    if ext == "pdf" {
        return Err(
            "PDF text extraction is not supported in this build. Preview is unavailable."
                .to_string(),
        );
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
