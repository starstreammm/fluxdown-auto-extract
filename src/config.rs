use anyhow::{Context, Result, ensure};
use globset::Glob;
use regex::{Regex, RegexSet};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::LazyLock,
};

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub configured: bool,
    pub host: Option<String>,
    pub engine: Engine,
    pub manual_order: bool,
    pub mappings: Vec<Replacement>,
    pub rules: Vec<Rule>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    #[default]
    Auto,
    #[serde(rename = "7zz")]
    SevenZZ,
    #[serde(rename = "7z")]
    SevenZ,
}

pub fn engines() -> Vec<&'static str> {
    ["7zz", "7z"]
        .into_iter()
        .filter(|s| which::which(s).is_ok())
        .collect()
}

impl Engine {
    pub fn path(&self) -> Result<PathBuf> {
        let name = match self {
            Self::Auto => engines()
                .into_iter()
                .next()
                .context("Install 7zz or 7z on PATH")?,
            Self::SevenZZ => "7zz",
            Self::SevenZ => "7z",
        };
        Ok(which::which(name)
            .with_context(|| format!("{name} not found on PATH"))?
            .canonicalize()?)
    }
}

#[derive(Serialize, Deserialize)]
pub struct Replacement {
    regular: bool,
    find: String,
    replace: String,
}

impl Replacement {
    fn apply(&self, input: &str) -> Result<Option<(usize, String)>> {
        ensure!(!self.find.is_empty(), "Find cannot be empty");
        if self.regular {
            let re = Regex::new(&self.find)?;
            if let Some(m) = re.find(input).filter(|m| m.start() == 0) {
                return Ok(Some((
                    m.end(),
                    re.replace(input, &self.replace).into_owned(),
                )));
            }
        } else if let Some(tail) = input.strip_prefix(&self.find) {
            return Ok(Some((self.find.len(), format!("{}{tail}", self.replace))));
        }
        Ok(None)
    }
}

impl Config {
    pub fn from_stored(raw: &str) -> Result<Self> {
        let mut config: Value = serde_json::from_str(raw)?;
        // Older SQLite rows stored one pattern, glob filters and a single command.
        for rule in config["rules"].as_array_mut().context("Missing rules")? {
            if let Some(pattern) = rule["pattern"].as_str() {
                let pattern = if rule["regular"] == true {
                    pattern.to_owned()
                } else {
                    regex::escape(pattern)
                };
                rule["patterns"] = json!([pattern]);
                for key in ["include", "exclude"] {
                    for entry in rule[key].as_array_mut().context("Missing filters")? {
                        let glob = Glob::new(
                            entry
                                .as_str()
                                .context("Invalid glob")?
                                .trim_end_matches('/'),
                        )?;
                        *entry = json!(glob.regex());
                    }
                }
                for key in ["before", "each"] {
                    let command = rule[key]["command"].as_str().context("Missing command")?;
                    rule[key]["commands"] = if command.trim().is_empty() {
                        json!([])
                    } else {
                        json!([command])
                    };
                }
            }
        }
        let mut config: Self = serde_json::from_value(config)?;
        for rule in &mut config.rules {
            if rule.filter_mode.is_none() {
                // A legacy rule with both lists needs an explicit choice.
                rule.filter_mode = match (rule.include.is_empty(), rule.exclude.is_empty()) {
                    (true, _) => Some(FilterMode::Exclude),
                    (false, true) => Some(FilterMode::Include),
                    (false, false) => None,
                };
            }
        }
        Ok(config)
    }

    // Compile once for the entire folder, preserving the dashboard's rule order.
    pub fn matcher(&self) -> Result<impl Fn(&str) -> Option<usize> + use<>> {
        let mut rules = Vec::new();
        for (index, rule) in self.rules.iter().enumerate() {
            if rule.enabled {
                rules.push((index, rule.archive, RegexSet::new(&rule.patterns)?));
            }
        }
        Ok(move |name: &str| {
            rules.iter().find_map(|(index, archive, patterns)| {
                patterns.is_match(archive.base_name(name)).then_some(*index)
            })
        })
    }

    pub fn translate(&self, path: &str) -> Result<PathBuf> {
        let mut best = None;
        for mapping in &self.mappings {
            if let Some((len, value)) = mapping.apply(path)?
                && best.as_ref().is_none_or(|(n, _)| len > *n)
            {
                best = Some((len, value));
                if self.manual_order {
                    break;
                }
            }
        }
        let local = match best {
            Some((_, value)) => value.replace('\\', "/"),
            None => path.to_owned(),
        };
        Ok(PathBuf::from(local))
    }

    pub fn validate(&self) -> Result<()> {
        for mapping in &self.mappings {
            mapping.apply("")?;
        }
        for rule in &self.rules {
            ensure!(
                !rule.name.trim().is_empty()
                    && !rule.patterns.is_empty()
                    && !rule.patterns.iter().any(String::is_empty),
                "Enter a rule name and filename pattern"
            );
            RegexSet::new(&rule.patterns)?;
            ensure!((1..=64).contains(&rule.layers), "Choose 1–64 layers");
            for command in rule
                .before
                .commands
                .iter()
                .chain(&rule.each.commands)
                .chain(&rule.cleanup_commands)
            {
                ensure!(
                    !command.trim().is_empty() && !command.contains(['\r', '\n', '\0']),
                    "Enter one command per field"
                );
            }
            for step in [&rule.before, &rule.each] {
                for rename in &step.renames {
                    rename.apply("")?;
                }
            }
            for condition in &rule.conditions {
                condition.evaluate(1, &[])?;
            }
            ensure!(
                !rule.passwords.iter().any(|p| p.contains('\0')),
                "Invalid password"
            );
            if let Some(mode) = rule.filter_mode {
                filters(rule.filter_patterns(mode))?;
            } else {
                ensure!(
                    !rule.include.is_empty() && !rule.exclude.is_empty(),
                    "Choose Include or Exclude in Clear up"
                );
            }
        }
        Ok(())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub name: String,
    pub enabled: bool,
    patterns: Vec<String>,
    pub archive: Archive,
    pub before: Step,
    pub layers: usize,
    pub each: Step,
    pub auto_rename: bool,
    conditions: Vec<Condition>,
    match_all: bool,
    break_on_match: bool,
    pub passwords: Vec<String>,
    pub filter_mode: Option<FilterMode>,
    include: Vec<String>,
    exclude: Vec<String>,
    #[serde(default)]
    pub cleanup_commands: Vec<String>,
    pub delete_original: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum FilterMode {
    Include,
    Exclude,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq)]
pub enum Archive {
    #[serde(rename = "7z")]
    Seven,
    #[serde(rename = "rar")]
    Rar,
    #[serde(rename = "zip")]
    Zip,
}

impl Archive {
    pub fn base_name(self, name: &str) -> &str {
        static SEVEN: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r"(?i)\.7z(?:\.(?:00[1-9]|0[1-9][0-9]|[1-9][0-9]{2}))?\z").unwrap()
        });
        static RAR: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r"(?i)(?:[._ -]part[._ -]?[0-9]+)?\.rar(?:\.[0-9]{3})?\z|\.r[0-9]{2,}\z")
                .unwrap()
        });
        static ZIP: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"(?i)\.zip(?:\.[0-9]{3})?\z|\.z[0-9]{2,}\z").unwrap());
        let suffix = match self {
            Self::Seven => &*SEVEN,
            Self::Rar => &*RAR,
            Self::Zip => &*ZIP,
        };
        suffix.find(name).map_or(name, |m| &name[..m.start()])
    }

    pub fn ext(self) -> &'static str {
        match self {
            Self::Seven => "7z",
            Self::Rar => "rar",
            Self::Zip => "zip",
        }
    }
}

impl Rule {
    pub fn password_candidates(&self) -> impl Iterator<Item = &str> {
        self.passwords
            .iter()
            .map(String::as_str)
            .chain(std::iter::once(""))
    }

    pub fn filter_patterns(&self, mode: FilterMode) -> &[String] {
        match mode {
            FilterMode::Include => &self.include,
            FilterMode::Exclude => &self.exclude,
        }
    }

    pub fn stop(&self, layer: usize, files: &[PathBuf]) -> Result<bool> {
        if self.conditions.is_empty() {
            return Ok(false);
        }
        let mut matched = self.match_all;
        for condition in &self.conditions {
            let hit = condition.evaluate(layer, files)?;
            if hit != self.match_all {
                matched = hit;
                break;
            }
        }
        Ok(matched == self.break_on_match)
    }
}

#[derive(Serialize, Deserialize)]
pub struct Step {
    pub renames: Vec<Replacement>,
    pub commands: Vec<String>,
}

impl Step {
    pub fn rename(&self, original: &str) -> Result<String> {
        let mut name = original.to_owned();
        for rename in &self.renames {
            if let Some((_, next)) = rename.apply(&name)? {
                name = next;
            }
        }
        Ok(name)
    }
}

#[derive(Serialize, Deserialize)]
struct Condition {
    item: String,
    op: String,
    value: String,
}

impl Condition {
    fn evaluate(&self, layer: usize, files: &[PathBuf]) -> Result<bool> {
        let count = match self.item.as_str() {
            "layer" => layer,
            "count" => files.len(),
            "filenames" => {
                ensure!(!self.value.is_empty(), "Enter a filename fragment");
                let found = files.iter().any(|p| {
                    p.file_name()
                        .unwrap()
                        .to_string_lossy()
                        .contains(&self.value)
                });
                return match self.op.as_str() {
                    "contain" => Ok(found),
                    "not contain" => Ok(!found),
                    _ => anyhow::bail!("Choose a filename operator"),
                };
            }
            _ => anyhow::bail!("Unknown condition item"),
        };
        let value = self
            .value
            .parse::<usize>()
            .context("Enter a non-negative integer")?;
        Ok(match self.op.as_str() {
            ">" => count > value,
            "<" => count < value,
            "=" => count == value,
            "<=" => count <= value,
            ">=" => count >= value,
            "!=" => count != value,
            _ => anyhow::bail!("Choose a numeric operator"),
        })
    }
}

pub fn filters(patterns: &[String]) -> Result<regex::bytes::RegexSet> {
    ensure!(
        !patterns.iter().any(String::is_empty),
        "Enter a filter pattern"
    );
    // A leading slash refers to the output root, not a separator at any depth.
    let expressions = patterns.iter().map(|pattern| {
        if pattern.starts_with('/') {
            format!(r"\A{pattern}")
        } else {
            pattern.clone()
        }
    });
    Ok(regex::bytes::RegexSet::new(expressions)?)
}

pub fn valid_name(name: &str) -> Result<()> {
    ensure!(
        !name.contains(['/', '\\', '\0']) && Path::new(name).file_name().is_some_and(|n| n == name),
        "Expected a single valid filename"
    );
    Ok(())
}
