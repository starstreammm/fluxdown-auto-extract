use crate::config::{Archive, Rule};
use anyhow::{Context, Result, ensure};
use regex::Regex;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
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
    number: u32,
    legacy: bool,
}

fn volume(name: &str, auto: bool) -> Option<Volume> {
    if let Some(caps) = PART.captures(name) {
        let digits = caps.get(2).or_else(|| caps.get(3))?;
        let suffix = &name[digits.end()..];
        let native = (caps.get(2).is_some() && suffix.eq_ignore_ascii_case(".rar"))
            || (caps.get(3).is_some() && suffix.is_empty());
        // A numeric title such as release.123.7z is not part 123.
        let numeric_title = caps.get(3).is_some()
            && matches!(
                suffix.to_ascii_lowercase().as_str(),
                ".7z" | ".rar" | ".zip"
            );
        if native || (auto && !numeric_title) {
            let number = digits.as_str().parse().ok()?;
            if number == 0 {
                return None;
            }
            return Some(Volume {
                base: caps[1].trim_end_matches(['.', '_', '-', ' ']).to_owned(),
                key: format!("{}#{suffix}", &name[..digits.start()]),
                number,
                legacy: false,
            });
        }
    }
    let caps = LEGACY.captures(name)?;
    let ext = caps[2].to_ascii_lowercase();
    let base = caps[1].to_string();
    // 7-Zip opens .rar before .r00 and .zip before .z01.
    let number = match ext.as_str() {
        "rar" | "zip" => 1,
        _ if ext.starts_with('r') => ext[1..].parse::<u32>().ok()?.checked_add(2)?,
        _ => ext[1..].parse::<u32>().ok()?.checked_add(1)?,
    };
    Some(Volume {
        key: format!("{base}.{}##", &ext[..1]),
        base,
        number,
        legacy: true,
    })
}

pub struct Sources {
    pub paths: Vec<PathBuf>,
    pub list_after_rename: bool,
}

pub fn sources(source: &Path, engine: &Path, rule: &Rule) -> Result<Option<Sources>> {
    let auto = rule.auto_rename;
    let name = source.file_name().unwrap().to_string_lossy();
    let Some(group) = volume(&name, auto) else {
        return Ok(Some(Sources {
            paths: vec![source.to_owned()],
            list_after_rename: false,
        }));
    };
    let mut parts = vec![(group.number, source.to_owned())];
    for entry in fs::read_dir(source.parent().unwrap())? {
        let entry = entry?;
        if entry.path() == source || !entry.file_type()?.is_file() {
            continue;
        }
        if let Some(other) = volume(&entry.file_name().to_string_lossy(), auto)
            && other.key == group.key
        {
            parts.push((other.number, entry.path()));
        }
    }
    parts.sort_unstable_by_key(|(number, _)| *number);
    for (i, (number, _)) in parts.iter().enumerate() {
        ensure!(*number as usize > i, "Duplicate volume number for {name}");
        if *number as usize != i + 1 {
            return Ok(None);
        }
    }
    let paths: Vec<_> = parts.into_iter().map(|(_, path)| path).collect();
    let list_after_rename = match seven_zip_complete(&paths)? {
        Some(false) => return Ok(None),
        Some(true) => false,
        // Disguised volumes need their normalized names before 7-Zip can find siblings.
        None if auto && volume(&name, false).is_none() => true,
        None if !list_complete(engine, &paths[0], rule)? => return Ok(None),
        None => false,
    };
    Ok(Some(Sources {
        paths,
        list_after_rename,
    }))
}

// A split archive can have consecutive part numbers and still be missing its tail.
// The 7z start header gives the offset (relative to byte 32) and size of the end header.
fn seven_zip_complete(parts: &[PathBuf]) -> Result<Option<bool>> {
    let mut header = Vec::with_capacity(32);
    let mut size = 0u64;
    for part in parts {
        let metadata = part.symlink_metadata()?;
        ensure!(metadata.is_file(), "Volume is not a regular file");
        let len = metadata.len();
        if len == 0 {
            return Ok(Some(false));
        }
        size = size.checked_add(len).context("Volume size overflow")?;
        if header.len() < 32 {
            fs::File::open(part)?
                .take(32 - header.len() as u64)
                .read_to_end(&mut header)?;
        }
    }
    if !header.starts_with(b"7z\xbc\xaf\x27\x1c") {
        return Ok(None);
    }
    if header.len() < 32 {
        return Ok(Some(false));
    }
    let offset = u64::from_le_bytes(header[12..20].try_into().unwrap());
    let length = u64::from_le_bytes(header[20..28].try_into().unwrap());
    if offset == 0 && length == 0 {
        return Ok(None);
    }
    Ok(Some(
        size >= 32u64.saturating_add(offset).saturating_add(length),
    ))
}

pub fn list_complete(engine: &Path, first: &Path, rule: &Rule) -> Result<bool> {
    for password in rule.password_candidates() {
        let mut command = Command::new(engine);
        // Exclude the file listing: only archive diagnostics are needed.
        command.args(["l", "-slt", "-sccUTF-8", "-xr!*", "-y"]);
        if !password.is_empty() {
            command.arg(format!("-p{password}"));
        }
        let output = command
            .arg("--")
            .arg(first)
            .stdin(Stdio::null())
            .output()
            .context("Cannot start 7-Zip to check volumes")?;
        for stream in [&output.stdout, &output.stderr] {
            let message = String::from_utf8_lossy(stream).to_ascii_lowercase();
            if message.contains("missing volume :")
                || message.contains("unexpected end of archive")
                || message.contains("unexpected end of data")
            {
                return Ok(false);
            }
        }
        if output.status.success() {
            // Seeing only the outer Split stream does not prove its payload is complete.
            let listing = String::from_utf8_lossy(&output.stdout);
            let mut types = listing
                .lines()
                .filter_map(|line| line.strip_prefix("Type = "));
            if types.next() == Some("Split") && types.next().is_none() {
                return Ok(false);
            }
            return Ok(true);
        }
    }
    anyhow::bail!(
        "Cannot list {}. Check passwords and archive format.",
        first.display()
    )
}

pub fn normalized(name: &str, archive: Archive, single: bool) -> String {
    let ext = archive.ext();
    if let Some(part) = volume(name, true) {
        if !part.legacy {
            let number = part.number;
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
        if part.number != 1 {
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
            if part.number == 1 && (selected || name.ends_with(".001")) {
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
