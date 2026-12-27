#!/bin/bash
# DuoLeaf: the app's screens as pictures, to judge the design by (iOS app workflow, `only` = gallery).
# Usage: gallery.sh <app> <out>. Papers from /tmp/papers; pictures are printed too (PMSHOT lines).
set -uo pipefail
APP=$1; OUT=$2; mkdir -p "$OUT"
BID=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$APP/Info.plist")
pick() { xcrun simctl list devices available -j | python3 -c "
import json,sys
d=json.load(sys.stdin)['devices']
x=[v for rt,vs in d.items() if 'iOS' in rt for v in vs if v['name'].startswith('$1') and 'SE' not in v['name'] and 'mini' not in v['name']]
x.sort(key=lambda v:v['name']); print(x[-1]['udid'] if x else '')"; }
shot() { # udid name seconds args...
  local U=$1 N=$2 S=$3; shift 3
  xcrun simctl terminate "$U" "$BID" 2>/dev/null
  rm -f "${DATA:-/nowhere}/Documents/pm-status.json"
  xcrun simctl launch "$U" "$BID" -AppleLanguages "(zh-Hans)" -DuoLeaf.seenGestureHint YES "$@" >/dev/null
  # A paper is waited for until its pages are drawn, then the seconds asked for go to what is done in it.
  if [[ " $* " == *" -PMOpen "* ]]; then
    for _ in $(seq 40); do
      python3 -c "import json,sys; sys.exit(0 if json.load(open(sys.argv[1])).get('rendered') else 1)" "$DATA/Documents/pm-status.json" 2>/dev/null && break
      sleep 1
    done
  fi
  sleep "$S"
  [[ " $* " == *" -PMTapFigure "* ]] && python3 -c "import json,sys; s=json.load(open(sys.argv[1])); print('PMGALLERY', sys.argv[2], 'tap', s.get('tap'), s.get('layout'))" "$DATA/Documents/pm-status.json" "$N"
  xcrun simctl io "$U" screenshot "$OUT/$N.png" >/dev/null 2>&1
  sips -Z 1300 -s format jpeg -s formatOptions 70 "$OUT/$N.png" --out "/tmp/$N.jpg" >/dev/null
  base64 -i "/tmp/$N.jpg" | fold -w 8000 | sed "s/^/PMSHOT $N /"
}
for KIND in iPhone "iPad Pro 11"; do
  U=$(pick "$KIND"); [ -n "$U" ] || U=$(pick iPad)
  P=$([ "$KIND" = iPhone ] && echo ph || echo pad); DATA=
  xcrun simctl boot "$U"; xcrun simctl bootstatus "$U" -b >/dev/null
  xcrun simctl status_bar "$U" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
  xcrun simctl ui "$U" appearance light
  xcrun simctl install "$U" "$APP"
  shot "$U" $P-empty 9
  DATA=$(xcrun simctl get_app_container "$U" "$BID" data); LIB="$DATA/Documents/Library"
  mkdir -p "$LIB"; cp /tmp/papers/*.pdf "$LIB/"; cp ios/Web/demo.pdf "$LIB/DuoLeaf Sample.pdf"
  # Who wrote them, and how far they are: kept for the shots after it.
  shot "$U" $P-first 14 -PMShelf -DuoLeaf.autoMetrics YES
  S="DuoLeaf Sample.pdf"
  shot "$U" $P-translated 8 -PMOpen "$S" -PMTranslate 1 -PMPage 1
  shot "$U" $P-shelf 6 -DuoLeaf.libraryLayout grid
  shot "$U" $P-list 5 -DuoLeaf.libraryLayout list
  shot "$U" $P-untranslated 8 -PMOpen attention.pdf -PMPage 1
  shot "$U" $P-turn 8 -PMOpen "$S" -PMTranslate 2 -PMPage 2 -PMTurn
  shot "$U" $P-card 8 -PMOpen "$S" -PMTranslate 3 -PMPage 3 -PMTapFigure 3
  [ $P = pad ] && shot "$U" $P-card-early 2 -PMOpen "$S" -PMTranslate 3 -PMPage 3 -PMTapFigure 3
  shot "$U" $P-peek 8 -PMOpen "$S" -PMTranslate 3 -PMPage 3 -PMTapFigure 3 -PMPeek
  shot "$U" $P-look 8 -PMOpen "$S" -PMTranslate 2 -PMPage 2 -PMLook
  shot "$U" $P-contents 8 -PMOpen "$S" -PMTranslate 3 -PMContentsTest
  shot "$U" $P-search 8 -PMOpen "$S" -PMTranslate 3 -PMSearch "伪影"
  shot "$U" $P-text 8 -PMOpen "$S" -PMTranslate 1 -PMPage 1 -DuoLeaf.readingView text
  shot "$U" $P-details 5 -PMDetails attention.pdf
  shot "$U" $P-settings 5 -PMSettings
  [ $P = pad ] && shot "$U" $P-single 8 -PMOpen "$S" -PMTranslate 1 -PMPage 1 -PMSingleLeaf
  xcrun simctl ui "$U" appearance dark
  shot "$U" $P-shelf-night 6 -DuoLeaf.libraryLayout grid
  shot "$U" $P-list-night 5 -DuoLeaf.libraryLayout list
  shot "$U" $P-read-night 8 -PMOpen "$S" -PMTranslate 2 -PMPage 2
  shot "$U" $P-card-night 8 -PMOpen "$S" -PMTranslate 3 -PMPage 3 -PMTapFigure 3
  xcrun simctl ui "$U" appearance light
  if [ $P = ph ]; then
    xcrun simctl ui "$U" content_size accessibility-extra-large
    shot "$U" $P-shelf-large 6
    shot "$U" $P-read-large 8 -PMOpen "$S" -PMTranslate 1 -PMPage 1
    xcrun simctl ui "$U" content_size large
    shot "$U" $P-shelf-en 6 -AppleLanguages "(en)" -DuoLeaf.libraryLayout list
    shot "$U" $P-read-en 8 -AppleLanguages "(en)" -PMOpen attention.pdf -PMPage 1
  fi
  xcrun simctl shutdown "$U"
done
