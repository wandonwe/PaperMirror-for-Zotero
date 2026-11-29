# Icons

`icon.svg` is the **single source of truth** for the PaperMirror mark. The PNGs
beside it are renders, committed because Zotero's manifest wants raster icons;
regenerate them whenever the SVG changes:

```bash
# any one of these
for s in 48 96 128; do rsvg-convert -w $s -h $s icon.svg -o icon$s.png; done
for s in 48 96 128; do inkscape icon.svg -w $s -h $s -o icon$s.png; done
python3 -c "import cairosvg;[cairosvg.svg2png(url='icon.svg',write_to=f'icon{s}.png',output_width=s,output_height=s) for s in (48,96,128)]"
```

The in-app miniatures — the reader toolbar button and the pane's brand mark —
are drawn in code by one shared module, `src/ui/brandMark.ts`, on the same 16px
grid this file uses ×8 (`tests/unit/brandMark.test.ts` checks every row and the
link dot against this file). At 16px the spine shading and the last line of
each page are dropped; the linked row (amber on the original, joined across the
spine by a dot) is kept, and the dot is drawn slightly larger so it survives.

The mark has **no backdrop** — no rounded-square canvas, no plate. The spread is
the whole icon, which is what lets it sit cleanly in a toolbar, a settings list
and a dock alike.
