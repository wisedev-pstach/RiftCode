# Git controls

The current-branch selector changes the actual local checkout. It is separate from the comparison selectors, which only choose what you review. The Git icon opens a compact modal.

- **Changes:** select supported changed files, write a message, then explicitly commit. The file list scrolls independently. Select all has a mixed state and a selection count; arriving files are never silently selected.
- **History:** recent local commits and their actual OIDs.
- **Sync:** fetch a configured remote, or confirm a normal push to the current branch's existing upstream. No force push, tag/all-branch push, pull or automatic upstream setup.
- **Merge:** confirm a fast-forward-only merge from a local branch. Divergent history is refused; use your CLI for deliberate conflict handling.
- **AI ✨:** prepare a readable operation request and insert it into Agent without Enter. Preparing/inserting does not execute Git, start a provider or submit a model request. Inspect it and submit explicitly in your CLI.

## First-pass limits

Manual writes require an unchanged native repository state and no active Agent/Review session. Stop the relevant session explicitly; Rift does not kill it for you.

Checkout and merge require a clean index/working tree. No automatic stash, reset, clean, rebase, amend or conflict resolution is performed. Commit accepts at most 100 selected tracked files; unsupported untracked or partially staged rows explain the staging/CLI recovery. Larger selections visibly disable Commit. Unrelated staged content is preserved through selected-path commits. Ordinary hooks/signing remain in effect.

The application never automatically retries uncertain writes. Cancellation may occur after Git changed the repository; inspect the refreshed state before retrying. Development verification uses disposable local repositories and bare local remotes, not owner-account pushes.
