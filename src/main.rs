mod config;
mod extract;
mod folders;
mod volumes;

use anyhow::{Context, Result, ensure};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{Query, Request, State},
    http::{HeaderMap, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response, sse},
    routing::{get, post},
};
use config::{Config, engines, valid_name};
use futures_util::stream;
use hmac::{Hmac, Mac};
use rusqlite::{Connection, params};
use rust_embed::RustEmbed;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::Sha256;
use std::{
    collections::HashSet,
    convert::Infallible,
    fs::{self, OpenOptions},
    io::Write,
    net::{Ipv4Addr, SocketAddr},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::sync::{Semaphore, watch};
use uuid::Uuid;

#[derive(RustEmbed)]
#[folder = "build/client/"]
#[cfg_attr(debug_assertions, allow_missing = true)]
struct Assets;

async fn asset(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    match Assets::get(path) {
        Some(file) => (
            [(header::CONTENT_TYPE, file.metadata.mimetype())],
            file.data,
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

type Shared = Arc<App>;
const WEBHOOK_HEADER: &str = "X-FluxDown-Secret";
// FluxDown's WebhookEvent::sample() uses a fixed ID, not a separate event type.
const SAMPLE_TASK_ID: &str = "00000000-0000-4000-8000-000000000000";

struct App {
    db: Mutex<Connection>,
    secret: String,
    worker: Semaphore,
    webhook_tests: watch::Sender<()>,
}

impl App {
    fn open() -> Result<Self> {
        fs::create_dir_all("cache")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions("cache", fs::Permissions::from_mode(0o700))?;
        }
        let db = Connection::open("cache/fluxdown.sqlite3")?;
        db.execute_batch("
            CREATE TABLE IF NOT EXISTS settings (
                id INTEGER PRIMARY KEY, config TEXT NOT NULL, secret TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY, task TEXT NOT NULL, filename TEXT NOT NULL,
                rule TEXT NOT NULL, status TEXT NOT NULL, detail TEXT NOT NULL,
                created INTEGER NOT NULL DEFAULT (unixepoch())
            );
            CREATE UNIQUE INDEX IF NOT EXISTS active_task ON events(task) WHERE status IN ('running', 'completed');
            DROP INDEX IF EXISTS accepted_task;
            UPDATE events SET status='failed', detail='Interrupted by server restart' WHERE status='running';
        ")?;
        db.execute(
            "INSERT OR IGNORE INTO settings VALUES (1, ?1, ?2)",
            params![
                serde_json::to_string(&Config::default())?,
                Uuid::new_v4().simple().to_string()
            ],
        )?;
        let secret = db.query_row("SELECT secret FROM settings WHERE id=1", [], |r| r.get(0))?;
        Ok(Self {
            db: Mutex::new(db),
            secret,
            worker: Semaphore::new(1),
            webhook_tests: watch::Sender::new(()),
        })
    }

    fn config(&self) -> Result<Config> {
        let raw: String = self.db.lock().unwrap().query_row(
            "SELECT config FROM settings WHERE id=1",
            [],
            |r| r.get(0),
        )?;
        Config::from_stored(&raw)
    }

    fn update(&self, id: i64, status: &str, detail: &str) -> Result<()> {
        self.db.lock().unwrap().execute(
            "UPDATE events SET status=?1,detail=?2 WHERE id=?3",
            params![status, detail, id],
        )?;
        if let Err(e) = OpenOptions::new()
            .create(true)
            .append(true)
            .open("cache/extract.log")
            .and_then(|mut log| writeln!(log, "{} #{id} {status} {detail:?}", now()))
        {
            eprintln!("Cannot write log: {e}");
        }
        Ok(())
    }

    // Keep the reusable header token separate from the key used for signed deliveries.
    fn header_token(&self) -> Hmac<Sha256> {
        let mut mac = Hmac::<Sha256>::new_from_slice(self.secret.as_bytes()).unwrap();
        mac.update(WEBHOOK_HEADER.as_bytes());
        mac
    }

    fn authenticated(&self, headers: &HeaderMap, body: &[u8]) -> bool {
        if let Some(value) = headers.get(WEBHOOK_HEADER) {
            return hex::decode(value.as_bytes())
                .is_ok_and(|token| self.header_token().verify_slice(&token).is_ok());
        }
        let Some((timestamp, hash)) = headers
            .get("X-FluxDown-Signature")
            .and_then(|h| h.to_str().ok())
            .and_then(|h| h.strip_prefix("t="))
            .and_then(|h| h.split_once(",v1="))
        else {
            return false;
        };
        let (Ok(seconds), Ok(digest)) = (timestamp.parse::<u64>(), hex::decode(hash)) else {
            return false;
        };
        if now().abs_diff(seconds) > 300 {
            return false;
        }
        let mut mac = Hmac::<Sha256>::new_from_slice(self.secret.as_bytes()).unwrap();
        mac.update(timestamp.as_bytes());
        mac.update(b".");
        mac.update(body);
        mac.verify_slice(&digest).is_ok()
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

struct ApiError(StatusCode, String);
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, self.1).into_response()
    }
}
impl From<anyhow::Error> for ApiError {
    fn from(error: anyhow::Error) -> Self {
        eprintln!("{error:#}");
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Server error. Check the server log.".into(),
        )
    }
}

async fn settings(State(app): State<Shared>) -> Result<Json<Value>, ApiError> {
    Ok(Json(json!({
        "config": app.config()?,
        "engines": engines(),
        "header": WEBHOOK_HEADER,
        "value": hex::encode(app.header_token().finalize().into_bytes()),
    })))
}

async fn validate_patterns(Json(patterns): Json<Vec<String>>) -> Result<StatusCode, ApiError> {
    regex::RegexSet::new(patterns).map_err(|e| ApiError(StatusCode::BAD_REQUEST, e.to_string()))?;
    Ok(StatusCode::NO_CONTENT)
}

async fn save(
    State(app): State<Shared>,
    Json(config): Json<Config>,
) -> Result<StatusCode, ApiError> {
    config
        .validate()
        .map_err(|e| ApiError(StatusCode::BAD_REQUEST, e.to_string()))?;
    let raw = serde_json::to_string(&config).context("Serialize settings")?;
    app.db
        .lock()
        .unwrap()
        .execute("UPDATE settings SET config=?1 WHERE id=1", [raw])
        .context("Save settings")?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize)]
struct Event {
    id: i64,
    filename: String,
    rule: String,
    status: String,
    detail: String,
    created: i64,
}

#[derive(Deserialize)]
struct Filter {
    status: Option<String>,
}

async fn events(
    State(app): State<Shared>,
    Query(filter): Query<Filter>,
) -> Result<Json<Vec<Event>>, ApiError> {
    let db = app.db.lock().unwrap();
    let mut query = db
        .prepare(
            "SELECT id,filename,rule,status,detail,created FROM events
        WHERE ?1 IS NULL OR status=?1 ORDER BY id DESC LIMIT 100",
        )
        .context("Read events")?;
    let rows = query
        .query_map([filter.status], |r| {
            Ok(Event {
                id: r.get(0)?,
                filename: r.get(1)?,
                rule: r.get(2)?,
                status: r.get(3)?,
                detail: r.get(4)?,
                created: r.get(5)?,
            })
        })
        .context("Query events")?;
    Ok(Json(
        rows.collect::<rusqlite::Result<_>>()
            .context("Load events")?,
    ))
}

#[derive(Deserialize)]
struct Envelope {
    event: String,
    task: Option<Task>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Task {
    id: String,
    file_name: String,
    save_dir: String,
    total_bytes: i64,
    status: i32,
}

enum Source {
    Download(Task),
    Local(PathBuf),
}

impl Source {
    fn name(&self) -> &str {
        match self {
            Self::Download(task) => &task.file_name,
            // Folder scans only include regular files with UTF-8 names.
            Self::Local(path) => path.file_name().unwrap().to_str().unwrap(),
        }
    }
}

fn download_path(config: &Config, task: Task) -> Result<PathBuf> {
    valid_name(&task.file_name)?;
    let mut save_dir = task.save_dir;
    if !save_dir.ends_with(['/', '\\']) {
        save_dir.push(if save_dir.contains('\\') { '\\' } else { '/' });
    }
    let directory = config.translate(&save_dir)?;
    ensure!(
        directory.is_absolute()
            && !directory
                .components()
                .any(|c| c == std::path::Component::ParentDir),
        "Map the download directory to an absolute local path without '..'"
    );
    Ok(directory
        .canonicalize()
        .with_context(|| format!("Cannot open {}", directory.display()))?
        .join(task.file_name))
}

fn process(
    app: &App,
    id: i64,
    config: &Config,
    rule: &config::Rule,
    source: Source,
) -> Result<Option<String>> {
    let (source, total_bytes) = match source {
        Source::Download(task) => {
            let size = task.total_bytes;
            (download_path(config, task)?, size)
        }
        Source::Local(path) => (path, 0),
    };
    let metadata = source
        .symlink_metadata()
        .with_context(|| format!("Cannot find {}", source.display()))?;
    ensure!(metadata.is_file(), "Download is not a regular file");
    ensure!(
        total_bytes <= 0 || total_bytes as u64 == metadata.len(),
        "File size does not match FluxDown"
    );
    let dest = extract::run(&source, &config.engine.path()?, rule, |detail| {
        app.update(id, "running", &detail)
    })?;
    Ok(dest.map(|path| format!("Saved to {}", path.display())))
}

async fn webhook_tests(State(app): State<Shared>) -> impl IntoResponse {
    let notifications = stream::unfold(app.webhook_tests.subscribe(), |mut receiver| async move {
        receiver.changed().await.ok()?;
        let event = sse::Event::default().data("received");
        Some((Ok::<_, Infallible>(event), receiver))
    });
    (
        [("X-Accel-Buffering", "no")],
        sse::Sse::new(notifications).keep_alive(sse::KeepAlive::default()),
    )
}

async fn webhook(
    State(app): State<Shared>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode, ApiError> {
    if !app.authenticated(&headers, &body) {
        return Err(ApiError(
            StatusCode::UNAUTHORIZED,
            "Invalid webhook header or expired signature".into(),
        ));
    }
    let envelope: Envelope = serde_json::from_slice(&body)
        .map_err(|e| ApiError(StatusCode::BAD_REQUEST, e.to_string()))?;
    if envelope.event != "task.completed" {
        return Ok(StatusCode::NO_CONTENT);
    }
    let task = envelope
        .task
        .filter(|t| t.status == 3 && !t.id.is_empty() && !t.save_dir.is_empty())
        .ok_or_else(|| {
            ApiError(
                StatusCode::BAD_REQUEST,
                "Expected a completed FluxDown task".into(),
            )
        })?;
    if task.id == SAMPLE_TASK_ID {
        app.webhook_tests.send_replace(());
        return Ok(StatusCode::NO_CONTENT);
    }
    if queue(app, [Source::Download(task)])? == 0 {
        return Ok(StatusCode::NO_CONTENT);
    }
    Ok(StatusCode::ACCEPTED)
}

fn queue(app: Shared, sources: impl IntoIterator<Item = Source>) -> Result<usize> {
    let config = Arc::new(app.config()?);
    let select = config.matcher()?;
    let mut groups = HashSet::new();
    let mut jobs = Vec::new();
    for source in sources {
        let name = source.name();
        let Some(index) = select(name) else {
            continue;
        };
        if matches!(source, Source::Local(_))
            && let Some(key) = volumes::group_key(name, config.rules[index].auto_rename)
            && !groups.insert((index, key))
        {
            continue;
        }
        jobs.push((index, source));
    }
    if jobs.is_empty() {
        return Ok(0);
    }
    let mut queued = Vec::new();
    {
        let mut db = app.db.lock().unwrap();
        let tx = db.transaction().context("Start queue transaction")?;
        let mut insert = tx
            .prepare(
                "INSERT OR IGNORE INTO events(task, filename, rule, status, detail)
                 VALUES (?1, ?2, ?3, 'running', 'Queued')",
            )
            .context("Prepare queue")?;
        for (index, source) in jobs {
            let task_id = match &source {
                Source::Download(task) => task.id.clone(),
                Source::Local(_) => format!("manual:{}", Uuid::new_v4()),
            };
            let inserted = insert
                .execute(params![task_id, source.name(), config.rules[index].name])
                .context("Queue download")?;
            if inserted != 0 {
                queued.push((tx.last_insert_rowid(), index, source));
            }
        }
        drop(insert);
        tx.commit().context("Commit queue")?;
    }
    let count = queued.len();
    tokio::spawn(async move {
        for (id, index, source) in queued {
            let _permit = app.worker.acquire().await.unwrap();
            let state = app.clone();
            let config = config.clone();
            let result = tokio::task::spawn_blocking(move || {
                process(&state, id, &config, &config.rules[index], source)
            })
            .await
            .context("Extraction worker failed")
            .and_then(|r| r);
            let update = match result {
                Ok(Some(detail)) => app.update(id, "completed", &detail),
                Ok(None) => app.update(
                    id,
                    "skipped",
                    "Incomplete archive. Waiting for another volume notification.",
                ),
                Err(error) => app.update(id, "failed", &format!("{error:#}")),
            };
            if let Err(error) = update {
                eprintln!("Cannot record task #{id}: {error:#}");
            }
        }
    });
    Ok(count)
}

async fn check_host(State(addr): State<SocketAddr>, req: Request, next: Next) -> Response {
    // Protect --host-only from DNS rebinding. Proxies may forward any host and port otherwise.
    if addr.ip().is_loopback() {
        let Some(host) = req
            .headers()
            .get(header::HOST)
            .and_then(|v| v.to_str().ok())
        else {
            return StatusCode::FORBIDDEN.into_response();
        };
        let (host, port) = host.split_once(':').unwrap_or((host, "80"));
        let allowed = host.eq_ignore_ascii_case("localhost") || host == "127.0.0.1";
        if !allowed || port.parse::<u16>() != Ok(addr.port()) {
            return StatusCode::FORBIDDEN.into_response();
        }
    }
    let mut response = next.run(req).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    response
        .headers_mut()
        .insert(header::X_FRAME_OPTIONS, "DENY".parse().unwrap());
    response
}

#[tokio::main]
async fn main() -> Result<()> {
    let mut ip = Ipv4Addr::UNSPECIFIED;
    let mut port = 38890;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        let value = match arg.as_str() {
            "--host-only" => {
                ip = Ipv4Addr::LOCALHOST;
                continue;
            }
            "-p" | "--port" => args.next().context("Missing port number")?,
            "--version" => {
                println!("{} {}", env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION"));
                return Ok(());
            }
            "-h" | "--help" => {
                println!("Usage: fluxdown-auto-extract [-p|--port PORT] [--host-only]");
                println!("Listen on all IPv4 interfaces by default (port 38890).");
                println!("Use --host-only to listen only on 127.0.0.1.");
                println!("Use --version to print the version and exit.");
                return Ok(());
            }
            _ => arg
                .strip_prefix("--port=")
                .with_context(|| format!("Unknown argument: {arg}"))?
                .to_owned(),
        };
        port = value.parse::<u16>().context("Invalid port number")?;
    }

    let listener = tokio::net::TcpListener::bind((ip, port)).await?;
    let addr = listener.local_addr()?;
    let router = Router::new()
        .route("/api/settings", get(settings).put(save))
        .route("/api/patterns/validate", post(validate_patterns))
        .route("/api/events", get(events))
        .route("/api/folders", get(folders::list))
        .route("/api/run", post(folders::run))
        .route("/api/webhook-tests", get(webhook_tests))
        .route("/api/webhook", post(webhook))
        .fallback(asset)
        .layer(middleware::from_fn_with_state(addr, check_host))
        .with_state(Arc::new(App::open()?));
    println!(
        "FluxDown Auto Extract: http://127.0.0.1:{} (listening on {addr})",
        addr.port()
    );
    axum::serve(listener, router).await?;
    Ok(())
}
