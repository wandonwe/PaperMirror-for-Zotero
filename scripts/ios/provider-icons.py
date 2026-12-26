#!/usr/bin/env python3
"""The translation services' icons for the iPhone app, from the files the Zotero add-on shows
(src/ui/brandIcons; their source and terms are in its README). Needs rsvg-convert.

  python3 scripts/ios/provider-icons.py
"""
import json, os, shutil, subprocess

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
OUT = os.path.join(ROOT, 'ios', 'DuoLeaf', 'Assets.xcassets', 'Providers')
# the app's service -> the add-on's file
ICONS = {'openai': 'openai', 'anthropic': 'claude', 'gemini': 'gemini', 'deepseek': 'deepseek', 'qwen': 'qwen', 'moonshot': 'kimi', 'zhipu': 'zhipu',
         'openrouter': 'openrouter', 'siliconflow': 'siliconflow', 'groq': 'groq', 'deepl': 'deepl', 'ollama': 'ollama'}
SIDE = 40  # points
INFO = {'author': 'xcode', 'version': 1}


def write(path, data):
    with open(path, 'w') as f:
        json.dump(data, f, indent=2)
        f.write('\n')


shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(OUT)
write(os.path.join(OUT, 'Contents.json'), {'info': INFO})
for service, file in ICONS.items():
    svg = open(os.path.join(ROOT, 'src', 'ui', 'brandIcons', f'{file}.svg')).read()
    folder = os.path.join(OUT, f'provider-{service}.imageset')
    os.makedirs(folder)
    images = []
    # What is drawn in the text's colour is black: the tile under it is light by day and by night
    # (DeepL's navy and others could not be made out on a dark one).
    for scale in (2, 3):
        name = f'{service}@{scale}x.png'
        subprocess.run(['rsvg-convert', '-w', str(SIDE * scale), '-h', str(SIDE * scale), '-o', os.path.join(folder, name)],
                       input=svg.replace('currentColor', '#000000').encode(), check=True)
        images.append({'filename': name, 'idiom': 'universal', 'scale': f'{scale}x'})
    write(os.path.join(folder, 'Contents.json'), {'images': images, 'info': INFO})
print(len(ICONS), 'services')
