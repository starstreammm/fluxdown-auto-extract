use crate::{
    config::{Rule, Step, filters, valid_name},
    volumes,
};
use anyhow::{Context, Result, ensure};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use tempfile::{Builder, tempdir_in};
use walkdir::WalkDir;

fn files(root: &Path) -> Result<Vec<PathBuf>> {
    let mut paths = Vec::new();
    for entry in WalkDir::new(root)
        .follow_root_links(false)
        .sort_by_file_name()
    {
        let entry = entry?;
        if entry.file_type().is_dir() {
            continue;
        }
        ensure!(
            entry.file_type().is_file(),
            "Links and special files are not supported"
        );
        paths.push(entry.into_path());
    }
    ensure!(!paths.is_empty(), "No files produced");
    Ok(paths)
}

fn prepare(root: &Path, step: &Step, layer: usize, rule: &Rule) -> Result<()> {
    let auto = layer > 0 && rule.auto_rename;
    if auto || !step.renames.is_empty() {
        let paths = files(root)?;
        let single = paths.len() == 1;
        for path in paths {
            let mut name = step.rename(
                path.file_name()
                    .unwrap()
                    .to_str()
                    .context("Non-UTF-8 filename")?,
            )?;
            valid_name(&name)?;
            if auto {
                name = volumes::normalized(&name, rule.archive, single);
            }
            let dest = path.with_file_name(name);
            if dest != path {
                ensure!(
                    !dest.try_exists()?,
                    "Rename would overwrite {}",
                    dest.display()
                );
                fs::rename(path, dest)?;
            }
        }
    }
    for (index, command) in step.commands.iter().enumerate() {
        #[cfg(unix)]
        let mut shell = Command::new("/bin/sh");
        #[cfg(unix)]
        shell.arg("-c");
        #[cfg(windows)]
        let mut shell = Command::new("cmd.exe");
        #[cfg(windows)]
        shell.args(["/D", "/C"]);
        let status = shell
            .arg(command)
            .current_dir(root)
            .env("FLUX_LAYER", layer.to_string())
            .stdin(Stdio::null())
            .status()
            .context("Cannot launch command")?;
        ensure!(status.success(), "Command {} failed: {status}", index + 1);
    }
    Ok(())
}

fn unpack(engine: &Path, root: &Path, inputs: &[PathBuf], rule: &Rule) -> Result<PathBuf> {
    let archives = volumes::archives(inputs, rule.archive)?;
    let output = root.join("output");
    for archive in archives {
        let mut success = false;
        for password in rule
            .passwords
            .iter()
            .map(String::as_str)
            .chain(std::iter::once(""))
        {
            // Failed attempts may leave partial files. Never mix them with good output.
            let attempt = tempdir_in(root)?;
            let mut command = Command::new(engine);
            command.args(["x", "-y", "-aou", "-spd"]);
            if !password.is_empty() {
                command.arg(format!("-p{password}"));
            }
            let status = command
                .arg("--")
                .arg(&archive)
                .current_dir(attempt.path())
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .context("Cannot start 7-Zip")?;
            if status.success() {
                files(attempt.path())?;
                if !output.exists() {
                    fs::rename(attempt.path(), &output)?;
                } else {
                    copy_selected(attempt.path(), &output, &[], &[])?;
                }
                success = true;
                break;
            }
        }
        ensure!(
            success,
            "Could not extract {}. Check passwords, archive format and missing volumes.",
            archive.file_name().unwrap().to_string_lossy()
        );
    }
    Ok(output)
}

fn copy_selected(source: &Path, dest: &Path, include: &[String], exclude: &[String]) -> Result<()> {
    let include = filters(include)?;
    let exclude = filters(exclude)?;
    let mut count = 0;
    for entry in WalkDir::new(source).min_depth(1) {
        let entry = entry?;
        let relative = entry.path().strip_prefix(source)?;
        let matches = |set: &regex::bytes::RegexSet| {
            relative
                .ancestors()
                .filter(|p| !p.as_os_str().is_empty())
                .any(|p| {
                    let path = p.to_string_lossy();
                    #[cfg(windows)]
                    let path = path.replace('\\', "/");
                    set.is_match(path.as_bytes())
                        || set.is_match(p.file_name().unwrap().as_encoded_bytes())
                })
        };
        if (!include.is_empty() && !matches(&include)) || matches(&exclude) {
            continue;
        }
        let target = dest.join(relative);
        if entry.file_type().is_dir() {
            fs::create_dir_all(target)?;
            continue;
        }
        ensure!(
            entry.file_type().is_file(),
            "Links and special files are not supported"
        );
        fs::create_dir_all(target.parent().unwrap())?;
        ensure!(
            !target.try_exists()?,
            "Duplicate output: {}",
            relative.display()
        );
        fs::copy(entry.path(), target)?;
        count += 1;
    }
    ensure!(count > 0, "No output files match the filters");
    Ok(())
}

pub fn run(
    source: &Path,
    engine: &Path,
    rule: &Rule,
    progress: impl Fn(String) -> Result<()>,
) -> Result<PathBuf> {
    let original = source.symlink_metadata()?;
    let sources = volumes::sources(source, rule.auto_rename)?;
    // Notifications for different parts share the same destination.
    let parent = source.parent().unwrap();
    let dest = parent.join(format!(
        "{}.extracted",
        sources[0].file_name().unwrap().to_string_lossy()
    ));
    ensure!(
        !dest.try_exists()?,
        "Output already exists: {}",
        dest.display()
    );
    let workspace = Builder::new().prefix("job-").tempdir_in("cache")?;
    let root = workspace.path().canonicalize()?;
    let mut current = root.join("input");
    fs::create_dir(&current)?;
    for file in sources {
        fs::copy(&file, current.join(file.file_name().unwrap()))?;
    }
    prepare(&current, &rule.before, 0, rule).context("Before extraction")?;
    for layer in 1..=rule.layers {
        if layer > 1 && rule.stop(layer, &files(&current)?)? {
            break;
        }
        progress(format!("Extracting layer {layer} of {}", rule.layers))?;
        let folder = root.join(layer.to_string());
        fs::create_dir(&folder)?;
        prepare(&current, &rule.each, layer, rule)
            .with_context(|| format!("Preparing layer {layer}"))?;
        current = unpack(engine, &folder, &files(&current)?, rule)
            .with_context(|| format!("Layer {layer}"))?;
    }
    progress("Saving selected files".into())?;
    let staging = Builder::new().prefix(".flux-").tempdir_in(parent)?;
    copy_selected(&current, staging.path(), &rule.include, &rule.exclude)?;
    ensure!(
        !dest.try_exists()?,
        "Output already exists: {}",
        dest.display()
    );
    fs::rename(staging.path(), &dest)?;
    workspace
        .close()
        .context("Output saved but temporary cleanup failed")?;
    if rule.delete_original {
        let now = source.symlink_metadata()?;
        ensure!(
            now.is_file()
                && original.len() == now.len()
                && original.modified()? == now.modified()?,
            "Output saved, but the original changed; not deleted"
        );
        fs::remove_file(source).context("Output saved but could not delete original")?;
    }
    Ok(dest)
}
