# IBM Plex Sans Arabic — UI web fonts

Static WOFF2 faces for a future Desk stack. Nothing in this directory is referenced by print or by a rendered element in phase 1.

Source snapshot: google/fonts commit `1179807583d55291a13604e30b6affd988d08bb4`, directory `ofl/ibmplexsansarabic`. That is the same snapshot already recorded for the print TTF files. Version string inside the fonts: `Version 1.101`. License: SIL Open Font License 1.1 (`OFL.txt`), Copyright © 2017 IBM Corp., reserved font name "Plex".

Regular, SemiBold, and Bold are a lossless WOFF2 wrap of the TTF files in `../masar-print/`. Medium is the same snapshot's `IBMPlexSansArabic-Medium.ttf`, wrapped the same way, because the print set has no Medium file. Glyph order, cmap, name table, and OS/2 weight match the source TTF. These files are not a variable font and were not subset or edited.

| File | CSS family | OS/2 weight | Style |
|---|---|---|---|
| `IBMPlexSansArabic-Regular.woff2` | IBM Plex Sans Arabic | 400 | normal |
| `IBMPlexSansArabic-Medium.woff2` | IBM Plex Sans Arabic | 500 | normal |
| `IBMPlexSansArabic-SemiBold.woff2` | IBM Plex Sans Arabic | 600 | normal |
| `IBMPlexSansArabic-Bold.woff2` | IBM Plex Sans Arabic | 700 | normal |

Shipped because the UI scale uses 400, 500, 600, and 700. Upstream also has Thin 100, ExtraLight 200, Light 300, and Text 450; those are not part of the current scale and are not shipped. The family has no 800 or 900 face. Do not declare those weights as real files. When the stack is activated, keep `font-synthesis: none` so a requested 800 or 900 uses Bold 700 instead of a synthetic bold that can disturb Arabic joining. `--alm-font-weight-heavy` stays 800 in the token file because Inter already has a real 800.

Latin UI text keeps Frappe's `InterVariable` / `Inter`. This directory does not add another Inter file. Print keeps using `masar-print/*.ttf`.
