# Checkpoint 122 — opt-in MASAR evaluation (integration 123)

Base Develop: 5cf542eaebfaff4dd783fb15b2f330ee96205f2b.
This is the frozen cold Checkpoint 122 policy source and static import closure,
not the archived gold 111 layouts. No benchmark input, order IDs, or competitor
layouts are shipped. The isolated process avoids flat lab imports and solver
global state in the Frappe process. Do not import these modules from Frappe.

## Test environment only (Linux, Python 3.12)
From the repository root, using a separate venv:
```sh
D=almdina_erp/almdina_erp/infrastructure/cutting/checkpoint122
python3.12 -m venv /path/to/masar-nesting-venv
/path/to/masar-nesting-venv/bin/pip install -r "$D/requirements.txt"
python3 "$D/build_helpers.py"
PYTHONPATH=. python -m unittest almdina_erp.tests.test_checkpoint122_engine
```
Install Node.js and a C++17 compiler on the test host. Build helpers as part of
test deployment, not in the request lifecycle. Do not commit compiled binaries.
Set MASAR_NESTING_PYTHON to the absolute venv Python path and
MASAR_NESTING_ENGINE=checkpoint122 in the test backend/worker environment;
restart those processes. Trigger a **new** System calculation using Smart
Search and CNC Router. Existing persisted plans are not migrated. A successful
candidate shows method label MASAR Checkpoint 122 and smart_search
experiment_engine=checkpoint122. Set `MASAR_NESTING_ENGINE=native` and restart
to roll back to Native.
Do not set the flag on production. Windows native adapter is deliberately
ineligible until descendant timeout/cancellation is certified; lab remains
independent. No app dependencies are changed by this feature.

## Contracts and limits
- Only fresh regular rectangular full-board CNC Smart Search with no
  mirroring, special contours, double pieces, or active machining overlays.
- Native Application already subtracts mandatory trim. Preserve source IDs,
  orientation permission, kerf, usable board size and metadata. Lab stock is
  bounded by expanded part count; this port has no stock availability input.
- Worker independently verifies output, then native raw validation and
  manufacturing-export gate are applied. Native final alignment/positioning
  and validation remain authoritative. The normal native final validation
  rollback remains unchanged.
- New candidate is primary in eligible opted-in runs; it is NOT compared with
  a full native incumbent. Native strategy is retained for disabled, unsupported,
  failed or timed-out runs. Candidate subprocess gets at most 70% of remaining
  native search budget (cap 30 s); native fallback receives remaining seconds.
  Process-group timeout is not a whole HTTP or native projection SLA. The single
  experimental result does not build the native multi-candidate smart gallery.
- No changes to permissions, persistence, DXF, or UI. No certification of
  irregular nesting, live lifecycle, stock availability, or all 533 orders.

## Local evidence (Linux, pinned framework-free native snapshot)
Seven adapter tests passed. Clean C++ build; real policy invoked via isolated
process with native Application projection and independent verification:
| Order | Boards | Actual engine | Total seconds |
|---|---:|---|---:|
| 26-00785 | 11 | 122 | 7.535 |
| 26-00346 | 10 | 122 | 8.059 |
| 26-00470 | 10 | 122 | 7.439 |
| 26-00240 | 22 | Native fallback after timeout | 27.896 |

Search allowance 10 s, alignment 0.2 s, no additional native refinement.
Not a head-to-head equal-budget benchmark. 122 cold hard cohort: 127 vs gold
123 (12 cases); do not claim full superiority or production readiness.
Next: live isolated test-site replay, profile native fallback latency, validate
final export/permissions/lifecycle and 533 independent cases before merge.

### Integration 124: regular-row eligibility
The live preview of edited 334 retained default corner position on 60 Regular
pieces and stale corner position/dimensions on 8 converted Regular pieces.
Regular is the native geometry discriminator; retained corner metadata does not
create a corner contour. Removed the redundant exclusion for corner position.
Real corners, L-shaped, glass, explicit special geometry and active add-ons
remain excluded. Opted-in Smart Search reports experiment_engine_status:
accepted, skipped_ineligible, or fallback. No status is added when disabled.

### Integration 125 — manufacturing settings compatibility
Opted-in fresh Smart Search regular rectangles now support Auto, CNC Router and
Panel Saw. Panel Saw uses only guillotine packing and a separate recursive
separation proof with kerf; native final validation repeats that proof. Panel
Saw machining add-ons, true special shapes, mirroring, doubling, offcuts,
continuations, and sub-three-second budgets still follow the old native path.
Regular CNC/Auto machining metadata remains attached to each native piece;
the existing canonical Frappe workspace checks actual stored cutter diameters
before packing and resolves/checks cutter conflicts afterward. The worker does
not invent those diameters or perform a second deduction. Full live Frappe
and DXF certification are still required for all machining combinations.

The configured search allowance is no longer silently capped at 30 s. Keep
70% for the isolated worker, reserve the remainder for native fallback;
native projection/alignment remains outside this subprocess deadline. The
whole-order exact stage is gated by the configured piece limit (independent of
small-neighborhood exact operations); MILP backend has its own 34-piece
engineering constraint and may return timeout/no solution. Panel Saw does not
run unrestricted exact packing. Trace reports effective budget, requested
machine, exact limit and status. Kerf and trim are native geometry inputs;
edge deduction precedes packing, centering/edge protection and alignment
remain the existing native final policy rather than compulsory insets.

Local evidence: 14 adapter tests, 2 worker routing tests; four synthetic real
worker + native Application projections verified (Auto, CNC, Panel Saw, zero
Kerf); revised 334 reconstructed from live preview dimensions with archive
rotation assumption: Auto 45 s configured, 7 boards, 19.579 s, native RAW
validation empty. No live deployment, 533 regression run or final production
certification this revision.

### Integration 126 — corner manufacturing geometry contract
For CNC/Auto, valid Clipped Corner and L-Shaped Corner share the same
outer-envelope search contract as rectangles. Their actual native contour,
original dimensions, corner metadata, edge bands and rotation are retained.
A separate geometry boundary proves source contour validity, full-envelope
kerf separation at the raw worker boundary, and native contour identity/area
after projection; existing native manufacturing checks remain mandatory.
This does not reclaim notch space. Panel Saw still rejects nonrectangular
pieces; Glass, arbitrary Special, mirroring, doubling, offcuts, and
continuations remain outside this worker's supported domain.

Local reconstructed order 26-00334 from original preview (60 Regular + 8
Clipped Corner, 68 total, source dimensions and identities; rotation assumed
from archive), CNC, 122x244cm, trim 3mm, kerf 5mm, exact limit 5, alignment 3s:
45s configured -> 7 boards, 20.795s end-to-end; 30s configured -> 8 boards,
20.001s end-to-end. Both accepted by checkpoint122, final validation valid,
no corner contour errors. This shows 30s is still search-limited, not a
fallback on corners. Seventeen adapter tests (including 16 corner orientation
subcases, invalid contours, saw exclusion, kerf and projection tampering).
Live DXF, factory settings and 533-order benchmark not certified here.

### Integration 127 — Special geometry and executable acceptance
Special doors on CNC/Auto now reserve their full stock rectangle in the
worker. Native order-local exact polygons retain their cut outline and offset;
invalid/unrecognized JSON fails closed. Undrawn Special stock can be arranged
but must still fail the existing System approval gate. Neither the native
approval service nor any manufacturing rule was changed. Final validation
checks exact source geometry and full stock clearance. No arbitrary curve or
hole nesting, Panel Saw Special, mirroring, or Glass support implied.

Automatic acceptance (no database writes, real worker and Application):
from app root with actual dependencies installed:
  MASAR_NESTING_ENGINE=checkpoint122 python -m unittest -v almdina_erp.tests.test_checkpoint122_acceptance almdina_erp.tests.test_checkpoint122_engine

The native Application checks exercise TC01–20 and TC24 at component level
(including input lineage and final policy routing, not all live UI contracts).
TC24 proves concurrent worker identities, not simultaneous database writes.
TC21 Glass remains unsupported. TC22–23 (actual save/approve/sealed paths,
secure exporter/normalizer) and TC25 factory seeding have a separate Frappe
suite; it was syntax-checked, not run locally. It requires a dedicated installed
site named masar-qa or masar-qa.* and explicit site opt-in:
  MASAR_ACCEPTANCE_SITE=masar-qa MASAR_NESTING_ENGINE=checkpoint122 bench --site masar-qa run-tests --app almdina_erp --module almdina_erp.tests.test_checkpoint122_frappe_acceptance
Do not enable tests on the active factory or shared TEST database. TC21 is
intentionally a real failing acceptance gate until Glass is supported.
Do not interpret skipped tests, policy routing checks or syntax checks as
production certification. AutoCAD actual import still needs separate Windows
automation; DXF parser validation is not that same check.

### Integration 128 — Glass through-opening contract
CNC/Auto valid Glass rows now use the checkpoint outer-envelope search.
Native record_glass_opening preserves the exact through-cut ring (including
uniform/individual finished margins, band deduction and quarter-turn).
Eligibility requires the native opening to be strictly inside its stock
rectangle and valid; final validation reproves original margin identity,
local and board-coordinate rings and complete stock clearance. No guest
nesting into an opening in this backend; invalid/missing margins and Panel
Saw Glass remain outside its supported domain. Native approval, manufacturing
export and legacy fallback are unchanged.
Local evidence: 23 adapter tests, 13 actual worker/Application tests, 2
worker policy tests all pass. TC21 now executes real CNC and Auto mixed Glass
requests; independent tests cover eight rotation/deduction/margin subcases,
invalid margins, tampering, and envelope overlap. Frappe TC22/23 now includes
Glass approval/sealed CUT_PATH/normalized DXF; syntax checked only, still
requires isolated QA execution.
127 server report: 32/32 test methods passed in 18.261s, the two worker-policy
tests were not part of that server invocation. Injected RuntimeError was
the intentional fallback regression test, not a live worker failure.
