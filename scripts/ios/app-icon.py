# TRACE 6.0 (iOS): the app icon is the plugin's icon (assets/icons/icon.svg,
# the user's final A + 文 design). iOS wants a full-bleed, opaque 1024 px
# square and applies its own corner mask, so the plate (a squircle at 10..118)
# becomes a square filling the image; everything on it keeps its place.
# Run: python3 scripts/ios/app-icon.py   (needs cairosvg and Pillow)
import io, os, re
import cairosvg
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
svg = open(os.path.join(ROOT, 'assets', 'icons', 'icon.svg'), encoding='utf-8').read()
plate = re.search(r'<path d="M118\.00 64\.00[^"]*" fill="url\(#bg\)"/>', svg)
assert plate, 'the plate of icon.svg changed: update this script'
svg = svg.replace(plate.group(0), '<rect x="10" y="10" width="108" height="108" fill="url(#bg)"/>', 1)
svg = re.sub(r'<svg ([^>]*?)width="128" height="128" viewBox="0 0 128 128"', r'<svg \1width="1024" height="1024" viewBox="10 10 108 108"', svg, count=1)
png = cairosvg.svg2png(bytestring=svg.encode('utf-8'), output_width=1024, output_height=1024)
image = Image.open(io.BytesIO(png)).convert('RGBA')
flat = Image.new('RGB', image.size, (255, 255, 255))
flat.paste(image, mask=image.split()[3])
# M5d: the app's icon is now AppIcon.icon (below); the flat 1024 px PNG stays for the
# App Store and other uses that want one image.
out = os.path.join(ROOT, 'assets', 'icons', 'app-icon-1024.png')
flat.save(out)
print(out, flat.size, flat.mode)

# The same mark inside the app (empty library, settings header): the plugin's
# icon as it is, plate and transparent corners, at 120 pt.
original = open(os.path.join(ROOT, 'assets', 'icons', 'icon.svg'), encoding='utf-8').read().encode('utf-8')
for scale in (1, 2, 3):
    target = os.path.join(ROOT, 'ios', 'PaperMirror', 'Assets.xcassets', 'BrandMark.imageset', f'brand@{scale}x.png')
    cairosvg.svg2png(bytestring=original, write_to=target, output_width=120 * scale, output_height=120 * scale)
    print(target)

# M5d: the same design as layers for an Icon Composer file (AppIcon.icon):
# 01 the original A (back), 02 the pane of glass, 03 the blue 文 (front).
# The system draws the glass, light and shadow from these; the background is
# the file's fill. Each layer is the full 1024 pt canvas (the plate's square).
paths = re.findall(r'<path d="([^"]+)" fill="([^"]+)"', open(os.path.join(ROOT, 'assets', 'icons', 'icon.svg'), encoding='utf-8').read())
by_fill = {}
for d, fill in paths:
    by_fill.setdefault(fill, []).append(d)
a_glyph = by_fill['#1c1c1e'][0]
wen_glyph = by_fill['#0a73ff'][0]
pane = re.search(r'<clipPath id="glassClip"><path d="([^"]+)"', open(os.path.join(ROOT, 'assets', 'icons', 'icon.svg'), encoding='utf-8').read()).group(1)
layers = {
    '01-original.svg': f'<path d="{a_glyph}" fill="#1c1c1e"/>',
    '02-pane.svg': f'<path d="{pane}" fill="#ffffff" fill-opacity="0.72"/>',
    '03-translation.svg': f'<path d="{wen_glyph}" fill="#0a73ff"/>',
}
icon_dir = os.path.join(ROOT, 'ios', 'PaperMirror', 'AppIcon.icon')
os.makedirs(os.path.join(icon_dir, 'Assets'), exist_ok=True)
for name, body in layers.items():
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="10 10 108 108">{body}</svg>\n'
    open(os.path.join(icon_dir, 'Assets', name), 'w').write(svg)
    print(os.path.join(icon_dir, 'Assets', name))
