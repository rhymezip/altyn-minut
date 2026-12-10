# Altyn Minut — user app (Expo / React Native)

The patient and volunteer app for the hackathon **"Tiz kömek hyzmatlaryny sanlylaşdyrmak"** (TDLU, 15 December 2026).
Slogan: *Ambulans gelýänçä hem kömek ýanyňda* — help is beside you even before the ambulance arrives.

Prototype with **synthetic data only**. Decision support only: it never diagnoses; dispatchers and medics decide.

## Run it (5 minutes)

Requirements: Node 20+ and the **Expo Go** app on your phone (App Store / Google Play, latest version — this project uses Expo SDK 58).

```bash
cd mobile
npm install
npx expo start
```

Scan the QR code with Expo Go (Android) or the Camera app (iPhone). Phone and laptop must be on the same Wi-Fi; if the venue Wi-Fi blocks devices from seeing each other, use `npx expo start --tunnel` or your own portable router.

That's it: the app runs a **built-in simulation** (dispatcher, ambulances, hospital, extra volunteers), so one phone is enough for the full demo.

## Two demo modes

| Mode | When | How |
|---|---|---|
| **On the phone** (default) | One phone, no server, works without internet | Nothing to set up. Settings → Server stays empty |
| **Multi-device** | Patient phone + volunteer phone(s) on stage | On the laptop: `npm run mock-server` → it prints `ws://<laptop-ip>:8787`. On every phone: Settings → Server → paste that address |

The mock server runs the same simulation engine as the app and routes messages between phones.
The backend team can replace it with the real system by implementing `src/services/protocol.ts`.

## Yandex Maps (recommended — most detailed map of Turkmenistan)

1. Get a free key at developer.tech.yandex.ru → **JavaScript API and HTTP Geocoder**.
2. Either copy `.env.example` to `.env` and set `EXPO_PUBLIC_YANDEX_MAPS_KEY=...`, then restart `npx expo start`,
   or paste the key in the app: **Settings → Yandex Maps API key**.
3. If you restrict the key by HTTP Referer, allow `https://altynminut.app/`.

Keep the key out of git and out of chat: `.env` is git-ignored. Note that any key bundled into an app can be read from it, so restrict it by referrer and set a daily limit in the Yandex console.

The map is the Yandex JavaScript API inside a WebView (works in Expo Go). Without a key, or without internet,
the app falls back to the built-in map automatically. The web preview shows a schematic map.

## Demo script (patient + volunteer)

1. **Volunteer phone:** "Men meýletinçi" → Register (demo verification is on) → availability on.
2. **Patient phone:** "Maňa kömek gerek" → **SOS** → Ýürek → huşy ýok (No) → Dem almaýar. The call is sent automatically.
3. Volunteer phone rings full-screen ("Ýürek durmagy çaklanýar — 420 m") → **Barýaryn**. It gets the **CPR** role;
   a simulated second volunteer becomes the **AED runner** and fetches the defibrillator.
4. Patient sees: dispatcher confirms the reanimation brigade (~4 s), ambulance ETA, "volunteer doctor coming",
   "defibrillator being brought", then opens the **CPR metronome** (110/min, haptic + sound).
5. Volunteer arrives (walks automatically in demo, or taps "Ýetip geldim") → CPR metronome → ambulance arrives →
   volunteer is released → **debrief** (thanks, wellbeing check, support contact).
6. Patient: brigade on scene → hospital ("Kardiologiýa merkezi") → closed, **location sharing stopped**.
7. **Offline:** Settings → "Internetsiz tertibi synagdan geçir" → new SOS → coded **SMS fallback** screen.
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
npm test            # triage + simulation tests (node:test via tsx)
```

## Backend contract (for the backend teammate)

`src/services/protocol.ts` defines every message. In short:

- Patient → server: `call.create`, `call.watch`, `call.message`, `call.worsened`, `call.cpr_started`, `call.cancel`
- Volunteer → server: `volunteer.register` (profile, position, available), `volunteer.respond`, `volunteer.aed_picked`, `volunteer.arrived`
- Server → patient: `call.updated` (a `PatientCallView` — no crew/volunteer identities)
- Server → volunteer: `volunteer.alert` (location, category, priority only), `volunteer.mission`, `volunteer.released`

## Known limits (say them honestly on stage)

- Alerts reach volunteers while the app is open. Background push needs a development build (`eas build --profile development`) + expo-notifications — roadmap.
- A phone cannot send SMS silently; the user taps send.
- ETAs are straight-line estimates × 1.35, not live traffic.
- The ambulance number for SMS (`EMERGENCY_SMS_NUMBER` in `src/core/sms.ts`) is set to `03` — confirm with the organisers.
- The QR card contains the demo data itself; production would store only an opaque ID.
