# Movable Editors (experimental)

The original Bays sidebar, its public command IDs and its settings remain available.
The movable view is additional: run **Editors: Open Movable Editors** or select
**Open Movable Editors** in the Activity Bar. The launcher opens the same panel;
when it is already selected, its **Open Movable Editors** link can reopen a closed panel.
The sidebar and the editor-area panel have independent webviews and can coexist.

## List groups and physical panes

The movable panel has independent Workspace, Claude and Hermes list sections.
**Create Native Editor Group…** adds a visual divider only; **Create Editor Group…**
creates an actual empty VS Code split. The original sidebar still mirrors native panes.
Drag a row onto a list heading or use **Move to list group (no pane move)** to
classify it without moving/activating/reopening its native tab. Native row order
is retained within each category. List headers rename, recolour, collapse and lock incoming membership;
native pane controls remain in the row menu and command palette. Drag section
headings above/below one another to persist their display order without moving
physical panes. Right-click a heading, background or row for **New Terminal** /
**New File**; these open in a content pane, not the dedicated list. Bulk pane actions
are explicitly labelled as native, not as actions on a logical list section.

Claude chats classify automatically; ordinary terminals start in Workspace.
This public contribution does not inspect Hermes metadata: assign opaque session
rows explicitly. List names/colours and file assignments survive reload. Manual
opaque assignments use live tab identities only and must be reselected after reload;
duplicate file URIs share their file assignment. Existing physical panes are not
merged or moved automatically.

Each visual header always shows **Lock incoming files** / **Unlock incoming files**.
Lock freezes current membership; new rows remain visible in an unlocked section,
or **New files (overflow)** when all sections are locked. Unlock permits automatic
classification and manual assignments again. Locked destinations are disabled in
the assignment menu; rows may still be moved out. Lock state and admitted file URIs
survive reload; opaque membership uses live tab identity only and is classified
again after reload. Visual locks never move, focus, pin, keep or resize native tabs.
The separate **Native pane controls** row submenu exposes stateful native-pane
Lock/Unlock. Its scope says **Bays controls only** by default, or **routing + close
protection** with native protection enabled (and when unlocking a retained owned
lease). Native routing redirects ordinary opens; explicit targets/drops may bypass it.

## Dedicated column and sizing

Resize Editors with the normal VS Code sash. Rendered resize notifications retain
an in-memory geometry snapshot, without polling or changing ordinary manual sizing.
When a known content pane disappears, one guarded correction preserves Editors'
last observed pixel width and gives freed space to surviving content panes.
It refuses changed containers, replaced groups and ambiguous grids. Old saved
width/bookmark and named-group data remains untouched; width records are not replayed.

Only creating a new dedicated panel requests an initial width of up to240px.
Opening an existing or serialized panel does not reset its width.
**Centre Editors** moves the original pane to the middle and balances the sides,
keeping its pre-focus width. It can normalize single/two-group and nested grids;
when a valid flat width is unavailable it uses up to240px. Surplus content panes
merge through native layout operations, never by closing/recreating sessions.

A second one-shot guard handles the observed220px focus expansion when native
activation collapses every neighbour to220px. It restores previous geometry only
with matching live identities, unchanged total size and stable layout reads;
newer observed manual widths are not replayed. These guards correct native
resizing after it occurs, not a host-level veto or a guarantee against a transient
frame. Native minimum sizes still apply. No host patch or continuous sizing loop
is used; nested grids and a single remaining native pane are not sizing promises.

The toolbar has four24px icon buttons with tooltips and keyboard-accessible names:
**Centre Editors**, **Reload Window**, **Create Native Editor Group…** (a list-only
visual divider), and **Create Editor Group…** (a physical VS Code pane).
Reload always asks for confirmation. Remember/Restore Width, Repair Column and
Manage Saved Groups commands and links have been removed. Save/Load Named Group
remain available; existing snapshots have not been deleted.

The dedicated column automatically relocates active incoming tabs to content.
Background targets do not steal focus; any foreign live tabs are separated on the
next deliberate Editors focus in an unambiguous horizontal row. Dirty buffers,
terminals and opaque tabs move live, never close/reopen. Native auto-lock routes
ordinary opens away; explicit native targets/drops can bypass it temporarily.


**Create Editor Group…** names a genuine empty far-right split. No placeholder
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

**Save Named Group…** (labelled **Save Native Pane Tabs…** in panel row menus) and
**Load Saved Group…** remain available.
Snapshots retain validated local file URIs and native order, not dirty contents,
terminals, chats or processes. Load appends a new far-right native split without
replacing occupied neighbors. Unavailable/unsupported items are reported; no
placeholder keeps an empty split alive. Limits:100 snapshots,500 source items.
The removed management UI does not delete existing snapshots.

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

The compact **Reload Window** icon button beside **Centre Editors** remains keyboard-accessible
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

Native fixtures use disposable normal profiles on macOS arm64. The prior
contribution baseline passed 14 suites on VS Code 1.151.0, including live label renames, occupied-neighbor
saved loads, real multi-selected tab moves, and sticky restoration after a real
reload followed by group movement and opt-out. Windows, Linux, VS Code 1.85 and
other older engine versions have not been accepted.
The native-sizing rewrite removes the previous restore-loop contract. Earlier
width-controller receipts do not validate this runtime. Current native fixtures
cover manual sash sizing, focus220/240/320/400px, closure within a pane and closure
of its last tab, compact controls, actual visual locks/reload and separate native
routing locks. Their exact runtime input and receipt must be recorded separately.
The original engine declaration is retained, not re-certified. Other host minimum
constraints and the initial native resize before correction remain limitations.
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
Unset `BAYS_ORIGINAL_MANIFEST` for current controller-aware fixtures, including
`BAYS_TEST_FILE=native-minimum-focus.cjs npm run test:native`,
`native-sizing-last-close.cjs`, `native-sizing.cjs`, `centre-anywhere.cjs`,
`visual-groups.cjs`, `visual-reload.cjs`, `visual-lock.cjs` and `native-pane-menu.cjs`.
The minimum-focus suite also runs sash, closure, toolbar and dirty/terminal
preservation assertions. Visual-group fixtures cover real row/header drags,
file/terminal creation and native-pane separation. Older fixtures calling removed
Remember/Restore/Repair commands describe the prior controller, not current gates.
Claude-like fixture webviews are not actual Claude extension interoperability.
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
