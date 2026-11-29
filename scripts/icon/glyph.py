import sys, json
from fontTools.ttLib import TTCollection
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
import os
col = TTCollection(os.environ.get('PMFONT', '/usr/share/fonts/opentype/noto/NotoSerifCJK-Medium.ttc'))
font = next(f for f in col.fonts if 'SC' in f['name'].getDebugName(1))
gs = font.getGlyphSet(); cmap = font.getBestCmap()
def glyph(ch, x, y, h):
    """Path for `ch`, scaled so its ink box is h tall, ink top-left at (x, y)."""
    g = gs[cmap[ord(ch)]]
    bp = BoundsPen(gs); g.draw(bp); x0, y0, x1, y1 = bp.bounds
    s = h / (y1 - y0)
    sp = SVGPathPen(gs, lambda v: f'{v:.2f}'.rstrip('0').rstrip('.'))
    g.draw(TransformPen(sp, (s, 0, 0, -s, x - x0 * s, y + y1 * s)))
    return sp.getCommands(), (x1 - x0) * s
out = {}
for key, ch, x, y, h in json.loads(sys.argv[1]):
    out[key] = glyph(ch, x, y, h)
print(json.dumps(out))
