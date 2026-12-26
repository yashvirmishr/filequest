//! Deterministic text chunking for FTS indexing.

pub const DEFAULT_CHUNK_SIZE: usize = 1000;
pub const DEFAULT_OVERLAP: usize = 150;
pub const MAX_CHUNKS: usize = 500;

/// Split `text` into chunks of roughly `max_chars` characters, with `overlap`
/// characters carried over between consecutive chunks. Splits on paragraph and
/// sentence boundaries when possible. At most `MAX_CHUNKS` chunks are returned.
pub fn chunk_text(text: &str, max_chars: usize, overlap: usize) -> Vec<String> {
    let max_chars = max_chars.max(100);
    let overlap = overlap.min(max_chars / 2);
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    // Split into sentence-ish units, keeping whitespace trimmed.
    let mut units: Vec<String> = Vec::new();
    let mut current = String::new();
    for ch in trimmed.chars() {
        current.push(ch);
        if matches!(ch, '\n' | '.' | '!' | '?' | ';') {
            let u = current.trim().to_string();
            if !u.is_empty() {
                units.push(u);
            }
            current.clear();
        }
    }
    let tail = current.trim().to_string();
    if !tail.is_empty() {
        units.push(tail);
    }
    if units.is_empty() {
        return vec![trimmed.to_string()];
    }

    let mut chunks: Vec<String> = Vec::new();
    let mut cur = String::new();

    let flush = |cur: &mut String, chunks: &mut Vec<String>| {
        let t = cur.trim().to_string();
        if !t.is_empty() {
            chunks.push(t);
        }
        // Start the next chunk with the trailing overlap of the previous one.
        let mut start = cur.len().saturating_sub(overlap);
        while start < cur.len() && !cur.is_char_boundary(start) {
            start += 1;
        }
        let carry = cur[start..].trim().to_string();
        cur.clear();
        if !carry.is_empty() {
            cur.push_str(&carry);
            cur.push(' ');
        }
    };

    for unit in units {
        if chunks.len() >= MAX_CHUNKS {
            break;
        }
        if unit.len() > max_chars {
            // Hard-split very long units.
            let mut rest = unit.as_str();
            while !rest.is_empty() && chunks.len() < MAX_CHUNKS {
                let mut end = rest.len().min(max_chars);
                while end > 0 && !rest.is_char_boundary(end) {
                    end -= 1;
                }
                if end == 0 {
                    break;
                }
                if !cur.is_empty() && cur.len() + end > max_chars {
                    flush(&mut cur, &mut chunks);
                }
                cur.push_str(&rest[..end]);
                rest = &rest[end..];
                if rest.is_empty() {
                    break;
                }
                flush(&mut cur, &mut chunks);
            }
            continue;
        }
        if !cur.trim().is_empty() && cur.len() + unit.len() + 1 > max_chars {
            flush(&mut cur, &mut chunks);
        }
        cur.push_str(&unit);
        cur.push(' ');
    }
    if chunks.len() < MAX_CHUNKS {
        let t = cur.trim().to_string();
        if !t.is_empty() {
            chunks.push(t);
        }
    }
    chunks.truncate(MAX_CHUNKS);
    chunks
}
