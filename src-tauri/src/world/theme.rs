//! Part of the deterministic world generator (split from `world.rs`).

use super::*;

/// Return `(theme, display_suffix)` for a folder name using keyword matching.
pub fn detect_theme(folder_name: &str) -> (&'static str, &'static str) {
    let lower = folder_name.to_lowercase();
    let has_any = |keys: &[&str]| keys.iter().any(|k| lower.contains(k));

    if has_any(&["math", "phys", "astron", "stats"]) {
        ("observatory", "Observatory")
    } else if has_any(&["chem", "bio", "sci", "lab"]) {
        ("laboratory", "Laboratory")
    } else if has_any(&["psych", "history", "geo", "philo", "archive"]) {
        ("archive", "Archive")
    } else if has_any(&["lang", "garden", "hindi", "sanskrit"]) {
        ("garden", "Garden")
    } else if has_any(&[
        "eng", "liter", "read", "writ", "french", "spanish", "art", "music", "drama",
    ]) {
        ("district", "District")
    } else {
        ("village", "District")
    }
}

/// Display suffix matching a theme label (keeps `${folder_name} ${suffix}`
/// consistent with the resolved theme, including content-based fallbacks).
pub(crate) fn theme_suffix(theme: &str) -> &'static str {
    match theme {
        "observatory" => "Observatory",
        "laboratory" => "Laboratory",
        "archive" => "Archive",
        "garden" => "Garden",
        "district" => "District",
        "village" => "Village",
        _ => "Village",
    }
}

pub(crate) const CODE_EXTENSIONS: &[&str] = &[
    "py", "js", "ts", "tsx", "java", "c", "cpp", "rs", "html", "css", "ipynb",
];

pub(crate) const NOTE_EXTENSIONS: &[&str] = &["md", "txt", "docx"];

pub(crate) const DATA_EXTENSIONS: &[&str] = &["csv", "xlsx", "json", "tsv"];

pub(crate) const ADMIN_NAME_KEYWORDS: &[&str] = &["admin", "organis", "registr", "finance", "form"];

/// Decide whether a region's theme should fall back to its file content.
/// Pure decision function over counts so it is easy to test.
pub(crate) fn content_theme(
    folder_name: &str,
    total_files: usize,
    code_files: usize,
    note_files: usize,
    data_files: usize,
) -> &'static str {
    let lower_name = folder_name.to_lowercase();
    let admin_name = ADMIN_NAME_KEYWORDS
        .iter()
        .any(|keyword| lower_name.contains(keyword));

    if total_files > 0 && code_files * 2 >= total_files {
        "laboratory"
    } else if total_files > 0 && note_files * 2 >= total_files {
        "archive"
    } else if total_files > 0 && data_files * 10 >= total_files * 4 {
        "observatory"
    } else if admin_name {
        "district"
    } else if total_files < 3 {
        "garden"
    } else {
        "village"
    }
}

/// Decide whether regions should come from the children of the largest
/// top-level folder rather than the top-level folders themselves.
pub(crate) fn should_use_child_regions(
    total_files: usize,
    largest_top_level_files: usize,
    largest_folder_child_counts: &[usize],
) -> bool {
    if total_files == 0 || largest_top_level_files * 100 < total_files * 60 {
        return false;
    }
    let substantial_children = largest_folder_child_counts
        .iter()
        .filter(|&&count| count >= 3)
        .count();
    substantial_children >= 3
}

pub(crate) fn extension_group_count(counts: &HashMap<String, usize>, extensions: &[&str]) -> usize {
    extensions.iter().filter_map(|ext| counts.get(*ext)).sum()
}

pub(crate) fn accent_hue(name: &str) -> i64 {
    (fnv1a(name) % 360) as i64
}

pub(crate) fn region_description(theme: &str, folder_name: &str) -> String {
    match theme {
        "observatory" => format!(
            "A stargazing hall where the notes and discoveries of {} are charted.",
            folder_name
        ),
        "laboratory" => format!(
            "A bubbling laboratory of {} experiments, formulas and findings.",
            folder_name
        ),
        "archive" => format!(
            "Dusty shelves of {} records, histories and ideas.",
            folder_name
        ),
        "garden" => format!(
            "A quiet garden where {} words and stories grow.",
            folder_name
        ),
        "district" => format!(
            "A lively study street of {} texts, arts and languages.",
            folder_name
        ),
        _ => format!("A cozy corner of the world holding {}.", folder_name),
    }
}
