"""Generate the PaperMirror icon (light and dark) as SVG. Needs fontTools and Noto Sans CJK SC Bold.

Usage: python3 scripts/icon/generate.py [outdir]
"""
import json, subprocess, os, math
def G(spec):
    env = dict(os.environ, PMFONT='/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc')
    return json.loads(subprocess.check_output(['python3', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'glyph.py'), json.dumps(spec)], env=env))
def squircle(x, y, w, h, n=5.0, steps=96):
    """Continuous-corner (superellipse) outline, the iOS icon shape."""
    cx, cy, a, b = x + w/2, y + h/2, w/2, h/2
    pts = []
    for i in range(steps):
        t = 2*math.pi*i/steps
        c, s = math.cos(t), math.sin(t)
        pts.append((cx + a*math.copysign(abs(c)**(2/n), c), cy + b*math.copysign(abs(s)**(2/n), s)))
    return 'M' + 'L'.join(f'{px:.2f} {py:.2f}' for px, py in pts) + 'Z'
SQ = squircle(10, 10, 108, 108)
def slab(x, y, w, h, r):
    return f'M{x+r} {y}h{w-2*r}c{r*.55} 0 {r} {r*.45} {r} {r}v{h-2*r}c0 {r*.55}-{r*.45} {r}-{r} {r}h-{w-2*r}c-{r*.55} 0-{r}-{r*.45}-{r}-{r}v-{h-2*r}c0-{r*.55} {r*.45}-{r} {r}-{r}Z'
GL = slab(57, 20, 51, 88, 15)
g = G([["A","A",20,35,58],["wen","文",65,45.5,37]])
def icon(mode):
    dark = mode == 'dark'
    bg0, bg1 = ('#3a3a3c', '#1c1c1e') if dark else ('#ffffff', '#e9ebef')
    ink = '#f5f5f7' if dark else '#1c1c1e'
    wen = '#5aa9ff' if dark else '#0a73ff'
    veil = 'rgba(255,255,255,.14)' if dark else 'rgba(255,255,255,.4)'
    rim = '.55' if dark else '.18'
    hi = '1' if dark else '.95'
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128" role="img" aria-label="PaperMirror">
<title>PaperMirror</title>
<desc>A solid A; a pane of Liquid Glass over its right half carries 文 — the original seen through to its translation.</desc>
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{bg0}"/><stop offset="1" stop-color="{bg1}"/></linearGradient>
  <clipPath id="glassClip"><path d="{GL}"/></clipPath>
  <filter id="diffuse" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="2.6"/></filter>
  <filter id="lift" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="3" stdDeviation="3.2" flood-color="#000" flood-opacity="{'.45' if dark else '.16'}"/></filter>
  <linearGradient id="spec" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="{hi}"/><stop offset=".35" stop-color="#fff" stop-opacity="0"/><stop offset=".7" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity="{'.5' if dark else '.6'}"/></linearGradient>
</defs>
<path d="{SQ}" fill="url(#bg)"/>
<!-- back layer: the original -->
<path d="{g['A'][0]}" fill="{ink}"/>
<!-- glass layer: what lies beneath is diffused, not hidden -->
<g filter="url(#lift)"><path d="{GL}" fill="{bg1}" fill-opacity=".01"/></g>
<g clip-path="url(#glassClip)">
  <rect x="0" y="0" width="128" height="128" fill="url(#bg)"/>
  <path d="{g['A'][0]}" fill="{ink}" filter="url(#diffuse)" opacity=".85"/>
  <rect x="0" y="0" width="128" height="128" fill="{veil}"/>
</g>
<path d="{GL}" fill="none" stroke="#000" stroke-opacity="{rim}" stroke-width="1.4"/>
<path d="{slab(57.9, 20.9, 49.2, 86.2, 14.1)}" fill="none" stroke="url(#spec)" stroke-width="1.5"/>
<!-- front layer: the translation, flat and distinct -->
<path d="{g['wen'][0]}" fill="{wen}"/>
</svg>
'''
if __name__ == '__main__':
    import sys
    out = sys.argv[1] if len(sys.argv) > 1 else '.'
    for m in ('light', 'dark'):
        open(os.path.join(out, f'icon-{m}.svg'), 'w').write(icon(m))
