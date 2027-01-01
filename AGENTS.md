# Tagging and publishing

When the user says `tag <tag> and push` (for example, `tag v0.1.0-rc2 and push`), automatically do the following before pushing:

1. Identify the previous reachable tag with `git describe --tags --abbrev=0 HEAD`, including prereleases. Review the commits and diff from that tag through the changes being released. For the first tag, summarize the initial release.
2. Replace the root [RELEASE_NOTES.md](RELEASE_NOTES.md) with a short Markdown bullet list of what changed since the previous tag. Prioritize user-visible changes, group related updates, and omit unrelated or unreleased work. Do not append older release notes.
3. Commit the notes with the intended release changes **before** creating the requested tag. The [release workflow](.github/workflows/build.yml) publishes the file from the tagged commit verbatim.
4. Create the requested annotated tag on that commit. Push the branch and only the requested tag. Report the tag and commit on success, or the push error on failure. Do not check or monitor GitHub Actions or wait for publication unless the user explicitly asks.
