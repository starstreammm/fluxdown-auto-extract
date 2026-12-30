# Tagging and publishing

When the user says `tag <tag> and push` (for example, `tag v0.1.0-rc2 and push`), automatically do the following before pushing:

1. Identify the previous reachable tag with `git describe --tags --abbrev=0 HEAD`, including prereleases. Review the commits and diff from that tag through the changes being released. For the first tag, summarize the initial release.
2. Replace the root [RELEASE_NOTES.md](RELEASE_NOTES.md) with a short Markdown bullet list of what changed since the previous tag. Prioritize user-visible changes, group related updates, and omit unrelated or unreleased work. Do not append older release notes.
3. Commit the notes with the intended release changes **before** creating the requested tag. The [release workflow](.github/workflows/build.yml) publishes the file from the tagged commit verbatim.
4. Create the requested annotated tag on that commit and push the branch and tag. Use the local `./release.sh` when available to manage the macOS runner and wait for publication. It pushes all pending tags, so ensure only the requested tag is pending. Report the release URL or any failure.
