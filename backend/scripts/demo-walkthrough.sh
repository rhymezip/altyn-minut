#!/usr/bin/env bash
# Altyn Minut: the concept's live demo script, step by step, as every device, in Turkmen.
# Rehearsal and acceptance check for the stage on 15 December 2026. Fictional demo data only.
#
#   API=http://127.0.0.1:3001 ./scripts/demo-walkthrough.sh      # stage speed (scenario.simulation.recommendedSpeed)
#   SPEED=20 ./scripts/demo-walkthrough.sh                        # quick check, about 30 s of simulation
#
# Needs: bash, curl, node. Resets the demo first (POST /api/demo/reset, so DEMO_RESET must not be 0).
# Exits non-zero on the first failed step and prints what the server answered.
set -euo pipefail

API=${API:-http://127.0.0.1:3001}
PIN=${PIN:-2026}
LANG_CODE=tk
TMP=$(mktemp -d)
# Keep the failing status: bash 3.2 would otherwise exit with the trap's own status.
trap 'status=$?; rm -rf "${TMP}"; exit ${status}' EXIT

STEP=''
fail() {
  printf '\n  ✗ ŞOWSUZ (%s): %s\n' "${STEP}" "$1" >&2
  exit 1
}
say() { printf '  %s\n' "$*"; }
step() {
  STEP=$1
  printf '\n▶ %s\n' "$1"
}

# json '<JS expression over d>' < body  -> prints the value (strings raw, everything else as JSON).
json() {
  node -e '
    const input = require("fs").readFileSync(0, "utf8");
    const d = JSON.parse(input || "null");
    const value = new Function("d", `return (${process.argv[1]});`)(d);
    process.stdout.write(typeof value === "string" ? value : JSON.stringify(value ?? null));
  ' "$1"
}

# api METHOD PATH [TOKEN] [JSON] [EXTRA_HEADER]  -> sets STATUS and BODY.
api() {
  local method=$1 path=$2 token=${3:-} data=${4:-} extra=${5:-}
  local args=(-sS -o "${TMP}/body" -w '%{http_code}' -X "${method}" -H "Accept-Language: ${LANG_CODE}")
  [[ -n ${token} ]] && args+=(-H "Authorization: Bearer ${token}")
  [[ -n ${data} ]] && args+=(-H 'Content-Type: application/json' --data "${data}")
  [[ -n ${extra} ]] && args+=(-H "${extra}")
  STATUS=$(curl "${args[@]}" "${API}${path}") || fail "serwere birigip bolmady: ${API}${path}"
  BODY=$(cat "${TMP}/body")
}
expect_status() {
  [[ ${STATUS} == "$1" ]] || fail "HTTP ${STATUS}, garaşylýan $1. Jogap: ${BODY}"
}
# check '<JS expression over d that must be true>' 'what it proves'
check() {
  local result
  result=$(printf '%s' "${BODY}" | json "Boolean($1)") || fail "JSON okalmady: ${BODY}"
  [[ ${result} == true ]] || fail "$2 — barlag: $1. Jogap: $(printf '%s' "${BODY}" | head -c 600)"
  say "✓ $2"
}
field() { printf '%s' "${BODY}" | json "$1"; }

# Session tokens per actor in plain variables (TOKEN_patient_1, ...): macOS ships bash 3.2 without associative arrays.
login() {
  api POST /api/demo/session '' "{\"actorId\":\"$1\",\"pin\":\"${PIN}\",\"lang\":\"${LANG_CODE}\"}"
  expect_status 200
  printf -v "TOKEN_${1//-/_}" '%s' "$(field 'd.token')"
}
tok() {
  local name="TOKEN_${1//-/_}"
  printf '%s' "${!name}"
}

started_at=$(date +%s)
printf 'Altyn Minut · sahna demosynyň synagy · %s\n' "${API}"
printf 'Toslama demo maglumatlary. Diňe karar goldawy: karary dispetçer we lukmançylyk işgäri berýär.\n'

step '1. Rol sahypasy: serwer, sahna ssenariýasy, enjamlar girýär'
api GET /health; expect_status 200
api GET /api/demo/scenario; expect_status 200
SCENARIO=${BODY}
check 'd.synthetic === true && d.labels.fictional.text === "Toslama demo maglumatlary"' 'ssenariý toslama maglumat diýip bellenen'
check 'Array.isArray(d.map.bounds) && Number.isInteger(d.map.zoom)' "karta: merkez $(field 'd.map.center.join(", ")'), zoom $(field 'd.map.zoom')"
say "Karar goldawy: $(field 'd.labels.decisionSupport.text')"
SPEED=${SPEED:-$(field 'd.simulation.recommendedSpeed')}
STAGE=$(field 'JSON.stringify(d.stageLocation)')
TRIAGE=$(field 'JSON.stringify(d.triageAnswers)')
VITALS=$(field 'JSON.stringify(d.vitals)')
P=$(field 'd.actors.patient'); V1=$(field 'd.actors.volunteerCpr'); V2=$(field 'd.actors.volunteerAed')
D=$(field 'd.actors.dispatcher'); DRV=$(field 'd.actors.driver'); M=$(field 'd.actors.medic'); H=$(field 'd.actors.hospital')
BRIGADE=$(field 'd.brigadeId')
HIST_FIRST=$(field 'd.history.firstName'); HIST_LAST=$(field 'd.history.lastName'); HIST_ID=$(field 'd.history.demoId')
for actor in "${P}" "${V1}" "${V2}" "${D}" "${DRV}" "${M}" "${H}"; do login "${actor}"; done
say "✓ 7 enjam girdi (PIN ${PIN}, dil ${LANG_CODE}): ${P}, ${V1}, ${V2}, ${D}, ${DRV}, ${M}, ${H}"
api POST /api/demo/reset "$(tok "${D}")" '{}'; expect_status 200
say '✓ demo täzeden başlandy (POST /api/demo/reset)'

step '2. Näsag: «Tiz kömek çagyr» → ýürek → huşsuz → dem almaýar → ugrat'
BODY_CASE=$(node -e 'const t=JSON.parse(process.argv[1]); console.log(JSON.stringify({...t, location: JSON.parse(process.argv[2]), locationConsent: true}))' "${TRIAGE}" "${STAGE}")
api POST /api/cases "$(tok "${P}")" "${BODY_CASE}" "Idempotency-Key: walkthrough-$(date +%s)-${RANDOM}"
expect_status 201
CASE=$(field 'd.id'); C="/api/cases/${CASE}"
check 'd.priority === "P1" && d.suspectedArrest === true' "ileri tutulyş P1, ýüregiň durmagyna güman"
say "Sebäp: $(field 'd.triageReason')"

step '3. Dispetçeriň kartasynda gyzyl çagyryş, iki meýletinçiniň telefony jaňlaýar'
api GET "${C}" "$(tok "${D}")"; expect_status 200
check 'd.invitations.length >= 2 && d.invitations.length <= 4' "çagyrylan meýletinçiler: $(field 'd.invitations.map(i => i.distanceM + " m").join(", ")')"
api GET "${C}" "$(tok "${V1}")"; expect_status 200
check 'd.volunteer.state === "invited" && /^\d+ m$/.test(d.volunteer.distance)' "${V1} telefonunda: «$(field 'd.volunteer.instruction')»"
check 'd.triageReason === undefined && d.messages === undefined' 'meýletinçi näsagyň şahsy we lukmançylyk maglumatyny görmeýär'

step '4. Meýletinçi 1 kabul edýär (CPR), meýletinçi 2 kabul edýär (AED arkaly)'
api POST "${C}/accept" "$(tok "${V1}")" '{}'; expect_status 200
check 'd.volunteer.assignment === "cpr"' "${V1}: $(field 'd.volunteer.instruction')"
api POST "${C}/accept" "$(tok "${V2}")" '{}'; expect_status 200
check 'd.volunteer.assignment === "aed" && d.responders[0].route.length === 3' "${V2}: $(field 'd.volunteer.instruction') Ugur AED arkaly, $(field 'd.responders[0].etaMinutes') min (bahalandyryş)"
api GET "${C}" "$(tok "${P}")"; expect_status 200
check 'd.volunteerSupport.count === 2 && !/volunteer-\d/.test(JSON.stringify(d))' "näsagyň ekrany: «$(field 'd.volunteerSupport.text')» (kimlik ýok)"

step '5. Dispetçer: teklip edilýän brigada → bir basyşda tassyklamak'
api GET "${C}/recommendation" "$(tok "${D}")"; expect_status 200
check "d.options[0].brigadeId === '${BRIGADE}' && d.options[0].profileMatch && d.estimate" "teklip: $(field 'd.options[0].reason')"
BRIGADE_LABEL=$(field 'd.options[0].label')
say "$(field 'd.decisionSupport')"
api POST "${C}/dispatch" "$(tok "${D}")" "{\"brigadeId\":\"${BRIGADE}\"}"; expect_status 200
check 'd.status === "dispatched"' "${BRIGADE_LABEL} ugradyldy (ulgam özbaşdak ugratmaýar, dispetçer tassyklady)"

step "6. Simulýasiýa (tizlik ${SPEED}): meýletinçiler tiz kömekden öň ýetýär"
api POST /api/demo/simulation "$(tok "${D}")" "{\"caseId\":\"${CASE}\",\"action\":\"start\",\"speed\":${SPEED}}"; expect_status 200
LIMIT=$(( $(printf '%s' "${SCENARIO}" | json 'd.simulation.secondsAtSpeed1.ambulance') / SPEED + 60 ))
sim_start=$(date +%s); last_line=''; arrivals='{}'
while :; do
  api GET "${C}" "$(tok "${P}")"; expect_status 200
  elapsed=$(( $(date +%s) - sim_start ))
  line=$(field 'd.responders.map(r => `${r.label}: ${r.arrived ? "ýetdi ✓" : r.etaMinutes + " min"}`).join(" · ")')
  [[ ${line} != "${last_line}" ]] && say "t+${elapsed} s · ${line}" && last_line=${line}
  arrivals=$(printf '%s' "${BODY}" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")); const seen = JSON.parse(process.argv[1]);
    for (const r of d.responders) if (r.arrived && seen[r.markerId] === undefined) seen[r.markerId] = Number(process.argv[2]);
    console.log(JSON.stringify(seen));' "${arrivals}" "${elapsed}")
  done_all=$(field 'd.responders.length >= 3 && d.responders.every(r => r.arrived)')
  [[ ${done_all} == true ]] && break
  (( elapsed > LIMIT )) && fail "simulýasiýa ${LIMIT} s içinde gutarmady"
  sleep 1
done
check "d.simulation && d.simulation.labelCode === 'label.simulation'" "ekranda bellik: «$(field 'd.simulation.label')»"
BODY=${arrivals}
check 'd["cpr-1"] <= d["ambulance"] && d["aed-2"] <= d["ambulance"]' "meýletinçiler tiz kömekden öň ýetdi (CPR t+$(field 'd["cpr-1"]') s, AED t+$(field 'd["aed-2"]') s, tiz kömek t+$(field 'd.ambulance') s)"
api GET "/api/audit?caseId=${CASE}" "$(tok "${D}")"; expect_status 200
check 'd.entries.findIndex(e => e.detail && e.detail.status === "cpr_started") < d.entries.findIndex(e => e.action === "crew_status" && e.detail.status === "arrived")' 'audit: YÝR tiz kömek gelmezden öň başlandy'

step '7. Lukman planşeti; sürüjiniň ekrany diňe ugur; demo hassahana taryhy'
api GET "${C}" "$(tok "${DRV}")"; expect_status 200
check 'd.category === undefined && d.vitals === undefined && d.responders.length === 1 && d.responders[0].responder === "ambulance"' 'sürüji: diňe ýer, reňk, ugur we ýagdaý — lukmançylyk maglumaty ýok'
api POST "${C}/history/search" "$(tok "${M}")" "{\"firstName\":\"${HIST_FIRST}\",\"lastName\":\"${HIST_LAST}\"}"; expect_status 200
check 'd.result === "single"' "gözleg «${HIST_FIRST} ${HIST_LAST}»: $(field 'd.message')"
api POST "${C}/history/confirm" "$(tok "${M}")" "{\"demoId\":\"${HIST_ID}\",\"consent\":true}"; expect_status 200
check 'd.label === "Toslama demo maglumatlary" && d.entries.some(e => e.kind === "visit" && e.date === "2026-10-12")' "$(field 'd.label'): $(field '(e => `${e.date}, ${e.source}, ${e.department}, ${e.reason}`)(d.entries.find(e => e.kind === "visit"))')"

step '8. Hassahana: kardiologiýa merkezi saýlanýar; mümkinçilik öçürilse saýlaw başga hassahana geçýär'
api GET "${C}/hospital-recommendation" "$(tok "${M}")"; expect_status 200
check "d.recommended.hospitalId === '${H}'" "teklip: $(field 'd.recommended.reason')"
HOSPITAL_LABEL=$(field 'd.recommended.label')
api POST "${C}/pre-alert" "$(tok "${M}")" "{\"hospitalId\":\"${H}\"}"; expect_status 200
check 'd.status === "pre_alerted"' "${HOSPITAL_LABEL}: öňünden duýduryş ugradyldy"
api POST /api/hospitals/me/capabilities "$(tok "${H}")" '{"capabilities":{"cardiology":false,"icu":false}}'; expect_status 200
say "${HOSPITAL_LABEL}: kardiologiýa we janlandyryş öçürildi (galan mümkinçilikler: $(field 'd.capabilityLabels.join(", ")'))"
api GET "${C}/hospital-recommendation" "$(tok "${D}")"; expect_status 200
check "d.recommended && d.recommended.hospitalId !== '${H}'" "teklip göçdi: $(field 'd.recommended.reason')"
api POST /api/hospitals/me/capabilities "$(tok "${H}")" '{"capabilities":{"cardiology":true,"icu":true}}'; expect_status 200
api GET "${C}/hospital-recommendation" "$(tok "${D}")"; expect_status 200
check "d.recommended.hospitalId === '${H}'" 'mümkinçilikler yzyna açyldy, teklip yzyna gaýtdy'

step '9. Lukman görkezijileri girizýär → NEWS2 = 8, ýokary howp → «Taýýar» → maşgala habary'
api POST "${C}/vitals" "$(tok "${M}")" "${VITALS}"; expect_status 200
check 'd.vitals.news2.total === 8 && d.vitals.news2.risk === "high"' "NEWS2 = $(field 'd.vitals.news2.total'), $(field 'd.vitals.news2.riskLabel') howp"
api POST "${C}/history/share" "$(tok "${M}")" "{\"entryIds\":[\"${HIST_ID}/1\"]}"; expect_status 200
api GET "${C}" "$(tok "${H}")"; expect_status 200
check 'd.vitals.news2.total === 8 && d.location === undefined && d.history.entries.length === 1' "hassahana kartasy: NEWS2 8, taýýarlyk $(field 'd.readinessLabels.join(", ")'), ýetiş $(field 'd.hospitalEtaMinutes.minutes') min (bahalandyryş); näsagyň ýeri görünmeýär"
api POST "${C}/ready" "$(tok "${H}")" '{}'; expect_status 200
api GET "${C}" "$(tok "${M}")"; expect_status 200
check 'd.status === "ready"' 'lukman görýär: «Taýýar, garaşýarys ✓»'
api GET "${C}" "$(tok "${D}")"; expect_status 200
check 'd.status === "ready"' 'dispetçer görýär: «Taýýar, garaşýarys ✓»'
api POST "${C}/family-notification" "$(tok "${M}")" '{"consent":true}'; expect_status 200
check '!/NEWS2|P1|ýürek/.test(d.smsText)' "maşgala SMS taslamasy: «$(field 'd.smsText')»"
say "$(field 'd.note')"

step '10. Oflaýn: täze çagyryş → SMS kody → tor gelende sinhronlamak → «SMS» belgisi'
OFFLINE='{"category":"trauma","conscious":"yes","breathing":"difficult","redFlag":"no","location":'"${STAGE}"'}'
api POST /api/cases/sms-code "$(tok "${P}")" "${OFFLINE}"; expect_status 200
check 'd.number === "03" && d.numberNeedsVerification === false && /^AM T P2 /.test(d.text)' "SMS: «$(field 'd.text')» → $(field 'd.number') (tiz kömek belgisi)"
say "$(field 'd.humanText')"
CREATED_OFFLINE=$(node -e 'console.log(new Date(Date.now() - 60000).toISOString())')
SYNC=$(node -e 'const o=JSON.parse(process.argv[1]); console.log(JSON.stringify({...o, locationConsent: true, createdOffline: process.argv[2]}))' "${OFFLINE}" "${CREATED_OFFLINE}")
api POST /api/cases/sync "$(tok "${P}")" "${SYNC}" "Idempotency-Key: walkthrough-sms-$(date +%s)-${RANDOM}"; expect_status 201
SMS_CASE=$(field 'd.id')
api GET "/api/cases/${SMS_CASE}" "$(tok "${D}")"; expect_status 200
check 'd.source === "sms" && d.createdOffline' "dispetçeriň nobatynda «SMS» belgili çagyryş ($(field 'd.priority'))"
api POST "/api/cases/${SMS_CASE}/cancel" "$(tok "${D}")" '{"reason":"Demo: oflaýn synag çagyryşy"}'; expect_status 200
say '✓ synag SMS çagyryşy sebäp bilen ýatyryldy'

step '11. Çagyryş ýapylýar → analitika täzelenýär; meýletinçi jemleme ekranyny görýär'
api POST "${C}/close" "$(tok "${D}")" '{}'; expect_status 200
check 'd.status === "closed" && d.location === undefined && d.responders === undefined' 'çagyryş ýapyldy, ýer paýlaşmak duruzyldy'
api GET "${C}" "$(tok "${P}")"; expect_status 200
check 'd.locationSharingEnded && d.location === undefined' "näsaga: «$(field 'd.locationSharingEnded.text')»"
api GET /api/analytics "$(tok "${D}")"; expect_status 200
check 'd.cprBeforeAmbulance.percent === 100' "analitika: tiz kömekden öň CPR $(field 'd.cprBeforeAmbulance.percent') %, AED-e çenli $(field 'String(d.volunteers.timeToAed.medianSeconds).replace(".", ",")') s"
api GET "${C}" "$(tok "${V1}")"; expect_status 200
check 'd.debrief && d.volunteer.instruction === undefined' "meýletinçi: «$(field 'd.debrief.thanks')» $(field 'd.debrief.supportContact')"
api POST "${C}/debrief" "$(tok "${V1}")" '{"wellbeing":"ok"}'; expect_status 200
check 'd.debrief.wellbeing === "ok"' 'meýletinçiniň ýagdaýy bellenildi'

step 'Karta gatlaklary we hasabat'
api GET /api/map/layers "$(tok "${D}")"; expect_status 200
check 'd.brigades.every(b => b.availability === "free") && d.volunteers.every(v => !/volunteer-\d/.test(v.markerId))' "dispetçer kartasy: $(field 'd.brigades.length') brigada, $(field 'd.hospitals.length') hassahana, $(field 'd.aeds.length') AED, $(field 'd.volunteers.length') meýletinçi (kimliksiz)"
api GET /api/map/layers "$(tok "${V2}")"; expect_status 200
check 'd.aeds.length > 0 && d.brigades.length === 0 && d.volunteers.length === 0' 'meýletinçi kartasy: diňe AED nokatlary'
say '12. CPR türgenleşik tertibi diňe frontend ekranydyr (backend gerek däl).'

printf '\n✓ Demo ssenariýasy doly geçdi · %s s · çagyryş %s\n' "$(( $(date +%s) - started_at ))" "${CASE}"
