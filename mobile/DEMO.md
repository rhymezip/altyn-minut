# Altyn Minut — live demo script (about 3 minutes)

The story you show: **someone collapses → a passer-by presses SOS → trained volunteers nearby start CPR and bring a
defibrillator before the ambulance arrives → the hospital is ready when the patient gets there.**

## What you need

| Device | Role | Who holds it |
|---|---|---|
| Laptop | Backend + Expo + **stage console** (plays dispatcher, medic, hospital) | Teammate A |
| Phone 1 | **Patient / caller** (mirrored to the projector) | Presenter |
| Phone 2 | **Volunteer 1** (does CPR) | Teammate B |
| Phone 3 | **Volunteer 2** (brings the AED) | Teammate C, or a judge |
| Own Wi-Fi router | All devices on it. Venue Wi-Fi often blocks phone ↔ laptop traffic | — |

Also bring chargers, a screen-mirroring cable or app for Phone 1, and a **backup screen recording** of a full run.

## 30 minutes before

**Laptop, terminal 1: backend** (in `backend`):

```bash
# Docker yoksa: ayrı terminalde yerel PostgreSQL (README'deki "Seçenek 2")
postgres -D pgdata -p 54329 -c listen_addresses=127.0.0.1
```

```bash
npm start
```

with `HOST=0.0.0.0`. On Windows PowerShell: `$env:HOST="0.0.0.0"; npm start`. Allow Node through the firewall.

**Laptop, terminal 2: app** (in `mobile`):

```bash
npx expo start -c
```

**Laptop, terminal 3: stage console** (in `mobile`):

```bash
npm run stage
```

Type `r` + Enter once to start from a clean demo.

**On all three phones:** open Expo Go and scan the QR code. Under the app title there must be **no** status line
(no "Simulýasiýa" / "Serwer elýeterli däl"). Then **⚙ → tap "Wersiýa" 5 times → "Hemişe demo ýerleşişini ulan" ON**.
This places calls at the backend's stage point, where the demo volunteers are.

**Phones 2 and 3 (volunteers):** home → **Men meýletinçi** → enter a name, choose *Talyp*, certificate date in the future
→ sign in with **Hasap ID** `volunteer-1` (Phone 2) / `volunteer-2` (Phone 3), **PIN** `2026` → **Hasaba al**.
Keep **"Häzir kömek edip bilerin"** ON and leave the app open on that screen.

**Phone 1 (patient):** nothing to sign in. Optional: fill in **Lukmançylyk ID** so the medic receives blood type and allergies.

**Laptop, terminal 4 (check):** in `backend`, run `npm run preflight`. Every line must be ✔ ("Sahna taýýar!"); it prints the address phones and the projector use.

**Projector:** open the web panel at the printed address, sign in as `dispatcher-1` (PIN 2026), open **Sahna ekrany** and press `F` for full screen. It shows the map and a live race: volunteers vs the ambulance, and announces **"Altyn minut — CPR started X:XX before the ambulance"** the moment CPR starts. Leave it on the projector for the whole run.

Do one full rehearsal, then type `r` in the stage console.

## The run

| # | You do | Audience sees | You say (short) |
|---|---|---|---|
| 1 | Phone 1: **Maňa kömek gerek** → big **SOS** | Pulsing SOS button | "A man collapses in the street. Anyone can call in 3 taps, with no need to explain the address." |
| 2 | Answer: **Ýürek** → **Ýok** (not conscious) → **Dem almaýar** (not breathing) | Call sent, red status card, CPR instructions | "The app does picture-based triage. The server marks it P1, suspected cardiac arrest." |
| 3 | Phones 2 and 3 ring at once | Full-screen red alert with distance | "Trained volunteers within 800 m are alerted at the same moment as the ambulance service." |
| 4 | Phone 2: **Barýaryn** · Phone 3: **Barýaryn** | Phone 2 gets the CPR task, Phone 3 gets **go to the AED first** | "The first one goes straight to the patient to start CPR. The second picks up the nearest defibrillator." |
| 5 | Stage console: `1` | Patient sees **ambulance ~N min** and a moving map | "The dispatcher confirms the recommended reanimation brigade with one click." |
| 6 | Stage console: `2` · Phone 1: tap **Gapy açyk** | Two-way quick messages | "Patient and dispatcher talk without a voice call, which helps deaf users or anyone who can't speak." |
| 7 | Phone 3: **Defibrilliatory aldym** · Phone 2: **Ýetip geldim** | Patient sees "CPR started" before the ambulance | "**This is the golden minute.** CPR started before the ambulance arrived." |
| 8 | Stage console: `3` | Patient: **Hassahana äkidilýär** · volunteers released with a thank-you and wellbeing check | "The medic pre-alerts the right hospital (cardiology), and the emergency room prepares before arrival." |
| 9 | Stage console: `4`, then `5` | Call closed, location sharing stops | "When the call is closed, location tracking stops automatically. We store the minimum data." |

Type `r` before the next run.

## If you have extra time (pick one or two)

- **No internet:** ⚙ → developer options → **Internetsiz tertibi synagdan geçir** ON → make a call → the app prepares a coded
  SMS (`AM H P1 37.93800,58.39500 C0 B0 R1`, the backend's official format). Switch it OFF and the call syncs to the server.
- **QR Medical ID:** Phone 1 → Lukmançylyk ID → show the QR. Phone 2 → *QR kody skanirle* → call for that person:
  the backend reads the sticker (same `AM1:` format) and the medic gets blood type and allergies.
- **Stroke check:** home → **Insult barlagy** → FAST questions → P1 stroke call.
- **CPR training:** volunteer → **YÝR okuwy** → tap the rhythm, and the app tells you if you are too slow or too fast. Let a judge try.
- **Can't speak:** toggle **Gürläp bilemok** before SOS, and the dispatcher knows to text instead of calling.

## If something goes wrong

| Problem | Fix |
|---|---|
| Phone shows "Serwer elýeterli däl" | Backend not running or not on `HOST=0.0.0.0`, firewall, or phone on another Wi-Fi. Started Expo with `--tunnel`? Then set `EXPO_PUBLIC_API_URL=http://<laptop-ip>:3001` in `mobile/.env` and restart Expo |
| Volunteers don't ring | Demo location not ON on Phone 1; volunteer not signed in or "Häzir" OFF; type `r` and retry |
| Stage console says "No open call" | Press SOS on Phone 1 first |
| Anything else | Type `r`, restart the run. Last resort: play the backup recording |

## Honest lines for the judges (rule 8.4)

- The ambulance movement is **simulated**, and all people and medical data are **synthetic**.
- Dispatcher, ambulance and hospital screens are played from the stage console, or shown live in the web panel at `http://<laptop-ip>:3001/` (dispatcher-1, medic-1, hospital-1, PIN 2026). The backend logic behind them is real.
- Volunteers only get alerts while the app is open; background push needs a store build.
- Before real use: medical, legal and security review, and integration with the 03 ambulance system.
