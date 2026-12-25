#!/usr/bin/env bash
# Store screenshots (1080x1920): a shelf of ten original comics in three series, the reader
# in single, spread and webtoon modes, the series view and the password prompt.
PKG=com.anuragstpl.inkspread
source "$(dirname "$0")/${SMOKE_HEAD:-head.sh}"
source "$(dirname "$0")/${STORE_HEAD:-store-head.sh}"
pip install -q pillow >/dev/null 2>&1; python3 "$HERE/store_samples.py" >/dev/null
store_setup
W='const w=ms=>new Promise(r=>setTimeout(r,ms));'
DIR=$(python3 "$HERE/cdp.py" "window.__TAURI_INTERNALS__.invoke('import_dir')" | tr -d '"')
FILES=""; LOCKED=""
for f in "$HERE"/store-samples/*; do
  n=$(basename "$f")
  adb exec-in run-as "$PKG" sh -c "cat > '$DIR/$n'" < "$f" || { adb push "$f" "/data/local/tmp/$n" >/dev/null; adb shell run-as "$PKG" cp "/data/local/tmp/$n" "$DIR/$n"; }
  case "$n" in *locked*) LOCKED="{path:'$DIR/$n',name:'$n',size:1}";; *) FILES="$FILES{path:'$DIR/$n',name:'$n',size:1},";; esac
done
js "(async()=>{$W await __ink.importAll([$FILES]); await w(1500); return __ink.view().library.books.length})()"
# Read a little of two books so the shelf has a "continue reading" card and progress bars.
js "(async()=>{$W __ink.open('Signal Drift 002'); await w(3000); for(let i=0;i<3;i++){document.getElementById('stage').dispatchEvent(new PointerEvent('pointerdown',{pointerId:3,clientX:1000/2.625,clientY:900/2.625,bubbles:true})); document.getElementById('stage').dispatchEvent(new PointerEvent('pointerup',{pointerId:3,clientX:1000/2.625,clientY:900/2.625,bubbles:true})); await w(900);} return document.getElementById('r-page').innerText})()"
sshot 2-reader 1
js "(async()=>{$W document.querySelector('[data-mode=spread]').click(); await w(2500); return document.getElementById('r-page').innerText})()"
sshot 3-spread 1
js "(async()=>{$W document.querySelector('[data-mode=webtoon]').click(); await w(2500); const web=document.getElementById('webtoon'); web.scrollTop=web.scrollHeight*0.42; await w(2000); return document.getElementById('r-page').innerText})()"
sshot 4-webtoon 1
js "(async()=>{$W document.querySelector('[data-mode=single]').click(); await w(1200); history.back(); await w(2000); __ink.open('Moth and Lantern 01'); await w(3000); history.back(); await w(2500); document.getElementById('grid').scrollTop=0; window.scrollTo(0,0); return document.getElementById('grid').innerText.slice(0,200)})()"
sshot 1-shelf 1
js "(async()=>{$W document.querySelector('[data-filter=series]').click(); await w(1000); return document.getElementById('grid').innerText.replace(/\n/g,' | ').slice(0,200)})()"
sshot 5-series 1
js "(async()=>{$W document.querySelector('[data-filter=all]')?.click(); await w(500); __ink.importAll([$LOCKED]); for(let i=0;i<40;i++){await w(300); if(document.getElementById('pw')) break;} const pw=document.getElementById('pw'); if(pw){pw.value='orbit'; pw.dispatchEvent(new Event('input',{bubbles:true}));} await w(500); return pw ? 'password sheet' : 'no sheet'})()"
sshot 6-password 1
js "(async()=>{$W document.getElementById('pw-ok')?.click(); await w(3000); return __ink.view().library.books.length})()"
finish
