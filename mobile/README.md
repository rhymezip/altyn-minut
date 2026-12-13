# Altyn Minut — user app (Expo / React Native)

The patient and volunteer app for the hackathon **"Tiz kömek hyzmatlaryny sanlylaşdyrmak"** (TDLU, 15 December 2026).
Slogan: *Tiz kömek gelýänçä hem kömek ýanyňda* — help is beside you even before the ambulance arrives.

Prototype with **synthetic data only**. Decision support only: it never diagnoses; dispatchers and medics decide.

## Run it (5 minutes)

Requirements: Node 20+ and the **Expo Go** app on your phone (App Store / Google Play, latest version — this project uses Expo SDK 58).

```bash
cd mobile
npm install
npx expo start
```

Scan the QR code with Expo Go (Android) or the Camera app (iPhone). Phone and laptop must be on the same Wi-Fi; if the venue Wi-Fi blocks devices from seeing each other, use your own portable router, or `npx expo start --tunnel`. With `--tunnel` the app cannot find the backend by itself: put `EXPO_PUBLIC_API_URL=http://<laptop-ip>:3001` in `mobile/.env` (find the IP with `ipconfig`) and restart Expo.

That's it: the app runs a **built-in simulation** (dispatcher, ambulances, hospital, extra volunteers), so one phone is enough for the full demo.

## Three connection modes

| Mode | When | Settings → Server address |
|---|---|---|
| **Team backend** (default) | Phones + dispatcher/crew/hospital screens on stage | automatic with `npx expo start` (the laptop running Expo, port 3001); or `EXPO_PUBLIC_API_URL` |
| **On the phone** | One phone, no server, works without internet | `local` in developer options (or a release build without `EXPO_PUBLIC_API_URL`) |
| **Mock server** | Several phones, no backend running | `ws://<laptop-ip>:8787` in developer options (`npm run mock-server`) |

## Connect to the team backend (`../backend`)

1. **Start the backend on the laptop** (Node 22.13+ and PostgreSQL via Docker; the root README also has a no-Docker option):
   ```bash
   cd backend && docker compose up -d --wait && npm ci && npm run build
   ```
   Then start it so phones on the Wi-Fi can reach it (by default it only listens on the laptop itself):
   ```bash
   HOST=0.0.0.0 npm start
   ```
   On Windows PowerShell: `$env:HOST="0.0.0.0"; npm start`. You can also put `HOST=0.0.0.0` in `backend/.env`.
2. **Find the laptop's Wi-Fi IP:** `ipconfig` (Windows) or `ipconfig getifaddr en0` (Mac), e.g. `192.168.0.10`. Allow Node through the firewall when Windows asks.
3. **Start the app on the same laptop:** `npx expo start` and scan the QR code. **Nothing to configure:** in
   development the app connects to the backend on the laptop that serves it (`http://<that laptop>:3001`).
   If the backend runs on another computer, or for release builds, set the address in `mobile/.env` and restart `npx expo start -c`:
   ```
   EXPO_PUBLIC_API_URL=http://192.168.0.10:3001
   ```
   The connection line disappears when everything is fine. If the backend cannot be reached, a yellow banner says
   "Serwer elýeterli däl (…)": check that the backend runs with `HOST=0.0.0.0` and that the firewall allows port 3001.
4. **Accounts** (Settings → *Hasap*):
   - Caller: each phone uses `EXPO_PUBLIC_DEFAULT_PATIENT_ID` (default `patient-1`) until someone signs in with their own account.
     Calling for help never requires signing in first.
   - Volunteer: alerts only reach a signed-in volunteer account. Volunteers sign in while registering
     (stage demo: `volunteer-1` = CPR, `volunteer-2` = AED runner, PIN `2026`).
5. **Stage demo location:** Settings → tap *Wersiýa* (version) 5 times → developer options → turn on
   "use demo location". Calls are then placed at the backend's stage point, where its demo volunteers are (420–700 m away).
   With real GPS far from that point no volunteer is within 800 m, so none is invited.

**Developer options** (hidden; tap the version 5 times in Settings): server override (`local` = on-phone simulation,
`ws://…` = mock server), connection test, simulation speed, offline test switch, demo location, Yandex key,
volunteer test alert, Medical ID sample data. Normal users never see these.

**No made-up locations:** if GPS is off or denied, the app does not send a call with a guessed position;
it offers "try again" and a direct call to 03 instead.

Testing the web version (`npx expo start --web`) against the backend also needs the browser origin allowed:
`CORS_ORIGIN=http://localhost:8081 npm start` in `backend/`. Phones (Expo Go) send no browser origin, so they need nothing extra.

**What the app does with the backend** (`src/services/api.ts`, mapping in `src/services/backendMap.ts`):

| App action | Backend |
|---|---|
| Send a call | `POST /api/cases` with an `Idempotency-Key` (retries never create a second case); the server decides the priority |
| Call saved offline, network back | `POST /api/cases/sync` (marked `source: sms`) |
| Live tracking | WebSocket `/api/events` snapshots: status, ambulance and volunteer markers, messages |
| Quick messages / "got worse" | `POST /messages` (presets), `POST /worsened` |
| Volunteer alert → accept / decline | `POST /accept` + status `en_route` / `POST /decline` |
| "Picked up the AED" / "I'm here" | `POST /volunteer-status` (`aed_picked`, `aed_arrived` or `arrived` + `cpr_started`) |
| Debrief | `POST /debrief` (`ok` / `need_support`) after the dispatcher closes the call |
| "Test alert" on the volunteer screen | creates a demo cardiac-arrest call at the stage point as the other patient account |

Sessions expire after 12 h or when the backend restarts: the app logs in again by itself and reconnects (1–10 s backoff).
While the backend is unreachable the app counts as offline, so calls go to the SMS screen and are synced later.

## Yandex Maps (recommended — most detailed map of Turkmenistan)

1. Get a free key at developer.tech.yandex.ru → **JavaScript API and HTTP Geocoder**.
2. Either copy `.env.example` to `.env` and set `EXPO_PUBLIC_YANDEX_MAPS_KEY=...`, then restart `npx expo start`,
   or paste the key in the app's developer options (Settings → tap the version 5 times → Yandex Maps API key).
3. If you restrict the key by HTTP Referer, allow `https://altynminut.app/`.

Keep the key out of git and out of chat: `.env` is git-ignored. Note that any key bundled into an app can be read from it, so restrict it by referrer and set a daily limit in the Yandex console.

The map is the Yandex JavaScript API inside a WebView (works in Expo Go). Without a key, or without internet,
the app falls back to the built-in map automatically. The web preview shows a schematic map.

## Demo script (patient + volunteer)

1. **Volunteer phone:** "Men meýletinçi" → Register (with the backend: sign in as `volunteer-1`, PIN `2026`) → availability on.
2. **Patient phone:** "Maňa kömek gerek" → **SOS** → Ýürek → huşy ýok (No) → Dem almaýar. The call is sent automatically.
3. Volunteer phone rings full-screen ("Ýürek durmagy çaklanýar — 420 m") → **Barýaryn**. It gets the **CPR** role;
   a simulated second volunteer becomes the **AED runner** and fetches the defibrillator.
4. Patient sees: dispatcher confirms the reanimation brigade (~4 s), ambulance ETA, "volunteer doctor coming",
   "defibrillator being brought", then opens the **CPR metronome** (110/min, haptic + sound).
5. Volunteer arrives (walks automatically in demo, or taps "Ýetip geldim") → CPR metronome → ambulance arrives →
   volunteer is released → **debrief** (thanks, wellbeing check, support contact).
6. Patient: brigade on scene → hospital ("Kardiologiýa merkezi") → closed, **location sharing stopped**.
7. **Offline:** developer options → "Internetsiz tertibi synagdan geçir" → new SOS → coded **SMS fallback** screen.
   Switch it back off → the saved call is sent automatically with an "SMS" channel.

One-phone variant: Volunteer → "Demo: synag duýduryşy" triggers a test alert ~420 m away.

Demo speed: Settings → ×1 / ×4 / ×6 / ×10 (default ×6: volunteers arrive in ~30 s, the ambulance in ~70 s).

## What's in the app

**Patient**
- SOS in 3–4 taps after the button: picture-based triage (category, conscious, breathing, one red-flag question — skipped when already critical). "Bilemok" never lowers priority.
- GPS with consent; falls back to last known position, then to a demo point, so a call is never blocked.
- "Gürläp bilemok" (can't speak) mode + quick-reply messages; large-text / high-contrast mode.
- Live tracking: status, ambulance ETA (labelled as an estimate), volunteers and AED approaching, hospital name.
- CPR guide with metronome; safe "what to do / what not to do" cards per category.
- "Ýagdaýy erbetleşdi" (got worse) → priority raised.
- Medical ID stored only on the phone, sent per call only with consent; printable QR card; QR scanner.
- Offline: call saved, coded SMS prepared (`expo-sms`; the user taps send), synced when back online.
- **Family notification** (with consent): once the brigade is on the way, an SMS to the Medical ID contact is prepared — only where the patient is taken, no medical details.
- **AED finder**: nearest defibrillators sorted by open-now and distance, walking time, map, and a route in Yandex Maps.

**Volunteer**
- Registration: student / nurse / doctor / village health worker, CPR certificate expiry (expired → never alerted).
- Full-screen alert with vibration; sees only location, type and priority — never personal data.
- Roles: first to accept does CPR; next is routed via the nearest open AED if that still beats the ambulance.
- Mission map, **route in Yandex Maps** (walking), "AED picked up" / "arrived", CPR metronome on scene, release when the ambulance arrives.
- Debrief with wellbeing check; CPR training mode (tap with each compression → too slow / good / too fast).

**Languages:** Turkmen (default) and Russian — `src/i18n/tk.ts`, `src/i18n/ru.ts`. Have a native speaker proofread before the demo.

## Project structure

```
mobile/
├── src/app/                 screens (Expo Router)
│   ├── index.tsx            role choice + language
│   ├── aed.tsx              nearest defibrillators (demo registry) + route
│   ├── settings.tsx         language, accessibility, Yandex key, server, demo speed, offline test
│   ├── patient/             index (SOS), triage, tracking, cpr, offline, medical-id, scan
│   └── volunteer/           index (profile), alert, mission, debrief, training
├── src/core/                pure logic: types, triage, geo, sms, first aid, QR, training
├── src/sim/engine.ts        simulated dispatcher, brigades, hospital, volunteers, AEDs
├── src/services/            protocol (WebSocket contract), local + WebSocket service
├── src/components/          UI kit, maps (Yandex / native / web schematic), CPR metronome
├── src/store/app.ts         zustand store, persisted on the device
└── mock-server/server.ts    multi-device demo server (same engine)
```

## Checks

```bash
npm run typecheck   # TypeScript strict
npm test            # triage, simulation and backend-mapping tests (node:test via tsx)
```

## In-app protocol (local simulation and mock server)

`src/services/protocol.ts` defines the messages screens send and receive. The team backend is reached through
`ApiService`, which translates them to REST + WebSocket (see "Connect to the team backend"). In short:

- Patient → server: `call.create`, `call.watch`, `call.message`, `call.worsened`, `call.cpr_started`, `call.cancel`
- Volunteer → server: `volunteer.register` (profile, position, available), `volunteer.respond`, `volunteer.aed_picked`, `volunteer.arrived`
- Server → patient: `call.updated` (a `PatientCallView` — no crew/volunteer identities)
- Server → volunteer: `volunteer.alert` (location, category, priority only), `volunteer.mission`, `volunteer.released`

## Release build (APK / iOS)

```bash
npm install -g eas-cli && eas login
eas build -p android --profile preview   # installable APK
```

Set `EXPO_PUBLIC_API_URL` (and the other `EXPO_PUBLIC_*` values) in the EAS project's environment variables or in `.env` before building.
Use an **HTTPS** backend address for release builds: Android release builds block plain `http://` by default
(Expo Go allows it, which is why `http://<laptop-ip>:3001` works during development).

## Known limits (say them honestly on stage)

- Alerts reach volunteers while the app is open. Background push needs a development build (`eas build --profile development`) + expo-notifications — roadmap.
- A phone cannot send SMS silently; the user taps send.
- ETAs are straight-line estimates × 1.35, not live traffic.
- The ambulance number for SMS (`EMERGENCY_SMS_NUMBER` in `src/core/sms.ts`) is set to `03` — confirm with the organisers.
- The QR card contains the demo data itself; production would store only an opaque ID.
- Backend mode: only the dispatcher can cancel a call. "Cancel" on the phone stops tracking and tells the caller to phone 03.
- Backend mode: the backend does not tell callers which hospital (privacy rule), and does not send volunteers their own
  position; the volunteer map uses the phone's GPS near the scene, otherwise the distance the backend reports.
- Logins are demo accounts with a shared PIN and synthetic data only — real deployment needs real authentication, HTTPS and a security review.
