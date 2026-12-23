# Integration 123 — experiments
- C++ helpers compiled from source, Python 3.12 / NumPy 2.3.5 / SciPy 1.17.0, Linux.
- 7/7 adapter tests passed. Real app projection independent validity: 785 11 boards 7.535s; 346 10 boards 8.059s; 470 10 boards 7.439s; 240 22 boards 27.896s (timeout then native fallback).
- 10s configured search, 0.2s alignment, no extra refinement. No equal-budget comparison or whole-platform latency guarantee.
- Git push verified; no push workflow runs returned at verification time.

124: user-supplied preview edited order 334: 68 Regular, 8 boards, 34.616 s,
native MaxRects Bottom Left, no experiment_engine. All 68 carried corner
position; 8 retained nonzero corner dimensions. 9/9 boundary tests passed.
Reconstructed 68 expanded rows from the modified preview's original_w/h
and metadata; assumed rotation allowed from archived reference (preview does
not expose permission). With usable 121.4 x 243.4 cm, kerf .5 cm and configured
30 s, eligible True; real worker returned 8 boards in 19.765 s and native raw
validation []. Not a live Application projection or equal-budget comparison.

125: 14 adapter + 2 isolated setting tests. Whole-order exact threshold 1 vs
2 controls a real MILP improvement 2 -> 1 boards. Auto/CNC/Panel Saw and zero
Kerf synthetic live-worker native app projections all accepted/valid, 1 board.
Regular addon metadata and factory diameter defaults/lineage checked, widths
below actual tool diameter rejected by native construction. 334 reconstructed
from live modified preview: 7 boards in 19.579s, raw gate [] (rotation assumption).

126: 17 adapter tests passed, including all four corner positions and both
rotation states for clipped and L-shaped corners. Original 334 reconstructed
from live preview, CNC 122x244cm, trim=3mm, kerf=5mm, 68 pieces (8 clipped),
45s configured: 7 boards, 20.795s elapsed, accepted, final validation true.
30s configured: 8 boards, 20.001s elapsed, accepted, final validation true.
Both preserve all corner contours; source rotation assumed from archive.

127: 20 adapter tests + 2 worker policy tests passed. Real mixed regular/Special
calculation: 1 board, 4 placed, 2 Special, final validation true, 0.729s, one
undrawn Special rejected by approval domain gate. Native Application acceptance
suite covers TC01–20 and TC24 at component level, plus Special.
Database approval/export and default seeding suite not executed; no live
certification result.

128: 23 adapter tests, 13 actual worker/Application tests (14.459s),
2 worker-policy tests passed. Real mixed regular and Glass with uniform and
individual margins passed in CNC/Auto. Eight orientation/deduction/margin
subcases; invalid geometry, tampered opening and envelope overlap rejected.
127 TEST server user output: 32 tests passed, 18.261s.
