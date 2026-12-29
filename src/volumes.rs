use crate::config::Archive;
use anyhow::{Context, Result, ensure};
use regex::Regex;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::LazyLock,
};

// Prefer the last token (e.g. release.123.7z.001). Keep both sides of the
// digits as the group key so similarly named downloads aren't staged together.
static PART: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(.*)(?:part[._ -]?([0-9]+)|\.([0-9]{3}))(\..*)?$").unwrap());
static LEGACY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(.+)\.(r[0-9]{2,}|z[0-9]{2,}|rar|zip)$").unwrap());

struct Volume {
    base: String,
    key: String,
    first: bool,
    number: Option<u32>,
}

fn volume(name: &str, auto: bool) -> Option<Volume> {
    if let Some(caps) = PART.captures(name) {
        let digits = caps.get(2).or_else(|| caps.get(3))?;
        let suffix = &name[digits.end()..];
        let native = (caps.get(2).is_some() && suffix.eq_ignore_ascii_case(".rar"))
            || (caps.get(3).is_some() && suffix.is_empty());
        if native || auto {
            let number = digits.as_str().parse().ok()?;
            return Some(Volume {
                base: caps[1].trim_end_matches(['.', '_', '-', ' ']).to_owned(),
                key: format!("{}#{suffix}", &name[..digits.start()]),
                first: number == 1,
                number: Some(number),
            });
        }
    }
    let caps = LEGACY.captures(name)?;
    let ext = caps[2].to_ascii_lowercase();
    let base = caps[1].to_string();
    Some(Volume {
        key: format!("{base}.{}##", &ext[..1]),
        base,
        first: matches!(ext.as_str(), "rar" | "zip"),
        number: None,
    })
}

pub fn sources(source: &Path, auto: bool) -> Result<Vec<PathBuf>> {
    let name = source.file_name().unwrap().to_string_lossy();
    let mut files = vec![source.to_owned()];
    if let Some(group) = volume(&name, auto) {
        let mut first = group.first;
        for entry in fs::read_dir(source.parent().unwrap())? {
            let entry = entry?;
            if entry.path() == source || !entry.file_type()?.is_file() {
                continue;
            }
            if let Some(other) = volume(&entry.file_name().to_string_lossy(), auto)
                && other.key == group.key
            {
                if other.first {
                    files.insert(0, entry.path());
                    first = true;
                } else {
                    files.push(entry.path());
                }
            }
        }
        ensure!(first, "Missing first volume for {name}");
    }
    Ok(files)
}

pub fn normalized(name: &str, archive: Archive, single: bool) -> String {
    let ext = archive.ext();
    if let Some(part) = volume(name, true) {
        if let Some(number) = part.number {
            let base = part
                .base
                .strip_suffix(&format!(".{ext}"))
                .unwrap_or(&part.base);
            let base = if base.is_empty() { "archive" } else { base };
            return if archive == Archive::Rar {
                format!("{base}.part{number:02}.rar")
            } else {
                format!("{base}.{ext}.{number:03}")
            };
        }
        if !part.first {
            return name.to_owned();
        }
    }
    // Don't turn sidecars (e.g. a README beside a split archive) into archives.
    if !single || name.to_ascii_lowercase().ends_with(&format!(".{ext}")) {
        return name.to_owned();
    }
    format!("{name}.{ext}")
}

// 7-Zip opens subsequent parts itself. Classic .r00/.z01 sets start at
// the .rar/.zip file, while numeric and partNN sets start at volume one.
pub fn archives(files: &[PathBuf], archive: Archive) -> Result<Vec<PathBuf>> {
    let mut entries = Vec::new();
    for path in files {
        let name = path
            .file_name()
            .unwrap()
            .to_str()
            .context("Non-UTF-8 filename")?;
        let selected = name
            .to_ascii_lowercase()
            .ends_with(&format!(".{}", archive.ext()));
        if let Some(part) = volume(name, false) {
            if part.first && (selected || name.ends_with(".001")) {
                entries.push(path.clone());
            }
        } else if files.len() == 1 || selected {
            entries.push(path.clone());
        }
    }
    ensure!(
        !entries.is_empty(),
        "No {} archive or first volume found",
        archive.ext()
    );
    Ok(entries)
}
