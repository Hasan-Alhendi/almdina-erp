# MASAR Rectangle research lab

## Scope and pinned source

The lab runs the existing Application and Domain code in a fresh Python process per case. No Frappe site is required. The initial Feature engine SHA is `ffe1ef7501f8b4c9094bd69e3d5d049785b89615`. The comparison Develop SHA is `56005d96d4ac83ebfa2ed638d9e0f8cc4cb5981a`. Both came from the configured remote. Develop is an ancestor of the pinned Feature commit. All lab additions are under `scripts/rectangle_lab/` and this document.

The preview and recalculation paths route through `infrastructure/frappe/cutting_plan_workspace.calculate_system_plan`. That function gets production settings and the material/piece contract, calls `application/cutting/optimize_order_plan.optimize_order_plan` through `DomainCuttingEngineAdapter`, then runs the Frappe-side add-on and save projections. The lab enters at the Application command with the contractual input rows and uses the same adapter. Native packing, candidate completion and retention, snapshot compaction/alignment, ALNS, Pattern, final positioning, final validation and selection remain the engine's responsibility. The actual call sequence varies by order and is available in Search Report.

The benchmark inherits the defaults shipped with the pinned code and does not read factory overrides. It sets Smart Search and CNC Router, 10 seconds native, 1 second shared post-search alignment, 10 additional seconds each for ALNS and Pattern, and 40 for the exact piece limit. The configured corner budget is 10 seconds, with zero applicable time on regular rectangles. The usable area is inset by 3 mm and uses 5 mm kerf. Remnant thresholds are 30 cm on each side and 0.09 m². Centering limit and both protection settings are zero. Every final alternative has to record a zero displacement for every board. All pieces are regular, rotation is allowed, and mirroring, extra operations, edge deductions, historical geometry and warm seeds are disabled. The lab independently enforces the finite stocks from Cases for both engines. Wall time includes the full Application call and is recorded separately from total subprocess time, which also includes loading, validation and serialization.

Results from two repeat runs with the same search settings can disagree because the native search uses wall-clock stopping. Compare quality as paired observations and report the host, worker concurrency, budgets and source provenance. Runtimes collected with other simultaneous work measure that environment.

## Reproduce

Run from the feature checkout using a Python 3.12 environment with the pinned project dependencies. The reference audit also uses NumPy. Keep both archives and all generated files in private local storage outside this checkout.

```powershell
$python = 'C:/path/to/venv/Scripts/python.exe'
$reference = 'C:/private/MASAR_Rectangle_V1_Verified_Reference.zip'
$research = 'C:/private/MASAR_Rectangle_Research_Stage1.zip'
$output = 'C:/private/rectangle-lab'
$source = 'ffe1ef7501f8b4c9094bd69e3d5d049785b89615'

& $python -E -B -m scripts.rectangle_lab.run audit --reference $reference --research $research --output $output
& $python -E -B -m pytest -q -p no:cacheprovider scripts/rectangle_lab/test_rectangle_lab.py

# Repeat --order to select a diverse pilot. Omit it for all 533 orders.
& $python -E -B -m scripts.rectangle_lab.run run --reference $reference --output $output --trial pilot --trace both --native 0.4 --order ORDER_ID

# The runner prints the immutable run directory.
& $python -E -B -m scripts.rectangle_lab.run run --reference $reference --output $output --trial baseline --jobs 3 --engine-sha $source --trace off
& $python -E -B -m scripts.rectangle_lab.run run --reference $reference --output $output --trial baseline --jobs 3 --engine-sha $source --trace on
$run = 'C:/private/rectangle-lab/runs/RUN_ID'
& $python -E -B -m scripts.rectangle_lab.report --reference $reference --audit "$output/reference-audit.json" --off $run --output "$output/baseline-report"
```

The two baseline commands share a manifest but write their checkpoints to different directories. A repeated command verifies checkpoints before reusing them. Successful, invalid, error and timeout outcomes are all immutable for the same identity. Use a new `--trial` to investigate or retry failures while keeping the original records. A corrupt checkpoint stops the run and preserves the file for inspection. Use a different report output directory to publish a new snapshot of a still-running baseline.

To reproduce the branch comparison, snapshot the checked Git tree for the pinned Develop engine into a private directory, for example with `git archive`, and pass both `--engine-root` and `--engine-sha`. Use the same interpreter, budgets, concurrency, repetitions and cases on both sources. Lab changes do not replace either engine. The run manifest includes a hash of the actual files as well as the supplied Git SHA. The initial pinned commits already contained all runtime code used here.

Research arms run in separate processes and output directories. Use `--order` for preassigned Development groups and `--repetitions` for repetition. `reference_alns` and `reference_pattern` exercise existing continuations with independently validated Cutting poses converted back to MASAR's usable coordinate frame. They retain the source provenance in the seed metadata. `cp_sat` tries the existing solver in a bounded probe on the engine's whole-millimetre grid. The probe targets one fewer board than Cutting and does not convert an empty solver result into an infeasibility claim.

```powershell
& $python -E -B -m scripts.rectangle_lab.experiments --reference $reference --audit "$output/reference-audit.json" --output "$output/experiments" --order DEVELOPMENT_ORDER --repetitions 2 --budget 3 --arm native --arm native_alns --arm native_pattern --arm combined --arm reference_alns --arm reference_pattern --arm cp_sat
```

The first four arms allocate the same nominal 3 seconds across native, ALNS and Pattern, with the same 0.1-second alignment allowance. Actual total time can exceed those allowances due to the engine's other work. Reference arms are diagnostic and excluded from independent results.

## Geometry and evidence

- The normalized frame uses integer 0.001 cm units, length along x, width along y, and the full board top-left as the origin. Cutting XML coordinates already use that frame. MASAR's width/length axes are transposed and per-sheet mandatory trim is added once. Identical Cutting sheet quantities are expanded and matched to source labels and generated copy ordinals. MASAR placement IDs are mapped back to source row, label and copy.
- The independent validator checks exact inventory, orientations, finite grid coordinates, per-axis kerf, trim, non-overlap and stock. Only binary floating-point representation noise is accepted at the engine boundary. Largest free rectangles exclude the parts. Reusable candidates additionally require a full-kerf buffer about each part and must qualify against the remnant thresholds. Geometric candidates may require a separate release operation. The cutter-center measure is a union of collinear segments of ideal square-corner exterior offsets. It is a comparative geometric measure without sequencing, machine motion or fabrication certification.
- The lower bound inflates each piece and adds one kerf to each usable bin dimension. Each feasible original packing implies a feasible inflated packing. Each 1D conservative scale gives intervals with sum at most one on any feasible line. Applying two such scales orthogonally gives a conservative rectangle scale. Taking the smaller product of allowed orientations preserves necessity when the orientation is unknown. Bounds use exact integer sums and ceilings. A verified plan at the bound proves its board count optimal.
- The audit checks the reference member manifest, input/output hash linkage, Cutting XML inventory and physical sheet dimensions, exact equality with the separately normalized Geometry, independent geometry validation, recomputed bounds and the Stage 1 witnesses. It reproduced 533 orders, 20,454 pieces, 2,069 boards, 81.1417% weighted gross utilization, a bound sum of 2,000, 467 proven Cutting optima and 66 unresolved Cutting orders. Both external improvements attained their recomputed bounds.
- Development/Validation/Holdout use the first eight hex digits of a hash of sorted board dimensions and the rotation-normalized demand multiset modulo 100, split at 60 and 80. The realized counts are 313/107/113 across 529 demand groups. These are exploratory historical datasets. Final external validation needs future unseen orders.
- The research view consumes immutable JSON. It reports per-order plans, independently validated visible alternatives, maximum-weight sheet matching by identities and orientation, proposed evidence, and separate Trace reports. A run with missing plans keeps those rows visible. Search spans report inclusive wall time and nested spans must not be summed as total engine time. SearchReport's defaults cap events at 30,000 and geometry at 16 MiB. Trace milestones use the first captured independently valid pose. Unobserved solver states and evidence omitted by an exhausted quota remain unknown. A traced geometry can differ from OFF even when board counts agree. Stage and decision facts describe that individual recorded run.

## Root-cause and experiment acceptance

The evidence matrix and pilot findings are delivered with the private reports. Use the following sequence to test the hypotheses before changing production policies.

1. Repeat the matched branch and Trace ON/OFF runs. Confirm geometry, rank, counts and the distribution of search wall time. Use one worker and a controlled host to quantify observer cost.
2. On Development cases with validated cheaper layouts, test whether the same run generated, promoted, retained or rejected an equivalent candidate. Preserve the observed candidate and comparator sequence as evidence. Verify each candidate with the independent validator.
3. Isolate shortlist and completion caps, portfolio diversity, ALNS starting seeds, ALNS/Pattern order, board elimination targets and budget allocation. Change one decision at a time under equivalent nominal budgets and a separate matched total wall-time gate. The source branch's current shortlist, completion and gallery policies are hypotheses until the controlled outcomes show an effect.
4. Evaluate fewer boards alongside utilization, reusable candidate capacity and cutter-center geometry. Compare per-order regressions. Use Validation and held-out groups only after freezing a strategy. Reserve external acceptance for unseen future orders.

## Lexicographic research ranking

The research winner is separate from the engine's industrial rank. Each criterion reports its independent winner. The overall decision is the first non-tied criterion in the order below. An unmeasured earlier criterion yields an unresolved result, even if subsequent values are available. No weighted sum or cross-criterion compensation is used.

1. Independently validate the board and each demanded instance on the integer grid. For the rectangle contour model, expanding an edge by radius `r = kerf/2` and sweeping a circular cutter of radius `r` respects every neighboring piece because they have at least `2r` clearance on one axis. Each candidate is inset by at least the mandatory trim, which exceeds `r`. This proves geometrical contour clearance against the supplied stock and demand. Actual machine acceptance still needs workholding and execution metadata.
2. Minimize the integer count of physical boards after expanding Cutting sheet quantities.
3. Maximize the sum of certified harvestable rectangle areas, at most one rectangle per physical board. An eligible rectangle meets both 30 cm sides and 0.09 m² area and has a rectangular release contour with one full kerf clearance from every piece along at least one axis. The maximal candidate search works on trim and kerf-expanded obstacle edges. Disjoint certification across physical boards permits adding the areas. Alternative extraction strategies and multiple releases from a single board are outside this metric.
4. Sort certified rectangles descending by `(short side, area, long side)` and compare the resulting tuples lexicographically. Only tied area totals proceed to this criterion. Geometry ties within the free-area search use a deterministic coordinate choice. The complete board-by-board release certificates and dimension tuples are in each order JSON.
5. For each piece, offset its rectangular perimeter outwards by `r`, with square centerline corners. Merge collinear overlapping or touching intervals by physical sheet. Sum exact lengths in units of 0.001 cm. A shared segment counts once. This metric is the exact length of the constructed comparative tool-center network. It is not raw Cutting cut length or machine execution time.
6. Minimize the number of connected components after joining horizontal and vertical merged segments at their intersections. Then minimize the number of merged segments and maximize the longest straight run. Different physical boards remain distinct components. This continuity measure does not account for feeds, retractions, tool changes or ordering.
7. Minimize total computation time only with matched host, measurement scope, concurrency and instrumentation. A like-for-like comparison can use rounded integer microseconds for ties. The archived Cutting ready time and MASAR Application/process times are surfaced separately. Their measurement scopes are not equivalent, so time does not decide the archived comparison.

The CSV includes both the board-count outcome and the lexicographic winner and deciding criterion. Calculations use exact integer coordinates, areas and lengths. Decimal rendering and rounding of percentages are display-only. Per-criterion equality is exact. A plan with a failed independent geometry or inventory check cannot outrank valid geometry. Unfinished runs retain their status without a fabricated winner.

Report costs with `--board-price 25.50 --currency USD` or with `--price-table C:/private/board-prices.json`. The latter accepts `{"currency":"USD","default":"25.50","by_dimensions_cm":{"244x122":"28.75"}}`. Enter actual prices before interpreting any monetary savings. Savings are `(Cutting board count − MASAR board count) × unit price`, using Decimal and including per-order cost increases. Orders without a known price or valid MASAR plan stay out of the cost subtotal and remain visible in the report.

The diagnostic per-order evidence includes independently checked candidate output counts, final-pose matches, explicit candidate ancestry, retention decisions and before/after gallery changes. A shared pose or ancestor is an observed association. Stage order ablations and same-budget controls estimate the effect of a change, and a single observation is insufficient to identify a root cause. The dashboard also shows piece-count and size-family bands, P90/median search time and peak RSS, candidate yields, and stability using available repeat checkpoints. Use `--experiments` repeatedly on the report command to include isolated arm summaries.

Further repeatable arms include `pattern_then_alns`, `multi_seed`, `abc_schedule`, `abc_retention` and `adaptive`. The reordered arm runs the same refiners in a different order with the same nominal allocation and no reverse-time transfer of formation seeds. The multi-seed arm apportions the ALNS budget to up to three distinct native finals. An order with one distinct finalist does not exercise seed diversity. The ABC arms reuse the existing research switches without modifying production shortlist or gallery constants.

### Evidence for the conservative scales

Under the stated kerf contract, a pair of finished pieces is separated by at least the kerf in at least one axis. Expanding each rectangle on its positive length and width side by one kerf preserves non-overlap and fits inside the usable bin with one kerf appended on each positive axis.

For any feasible bin, order its piece projections by precedence on each axis separately. Every chain in either axis is a sequence of non-overlapping intervals of total normalized size at most one. Replacing the intervals' sizes by a dual-feasible function therefore leaves every chain's transformed length at most one. Place each transformed interval at the maximum chain length of its predecessors. The placement preserves each pair's original separation in at least one axis, and fits the transformed parts in the unit square. Their transformed areas sum to at most one.

The identity is dual feasible. For the floor scale, the sum of the floor numerators is at most the floor of their sum, hence at most the denominator. The strict threshold scale counts at most `k` intervals exceeding `1/(k+1)`. The epsilon scale maps a part strictly above `1-epsilon` to one. In that case all other parts fit inside a remaining total strictly below epsilon and map to zero. If no such large part exists, the epsilon scale can only reduce the sum. This justifies applying each scale to both orientations, taking the smaller feasible transformed part area, and rounding the resulting demand bound up using integers.

### Additional targeted controls

`repack_control` observes calls and generated layouts from the current whole-board and distributed repack operator. `without_repack` omits this one operation in the worker while keeping the same nominal allocation. No observation here changes the production elimination order or target cap.

`cp_sat_match` tests feasibility at the verified Cutting count. `cp_sat_hint` supplies the validated Cutting placement to the model as a diagnostic hint. `cp_sat_witness` uses a verified independent witness when one exists. Hints use the existing CP-SAT variable names and are projected to its millimetre grid only for eligible cases. The benchmark lab independently validates every solution returned by the solver. Cold solves report the raw solver status when exposed. Neither reference-based arm counts toward independent superiority.

A Cutting rotation flag on a square is normalized to MASAR's canonical unrotated square for warm starts, preserving the placed geometry and inventory. The initial rejected adapter probes and the corrected diagnostic results remain independently reproducible from their original checkpoints. The reference audit retains the original XML rotation flags.

The native portfolio capacity arms `portfolio_three` and `portfolio_eight` call the existing diversity and retention routine with an isolated limit. The Application's published gallery cap remains in force. Any difference must be interpreted together with how often the experiment actually reached its configured limit.

Use `--off-only` on the report command to publish the complete official quality baseline while the separate diagnostic run is still in progress. A retry of a host timeout or rejected plan uses a different trial and preserves its original checkpoint.

The `auto_validity_control` and `auto_valid_incumbent` arms reuse the existing Auto Fast observation callback. Both apply the same validation to the same selection boundary. The control keeps the production winner. The experimental arm picks the highest-ranked validated Auto proposal when the original winner fails. These arms use the specified native allowance and the standard configured additional stage caps.

The capped process experiment uses `--timeout 8` with `--budget 3` and identical arms on a fixed cohort. The eight-second wall limit includes startup, Application, validation and serialization. Each result records the actual process wall time. Timed-out cases remain in the comparison. The nominal allocation and process cap are separate experimental factors.

For an isolated replay, add `--arm raw_candidate_replay --raw-trace-run PRIVATE_RUN_DIRECTORY` and one or more Development orders. The replay verifies the stored checkpoint and input identity. It takes the independently valid recorded candidate with the fewest boards among candidates skipped by shortlist, completion or deadline decisions, breaking ties by event sequence. The existing warm seed adapter is used with the recorded MASAR provenance. A cold arm in the same command provides a matched control. Neither path overwrites the independent baseline.

Of the official lexicographic decisions, certified reusable area decided 446 orders and the constructed network length decided 29. Fourteen were equal in all available quality criteria, so the unmatched computation time comparison remained open. The population ratios include two geometry failures and the 42 orders decided on board count.

For recorded-candidate replay, use `raw_replay_control` as the matching traced cold arm. It uses the same search settings and observer without injecting a placement; this isolates the replay input from Trace overhead.
