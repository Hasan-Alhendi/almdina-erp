# Integration 123 — current state
Checkpoint 122 enabled only by explicit environment flag on feature/masar-nesting-shadow-engine.
Develop base 5cf542eaebfaff4dd783fb15b2f330ee96205f2b. Implementation commit 0b4f9ab4947df64dcd56dfe59f250be5c6d53fe7.
No deploy/merge. Linux pinned framework-free snapshot: 7 adapter unit tests passed; 4 real app projections verified, 3 actual new engine, 1 timeout fallback. See README for measurements and limits.
Gold 111 remains archived baseline; 122 hard cohort is not globally superior.

Integration 124: reported preview for edited 334 had 68 Regular pieces but
retained corner metadata. Removed erroneous corner-position eligibility gate;
9/9 adapter tests passed, including retained metadata and real-corner rejection.
Feature flag and true special-shape exclusions retained. No live deployment.

125: user reported successful 7-board live test on modified 334 at 45s with
124. User prioritizes all settings before adoption, no algorithm quality tuning.
Local compatibility: Auto/CNC/Panel Saw regular rectangles, configured time
budget without 30s cap, whole-order exact limit and native machining settings
pipeline. 14+2 tests passed; four real synthetic app projections validated;
reconstructed modified 334 7 boards in 19.579s raw gate (assumed archive rotation).
Not adopted: live setting matrix, export, special geometry, panel-saw addons and
full suite still need certification.

126 (based on 171d16911367a6d3985152c07d884c2e3b0e1169):
CNC/Auto clipped and L corners now use a dedicated envelope/contour contract;
raw/full native projection validates retained manufacturing geometry.
334 original 68 pieces (8 clipped) reconstructed: 7 boards at 45s
configured, 20.795s actual; 8 boards at 30s, 20.001s actual. Both accepted
new engine and all validated; rotation assumed from archive. 17 adapter
tests pass. No notch-space nesting, Glass or arbitrary polygon support.

127 (based on db81014d0d7408f4c61530af159a69150e412bee):
Special stock envelope for CNC/Auto, exact native polygons retained and
validated; undrawn blank remains calculation-only, native approval gate intact.
Mixed real worker proof: 4 pieces (2 Special), 1 board, .729s, validation true;
one undrawn Special blocked by native approval domain rule.
Automated real worker/Application suite added alongside Frappe approval/export
suite. Frappe suite syntax checked only; isolated QA site required.
Glass and live factory certification remain open.

128 (based on e7b0c63df446ca1a7ea5dd7cb8b3fd2e3c9e10de):
Valid Glass on CNC/Auto supported by full stock envelope with through-opening
geometry preserved. No hole reclamation. 23 adapter + 13 real worker/Application
+ 2 worker-policy tests passed locally. TC21 now passes at Application level.
127 server 32/32 passed in 18.261s (reported by user). Live QA approval/export
and factory persistence not yet run; no production certification.
