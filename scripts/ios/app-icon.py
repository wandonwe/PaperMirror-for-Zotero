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
out = os.path.join(ROOT, 'ios', 'PaperMirror', 'Assets.xcassets', 'AppIcon.appiconset', 'icon-1024.png')
flat.save(out)
print(out, flat.size, flat.mode)

# The same mark inside the app (empty library, settings header): the plugin's
# icon as it is, plate and transparent corners, at 120 pt.
original = open(os.path.join(ROOT, 'assets', 'icons', 'icon.svg'), encoding='utf-8').read().encode('utf-8')
for scale in (1, 2, 3):
    target = os.path.join(ROOT, 'ios', 'PaperMirror', 'Assets.xcassets', 'BrandMark.imageset', f'brand@{scale}x.png')
    cairosvg.svg2png(bytestring=original, write_to=target, output_width=120 * scale, output_height=120 * scale)
    print(target)
