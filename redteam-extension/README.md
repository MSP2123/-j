# TestLock red-team harness
Chrome extension (MV3) that tries to defeat the student page's client-side checks, so you can test your own deployment.
It is hard-scoped to `https://testlock.marksmurfik-d59.workers.dev/s/*` in `manifest.json` — change that to your own domain; don't point it at anything you don't own.

Load: chrome://extensions → Developer mode → Load unpacked → pick this folder.
Disable individual attacks: in DevTools console on the student page run `localStorage['rt-skip']='fs,geo'` (names: fs, geo, vis, events, tostring) and reload.
