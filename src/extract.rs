use crate::{
    config::{FilterMode, Rule, Step, filters, valid_name},
    volumes,
};
use anyhow::{Context, Result, ensure};
use std::{
    fs, io,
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
    run_commands(root, &step.commands, layer)
}

fn run_commands(root: &Path, commands: &[String], layer: usize) -> Result<()> {
    for (index, command) in commands.iter().enumerate() {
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

fn unpack(engine: &Path, root: &Path, archives: &[PathBuf], rule: &Rule) -> Result<PathBuf> {
    let output = root.join("output");
    for archive in archives {
        let mut success = false;
        for password in rule.password_candidates() {
            // Failed attempts may leave partial files. Never mix them with good output.
            let attempt = tempdir_in(root)?;
            let mut command = Command::new(engine);
            command.args(["x", "-y", "-aou", "-spd"]);
            if !password.is_empty() {
                command.arg(format!("-p{password}"));
            }
            let status = command
                .arg("--")
                .arg(archive)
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
                    move_selected(attempt.path(), &output, None)?;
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

fn copy_contents(source: &Path, target: &Path) -> io::Result<()> {
    let mut input = fs::File::open(source)?;
    let mut output = fs::File::create_new(target)?;
    io::copy(&mut input, &mut output)?;
    Ok(())
}

fn move_selected(
    source: &Path,
    dest: &Path,
    filter: Option<(FilterMode, regex::bytes::RegexSet)>,
) -> Result<()> {
    let mut count = 0;
    for entry in WalkDir::new(source).min_depth(1) {
        let entry = entry?;
        let relative = entry.path().strip_prefix(source)?;
        if let Some((mode, set)) = &filter
            && !set.is_empty()
        {
            let matched = relative
                .ancestors()
                .filter(|p| !p.as_os_str().is_empty())
                .any(|p| {
                    let path = p.to_string_lossy();
                    #[cfg(windows)]
                    let path = path.replace('\\', "/");
                    set.is_match(path.as_bytes())
                        || set.is_match(format!("/{path}").as_bytes())
                        || set.is_match(p.file_name().unwrap().as_encoded_bytes())
                });
            let keep = match mode {
                FilterMode::Include => matched,
                FilterMode::Exclude => !matched,
            };
            if !keep {
                continue;
            }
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
        if let Err(error) = fs::rename(entry.path(), &target) {
            // Both trees are temporary; workspace cleanup removes the source after a copy.
            copy_contents(entry.path(), &target).with_context(|| {
                format!("Could not move {} ({error}) or copy it", relative.display())
            })?;
        }
        count += 1;
    }
    ensure!(count > 0, "No output files match the filters");
    Ok(())
}

fn output_paths(first: &Path, extracted: &Path, rule: &Rule) -> Result<(PathBuf, PathBuf)> {
    let name = first
        .file_name()
        .unwrap()
        .to_str()
        .context("Non-UTF-8 filename")?;
    let mut base = rule.archive.base_name(name);
    if base == name || base.is_empty() {
        base = first.file_stem().unwrap().to_str().unwrap();
    }
    valid_name(base)?;
    let parent = first.parent().unwrap();
    // Unwrap exactly one enclosing folder, before filters change the file layout.
    let mut entries = fs::read_dir(extracted)?;
    if let Some(entry) = entries.next().transpose()?
        && entry.file_type()?.is_dir()
        && entries.next().transpose()?.is_none()
    {
        let mut folder = std::ffi::OsString::from(format!("{base}_"));
        folder.push(entry.file_name());
        return Ok((entry.path(), parent.join(folder)));
    }
    let dest = if base == name {
        // An extensionless download already occupies the exact folder name.
        parent.join(format!("{name} (extracted)"))
    } else {
        parent.join(base)
    };
    Ok((extracted.to_owned(), dest))
}

pub fn run(
    source: &Path,
    engine: &Path,
    rule: &Rule,
    progress: impl Fn(String) -> Result<()>,
) -> Result<Option<PathBuf>> {
    let original = source.symlink_metadata()?;
    let Some(sources) = volumes::sources(source, engine, rule)? else {
        return Ok(None);
    };
    let mut builder = Builder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    let workspace = builder
        .prefix(".flux-")
        .tempdir_in(source.parent().unwrap())?;
    let result = extract(workspace.path(), &sources, engine, rule, progress);
    if let Err(error) = workspace.close() {
        return match result {
            Err(cause) => Err(cause.context(format!("Temporary cleanup failed: {error}"))),
            Ok(_) => Err(error).context("Output saved but temporary cleanup failed"),
        };
    }
    let dest = result?;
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
    Ok(Some(dest))
}

fn extract(
    root: &Path,
    sources: &[PathBuf],
    engine: &Path,
    rule: &Rule,
    progress: impl Fn(String) -> Result<()>,
) -> Result<PathBuf> {
    let mode = rule
        .filter_mode
        .context("Choose Include or Exclude in Clear up before extracting")?;
    let patterns = filters(rule.filter_patterns(mode))?;
    let mut current = root.join("input");
    fs::create_dir(&current)?;
    for file in sources {
        copy_contents(file, &current.join(file.file_name().unwrap()))?;
    }
    prepare(&current, &rule.before, 0, rule).context("Before extraction")?;
    let mut last_layer = 0;
    for layer in 1..=rule.layers {
        if layer > 1 && rule.stop(layer, &files(&current)?)? {
            break;
        }
        progress(format!("Extracting layer {layer} of {}", rule.layers))?;
        let folder = root.join(layer.to_string());
        fs::create_dir(&folder)?;
        prepare(&current, &rule.each, layer, rule)
            .with_context(|| format!("Preparing layer {layer}"))?;
        let archives = volumes::archives(&files(&current)?, rule.archive)?;
        current =
            unpack(engine, &folder, &archives, rule).with_context(|| format!("Layer {layer}"))?;
        last_layer = layer;
    }
    // Notifications for different parts share the same destination.
    let (output, dest) = output_paths(&sources[0], &current, rule)?;
    ensure!(
        !dest.try_exists()?,
        "Output already exists: {}",
        dest.display()
    );
    progress("Saving selected files".into())?;
    let staging = root.join("selected");
    fs::create_dir(&staging)?;
    move_selected(&output, &staging, Some((mode, patterns)))?;
    if !rule.cleanup_commands.is_empty() {
        progress("Running Clear up commands".into())?;
        run_commands(&staging, &rule.cleanup_commands, last_layer).context("Clear up")?;
        files(&staging).context("Checking Clear up output")?;
    }
    ensure!(
        !dest.try_exists()?,
        "Output already exists: {}",
        dest.display()
    );
    fs::rename(&staging, &dest)?;
    Ok(dest)
}
