#!/usr/bin/env bash
# 5.7.0: PaperMirror in a real Zotero on Linux (CI), in a throw-away profile.
#   scripts/zotero/smoke/run.sh <zotero folder> <PaperMirror xpi> <out folder>
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../../.."
APP="$1"; XPI="$(realpath "$2")"; mkdir -p "$3"; OUT="$(realpath "$3")"
PROFILE="$(mktemp -d)"; DATA="$(mktemp -d)"
mkdir -p "$PROFILE/extensions"
cp "$XPI" "$PROFILE/extensions/zotero-bilingual-reader@local.xpi"
(cd "$HERE" && zip -q "$PROFILE/extensions/pm-smoke@local.xpi" manifest.json bootstrap.js)
cat > "$PROFILE/user.js" <<P
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.enabledScopes", 15);
user_pref("extensions.zotero.dataDir", "$DATA");
user_pref("extensions.zotero.useDataDir", true);
user_pref("extensions.zotero.firstRun2", false);
user_pref("extensions.zotero.firstRunGuidance", false);
user_pref("extensions.zotero.debug.log", true);
user_pref("app.update.enabled", false);
P
node "$ROOT/scripts/ios/sample-pdf.mjs" "$OUT/sample.pdf"
node "$ROOT/scripts/ios/mock-server.mjs" 8787 & MOCK=$!
export PM_SMOKE_OUT="$OUT" PM_SMOKE_PDF="$OUT/sample.pdf" PM_SMOKE_MOCK="http://127.0.0.1:8787" DISPLAY="${DISPLAY:-:99}"
rm -f "$OUT/result.json"
"$APP/zotero" -profile "$PROFILE" -ZoteroDebugText > "$OUT/zotero.log" 2>&1 & ZOTERO=$!
for _ in $(seq 1 480); do
	if [ -f "$OUT/shot-request" ]; then
		import -window root "$OUT/$(cat "$OUT/shot-request").png"; rm -f "$OUT/shot-request"
	fi
	grep -q '"done": true' "$OUT/result.json" 2>/dev/null && break
	kill -0 $ZOTERO 2>/dev/null || break
	sleep 1
done
[ -f "$OUT/result.json" ] && grep -q '"done": true' "$OUT/result.json" || import -window root "$OUT/stuck.png"
sleep 3; kill $ZOTERO $MOCK 2>/dev/null
cat "$OUT/result.json"
node -e "process.exit(JSON.parse(require('fs').readFileSync(process.argv[1])).ok ? 0 : 1)" "$OUT/result.json"
