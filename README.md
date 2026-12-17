# TestLock — secure classroom tests (Cloudflare Workers)

Teacher accounts, a test builder, live sessions with a **QR code** for students, a fullscreen locked-down exam page,
and real-time teacher alerts. One Cloudflare Worker + SQLite Durable Objects (no other services).

## What the student page does
- Opens in fullscreen after the student clicks Start (browsers require a click).
- Detects and reports: leaving fullscreen, switching tab/minimising, window blur, copy/cut/paste (blocked),
  right-click, print, dev-tools shortcuts, reload/close/back, and lost connection.
- Violations are strikes; after N strikes (set per test, 0 = warn only) the test is auto-submitted.
- The teacher sees every event live (toast + sound + browser notification) and a per-student timeline.

**Limits:** a web page can't *prevent* closing a tab or using a second device — it records it and alerts you.
iPhone Safari has no fullscreen API, so there only tab-switch/blur is tracked.

## Run / deploy
```
npm install
npm run dev      # local
npm run deploy   # builds public/ into the Worker and deploys with wrangler
```
`npm run build` embeds `public/` into `src/assets.generated.js` (git-ignored).

## Teacher controls (live session)
- 📣 Message the whole class (appears as a banner on every student's screen)
- ⏱ Add +5 minutes for everyone (timed tests)
- Per student: reset strikes, or force-submit
- Results overview with class average and % correct per question
- Duplicate a test from the dashboard
