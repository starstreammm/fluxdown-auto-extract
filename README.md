# FluxDown Auto Extract

A local dashboard that unpacks completed FluxDown downloads using saved rules. The release executable embeds the React Router SPA from `build/client` and SQLite; it invokes an external 7-Zip installation.

## Build and run

Pushing a tag starts the [release workflow](.github/workflows/build.yml). One GitHub-hosted `ubuntu-latest` runner builds the frontend once, then cross-compiles the Rust executable for Linux ARM64, Linux AMD64, Windows AMD64, and macOS ARM64 using Zig. The workflow publishes all four binaries directly to [GitHub Releases](https://github.com/starstreammm/fluxdown-auto-extract/releases). Tags ending in `-rc` or `-beta`, optionally followed by a version number (for example, `v0.1.0-rc1` or `v1.0.0-beta.2`), produce prereleases. GitHub marks every other new release as **Latest**. On Linux and macOS, use `chmod +x <filename>` after downloading.

Use a current stable Rust toolchain, a C compiler for bundled SQLite, Node.js 22.12+ and npm. Install a current `7zz` or `7z` on the server's PATH with support for the archive formats you need.

```sh
npm ci
npm run release
./target/release/fluxdown-auto-extract --host-only
```

By default, the server listens on **all IPv4 interfaces** (`0.0.0.0:38890`) and accepts any HTTP `Host` header, including a proxy's public hostname and port. With `--host-only`, it listens only on `127.0.0.1` and requires `localhost` or `127.0.0.1` with the listening port.

Set the port with `-p 8080` or `--port 8080`; either works with `--host-only`. Use `--version` to print the version without starting the server.

**Restrict access to trusted users.** Anyone who can reach the dashboard and its APIs can browse server folders, read passwords, configure shell commands and run rules without logging in. Use `--host-only` or restrict access with a firewall.

Only the executable and 7-Zip are needed at runtime. Start the executable in a writable directory. It uses `./cache/fluxdown.sqlite3` for configuration and event history, and `./cache/extract.log` for progress and errors. For development, run `cargo run -- --host-only` and `npm run dev` in separate terminals; Vite proxies the API to the default port.

## Connect FluxDown

1. Open <http://127.0.0.1:38890>, substituting the server's hostname or IPv4 address and chosen port as needed. Choose **Automatic** (prefer `7zz`, then `7z`) or pin an executable. Add path mappings if FluxDown and the extractor see the same storage under different paths.
2. In **Connect FluxDown**, **Host** defaults to the browser's host and port. Change it if FluxDown needs a different address (include https:// for an HTTPS proxy). This changes the displayed URL, not the listening address.
3. In FluxDown → **Self-hosted webhooks**, add a **Custom** endpoint for **task.completed**. Copy the **Webhook URL**, allowing HTTP only for localhost. Add **Header** and **Value** as a custom header pair. Leave the signing secret and body template blank.
4. Keep the dashboard open and choose **Send Test** in FluxDown. A **Webhook test successful** dialog confirms receipt. The [sample task](https://github.com/zerx-lab/FluxDown/blob/a4088c40006d0c7f43167a7ac9402eee6bb3aad5/native/engine/src/model.rs#L1774-L1792) never runs extraction rules or appears in Events.
5. Create a rule. For example, choose **7z** and enter `^1111$` to match `1111.7z` or any numbered part such as `1111.7z.002`. Keep all volumes together. A completion notification for any part can trigger extraction.

Treat the header value like a password. Unlike a per-request signature, it is reusable and does not expire. Existing endpoints without the custom header can still use [FluxDown's signed envelope](https://github.com/zerx-lab/FluxDown/blob/main/native/engine/src/webhook.rs) with a five-minute clock tolerance. The receiver ignores unrelated events, unmatched filenames, and task IDs already running or completed. Matched tasks queue in the background. The worker checks the mapped `task.saveDir`, a single regular `task.fileName` (not a link), and the byte count when known. A successful webhook response acknowledges receipt, not extraction. Check **Events** for the result.

For a remote FluxDown instance, use `--host-only` and forward only the webhook path over a trusted HTTPS reverse proxy on the same machine. Set the upstream Host to `127.0.0.1:38890`, adjusting the port if needed. Passwords are stored in SQLite without encryption and may be visible in the 7-Zip process arguments. Protect the cache and run without elevated privileges.

## Rules

Use **Run rules in folder** between Import and Settings to process existing files. Browse to a folder on the extractor server and choose **Run**. This checks regular files directly in that folder, including hidden files, without following file links, scanning subfolders or applying path mappings. Matching parts of a split archive queue once per rule. Check **Events** for results. Saved commands and original-file deletion settings apply just as they do for webhooks.

Use **Export rule** on a card to download that rule as a JSON file. **Saved passwords are included in plain text.** Use **Import rule** in the header to choose a `.json` file. Review any shell commands and deletion settings, then choose **Save** to append the rule without replacing existing rules.

- **Match:** the first enabled rule with any matching [Rust regex](https://docs.rs/regex/latest/regex/#syntax) wins, in card order. For a 7z rule, `1111.7z` and `1111.7z.001` through `1111.7z.999` are matched only as `1111`. Other names, such as `1111.8z` or `1111.7z.tmp`, are matched in full. RAR and ZIP rules remove their own recognized suffixes and volume markers. Saved literal patterns are escaped and saved glob filters are translated to regex.
- **Split downloads:** keep all parts in the same folder. Only the configured 7-Zip list command (`7zz l` or `7z l`) determines whether the set is complete. Incomplete sets appear as **Skipped**. If the listing indicates the set is ready but the worker cannot identify the first volume, the task appears as **Failed**. The next matching notification checks again, even for a previously skipped task ID. There is no polling.
- **Path mapping:** match the beginning of the save directory, including its trailing separator. For example, replace `/downloads/` with `/Volumes/NAS/`. Type the FluxDown prefix in **Find**. In **Replace**, type a local path or use the folder icon to browse the extractor server. The selected path includes a trailing slash and remains editable. Longest first uses the longest actual match, with ties resolved by card order. Manual uses the first match. Regex replacements support `$1` and `${name}`.
- **Before extraction:** apply all filename prefix replacements in order to temporary copies, then run the shell commands from top to bottom. Each line runs in a separate shell in the working directory with `FLUX_LAYER=0` before extraction or the one-based layer number during the loop. A nonzero exit stops the sequence and fails the task.
- **Loop:** choose 1–64 layers. Before each layer after the first, evaluate the next layer number and the previous output's recursive file count and basenames. “Contain” means at least one basename contains the text; “not contain” means none do. Combine conditions with AND/OR. A break preserves that output without further renaming. With no conditions the loop runs to the configured limit.
- **Each layer:** run ordered renames, optional volume normalization and shell commands, then extract. Auto-rename handles a single disguised archive and markers such as `name.part02.bin` or `name.002.bin`, producing `name.7z.002`, `name.part02.rar`, or `name.zip.002` according to the rule. Native split archives are opened from the first volume. Each archive tries the password list in order, then no password, in isolated directories.
- **Clear up:** choose **Exclude** (default) to skip matches or **Include** to keep only matches. Only the selected list applies. An empty list keeps everything. Older rules with both lists retain their patterns but require you to choose a mode and save before extraction can run.

### Output folders and Clear up

The final layer determines the folder layout before filtering. If the only top-level entry is a folder, its name is appended to the download base name and its contents go directly into that folder. For example, `photos.7z` containing only `compress_file/` produces `photos_compress_file/`, not `photos/compress_file/`. Otherwise, `photos.7z` and `photos.7z.001` both use `photos/`. Extensionless downloads without an enclosing folder use `<filename> (extracted)` to avoid colliding with the original file.

Filters treat the output folder as `/`. Use `file1` or `/file1` for a root file, and `folder1/file3` or `/folder1/file3` for a nested file. A leading slash anchors the regex to the root. Regexes also match basenames and parent folders, so matching a folder selects its entire subtree. Use `$` to anchor the end of a path.

Optional shell commands run in order in the staged output folder after filtering, with `FLUX_LAYER` set to the last extracted layer. A failed command, links, no remaining files or an existing destination prevent publication and deletion of the original. Only the notified download is eligible for optional deletion, after publication and a size and modification-time check. Other volumes are not deleted.

Skipped archives do not create a working folder or run rule commands. To check disguised volumes, the worker temporarily links them under names 7-Zip recognizes, using file copies only if links are unavailable.

Once ready, each job uses a temporary `.flux-*` folder beside the archive and removes it on success or failure. Allow space there for working copies and extracted layers. Selected files are moved into staging when possible. If a move fails, only the file contents are copied, not the permissions. Scripts run with the server user's privileges, not inside a sandbox.
