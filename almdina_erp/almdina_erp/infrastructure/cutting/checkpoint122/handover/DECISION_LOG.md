# Integration 123 — decisions
- User chose the new engine as development baseline. Keep legacy for rollback and unsupported geometry until certified.
- Fresh regular rectangle CNC Smart Search only; no archived layouts, competitor info or order-specific routing.
- Isolated worker; explicit opt-in, native raw/final validation, preserve physical trim, kerf and identities.
- No runtime changes when disabled. No replacement on main/Develop and no production activation.

124: Native piece_type is the authoritative shape discriminator; Regular rows
can retain dormant corner coordinates without creating a contour. Do not change
manufacturing rows or bypass native validation. Report opt-in route status
in smart_search for diagnosis, without pretending fallback is the new engine.
