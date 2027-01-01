use crate::{ApiError, Shared, Source, queue};
use anyhow::Context;
use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    path::{Component, Path},
};

#[derive(Deserialize)]
pub struct Folder {
    path: String,
}

fn folder_error(error: std::io::Error) -> ApiError {
    ApiError(
        StatusCode::BAD_REQUEST,
        format!("Cannot read folder: {error}"),
    )
}

fn entries(path: &Path) -> Result<fs::ReadDir, ApiError> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "Choose an absolute folder path without '..'".into(),
        ));
    }
    let directory = path.canonicalize().map_err(folder_error)?;
    fs::read_dir(directory).map_err(folder_error)
}

pub async fn list(Query(folder): Query<Folder>) -> Result<Json<Value>, ApiError> {
    tokio::task::spawn_blocking(move || {
        let mut path = folder.path;
        #[cfg(windows)]
        if path.is_empty() {
            let drives: Vec<_> = ('A'..='Z')
                .map(|letter| format!("{letter}:"))
                .filter(|drive| Path::new(&format!("{drive}/")).is_dir())
                .collect();
            return Ok(Json(json!({ "path": "", "folders": drives, "files": 0 })));
        }
        if !path.ends_with('/') {
            path.push('/');
        }
        let mut folders = Vec::new();
        let mut files = 0;
        for entry in entries(Path::new(&path))? {
            let entry = entry.map_err(folder_error)?;
            let kind = entry.file_type().map_err(folder_error)?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if kind.is_dir() && !name.starts_with('.') {
                folders.push(name);
            } else if kind.is_file() {
                files += 1;
            }
        }
        folders.sort_unstable();
        Ok(Json(
            json!({ "path": path, "folders": folders, "files": files }),
        ))
    })
    .await
    .context("Folder listing failed")?
}

pub async fn run(
    State(app): State<Shared>,
    Json(folder): Json<Folder>,
) -> Result<Json<Value>, ApiError> {
    tokio::task::spawn_blocking(move || {
        let mut files = Vec::new();
        for entry in entries(Path::new(&folder.path))? {
            let entry = entry.map_err(folder_error)?;
            if entry.file_type().map_err(folder_error)?.is_file()
                && entry.file_name().to_str().is_some()
            {
                files.push(entry.path());
            }
        }
        files.sort_unstable();
        let queued = queue(app, files.into_iter().map(Source::Local))?;
        Ok(Json(json!({ "queued": queued })))
    })
    .await
    .context("Folder scan failed")?
}
