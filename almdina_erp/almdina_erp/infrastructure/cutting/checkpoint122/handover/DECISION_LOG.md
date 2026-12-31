# Integration 123 — decisions
- User chose the new engine as development baseline. Keep legacy for rollback and unsupported geometry until certified.
- Fresh regular rectangle CNC Smart Search only; no archived layouts, competitor info or order-specific routing.
- Isolated worker; explicit opt-in, native raw/final validation, preserve physical trim, kerf and identities.
- No runtime changes when disabled. No replacement on main/Develop and no production activation.

124: Native piece_type is the authoritative shape discriminator; Regular rows
can retain dormant corner coordinates without creating a contour. Do not change
manufacturing rows or bypass native validation. Report opt-in route status
in smart_search for diagnosis, without pretending fallback is the new engine.

125: Preserve native factory setting ownership and pre/post cutter diameter
checks. Do not make native protection preference into mandatory trim. Prohibit
non-guillotine Panel Saw cuts with independent proof; no unrestricted exact
solver on saw. Whole-order exact threshold is separate from local exact repairs.
Keep 70% time share with transparent trace and remove absolute 30s cap.
No true special-shape support or production activation implied.

126: the rectangle backend searches proven full bounding envelopes, not
manufacturing shape types. Native shape ownership stays authoritative.
Do not translate corner rows to Regular or reclaim notch space in this backend.
Source contour, actual contour identity/area and raw envelope clearance
are separate proofs. Retain native fallback for unsupported shapes/machine
combinations and keep final native manufacturing validation.

127: Special blank stock is an approved planning concept, not a manufactured
contour; preserve the existing approval rejection until exact geometry exists.
Never invent geometry from blank dimensions. Valid exact native polygons and
interior contours preserve source metadata and the full envelope, no reclaimed
space. Acceptance suite opt-in and separate isolated QA site guard; fallback
is a failed acceptance check, not a successful new-engine run.

128: Use native Glass margin/edge-deduction/rotation contract to retain
the genuine inner cut ring, independent of the outer-envelope solver.
Never substitute a solid Regular part, invent a missing margin, or pack a
guest into a Glass opening in this backend. Keep unsupported saw and invalid
Glass combinations outside the certified path, and do not modify approval.
