# DCO Local Recovery Infrastructure

> **Status:** Canonical implementation reference
>
> **Story:** ALMADINA-128
>
> **Depends on:** [16 — DCO Recovery State Ownership](16_DCO_RECOVERY_STATE_OWNERSHIP.md)

## 1. Scope

ALMADINA-128 adds browser-local checkpoint infrastructure for Door Cutting Order.
Its ALMADINA-129 consumer now adds bounded NEW discovery/hydration and first-insert
reconciliation as specified by
[18 — NEW DCO Recovery](18_DCO_NEW_RECOVERY.md). ALMADINA-131 adds
[local EDIT recovery](#8-edit-dco-recovery). Remote recovery and
cross-device synchronization remain future work. A local
checkpoint is temporary recovery state; it is not an official DCO Save and is not
a new business source of truth.

The implementation is a bounded overlay under
`public/js/door_cutting_order/recovery/`:

| Layer | Responsibility |
|---|---|
| Application projection | Explicit v1 allowlists for DCO, Plan, Cost, and Special Shape recovery inputs. Rejects transient assets/runtime objects. |
| Application checkpoint session | Owns recovery-only status, monotonic revision, the immutable origin token, and the latest acknowledged expected token. |
| Infrastructure IndexedDB gateway | Owns database open/upgrade, transactions, SHA-256, error normalization, and best-effort persistence permission. |
| Infrastructure repositories | Own versioned draft/asset records and fail-safe CRUD/discovery. |
| Presentation integration | Reads the existing Document Context, Edit Session, and WorkspaceStore owners; batches writes through Document Context frames and lifecycle events. |

The subsystem does not own the live Frappe document, edit-active state, Plan/Cost
drafts, workspace freshness, official persistence, permissions, or server
concurrency. Those remain with `AlmdinaDocumentContext`,
`AlmdinaOrderRevisionUX`, `WorkspaceStore`, and `WorkspaceSyncCoordinator`.

## 2. IndexedDB schema

Database: `almdina_erp_dco_recovery`, version `2`.

Version 2 is a structural upgrade. It creates any missing recovery stores and
indexes in the version-change transaction and leaves existing records and Blob
bytes untouched. Record schema versions remain independent: record v1 stays
readable as `official_save_state=ACTIVE`, including historical PLAN, COST, and
SPECIAL_SHAPE scopes. Reads never rewrite or delete legacy records; only a later
successful checkpoint/state transition writes the current record schema.

### `dco_recovery_drafts`

- key path: `storage_key`
- storage identity:
  `(site, authenticated user, Door Cutting Order, draft_id)`
- indexes: `namespace_key`, `target_key`, `captured_at`
- record contract:
  - `schema_version = 2` (`v1` remains readable as `official_save_state=ACTIVE`)
  - stable `draft_id`
  - `mode = NEW | EDIT`
  - single `dirty_scope`
  - `target_name`
  - distinct `session_origin_modified` and `expected_server_modified`
  - `tab_session_id`
  - monotonic `recovery_revision`
  - `created_at` and `captured_at`
  - `official_save_state = ACTIVE | PENDING_RECONCILIATION`
  - nullable `official_save_attempted_at`; once used, it is retained as the last
    reconciled attempt fence while `ACTIVE`
  - lowercase SHA-256 `payload_hash`
  - explicit `RecoveryProjection v1`
  - lightweight `asset_refs`

An unreconciled NEW record requires all server identity/version fields to be null.
An EDIT record requires the DCO name and both modified tokens. A write with an
older revision is rejected. Every write command also carries the session's last
persisted revision as `expected_recovery_revision`; the repository checks that base
inside the write transaction but does not store it as a record field. A missing
record therefore accepts only base `0`, and an existing record accepts only its
exact current revision. Repeating the same revision and payload hash remains
idempotent even after the first attempt committed; the same revision with different
content is a conflict. This prevents both a late completion and a stale tab that
batched several local mutations from replacing a newer checkpoint.
Once a NEW record is `PENDING_RECONCILIATION`, an exact same-revision retry remains
idempotent. Newer local input may advance the checkpoint revision while preserving
`official_save_state`, `official_save_attempted_at`, and
`official_save_attempt_revision`. That attempt revision remains the immutable
cleanup fence for the insert that was already sent.

### `dco_recovery_assets`

- key path: `storage_key`
- indexes: `draft_key`, `namespace_key`
- record contract:
  `asset_id`, schema version, Blob, MIME type, length, SHA-256 content hash,
  file name, and creation timestamp

An asset can be written only for an existing draft. Asset identity is idempotent
for identical bytes and conflicts for different bytes. Deleting a draft deletes
every asset with its `draft_key` in the same IndexedDB transaction. Explicit asset
delete is also available.

The main recovery payload references `asset_id`; Blob bytes are never embedded in
every checkpoint. This repository is the durable browser-local seam for a later
non-server-backed scanner/drawing flow. ALMADINA-128 does not change the current
Special Shape behavior: its scanner `File` is uploaded immediately and the durable
current byte owner remains the private Frappe `File`.

## 3. Projection and capture

`RecoveryProjection v1` implements the exact R1 allowlists from the ownership
contract. It never serializes all of `frm.doc` or arbitrary controllers. It
excludes server-derived totals/status, canonical plan data, invoice HTML, preview
objects, DOM/dialog state, timers, permissions, request state, `File`/Blob values,
and `blob:`/Data URLs.

The current integration checkpoints:

- DCO requirement mutations for NEW forms and active EDIT sessions;
- a dirty Plan `WorkspaceStore` draft when its existing store subscription reports
  `editing && dirty`;
- a dirty Cost `WorkspaceStore` draft under the same rule.

Plan capture reads the Plan store and persists only its editable draft fields
plus a normalized baseline-settings hash. Cost capture reads the Cost store and
the separate pending-price and offcut owners. A special-door price is
checkpointed when that owner records it, even if board rate and cutting cost are
unchanged. Older COST records that contain only the two settings fields stay
readable. Cost discovery, conflict review, and restore are a COST-scoped use of
the same repository and checkpoint session; they do not merge a DCO or PLAN
draft. Official cost cleanup deletes a revision only after every input in that
revision has a proven save result. Cost Cancel flushes live inputs before leaving
edit mode and releases the in-memory checkpoint session while keeping the local
record. If the flush fails, discarding the live inputs requires confirmation.
Re-entry discovers the record again. Confirmed local deletion uses the displayed
CAS fences and releases only the matching checkpoint session. If a matching
session is still active, deletion waits for its current write to settle and
pauses new writes during the comparison. The next captured edit uses a new
draft ID after deletion.

New COST checkpoints capture special-door prices only. Older clipped-corner price
entries remain readable and are retained as unsupported data. They are neither
applied during restore nor removed by proof of an ordinary Cost Save. Recovery
shows a generic retention notice and the existing explicit deletion still
applies to the whole draft.

The standalone Special Shape workspace does
not read the DCO local store. Its projection and asset repository remain seams.

Unsaved piece identities use recovery-local UUIDs held outside the DocType. Existing
EDIT child rows retain their permanent child names. NEW `draft_id` and
`tab_session_id` are secure UUIDs and never become canonical DCO fields.

## 4. Checkpoint lifecycle

The recovery-only status contract is:

`READY_CLEAN -> DIRTY -> LOCAL_SAVING -> LOCAL_SAVED`

NEW and EDIT both use `RESTORING`, during which mutation checkpoint effects
are suppressed. The first-insert states `OFFICIAL_SAVING`,
`PENDING_RECONCILIATION` and `COMPLETED` belong to NEW.

Failure transitions to `ERROR` without throwing into Frappe editing or Save.
Only an explicit NEW continuation or EDIT restore may enter `RESTORING`.
Document navigation disposes the session through `AlmdinaDocumentContext` cleanup.

Every accepted mutation increments the recovery revision. Multiple mutations in
one browser frame coalesce into one write of the latest revision. Writes are
serialized; a mutation arriving during a write produces the next revision after
the current write settles. Each write is fenced against the last revision that this
session actually persisted, not merely against its higher in-memory revision. A
background `stale_revision`, `revision_conflict`, or pending-attempt conflict
quarantines that form from later checkpoint and official-Save effects until the
draft is explicitly reopened and reconciled/hydrated. There is no timer cadence and
no elapsed-time readiness assumption.

When the page becomes hidden or receives `pagehide`, the current dirty session asks
the local repository to flush on a best-effort basis. No network request and no
official Save is attempted during unload. `navigator.storage.persist()` is requested
once as a best-effort hardening measure when available; its denial/failure does not
affect correctness or DCO availability.

## 5. Version tokens and current saves

For EDIT, the session captures the current server `modified` into both tokens:

- `session_origin_modified` is immutable for the lifetime of the session;
- `expected_server_modified` advances after the internal pre-plan Save when the
  response positively acknowledges the captured inputs and returns the new
  version for the same document.

This includes the existing internal pre-plan checkpoint. That checkpoint remains a
real, explicit canonical Save initiated by the current Plan/Edit Session path; local
recovery observes the response bound to that request. A standalone `after_save`
hook or a resolved Promise cannot advance either token.

For a first insert, ALMADINA-129 flushes the latest checkpoint and marks the local
record pending before the existing explicit Frappe Save proceeds. A hidden unique
technical creation token on the DCO is the atomic binding; acknowledged or
server-reconciled success completes and then removes the local record only through a
compare-and-delete on the attempted recovery revision and exact attempt timestamp.
Newer local checkpoints may advance under a pending attempt while preserving that
fence, and any cleanup mismatch retains the local record/assets. An unknown
transport outcome — including a Frappe Save Promise that settles without
acknowledged insert proof — retains them for reconciliation. If persisting a new
pending marker fails and the
existing fail-safe native Save proceeds, its operation keeps the ACTIVE record's
persisted `saved_revision`/timestamp fence for acknowledged-success cleanup; an
unpersisted higher in-memory revision is never used as the delete fence, and a
successfully created marker replaces both values with its newly returned fence.
The retained cleanup timestamp does not grant pending-attempt ownership to the
current operation; only a durably returned pending marker may drive failure-state
reconciliation for that operation.

## 6. Failure and compatibility behavior

Repositories return explicit `{ok, value|error}` results. Known failure codes cover
unavailable APIs, open/blocked/schema/transaction failures, quota exhaustion,
invalid identities/revisions, oversized payloads/assets, corrupt records/assets,
hash mismatches, and missing owning drafts.

Record reads accept schema versions 1 and 2:

- a greater version returns `unknown_schema`;
- v1 is read deterministically as active and is upgraded on the next write/state transition;
- versions older than v1 return `incompatible_schema`;
- invalid shape/hash returns an explicit corruption/integrity error;
- discovery returns valid records and reports rejected record identities/codes
  without reinterpreting them.

No failure is allowed to block form editing, current Save/Cancel, Plan/Cost behavior,
or scanner/crop behavior. Record v1 is compatibility-read and lazily rewritten as
v2 only by a later checkpoint or official-save state transition.

The repository payload limit is configurable as `maxPayloadBytes`. Chromium
measurement of the canonical projection was 479,745 bytes for 200 rows with
512-character piece notes and 1,449,645 bytes for 500 rows with 2,048-character
piece notes; both scenarios also included a 20,000-character order note, a
280,000-character drawing JSON value, and a 45,000-character geometry JSON value.
The default is 1,835,008 bytes (1.75 MiB), which leaves 26.6% over the measured
500-row fixture. The Chromium suite records P95 write latency across seven writes
in each fixture and requires it to remain below two seconds. This is capacity for
that measured fixture, not a guarantee for
every possible future 500-row payload. Payloads above the configured cap fail
visibly and remain in the live form; the browser's own origin quota remains an
independent limit.

Checkpoint UI status distinguishes an acknowledged local write from an in-flight
local write and the official server Save. A repository ERROR is announced in the
form with Arabic text; it is never reported only through the developer console.

### Browser-local asset support boundary

The current DCO scanner/crop and special-shape drawing flows upload through the
existing private Frappe File path. They do not create a browser-local asset draft.
Accordingly, the active DCO projection declares no local asset references and
continues to reject Blob, File, `blob:`, and `data:` values. The independent
`LocalAssetRepository` supports durable, hash-verified Blob storage for an
explicit future local-only flow; current upload/scan/drawing behavior is not
claimed to use that seam. Any future producer must persist the asset before
checkpointing its stable `asset_id` reference.

## 7. Deferred behavior

The following remain explicitly deferred to later stories:

- applying or merging conflicting local edits;
- activation of local assets in Special Shape recovery;
- invoice, canonical Cutting Plan, lost calculation, and remote recovery behavior;
- BroadcastChannel/soft-lease multi-tab hints.

Server authorization and optimistic concurrency remain authoritative in every tab.

## 8. EDIT DCO recovery

After a saved order renders, the local repository discovers DCO drafts by site,
authenticated user, DocType, order identity and EDIT mode. Supported legacy
envelopes are still readable. The native lifecycle context checks current
document scope and the Draft-before-dispatch rule. A selected Production Path
does not establish dispatch. Recovery never opens production inputs, even if an
actor holds `edit_order`.

The user chooses which draft to restore. Opening a draft rechecks its local
revision and hash, the current server version and authority, and the current
document and edit-session generations. Restore enters the existing Order edit
session, preserves existing child identities, and rebuilds row order including
additions and removals. It writes only current authorized DCO inputs. Metadata
visibility in a native table does not by itself determine whether an allowlisted,
custom-owned measurement input is writable. A denied changed field aborts the
restore and retains the entire checkpoint. Save and capture are held during
hydration, and existing measurement and freshness owners rebuild the form.

Special Shape Documentation remains owned by its separate workspace. EDIT
hydration uses the current official drawing reference for existing rows and
does not replay the cached drawing. A changed workspace drawing advances the
parent order version under its lock so an already opened native form cannot
overwrite it. Recovery excludes Plan, Cost, invoice, NC, approval and workflow
state. Browser-local assets still have no active DCO producer.

A different server `modified` value does not open difference review and does not
reject a valid local edit draft. Restore aligns the open form to the current
official order, then applies the draft's allowlisted inputs with draft priority.
It does not merge those inputs with another user's edits and it does not save
officially. While the user remains on the order, discovery offers only restore
and delete; Escape, the dialog close control, and an outside click do not bypass
that decision, and an invalid or unauthorized draft is still not applied.
Leaving the order closes the dialog without deleting any draft.
Returning to the same order, including when Frappe reuses the Form object, is
a new document visit: the previous edit session is not resumed, the official
document is shown for reading, and discovery opens again. Subsequent edits use
a new draft identity.
Delete uses confirmation and the displayed revision and attempt fences. Cancel
uses the existing edit owner and retains the last local checkpoint.

Explicit Save uses Frappe's native permission and timestamp checks against the
official `modified` adopted at restore. A matching document in the native Save
response and matching saved inputs are required before compare-and-delete of the
acknowledged local revision. Newer or unconfirmed records remain available. The
existing internal pre-plan Save keeps the edit session, acknowledges the version
from its own native response, and advances the expected token when the
acknowledged inputs match the sent checkpoint. The original
`session_origin_modified` remains immutable. A missing response preserves the
draft and the expected token from the restored session. Reopening offers restore
or delete again; it does not review content differences.

The pinned Frappe v16 Integration suite `al131_edit` exercises actual Desk
recovery including offline local capture, ignore, explicit restore, native
Save and timestamp rejection after an external write.

## 9. ALMADINA-128 target-version certification

The `Frappe v16 Integration` workflow has a manual `al128_desk` suite that reuses
its isolated MariaDB/Redis services, Bench, and site setup. Dispatch it with the
exact Frappe `v16.17.5` and ERPNext `v16.17.0` tags; it verifies both expected
source SHAs before installing the isolated site. The fixture preflight rejects
any other runtime and completes an incomplete test site only through Frappe's official
Setup Wizard. The Desk scenario uses real Chromium sessions and capability-backed
test users. It edits an existing DCO through Fast Entry and edge controls, checks
the acknowledged IndexedDB projection after reload, compares server data before
and after, and records any `savedocs` request so a local checkpoint cannot be
mistaken for Official Save.

The measurement benchmark uses 200- and 500-piece DCOs and compares the three
ALMADINA-128 recovery scripts from the selected PR base with the PR versions in
isolated browser contexts. For each size/version it records 90 keyboard-driven
measurement samples, P50/P95 input-to-next-paint-frame time, and P50/P95
checkpoint acknowledgement time inside Chromium. No latency acceptance threshold
is defined here, so the results are comparative evidence and do not independently
certify an absolute performance target. The separate Chromium storage test applies a per-origin quota
through CDP in a temporary persistent profile, records native IndexedDB quota
failure, checks preservation of the acknowledged revision and Arabic error
status, then removes the override and profile. Injected storage failures remain
useful repository regressions but are not evidence for this browser-native quota
certification.
