#!/usr/bin/env bash
# Smoke test on an emulator: import two comics, a password-locked comic and a PDF, read
# with taps and swipes in every mode, right to left, then the shelf, series and book menu.
PKG=com.anuragstpl.inkspread
source "$(dirname "$0")/head.sh"
shot 01-empty
connect
W='const w=ms=>new Promise(r=>setTimeout(r,ms));'
js "JSON.stringify({banner: getComputedStyle(document.documentElement).getPropertyValue('--banner'), top: getComputedStyle(document.documentElement).getPropertyValue('--top'), empty: !document.getElementById('empty').hidden})"
DIR=$(python3 "$HERE/cdp.py" "window.__TAURI_INTERNALS__.invoke('import_dir')" | tr -d '"')
echo "import dir: $DIR"
FILES=""
for f in "$HERE"/samples/*; do
  n=$(basename "$f")
  adb exec-in run-as "$PKG" sh -c "cat > '$DIR/$n'" < "$f" || { adb push "$f" "/data/local/tmp/$n" >/dev/null; adb shell run-as "$PKG" cp "/data/local/tmp/$n" "$DIR/$n"; }
  FILES="$FILES{path:'$DIR/$n',name:'$n',size:1},"
done
adb shell run-as "$PKG" ls -la "$DIR"
# The locked comic asks for its password: type it into the sheet when it appears.
js "(async()=>{$W const go=__ink.importAll([$FILES]); for(let i=0;i<60;i++){await w(500); const pw=document.getElementById('pw'); if(pw){pw.value='orbit'; document.getElementById('pw-ok').click(); break;}} await go; await w(1500); return JSON.stringify(__ink.view().library.books.map(b=>[b.title,b.pages,b.format]))})()"
sleep 2; shot 02-shelf
js "(async()=>{$W __ink.open('Signal Drift 007'); await w(3500); return document.getElementById('r-page').innerText})()"
shot 03-reader
adb shell input tap 1000 1200; sleep 2
js "document.getElementById('r-page').innerText"
adb shell input swipe 900 1200 150 1200 150; sleep 2
js "document.getElementById('r-page').innerText"
shot 04-turned
js "(async()=>{$W document.querySelector('[data-mode=spread]').click(); await w(2500); return document.getElementById('r-page').innerText + ' imgs=' + document.querySelectorAll('#zoomer img').length})()"
shot 05-spread
js "(async()=>{$W document.getElementById('r-rtl').click(); await w(2000); return document.getElementById('r-page').innerText})()"
shot 06-spread-rtl
js "(async()=>{$W document.getElementById('r-rtl').click(); document.querySelector('[data-mode=webtoon]').click(); await w(2500); const web=document.getElementById('webtoon'); web.scrollTop=web.scrollHeight*0.55; await w(2000); return document.getElementById('r-page').innerText})()"
shot 07-webtoon
js "(async()=>{$W document.querySelector('[data-mode=single]').click(); await w(1500); history.back(); await w(2000); __ink.open('Tidewater 02'); await w(6000); return document.getElementById('r-page').innerText + ' canvas=' + document.querySelectorAll('#zoomer canvas').length})()"
shot 08-pdf
# Double-tap to zoom (two taps 120 ms apart; adb's own taps are too slow for a double tap).
js "(async()=>{$W const st=document.getElementById('stage'); const r=st.getBoundingClientRect(); const x=r.left+r.width/2, y=r.top+r.height*0.45; const tap=()=>{for(const t of ['pointerdown','pointerup']) st.dispatchEvent(new PointerEvent(t,{pointerId:7,clientX:x,clientY:y,bubbles:true,isPrimary:true}));}; tap(); await w(120); tap(); await w(700); return 'zoom ' + (document.getElementById('zoomer').style.transform || 'none')})()"
shot 09-zoomed
js "(async()=>{$W history.back(); await w(2500); return JSON.stringify(__ink.view().library.books.map(b=>[b.title,b.pages,b.page,b.finished]))})()"
shot 10-shelf-after
js "(async()=>{$W document.querySelector('[data-filter=series]').click(); await w(800); return document.getElementById('grid').innerText.replace(/\n/g,' | ')})()"
shot 11-series
js "(async()=>{$W document.querySelector('[data-filter=all]').click(); await w(500); __ink.menu('The Quiet Orbit'); await w(800); return document.getElementById('sheet').innerText.slice(0,200)})()"
shot 12-book-menu
adb shell input keyevent KEYCODE_BACK; sleep 1
adb shell am force-stop "$PKG"; sleep 1
adb shell am start -W -n "$PKG/.MainActivity"; sleep 10
connect
js "(async()=>{await new Promise(r=>setTimeout(r,1500)); return document.getElementById('continue').innerText.replace(/\n/g,' | ')})()"
shot 13-reopened
finish
