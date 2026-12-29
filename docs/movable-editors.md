# Movable Editors (experimental)

The original Bays sidebar, its public command IDs and its settings remain available.
The movable view is additional: run **Editors: Open Movable Editors** or select
**Open Movable Editors** in the Activity Bar. The launcher opens the same panel;
when it is already selected, its **Open Movable Editors** link can reopen a closed panel.
The sidebar and the editor-area panel have independent webviews and can coexist.

## Dedicated column and sizing

Place the panel in a horizontal editor row. **Repair Editors Column** explicitly
locks its native group and moves foreign live tabs to a content group without
closing/reopening them. Ordinary opens avoid the panel-only group's auto-lock.
An active explicitly targeted open is relocated after Repair. A background targeted
open does not steal focus: it is cleaned up on the next deliberate column focus,
or by Repair. Manual drops/other extensions are not universally intercepted.

Resize the column normally. With `bays.autoRememberEditorsWidth` enabled (default),
settled widths and side proportions become latest intent and can resume after
reload in the same horizontal topology. Focus transitions are not manual resizes.
**Remember Editors Width** saves a separate explicit bookmark; **Restore Editors
Width** uses it even after automatic captures or Centre. Topology changes suspend
sizing; Remember again in the desired layout, and Repair again if the column's
native group was replaced. Disable automatic sizing and reload if manual-only
Remember/Restore is preferred. A resize immediately before another action may
not have settled; use Remember for an explicit capture.

**Centre Editors** requires exactly three horizontal groups in one window. It
moves the existing Editors group to the middle, balances side space in the editor
region and requests at most 220 pixels, bounded by pre-focus measured/armed width.
It does not deliberately widen a smaller pane or replace the explicit bookmark.
Native minimum sizes can clamp the request. Wide bookmarks may not fit with a
sidebar open. Hidden reveals/container relayout can briefly resize before guarded
correction; this is not an absolute width lock. Nested grids, floating windows,
concurrent edits and changed identities are refused rather than rebuilt.

**Create Native Editor Group…** names a genuine empty far-right split. No placeholder
file or terminal keeps it alive. Names/colours/locks follow live group identities;
after reload their last columns are used, not an unsupported durable native ID.

## File actions, native order and saved groups

Rows follow native tab order, including diffs, terminals and opaque webviews;
variants are no longer clustered under parents or privately sorted pin-first.
Vertical dragging selects and moves one existing native tab, including when several
native tabs were selected. Source activation, public group identity and the exact
active tab are rechecked before dispatch; failed or superseded selection aborts
without a close/reopen fallback. Existing context actions remain.
Hover **Copy Path** copies an absolute local file path without activating or
previewing it; terminal/opaque rows have no bogus filesystem path. This replaces
the old file-specific hover action, not its context-menu equivalents. Set
`bays.showFilePath` off for filename-only rows (workspace view overrides still apply).

**Save Named Group…**, **Load Saved Group…** and **Manage Saved Groups…** are
available as commands and row-menu actions. Snapshots are workspace-local validated
file URIs in native order, not unsaved contents, terminals, chats or processes.
Load explicitly appends a fresh native split at the far right of one horizontal
editor row (at most eight groups), preserving occupied adjacent groups and their
names. It validates the new public group identity before each open and naming;
ambiguous creation or a replaced destination is refused without closing anything.
Unavailable/skipped items are reported. An empty or partially loaded new split
can remain after unavailable files or a refused operation; no placeholder keeps it
alive and no unrelated tabs are cleaned up. Manage uses
stable snapshot IDs even for duplicate labels. Rename changes the snapshot label,
not the group name restored on load. Update chooses a live source and confirms
replacement; Delete confirms removal of saved metadata only. Limits: 100 snapshots,
500 source items and 60-character labels. Save captures the group at name-prompt
completion; Update additionally refuses source/list changes across its prompts.

## Locks and reload

By default the original **Bays-only** lock guards Bays close/move controls; it does
not promise a native keyboard/mouse close veto. Enable `bays.nativeGroupProtection`
for experimental explicit native Lock/Unlock ownership. This requires a flat
horizontal layout and the existing native setting
`workbench.editor.preventPinnedEditorClose` set to `keyboardAndMouse`; Bays never
changes that global policy. Unsupported policy/layouts warn and refuse native
mutations. Native Lock redirects ordinary incoming tabs and makes existing tabs
sticky. Original sticky flags are saved before mutation and restored by Unlock,
including after reload followed by native group movement, or opting out. Restored
leases bind eagerly only to unique supported file/notebook/diff resources in the
recorded group. Opaque inputs, duplicate resources or group replacement retain
unresolved recovery metadata and refuse to guess original flags; recovery is not
guaranteed for those contexts. Old Bays-only locks require Unlock/Lock to
arm the new protection. A preview made sticky stays kept after Unlock; stable APIs
do not restore preview mode. Other extensions, window closure and every native
bulk operation are not universally vetoed. Keep recovery metadata until unlocking.

The visible **Reload** text button beside **Centre Editors** remains keyboard-accessible
in a narrow panel. The additional **Reload Window** Activity Bar item is passive on
selection. Both explicit buttons ask for confirmation before dispatching the native reload command;
running extensions/terminals can still be interrupted. No live window is reloaded
by activation or by these instructions.

## Scope and verification boundary

No Hermes integration is included. The prototype's Python/private-database activity
bridge is deferred to a separate explicitly opt-in integration review; ordinary
Bays users gain no Python dependency or default coupling to private app metadata.
The existing Claude integration is retained. Renames follow the current native
tab label even when transcript titles lag. Only a genuinely truncated label is
expanded; an exact short name never borrows another session's longer title.

Native fixtures target VS Code 1.151.0 on macOS arm64, with disposable normal
profiles. The current build passes 14 native suites, including live label renames, occupied-neighbor
saved loads, real multi-selected tab moves, and sticky restoration after a real
reload followed by group movement and opt-out. Windows, Linux, VS Code 1.85 and
other older engine versions have not been accepted.
The original engine declaration is retained, not re-certified.
Unavailable native commands are reported/refused, not proof of compatibility.
Some fixtures explicitly disable native double-click group expansion in their
own profile; Bays never changes the user's expansion setting.
An earlier experimental reload width jump was not causally explained; passing
replays do not establish that it is universally fixed. No user's live window has
been used as acceptance evidence.

## Contributor checks

Run `npm ci` followed by `npm run package` (types, lint, pure/controller tests,
docs, layers, release consistency and production build). The package identity and
version are intentionally unchanged for maintainer review, not a new release.

Native fixtures require an existing VS Code executable and a writable temporary
root. Set `BAYS_CODE_PATH` to the executable and `BAYS_TEST_TMPDIR` to that root;
then run `BAYS_TEST_FILE=upstream-sidebar.cjs BAYS_ORIGINAL_MANIFEST=1 npm run test:native`
for unmodified-production-manifest activation and simultaneous sidebar/panel checks.
Unset `BAYS_ORIGINAL_MANIFEST` for controller-aware native fixtures, such as
`BAYS_TEST_FILE=centre-compact.cjs npm run test:native`, `sidebar-width.cjs`,
`reload-native.cjs`, `reload-pane.cjs`, `native-order.cjs`, `copy-path.cjs`, `named-groups.cjs`,
`full-native.cjs`, `native-close.cjs`, `advanced-groups.cjs`, `width-workflow.cjs`
`review-regressions.cjs` and `session-rename.cjs`. These exercise occupied-neighbor
loading, native tab multiselection, reload → group move → opt-out Unlock and
repeated title changes. The rename test uses Claude-like fixture webviews with
controlled transcript candidates, not the actual Claude extension or user sessions.
Run serially: port 9537 is reserved on loopback and an occupied port fails safely.
`BAYS_EXTENSION_PATH` selects the declared build input; `BAYS_NATIVE_TIMEOUT_MS`
sets a bounded run timeout. Production runtime is copied unchanged under the
fixture extension root and checked for byte equality. Only fixture manifests use
a test activation wrapper; the original-manifest mode uses a separate driver.
Fixtures enable native protection only in their disposable profiles and generate
local JSON/screenshots that must not be committed. Disposable windows can take focus
despite background launch. On macOS the launcher refuses to start unless the target
Code application is already foreground. Only after explicit permission for disposable
test windows to take focus, set `BAYS_ALLOW_TEST_FOCUS=1`; this launches the new
isolated instance in the foreground, never reloads or activates an existing work
window, and does not change the default guard. Other values do not grant consent.
The foreground preflight is not a guarantee against a later focus race. Other
platforms' harness paths and keyboard assumptions remain unverified.
