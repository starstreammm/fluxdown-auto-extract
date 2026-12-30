# FluxDown Auto Extract

A local dashboard that unpacks completed FluxDown downloads using saved rules. The release executable embeds the React Router SPA from `build/client` and SQLite; it invokes an external 7-Zip installation.

## Build and run

Pushing a new tag starts the [release workflow](.github/workflows/build.yml). Linux ARM64, Linux AMD64, and Windows AMD64 build on GitHub-hosted runners. The macOS ARM64 build runs on a self-hosted Apple Silicon Mac with native Rust and Xcode Command Line Tools installed. All builds run without Docker. Once all four builds succeed, the workflow publishes the binaries together on [GitHub Releases](https://github.com/starstreammm/fluxdown-auto-extract/releases). Tags ending in `-rc` or `-beta`, optionally followed by a version number (for example, `v0.1.0-rc1` or `v1.0.0-beta.2`), produce prereleases. GitHub marks every other new release as **Latest**. On Linux and macOS, use `chmod +x <filename>` after downloading.

Use a current stable Rust toolchain, a C compiler for bundled SQLite, Node.js 22.12+ and npm. Install a current `7zz` or `7z` on the server's PATH with support for the archive formats you need.

```sh
npm ci
npm run release
./target/release/fluxdown-auto-extract
```

Only the executable and 7-Zip are needed at runtime. Start the executable in a writable directory. It uses `./cache/fluxdown.sqlite3` for configuration and event history, and `./cache/extract.log` for progress and errors. For development, run `cargo run` and `npm run dev` in separate terminals; Vite proxies the API.

## Connect FluxDown

1. Open <http://127.0.0.1:38890>. Choose **Automatic** (prefer `7zz`, then `7z`) or pin an executable. Add path mappings if FluxDown and the extractor see the same storage under different paths.
2. In **Connect FluxDown**, **Host** defaults to the browser's host and port. Change it if FluxDown needs a different address (include https:// for an HTTPS proxy). This changes the displayed URL, not the listening address.
3. In FluxDown → **Self-hosted webhooks**, add a **Custom** endpoint for **task.completed**. Copy the **Webhook URL**, allowing HTTP only for localhost. Add **Header** and **Value** as a custom header pair. Leave the signing secret and body template blank.
4. Create a rule. For example, choose **7z** and enter `^1111$` to match `1111.7z` and `1111.7z.001`. Keep all volumes together. If they download separately, deliver the event again once all parts exist.

Treat the header value like a password. Unlike a per-request signature, it is reusable and does not expire. Existing endpoints without the custom header can still use [FluxDown's signed envelope](https://github.com/zerx-lab/FluxDown/blob/main/native/engine/src/webhook.rs) with a five-minute clock tolerance. The receiver ignores unrelated events, unmatched filenames, and task IDs already running or completed. Matched tasks queue in the background. The worker checks the mapped `task.saveDir`, a single regular `task.fileName` (not a link), and the byte count when known. A successful webhook response acknowledges receipt, not extraction. Check **Events** for the result.

The server listens on loopback. For a remote FluxDown instance, forward only the webhook path over a trusted HTTPS reverse proxy, setting the upstream Host to `127.0.0.1:38890`. **Do not expose the dashboard or settings API**: they are intended for a trusted local user, can configure shell commands, and contain passwords. Passwords are stored in SQLite without encryption and may be visible in the 7-Zip process arguments. Protect the cache and run without elevated privileges.

## Rules

- **Match:** the first enabled rule with any matching [Rust regex](https://docs.rs/regex/latest/regex/#syntax) wins, in card order. A recognized suffix for the selected archive type is removed before matching, including volume markers. For a 7z rule, `1111.7z.001` becomes `1111`, but `11111.8z` stays `11111.8z`. Review older patterns that explicitly matched extensions. Saved literal patterns are escaped and saved glob filters are translated to regex.
- **Path mapping:** match the beginning of the save directory, including its trailing separator. For example, replace `/downloads/` with `/Volumes/NAS/`. Longest first uses the longest actual match, with ties resolved by card order. Manual uses the first match. Regex replacements support `$1` and `${name}`.
- **Before extraction:** apply all filename prefix replacements in order to temporary copies, then run the shell commands from top to bottom. Each line runs in a separate shell in the working directory with `FLUX_LAYER=0` before extraction or the one-based layer number during the loop. A nonzero exit stops the sequence and fails the task.
- **Loop:** choose 1–64 layers. Before each layer after the first, evaluate the next layer number and the previous output's recursive file count and basenames. “Contain” means at least one basename contains the text; “not contain” means none do. Combine conditions with AND/OR. A break preserves that output without further renaming. With no conditions the loop runs to the configured limit.
- **Each layer:** run ordered renames, optional volume normalization and shell commands, then extract. Auto-rename handles a single disguised archive and markers such as `name.part02.bin` or `name.002.bin`, producing `name.7z.002`, `name.part02.rar`, or `name.zip.002` according to the rule. Native split archives are opened from the first volume. Each archive tries the password list in order, then no password, in isolated directories.
- **Clear up:** include and exclude regexes match relative paths, basenames and parent folders. Patterns within each list are joined by OR. Empty includes select everything; excludes win. Results are staged and published beside the download as `<first filename>.extracted`. Existing destinations, links, or no selected files cause failure. Only the notified download is eligible for optional deletion, after publication and a size and modification-time check. Other volumes are not deleted.

Temporary working directories are released on completion or error. Allow disk space for the staged inputs and extracted layers. Scripts run with the server user's privileges, not inside a sandbox.
