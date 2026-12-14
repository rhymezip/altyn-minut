# API rehberi

Temel adres yerel geliştirmede `http://127.0.0.1:3001`. Korunan uçlara `Authorization: Bearer <token>` gönderin. JSON gövdesi olan isteklerde `Content-Type: application/json` kullanın. Token bir **JWT**'dir (HS256, `header.payload.signature`). İstemci onu opak bir Bearer değeri olarak taşır, içini okumak zorunda değildir. Süresi 12 saattir. İmza anahtarı `JWT_SECRET` ortam değişkeninden (en az 32 karakter) veya ilk açılışta üretilip veritabanında (`server_secrets`) saklanan anahtardan gelir. Bu yüzden **backend yeniden başlasa da oturumlar düşmez**. Sunucu her istekte imzayı, süreyi ve hesabın durumunu denetler: hesap kapatılırsa, PIN değişirse veya `POST /api/session/logout-all` çağrılırsa hesabın `token_version` değeri artar, eski bütün token'lar 401 alır ve açık WebSocket bağlantıları `1008` ile kapanır. Durumsuz olduğu için oturum sayısı sınırı yoktur, bir cihazdaki giriş döngüsü diğer cihazları etkilemez.

Sahne akışının tamamı `backend/scripts/demo-walkthrough.sh` ile Türkmence bir döküm halinde prova edilir (bash, curl ve node). Betik önce demoyu sıfırlar, her adımı ilgili cihazın oturumuyla çalıştırır ve ilk başarısız adımda sıfırdan farklı kodla çıkar. `SPEED=20` hızlı kontrol, varsayılan sahne hızıdır.

| Ortam değişkeni | Varsayılan |
| --- | --- |
| `HOST` | `127.0.0.1` |
| `PORT` | `3001` |
| `DATABASE_URL` | `postgres://altyn:altyn_demo@127.0.0.1:54329/altyn_minut` |
| `CORS_ORIGIN` | `http://localhost:5173`, `http://127.0.0.1:5173` |
| `EMS_SMS_NUMBER` | `03` (Türkmenistan'da ambulans numarası, ekip doğruladı) |
| `DEMO_RESET` | `1`. `0` ise `POST /api/demo/reset` 403 döner |
| `DEMO_SIMULATION` | `1`. `0` ise `POST /api/demo/simulation` 403 döner |
| `JWT_SECRET` | Yok. Verilirse en az 32 karakter; verilmezse ilk açılışta üretilip veritabanında saklanır |
| `PANEL_DIR` | `frontend/`. Web paneli backend'in kendisi sunar (`http://<host>:3001/`) |
| `SMS_GATEWAY_URL` | Yok. Android "SMS Gateway for Android" telefonunun yerel adresi, ör. `http://192.168.1.20:8080` |
| `SMS_GATEWAY_USER`, `SMS_GATEWAY_PASSWORD` | Telefondaki uygulamanın gösterdiği kullanıcı ve parola |
| `SMS_GATEWAY_FORMAT` | `textMessage` (güncel uygulama). Eski sürümler için `message` |
| `SMS_WEBHOOK_SECRET` | Yok. En az 16 karakter; gelen SMS webhook'u `?secret=` ile bunu taşımalıdır |
| `SMS_WEBHOOK_SIGNING_KEY` | İsteğe bağlı. Verilirse `X-Signature` (HMAC-SHA256, gövde + `X-Timestamp`) doğrulanır |

`EMS_SMS_NUMBER`, `DEMO_RESET` ve `DEMO_SIMULATION` başlangıç değerleridir; super admin bunları panelden (`/api/admin/settings`) değiştirebilir. Ortamda `0` verilen bir anahtar panelden açılamaz.

`backend/.env.example` örnek ortam dosyasıdır. `backend/.env` içindeki ayarlar başlatma, şema geçişi ve test komutlarında yüklenir. Kabukta tanımlanan değişkenler önceliklidir. `CORS_ORIGIN` değişkeni verilirse varsayılan listenin yerini alır. Birden çok origin değerini virgülle ayırın.

## Demo aktörleri

Fixture hesapların PIN'i `2026`; super admin bir hesaba kendi PIN'ini verebilir (scrypt ile saklanır, hiçbir yanıtta dönmez). Sahne senaryosundaki cihaz eşlemesi `GET /api/demo/scenario` ile alınır, arayüzde sabit yazılmaz.

| Rol | Aktör kimlikleri |
| --- | --- |
| `patient` | `patient-1`, `patient-2` |
| `volunteer` | `volunteer-1` … `volunteer-9` (`volunteer-5` sertifikası süresi dolmuş, `volunteer-6` doğrulanmamış, `volunteer-7` en uzak geçerli, `volunteer-8` ve `volunteer-9` 800 m dışında) |
| `dispatcher` | `dispatcher-1` |
| `driver` | `driver-1` … `driver-5` (`driver-N` yalnız `brigade-N` ekibine bağlı) |
| `medic` | `medic-1` … `medic-5` (`medic-N` yalnız `brigade-N` ekibine bağlı) |
| `hospital` | `hospital-1`, `hospital-2`, `hospital-3` (açık eşleme: aktör → tesis) |
| `admin` | `admin-1`: dispeçerin operasyon görünümünü yalnız okur (hasta–dispeçer mesajları hariç), analitik, audit, gönüllü kaydı |
| `superadmin` | `superadmin-1`: admin'in her şeyi, ek olarak hesaplar, ayarlar, SMS ağ geçidi, demo sıfırlama ve simülasyon |
| sistem | `sms-inbox`: SMS ile gelen çağrıların sahibi hasta hesabı, giriş yapamaz |

Aşağıdaki gövde `POST /api/demo/session` için örnektir.

```json
{"actorId":"patient-1","pin":"2026","lang":"tk"}
```

`lang` isteğe bağlıdır (`tk`, `ru`, `en`) ve oturumun dilini belirler. Geçersiz değer `400` döner.

Örnek yanıt gövdesi.

```json
{"token":"<jwt>","tokenType":"Bearer","actor":{"id":"patient-1","role":"patient"},"displayName":null,"lang":"tk","expiresAt":"2026-12-13T05:00:00.000Z"}
```

## Endpoint tablosu

| Yöntem ve yol | Gövde | Erişim ve sonuç |
| --- | --- | --- |
| `GET /health` | | Sağlık kontrolü: `{status, mode, database}`. PostgreSQL cevap vermezse `503` ve `status: degraded` |
| `POST /api/demo/session` | `{actorId, pin, lang?}` | Oturum açar, JWT döner. Kapatılmış hesap doğru PIN ile `403 error.account_disabled`, yanlış PIN veya bilinmeyen hesap `401` |
| `POST /api/auth/request-code` | `{phone}` | Telefonla giriş 1. 6 haneli kod üretir ve **backend'in çalıştığı terminale** basar (lokal demo, SMS yok). Yanıtta kod asla yoktur: `{sent, channel: "terminal", phone, expiresAt, expiresInSeconds}`. Numara başına 10 dakikada en çok 5 kod (`429 error.code_rate`) |
| `POST /api/auth/verify` | `{phone, code, lang?, register?}` | Telefonla giriş 2. Kod 5 dakika geçerlidir, tek kullanımlıktır, 5 yanlış denemede yanar (`429 error.code_attempts`). Yanlış, süresi dolmuş veya olmayan kod aynı `401 error.code_invalid` döner. Numara bir hesaba bağlıysa o hesaba, değilse yeni bir hasta hesabına (`p-xxxxxxxx`) JWT verir. `register: {role:"volunteer", displayName?, kind, certExpires, location}` verilirse yeni numara için **gönüllü** hesabı (`v-xxxxxxxx`, davet listesine girer) açılır; numara gönüllü olmayan bir hesaba bağlıysa `409 error.phone_not_volunteer`. Yanıt oturum gövdesi + `created` |
| `POST /api/volunteers/me` | `{location?, available?}` | Gönüllü kendi bekleme konumunu ve "şu an yardım edebilirim" durumunu günceller; yanıtta `alertable` |
| `GET /api/session` | | Geçerli oturum: `{actor, displayName, lang, expiresAt}` |
| `POST /api/session/logout-all` | Boş | Hesabın bütün token'larını iptal eder, açık WebSocket'leri kapatır |
| `GET /api/demo/scenario` | | Herkese açık. Sahne konumu, açılış harita görünümü (`map`), dürüstlük etiketleri (`labels`), cihaz aktörleri, arrest cevapları, NEWS2 = 8 veren ölçüm örneği (`vitals`), geçmiş araması ve beklenen davetler |
| `GET /api/roster` | | Role uygun ekip, hastane ve AED fixture kayıtları |
| `GET /api/map/layers` | | Role göre statik harita katmanları (aşağıda "Harita") |
| `GET /api/cases` | | Rol ve vaka bağıyla süzülmüş liste |
| `POST /api/cases` | `{category, conscious, breathing, redFlag, location, locationConsent, source?, cantSpeak?, medicalIdConsent?, medicalId?, qrPayload?}` | Hasta kendi vakasını oluşturur. Öncelik ve gönüllü çağrısı sunucuda hesaplanır |
| `POST /api/cases/sms-code` | `{category, conscious, breathing, redFlag, location}` | Hasta, çevrimdışı SMS kodunu alır. Kayıt oluşturmaz |
| `POST /api/cases/sync` | Vaka gövdesi + `createdOffline` | Hasta, çevrimdışı kaydedilen çağrıyı `source: sms` ile gönderir |
| `GET /api/message-presets` | | Rolün hazır mesaj listesi (hasta, dispeçer) |
| `GET /api/analytics` | | Dispeçer, admin, super admin: sayımlar ve audit zamanlarından süreler |
| `GET /api/audit?caseId=` | | Dispeçer, admin, super admin: en yeni 1000 audit kaydı (eskiden yeniye), `truncated` daha eski kayıt atlandığını söyler. `caseId` tam UUID olmalı, aksi halde 400 |
| `POST /api/demo/reset` | Boş | Dispeçer veya super admin: demo verisini sıfırlar ve fixture kayıtlarını yeniden yükler. Hesaplar ve ayarlar kalır. Ayar kapalıysa 403 |
| `GET /api/cases/:id` | | Erişilebilir bir vakanın rol görünümü |
| `POST /api/cases/:id/accept` | Boş | Davet edilen gönüllü çağrıyı kabul eder. Hastane hazır olduktan veya ekip `handover` dedikten sonra `409 error.volunteers_released` |
| `POST /api/cases/:id/decline` | Boş | Davet edilen gönüllü reddeder. Vaka görünümünden kalkar. Tekrar veya kapanmış vakada değişiklik yapmaz, denetime yazılmaz |
| `POST /api/cases/:id/volunteer-status` | `{status}` | Atanan gönüllü: `en_route`, `arrived`, `cpr_started`, `aed_picked`, `aed_arrived`. `aed_arrived` için önce `aed_picked` gerekir (`409 error.aed_not_picked`). Aynı durumun tekrarı 200 döner, ikinci olay ve denetim kaydı yazılmaz |
| `POST /api/cases/:id/debrief` | `{wellbeing}` | Vaka kapandıktan sonra gönüllü: `ok` veya `need_support` |
| `POST /api/cases/:id/worsened` | Boş | Vaka sahibi hasta durumun kötüleştiğini bildirir |
| `POST /api/cases/:id/messages` | `{presetId, number?}` | Hasta veya dispeçer hazır mesaj gönderir |
| `POST /api/cases/:id/crew-status` | `{status}` | Birincil ekibin sürücüsü veya sağlık personeli: `en_route`, `arrived`, `handover`. Yalnız ileri gider (geri adım `409 error.crew_status_order`), aynı durumun tekrarı 200 döner ve denetime yazılmaz |
| `POST /api/cases/:id/cancel` | `{reason}` | Dispeçer kapanmamış vakayı iptal eder, kaynakları serbest bırakır. `reason` kırpılır, 1–280 karakter (`error.cancel_reason`) |
| `POST /api/cases/:id/dispatch` | `{brigadeId}` | Dispeçer ekibi atar. Çift sevk için ikinci (en çok 2) ekip aynı uçla atanır. Meşgul sayılan ekip: kapanmamış bir vakaya bağlı (birincil veya ikincil) ekip |
| `POST /api/cases/:id/location` | `{lat, lng}` | İlişkili katılımcının demo konumunu günceller |
| `POST /api/cases/:id/pre-alert` | `{hospitalId}` | Atanan sağlık personeli bir hastaneye ön bildirim gönderir. `pre_alerted` veya `ready` iken başka hastaneye yönlendirir, durum yeni hastane için `pre_alerted` olur, eski hastane vakayı görmez |
| `POST /api/cases/:id/ready` | Boş | Bildirimi alan hastane hazır olduğunu bildirir |
| `POST /api/cases/:id/close` | Boş | Dispeçer hazır vaka akışını kapatır |
| `GET /api/cases/:id/recommendation` | | Yalnız dispeçer. Boş ekipler için en iyi 3 öneri, gerekçe ve çift sevk önerisi (tahmin), karar desteği cümlesi (`decisionSupport`, `decisionSupportCode`) |
| `GET /api/cases/:id/hospital-recommendation` | | Dispeçer ve birincil ekibin sağlık personeli. En yakın uygun hastane ve ikinci seçenek, karar desteği cümlesi |
| `POST /api/cases/:id/vitals` | `{respiratoryRate?, spo2?, oxygen?, systolicBp?, pulse?, consciousness?, temperature?, patientGroup?, checklist?, notes?}` | Atanan (birincil ekip) sağlık personeli. Kısmi gönderim serbest, en az bir alan gerekir |
| `POST /api/cases/:id/priority` | `{priority, reason}` | Dispeçer önceliği değiştirir. `reason` 1–280 karakter zorunlu, denetim kaydına yazılır |
| `POST /api/cases/:id/history/search` | `{firstName, lastName}` | Atanan sağlık personeli. Yalnız demo kimlikli adaylar döner, tıbbi veri yok |
| `POST /api/cases/:id/history/confirm` | `{demoId, consent:true}` | Geçmiş girdilerini açar (kaynak ve tarihle), onam denetime yazılır |
| `POST /api/cases/:id/history/share` | `{entryIds}` | Seçilen girdileri ön bildirime ekler, hastane yalnız bunları görür. Boş liste paylaşımı kaldırır |
| `POST /api/cases/:id/family-notification` | `{consent:true, send?}` | Hazır SMS metni (yalnız hastane adı, tıbbi ayrıntı yok), denetime yazılır. `send: true` ve acil kişi varsa Android ağ geçidiyle gerçekten gönderilir; yanıtta `delivery: {channel, status}` (`queued`, `failed`, `disabled`, `no_recipient`). Telefon cevap vermese de istek başarılıdır |
| `POST /api/medical-id/qr` | `{medicalId}` | Hasta: QR çıkartması için `AM1:` yükünü üretir (`{payload, format, synthetic, note}`). Kayıt oluşturmaz, yalnız kurgusal veri basılmalıdır |
| `POST /api/cases/:id/medical-id` | `{medicalId, consent:true}` veya `{consent:false}` | Vaka sahibi hasta, kapanmamış vakaya tıbbi kimlik ekler veya onayı geri çekip saklanan veriyi siler. Denetime yazılır (veri yazılmaz) |
| `POST /api/demo/simulation` | `{caseId, action: start\|stop, speed?: 1..20}` | Dispeçer veya super admin: sunucu tarafı hareket simülatörünü başlatır veya durdurur. `DEMO_SIMULATION=0` ise 403 |
| `GET /api/prepositioning?hour=0..23` | | Dispeçer, admin, super admin: saat başına beklenen talep ve boş ekipler için ön konumlandırma önerisi (tahmin, karar desteği) |
| `POST /api/hospitals/me/capabilities` | `{capabilities?: {cardiology: bool, …}, load?}` | Hastane aktörü kendi tesisinin yetkinlik ve yoğunluk durumunu günceller, veritabanında saklanır. Yanıtta çevrilmiş `capabilityLabels` ve `loadLabel` |
| `GET /api/admin/overview` | | Admin, super admin: aktif vakalar, ekipler, hastane yükleri, gönüllü özeti, canlı bağlantılar, son hareketler |
| `GET /api/admin/volunteers` | | Admin, super admin: gönüllü kaydı (doğrulama, sertifika, uygunluk, aktif görev, istatistik) |
| `POST /api/admin/volunteers/:id` | `{verified?, certExpires?, available?}` | Admin, super admin: bir sonraki davetten itibaren geçerlidir, denetime yazılır |
| `GET /api/admin/settings` | | Admin, super admin: `{simulationEnabled, demoResetEnabled, smsNumber, locked, smsGateway}` |
| `POST /api/admin/settings` | `{simulationEnabled?, demoResetEnabled?, smsNumber?}` | Super admin. Sıfırlamada korunur |
| `GET /api/admin/accounts` | | Super admin: hesaplar (`ownPin` yalnız bayrak; PIN veya özet asla dönmez), canlı bağlantı sayısı |
| `POST /api/admin/accounts` | `{id, role: admin\|superadmin\|dispatcher, pin, displayName?, phone?}` | Super admin hesap açar (201). Var olan kimlik 409 |
| `POST /api/admin/accounts/:id` | `{displayName?, pin?, disabled?, phone?}` | Super admin. `phone` hesaba giriş numarası bağlar (`null` kaldırır; başka hesaptaki numara `409 error.phone_taken`). PIN değişikliği ve kapatma o hesabın token'larını iptal eder. Kendini kapatma ve son super admin'i kapatma 409 |
| `GET /api/admin/sms-gateway` | | Super admin: Android telefonunun erişilebilirliği (`/health` yoklaması), webhook yolu, gizli anahtarın tanımlı olup olmadığı |
| `POST /api/sms/inbound?secret=` | SMS Gateway webhook gövdesi | Bearer gerekmez, gizli anahtar gerekir. `sms:received` olayındaki `AM …` kodlu SMS'ten `source: sms` vaka açar (201). Öncelik metindeki değerden değil, cevaplardan sunucuda hesaplanır. Aynı mesaj kimliği tekrar gelirse aynı vaka döner (200). Kod olmayan SMS `200 {accepted:false}` döner, böylece telefon sonsuza dek yeniden denemez. Gönderenin numarası saklanmaz |
| `/api/events` | WebSocket | İlk mesajda oturum (JWT) doğrulanır |

## Dil seçimi ve yerelleştirme

Yarışma kuralı 1.5 gereği resmî dil Türkmencedir. Backend insan tarafından okunan her metni `tk` (varsayılan), `ru` ve `en` dillerinde üretir. Sözlükler `backend/src/i18n/{tk,ru,en}.ts` dosyalarındadır, anahtar kümeleri derleme zamanında ve birim testinde denetlenir. Türkmence ve Rusça metinleri etkinlikten önce ana dili konuşan biri okumalıdır (dosya başlıklarında TODO).

Dil sırası: `?lang=tk|ru|en` sorgu parametresi, oturumun dili (`POST /api/demo/session` içindeki `lang`), `Accept-Language` başlığı (`tk`, `ru`, `en` etiketleri, `q` değerleri gözetilir, `*` ve bilinmeyen etiketler yok sayılır), son olarak `tk`. Geçersiz `?lang=` değeri `400 INVALID_REQUEST` döner. WebSocket için kimlik mesajındaki `lang`, yoksa oturum dili, yoksa `tk`.

Her çevrilen metnin yanında makine okunabilir kod bulunur, böylece arayüz kendi sözlüğüyle de çizim yapabilir:

| Metin | Kod alanları |
| --- | --- |
| Triyaj gerekçesi | `triageReason` + `triageReasonCode` (`triage.p1`, `triage.p1.arrest`, `triage.p2`, `triage.p3`) + `triageReasonFactors` (`triage.factor.*` anahtarları, şablondaki `{factors}` değerini sırayla doldurur) |
| Ekip, hastane, çift sevk gerekçesi | `reason` + `reasonCode` + `reasonParams` |
| NEWS2 | `risk` (kod) + `riskLabel`, `reason` + `reasonCode` |
| Hazır mesajlar | `GET /api/message-presets`: `{id, key, text, numbered?}` (`floor_n` metni `{n}` yer tutucusunu korur). Vakadaki mesajlarda `text` + `textCode` |
| Gönüllü görevi, teşekkür, destek hattı | `instruction` + `instructionCode` + `instructionParams`, `message` + `messageCode`, `debrief.*Code` |
| Hasta destek aşaması | `volunteerSupport.text` + `textCode` (`support.stage.*`) |
| QR tıbbi kimlik | `POST /api/medical-id/qr` yanıtında `note` + `noteCode` (`medid.qr_note`). Doğrulama hataları `messageKey` `medid.*` ve `params` (`label`, `max`, `allowed`…) taşır |
| Ön konumlandırma | `label` + `labelCode` (`prepos.label`), `note` + `noteCode` (`prepos.note`), ilçe adları (`prepos.district.<id>`), öneride `reason` + `reasonCode` (`prepos.reason`) + `reasonParams` |
| Demo geçmişi | `label` + `labelCode`, `message` + `messageCode` (`history.none|several|single`), girdilerde `codes` |
| SMS | `text` (makine kodu, dilden bağımsız), `humanText` + `humanTextCode`; aile SMS'inde `smsText` + `smsTextCode` + `smsTextParams` |
| Harita | işaretçide `label` + `labelCode` + `labelParams` (`marker.*`), katmanlarda `label`, `profileLabel`, `availabilityLabel`, `statusLabel`, `capabilityLabels`, `loadLabel`, `openLabel` |
| Dürüstlük etiketleri | senaryoda `labels.{decisionSupport, fictional, simulation, estimate, routeEstimate}` = `{text, textCode}`, önerilerde `decisionSupport` + `decisionSupportCode`, vaka `simulation.label` + `labelCode`, hastaya `locationSharingEnded` |
| Hata iletileri | `error.message` + `messageKey` + `params` |

Türkmence ve Rusça metinlerde ondalık ayırıcı virgüldür (`0,67 çagyryş`, `8,2 km`), İngilizcede noktadır. `…Params` içindeki sayılar her zaman JSON sayısıdır. Fixture kimlikleri (`brigade-1`, `hospital-1`, `aed-1` …) hiçbir dilde değişmez, yalnız `label`, `locationText` ve `hoursText` çevrilir. Kimlikler kullanıcıya gösterilen cümlelere girmez: ekip gerekçesi `Demo topar 1 · Janlandyryş — 8 min, profil gabat gelýär` biçimindedir. Veritabanında saklanan metin yoktur: gerekçeler ve mesaj metinleri okuma sırasında kayıtlı cevaplardan ve ön ayar kimliklerinden üretilir, şema değişikliği gerekmez.

## Sahne senaryosu

`GET /api/demo/scenario` kimlik gerektirmez. Demo paneli oturum açmadan önce hangi aktörle giriş yapacağını bilmek zorunda olduğu için herkese açıktır. İçinde yalnız fixture verisi vardır, PIN yoktur.

```json
{
  "stageLocation": {"lat": 37.938, "lng": 58.395},
  "map": {"center": [37.9425, 58.3875], "zoom": 12, "bounds": [[37.8915, 58.3365], [37.9935, 58.4385]]},
  "synthetic": true,
  "labels": {"decisionSupport": {"text": "Diňe karar goldawy: …", "textCode": "label.decision_support"},
    "fictional": {"text": "Toslama demo maglumatlary", "textCode": "label.fictional"}, "simulation": {"…": "…"},
    "estimate": {"…": "…"}, "routeEstimate": {"…": "…"}},
  "defaultLanguage": "tk", "languages": ["tk", "ru", "en"],
  "actors": {"patient": "patient-1", "volunteerCpr": "volunteer-1", "volunteerAed": "volunteer-2",
    "dispatcher": "dispatcher-1", "driver": "driver-1", "medic": "medic-1", "hospital": "hospital-1"},
  "brigadeId": "brigade-1",
  "triageAnswers": {"category": "heart", "conscious": "no", "breathing": "no", "redFlag": "unknown"},
  "expected": {"priority": "P1", "suspectedArrest": true, "aedRunner": "volunteer-2", "aedId": "aed-1",
    "invitees": [{"actorId": "volunteer-1", "distanceM": 420}, "…"], "news2": {"total": 8, "risk": "high"}},
  "vitals": {"respiratoryRate": 26, "spo2": 90, "oxygen": true, "systolicBp": 120, "pulse": 88, "consciousness": "A", "temperature": 37},
  "simulation": {"recommendedSpeed": 3, "speedRange": [1, 20], "targetSeconds": 180,
    "secondsAtSpeed1": {"volunteers": [{"actorId": "volunteer-1", "seconds": 216}, "…"], "ambulance": 499},
    "secondsAtRecommendedSpeed": {"volunteers": [{"actorId": "volunteer-1", "seconds": 72}, "…"], "ambulance": 166},
    "volunteersArriveBeforeAmbulance": true},
  "medicalId": {"actorId": "patient-1", "synthetic": true,
    "data": {"bloodType": "A+", "allergies": ["Penisillin"], "chronicConditions": ["Gipertoniýa"], "…": "…"}, "qrPayload": "AM1:…"},
  "prepositioning": {"suggestedHour": 13, "suggestedMoves": 4},
  "history": {"firstName": "Mergen", "lastName": "Demoýew", "demoId": "DEMO-001",
    "entryIds": ["DEMO-001/1", "DEMO-001/2", "DEMO-001/3"]}
}
```

Sahne konumunda (`STAGE_LOCATION`, `backend/src/model.ts`) `volunteer-1` 420 m, `volunteer-4` 500 m, `volunteer-2` 600 m, `volunteer-3` 700 m uzaktadır. `volunteer-7` 770 m ile geçerli ama dördüncüden uzaktır, `volunteer-5` (sertifika süresi dolmuş), `volunteer-6` (doğrulanmamış), `volunteer-8` ve `volunteer-9` (800 m dışında) çağrılmaz. `volunteer-2` açık `aed-1` (7/24) üzerinden yaklaşık 600 m yürür (yaklaşık 5 dk), en yakın ekip yaklaşık 8 dk uzaktadır, bu yüzden ikinci kabul eden AED görevlisi olur.

`simulation` bölümü sahne için hareket simülatörü planıdır. Hız 1'de (gerçek zaman) ilk gönüllü yaklaşık 216 sn (3,6 dk), `volunteer-4` 257 sn, AED koşucusu `volunteer-2` AED üzerinden 316 sn, `volunteer-3` 360 sn sonra varır. `brigade-1` (reanimation, P1, 4,62 km düz çizgi, 33,3 km/s düz çizgi hızı) 499 sn (8,3 dk) sonra varır. Tüm hareketler aynı `speed` katsayısıyla ölçeklendiği için sıralama hiçbir hızda değişmez: gönüllüler ambulanstan önce varır. Yaklaşık 3 dakikalık sahne için `recommendedSpeed = round(499 / 180) = 3`: gönüllüler 72–120 sn, ambulans 166 sn içinde varır (ilk CPR'ın başlamasından ambulansa yaklaşık 94 sn). Simülasyonu ekibi gönderdikten (`dispatch`) sonra başlatın, çünkü ambulans yalnız atanmış vakada hareket eder. `medicalId` bölümü hastanın kurgusal tıbbi kimliğini (Türkmence, `DEMO-001` kaydıyla uyumlu) ve QR çıkartmasının tam yükünü verir (aynı veriyi `POST /api/medical-id/qr` de üretir). `vitals` demo adımı 9'un ölçüm gövdesidir: solunum 26 (3), SpO2 90 (3), oksijen (2), diğerleri normal, NEWS2 = 8, yüksek risk (`expected.news2` hesaplanır, sabit yazılmaz). `map` açılış harita görünümüdür: sahne, ekip üsleri, hastaneler ve AED noktaları %10 kenar payıyla `bounds` içindedir, `zoom` 1024x640 pencere içindir (Leaflet'te `fitBounds(map.bounds)` önerilir). `labels` her ekranın göstermesi gereken karar desteği, kurgusal veri, simülasyon ve tahmin etiketleridir (kural 6.6, 8.4, 6.5). `prepositioning.suggestedHour`, tüm ekipler boşken en çok taşıma önerisi çıkan saattir.

## Vaka komutları

Vaka aşamaları `open → dispatched → pre_alerted → ready → closed`. İlk gönüllü CPR, ikinci AED görevini alır. Farklı iki gönüllü hesabını kullanın. Gönüllü kabulü çağrının aşamasını değiştirmez. Demoda beş ekip vardır (`brigade-1` reanimation, `brigade-2` general, `brigade-3` cardiology, `brigade-4` trauma, `brigade-5` pediatric). ICU yetkinliğine sahip hastane `hospital-1`.

Kabul için çağrı gönüllülere açık olmalı (hastane hazır değil, ekip `handover` demedi), gönüllünün başka aktif görevi olmamalı ve pozisyonlardan biri boş olmalıdır. Kabulü tekrarlayan aynı gönüllü kendi mevcut görev görünümünü alır. Ekip açık veya atanmış vakaya atanır ve bir aktif vaka taşıyabilir. Vaka başına en çok iki ekip atanır (çift sevk). İlk ekip birincil ekiptir (`brigadeId`), ikincisinin ambulans işaretçisi `ambulance2` olur. Klinik yazma işlemlerini yalnız birincil ekibin sağlık personeli yapar. Sağlık personeli atama sonrasında ön bildirim gönderir. Sadece bildirimin gönderildiği hastane hazır komutunu verebilir. Dispeçer hazır durumundaki vakayı kapatabilir. Kapanmış vakada kapatma `error.already_closed`, hazır, ön bildirim ve atama `error.case_closed` ile reddedilir.

Çağrı oluştururken özgün bir `Idempotency-Key` gönderin. Anahtar 1–128 karakterden oluşur. Harf, rakam ve `._:-` karakterleri kullanılabilir. Yeni çağrı `201`, aynı anahtar ve gövdeyle tekrarlanan çağrı `200` döndürür. Ağ hatasından sonra aynı çağrıyı yeniden göndermek gerekirse aynı anahtar ve gövdeyi kullanın. Yeni bir vaka oluşturmak için yeni anahtar üretin. `locationConsent` ancak açık onaydan sonra `true` gönderilir. Aşağıdaki gövde sahne örneğidir.

```json
{
  "category": "heart",
  "conscious": "no",
  "breathing": "no",
  "redFlag": "unknown",
  "location": { "lat": 37.938, "lng": 58.395 },
  "locationConsent": true
}
```

Eski `priority` ve `volunteerAlert` alanları kaldırıldı, gönderilirse `400` döner. İstemci yalnız cevapları gönderir. `conscious` ve `redFlag` için `yes|no|unknown`, `breathing` için `normal|difficult|no|unknown`. `redFlag` kategoriye özgü kırmızı bayrak sorusudur. İsteğe bağlı alanlar: `source` (`app` varsayılan, `qr`, `sms`), `cantSpeak` (varsayılan `false`), `medicalIdConsent` (varsayılan `false`).

Öncelik kuralı: nefes yok, bilinç yok veya kırmızı bayrak evet ise `P1`. Aksi halde herhangi bir `unknown`, zor nefes veya `heart`, `child`, `pregnancy` kategorisi `P2`. Geri kalanı `P3`. `unknown` önceliği hiçbir zaman düşürmez. `suspectedArrest` = bilinç yok ve nefes yok veya bilinmiyor. Bu durumda gönüllü çağrısı başlar. Yanıtta okunabilir `triageReason` ile makine kodu `triageReasonCode` ve `triageReasonFactors` bulunur.

## Rol görünümleri

Vaka listesi `{"cases":[]}` zarfını kullanır. Detay ve başarılı komutlar doğrudan vaka nesnesini döndürür. Her görünümde `id`, `status`, `priority`, `createdAt` ve `updatedAt` bulunur. Zamanlar ISO 8601 biçimindedir. Aşağıdaki diğer alanlar koşula göre eklenir.

| Alan | Göründüğü durum |
| --- | --- |
| `category` | Hasta, gönüllü, dispeçer, sağlık personeli, hastane |
| `volunteerAlert` | Hasta, dispeçer, sağlık personeli |
| `brigadeId` | Ekip atandığında dispeçer, sürücü (kendi ekibi) ve sağlık personeli (birincil ekip) |
| `brigadeIds` | Dispeçer ve sağlık personeli. Atanan ekipler, birincil ilk sırada |
| `suspectedArrest` | Dispeçer, sağlık personeli, hastane. Sütun `cases.suspected_arrest` |
| `vitals` | Yalnız dispeçer, birincil ekibin sağlık personeli ve ön bildirim alan hastane. `{current, patientGroup, updatedAt, news2, history}`. Sürücü, gönüllü, hasta ve ikincil (çift sevk) ekibin sağlık personeli görmez |
| `priorityReviewSuggested` | Dispeçer. NEWS2 yüksek ve öncelik P1 değilse `true` |
| `callCard` | Yalnız birincil ekibin sağlık personeli. `{checklist, notes}` |
| `readiness`, `readinessLabels` | Dispeçer, sağlık personeli, hastane. Kodlar `ecg`, `shock_room`, `trauma_bay`, `pediatric_resus`, `maternity`. `readinessLabels` aynı sırada çevrilmiş etiketlerdir |
| `hospitalEtaMinutes` | `{minutes, estimate:true}` ambulanstan hastaneye tahmini süre. Hastane vaka konumunu görmez |
| `history` | Birincil ekibin sağlık personeli onaylanan kaydı, hastane yalnız paylaşılan girdileri alır. İkincil ekip almaz. `label` her zaman "kurgusal demo verisi" etiketidir (`labelCode: "history.label"`, varsayılan dilde `Toslama demo maglumatlary`). Girdilerde kaynak, bölüm, gerekçe ve metin seçilen dile çevrilir, sözlük anahtarları `codes` alanındadır |
| `hospitalId` | Ön bildirim gönderildiğinde dispeçer, sağlık personeli ve ilgili hastane |
| `location` | Vaka kapanana kadar hasta, davetli veya atanmış gönüllü (serbest bırakılan almaz), dispeçer, sürücü ve sağlık personeli |
| `responders` | Vaka kapanana kadar canlı işaretçiler (aşağıda "Harita"). Hasta, dispeçer ve sağlık personeli hepsini, sürücü yalnız kendi ekibinin ambulansını (`ambulance` veya `ambulance2`), atanmış gönüllü yalnız kendi işaretçisini (rota kendi AED'si üzerinden) alır. Davetli gönüllü ve hastane almaz. İşaretçiler kimlik taşımaz |
| `locationSharingEnded` | Yalnız hasta, vaka kapandığında: `{text, textCode}` (`patient.location_stopped`, "Çagyryş ýapyldy. Ýerleşişiňiz indi paýlaşylmaýar.") |
| `volunteer` | Gönüllü için `{state:"invited",distanceM,distance:"420 m"}`, `{state:"assigned",assignment:"cpr"\|"aed",status,events}` veya üç kabulden, hastane hazır olduktan ya da ekip devrinden sonra `{state:"released",message}`. Açık vakada `instruction`, `instructionCode`, `instructionParams` (davet, CPR veya AED görev metni) bulunur, kapanmış vakada görev metni kalkar ve `debrief` gelir. Serbest bırakılan gönüllüde `message` ve `messageCode`. AED görevinde `aedId` ve `aed` (çevrilmiş etiket, konum metni, saatler) bulunur |
| `suspectedArrest`, `triageReason`, `triageReasonCode`, `triageReasonFactors`, `source`, `cantSpeak`, `medicalIdConsent` | Hasta, dispeçer, sağlık personeli. `triageReason` kayıtlı cevaplardan seçilen dilde yeniden üretilir |
| `triage` | Cevaplar `{conscious, breathing, redFlag}`. Dispeçer ve sağlık personeli |
| `worsened`, `worsenedAt` | Hasta, dispeçer, sağlık personeli |
| `messages` | `{id, from, presetId, number?, text, textCode, at}` dizisi. `text` her istekte seçilen dilde üretilir. Yalnız hasta sahibi, dispeçer, atanan sağlık personeli |
| `crewStatus` | Hasta, dispeçer, sürücü, sağlık personeli |
| `medicalIdAttached` | Hasta ve dispeçer (her zaman), sağlık personeli ve hastane (veri varsa). Gönüllü ve sürücü asla |
| `medicalId` | Vaka sahibi hasta, birincil ekibin sağlık personeli, ön bildirim hedefi hastane (kapanmamış vakada). Dispeçer, gönüllü, sürücü asla |
| `simulation` | `{running, speed, label, labelCode}`. Hasta, dispeçer, sağlık personeli, kapanmamış vakada. Simülatör kullanıldıysa görünür, arayüz `label` metnini ("Simulýasiýa: ýerleşişler hasaplanyp çykarylýar, hakyky GPS däl.") göstermelidir (kural 8.4) |
| `volunteers` | Dispeçer ve sağlık personeli: `{markerId, ordinal, role, status, events, aedId?}`, kabul sırasıyla. `markerId` işaretçiyle aynıdır (`cpr-1`, `aed-2`). `actorId` yalnız dispeçerde |
| `invitations` | Yalnız dispeçer: `{actorId, rank, distanceM, status}` |
| `volunteerSupport` | Yalnız hasta: `{count, stage, text, textCode}`. Gönüllü kimliği yok |
| `debrief` | Kapanmış vakada atanan gönüllü: `{thanks, thanksCode, wellbeing, supportContact, supportContactCode}` |
| `cancelled`, `cancelReason`, `createdOffline` | İptal ve çevrimdışı bilgisi. `cancelled` hasta, dispeçer ve sağlık personelinde. `cancelReason` yalnız dispeçerde. `createdOffline` dispeçer ve sağlık personelinde |

`category` değerleri `heart`, `trauma`, `child`, `pregnancy`, `other`. `priority` değerleri `P1`, `P2`, `P3`. Hasta kendi vakalarını, ekip atandığı vakaları ve hastane kendisine bildirilen vakaları alır. Gönüllü davet için uygun olduğu vakaları ve kendi görevlerini alır. Dispeçer bütün demo vakalarını görür.

`GET /api/roster`, `brigades`, `hospitals` ve `aeds` dizilerini döndürür. Hastanelerde çevrilmiş `capabilityLabels` ve `loadLabel` de vardır. Dispeçere üç kaynak türü de açıktır. Sağlık personeli hastaneleri ve gönüllü AED noktalarını alır. Role kapalı diziler boştur. Her kaynakta `id`, `label` (seçilen dilde, `id` değişmez) ve `location` bulunur. Ekipte ayrıca `profileLabel`, AED'de çevrilmiş `locationText` ve `hoursText` vardır. Ekipte ayrıca `profile` (`reanimation`, `cardiology`, `trauma`, `pediatric`, `general`), `crew` ve dispeçer için `availability` (`free`/`busy`), hastanede `capabilities` (`cardiology`, `stroke`, `trauma`, `pediatrics`, `maternity`, `icu`, `general`) ve `load` (`normal`/`busy`/`full`) vardır. Hastane aktörü yalnız kendi tesisini alır.

## QR Tıbbi Kimlik

Hasta vakaya isteğe bağlı bir tıbbi kimlik ekleyebilir. Her şey varsayılan olarak kapalıdır ve onam gerektirir.

```json
{
  "bloodType": "O+",
  "allergies": ["Penicillin"],
  "chronicConditions": ["Asthma"],
  "medications": ["Salbutamol"],
  "emergencyContact": { "name": "Demo Relative", "phone": "+993 12 345678" },
  "birthYear": 1980,
  "notes": "Synthetic demo data"
}
```

Doğrulama sıkıdır, bilinmeyen alan `400` döner. `bloodType`: `A+`, `A-`, `B+`, `B-`, `AB+`, `AB-`, `O+`, `O-`, `unknown`. `allergies` ve `chronicConditions` zorunlu dizilerdir, `medications` isteğe bağlıdır. Her dizide en çok 8 öğe, öğe başına en çok 40 yazdırılabilir karakter. `emergencyContact` isteğe bağlıdır, `phone` gevşek doğrulanır (`+993…`, 7–15 rakam) ve rakamlara normalleştirilir. `birthYear` 1900–bu yıl, `notes` en çok 120 karakter.

- **Oluştururken:** `POST /api/cases` gövdesine `medicalId` eklenebilir, yalnız `medicalIdConsent: true` ile kabul edilir (aksi halde `400`). Çevrimdışı `sync` gövdesinde kabul edilmez.
- **Sonradan:** `POST /api/cases/:id/medical-id` ile `{medicalId, consent:true}` ekler veya günceller. `{consent:false}` onayı geri çeker, saklanan veriyi siler ve `medicalIdConsent` değerini `false` yapar. Yalnız vaka sahibi hasta, kapanmamış vakada. Denetim eylemleri: `medical_id_set`, `medical_id_from_qr`, `medical_id_revoked`. Denetim kaydı tıbbi veri taşımaz.
- **QR akışı:** `POST /api/medical-id/qr` yanıtındaki `payload` biçimi `AM1:` + base64url(JSON) olup sürümlüdür (`AM1`), en çok 2400 karakterdir. Çıkartma okutulunca `POST /api/cases` gövdesi `source: "qr"` ve `qrPayload` içerir. Sunucu yükü çözer, tıbbi kimliği vakaya ekler ve `medicalIdConsent: true` değerini açıkça saklar (çıkartmayı basan sahibin onamı sayılır), denetime `medical_id_from_qr` yazılır. `qrPayload` yalnız `source: "qr"` ile, `medicalId` ile birlikte gönderilemez. **Önemli:** demoda QR verinin kendisini taşır. Üretimde QR yalnız opak bir kimlik taşır, veri onamla sunucudan çözülür.
- **Kim görür:** `medicalId` yalnız vaka sahibi hastada, birincil ekibin sağlık personelinde ve ön bildirim hedefi olan hastanede (hedef olduğu sürece, vaka kapanana kadar) bulunur. Dispeçer yalnız `medicalIdAttached: true|false` görür, veriyi görmez. Gönüllü, sürücü ve ikincil ekip hiçbirini görmez (bayrak dahil). Kapanmış vakada yalnız hasta sahibi görmeye devam eder.
- **Aile bildirimi:** tıbbi kimlikte `emergencyContact` varsa `family-notification` yanıtına `recipient: {name, phone}` ve `smsUri` (`sms:+993…?body=…`, metin yalnız hastane adını içerir) eklenir. Tarayıcı SMS göndermez, kullanıcı gönder'e basar.

## Hareket simülatörü

`POST /api/demo/simulation` `{caseId, action: "start"|"stop", speed?: 1..20}` (yalnız dispeçer, `speed` varsayılanı 1, `DEMO_SIMULATION=0` ise 403, kapalı vaka `409`) yanıtı `{caseId, running, speed}`. Simülatörün kendi yazmaları (tick) varsayılan dil `tk` ile çalışır, metin üretmez. Çalışırken sunucu her saniye (`tickMs`) tek yazma işleminde şunları yapar: birincil (ve ikincil) ambulans vakadaki hasta konumuna ekip tahmini hızıyla (P1 45, diğerleri 35 km/s, tahminle tutarlı olması için yol katsayısı 1,35'e bölünür, düz çizgi) × `speed` yaklaşır. Kabul eden gönüllüler 7 km/s × `speed` ile gider. AED koşucusu gönüllü → AED → hasta rotasını izler. Durumlar mevcut uç mantığıyla otomatik yazılır: gönüllü `en_route`, CPR için `arrived` ve `cpr_started`, AED koşucusu için `aed_picked` (AED'ye ulaşınca) ve `aed_arrived`, ekip için `en_route` ve `arrived`. Varışta konum hedefe oturur, hedef aşılmaz.

Simülasyon; herkes vardığında, vaka kapandığında veya iptal edildiğinde, `POST /api/demo/reset` ile ve uygulama `close()` edildiğinde kendiliğinden durur. Kapanan vakanın simülasyon kaydı bellekten silinir. `POST /api/demo/reset` yalnız dispeçere açıktır, başka rol 403 alır ve çalışan simülasyonlar etkilenmez. Tick hatası yalnız o vakanın simülasyonunu durdurur ve günlüğe yazılır. Başlat ve durdur denetime (`simulation_start`, `simulation_stop`) yazılır, konum tickleri yazılmaz. Vaka görünümünde hasta, dispeçer ve sağlık personeli `simulation: {running, speed}` alır, arayüz bunu "simülasyon" olarak etiketlemelidir (kural 8.4). Konumlar simüle edilmiş olduğu için ilgili vakada gerçek konum bildirimi yerine geçmez. `createApp({ simulation: { tickMs, timeScale } })` seçenekleri testlerde hızlandırma içindir (varsayılan 1000 ms ve 1).

## Ön konumlandırma önerisi

`GET /api/prepositioning?hour=0..23` (yalnız dispeçer, `hour` yoksa Asia/Ashgabat saati, geçersiz değer `400`). Veri kaynağı sabit tohumdan üretilen **sentetik** 300 geçmiş çağrıdır (6 kurgusal ilçe, saat ve kategoriye göre). Canlı analitiğe karışmaz. Yanıt: `hour`, `window` (saat ± 1), `estimate: true`, `synthetic: true`, `label`, `coverageKm` (3), `freeBrigades`, `demand` (ilçe başına `windowCalls`, `expectedCallsPerHour`, `covered`, `coveredBy?`), `suggestions` (`brigadeId`, `districtId`, `from`, `to`, `distanceKm`, `estimatedMinutes`, `reason`, `reasonCode`, `reasonParams`), `labelCode`, `noteCode`, `uncoveredDistricts`, `unusedBrigades`. `estimatedMinutes` tam dakikadır ve acil olmayan sürüş hızıyla (35 km/s, yol katsayısı 1,35) hesaplanır. Algoritma açgözlüdür: ilçeler talebe göre sıralanır, 3 km içinde boş ekip olan ilçe kapalı sayılır ve o ekip yerinde kalır, değilse en yakın boş ekip önerilir. Yalnız boş (kapanmamış vakası olmayan) ekipler kullanılır. Hiçbir ekip otomatik hareket etmez, karar dispeçerindir.

## Klinik ve sevk kuralları

- **Ekip önerisi:** gerekli profil `suspectedArrest` → reanimation, heart → cardiology, trauma → trauma, child → pediatric, diğer → general. Tahmini süre = kuş uçuşu × 1,35, P1 için 45 km/s, diğerleri için 35 km/s (her zaman `estimate`). Puan = süre + uyumsuzluk cezası (tam eşleşme 0, uzmanlık gereken vakada general 4, diğer 8). Yalnız boş ekipler, en iyi 3. P1 vakada doğru profildeki ekip en yakın ekipten 5 dakikadan fazla yavaşsa `dualDispatch.suggested=true`. Sistem kendi başına atama yapmaz.
- **Gerekçe alanları:** her ekip seçeneğinde `reason` (seçilen dilde, ör. `Demo topar 1 · Janlandyryş — 8 min, profil gabat gelýär`), `reasonCode` (`rec.brigade.reason`) ve `reasonParams` (`id`, `label` çevrilmiş ekip adı, `profile` kodu, `minutes`, `why` sözlük anahtarı), `profileLabel` bulunur. `dualDispatch` için `reason`, `reasonCode` (`rec.dual.single` veya `rec.dual.both`), `reasonParams` (`exact`, `exactLabel`, `gap`, `nearest`, `nearestLabel`). Her iki öneri yanıtında `decisionSupport` + `decisionSupportCode` (kural 6.6). Hastane seçeneklerinde `reason`, `reasonCode` (`rec.hospital.reason` veya `.busy`) ve `reasonParams` (`capability` kodu dahil) bulunur.
- **Hastane önerisi:** gerekli yetkinlik arrest → icu, heart → cardiology, trauma → trauma, child → pediatrics, pregnancy → maternity, diğer → general. Yetkinliği olmayan veya `full` hastane atlanır, `busy` +5 dk ekler. `recommended` ve `runnerUp` döner, ikisi de `null` olabilir.
- **NEWS2:** RCP standardı, SpO2 ölçek 1. Risk: toplam 0–4 `low` (tek parametre 3 ise `low-medium`), 5–6 `medium`, 7+ `high`. Hiç parametre yoksa `risk:null`. `patientGroup` verilmezse kategoriden türetilir (child → child, pregnancy → pregnant). Uygulanabilir sonuçta `riskLabel` (çevrilmiş risk) bulunur. Çocuk ve gebelikte `news2 = {applicable:false, notApplicable:true, reason, reasonCode}` (`news2.na.child` veya `news2.na.pregnant`). Aralıklar: `respiratoryRate` 0–80, `spo2` 50–100, `systolicBp` 30–300, `pulse` 20–300, `temperature` 25–45, `consciousness` A/C/V/P/U, `oxygen` boolean. `checklist` en çok 20 madde (boolean), `notes` en çok 1000 karakter. Her gönderim zaman damgalı geçmişe eklenir, `current` alan alan en son değerlerdir.
- **Demo hastane geçmişi (kurgusal veri):** `search` sonucu `result: none|single|several`. Birden çok eşleşmede `candidates` boş döner ve sağlık personeli hasta demo kimliğini sorup `confirm` çağırır (örnek: `DEMO-001` Mergen Demoýew, 12 Ekim 2026, Demo Hospital A, cardiology, planlı kontrol; `Selbi Meredowa` iki kayıtla çoklu eşleşme dalını verir). Ad aramasında aksan duyarsızdır. Bu adım diğer akışları engellemez.
- **Aile bildirimi:** önce ön bildirim ile hastane seçilmiş olmalıdır. Tarayıcı SMS göndermez, hazır metin açılır. Yanıt: `{hospitalName, smsText, smsTextCode, smsTextParams, note, noteCode}`.
- Her yazma işlemi `audit` tablosuna yazılır. `detail` (JSONB) öncelik gerekçesi, onam ve hedef hastane gibi ayrıntıları taşır. Hastane yetkinlik değişikliklerinde `case_id` boştur.

## Canlı WebSocket akışı

WebSocket uç noktası `/api/events`. Tarayıcıda sayfayla aynı origin'den açılır. HTTPS sayfasında `wss:`, yerel HTTP geliştirmede `ws:` kullanılır. Bağlantı açılınca 5 saniye içinde ilk metin mesajını gönderin.

```json
{"type":"authenticate","token":"<token>","lang":"tk"}
```

`lang` isteğe bağlıdır (`tk`, `ru`, `en`). Verilmezse oturumun dili, o da yoksa `tk` kullanılır. Geçersiz değer bağlantıyı `1008` ile kapatır. Anlık görüntüler aktör ve dil çiftine göre üretilir, aynı aktörün farklı dilli bağlantıları kendi dilinde metin alır.

Kimlik doğrulandıktan sonra ilk tam liste, ardından yetkili vaka görünümü değiştikçe güncel tam liste gelir.

```json
{"type":"cases","cases":[]}
```

Listeyi her mesajda tek işlemde değiştirin. Bağlantı kesilince yeniden açın ve tekrar kimlik mesajı gönderin. Sonraki ilk liste kesinti sırasında oluşan değişiklikleri de içerir. Protokol geçmiş mesajları saklayıp tekrar oynatmaz. Sunucu geçersiz veya eksik kimlik mesajında ve süresi dolan oturumda bağlantıyı `1008` koduyla kapatır. Bu kodda yeniden giriş isteyin. İlk kimlik mesajından sonra vaka komutlarını REST ile gönderin. Sunucu aynı WebSocket üzerinde ikinci bir uygulama mesajını `1008` ile reddeder. Token’ı URL sorgu dizesine yazmayın.

Tarayıcıdaki WebSocket bağlantısı açılmadan kesiliyorsa önce Vite proxy yolunu, HTTPS sayfasında `wss:` kullanımını ve izin verilen origin’i kontrol edin. Sunucu aynı anda en fazla 100 WebSocket bağlantısı açar. Anlık görüntü üretilirken sunucu hatası oluşursa bağlantı `1011` koduyla kapanır. Bu durumda gecikmeli yeniden bağlantı başlatın.

## Harita

Haritada yalnız yetkili görünümdeki koordinatları kullanın. `lat` ve `lng` ondalık dereceyle WGS84 koordinatlarıdır. Dizi biçimindeki her koordinat (`route`, `bounds`, `center`, katman `position`) Leaflet sırasıyla `[lat, lng]` olup 6 basamağa yuvarlanır. Vaka kapanınca backend konum ve işaretçileri kaldırır, istemci eski işaretçileri temizler.

**Açılış görünümü.** `GET /api/demo/scenario` içindeki `map: {center, zoom, bounds}` sahneyi, ekip üslerini, hastaneleri ve AED noktalarını kapsar. `map.fitBounds(scenario.map.bounds)` kullanın.

**Canlı işaretçiler (`responders`).** Her işaretçi:

| Alan | Anlam |
| --- | --- |
| `responder` | `ambulance`, `ambulance2` (çift sevkte ikinci ekip), `cpr`, `aed` |
| `lat`, `lng` | Son bildirilen veya simüle edilen konum |
| `markerId` | Kararlı ve kimliksiz anahtar: `ambulance`, `ambulance2`, `cpr-1`, `aed-2`, `cpr-3` (sayı = kabul sırası) |
| `label`, `labelCode`, `labelParams` | `Ambulans`, `Ikinji ambulans`, `Meýletinçi 1 · CPR`, `Meýletinçi 2 · AED` |
| `route` | Kalan düz çizgi ara noktaları: mevcut konum, AED koşucusu için `aed_picked` bildirilene kadar AED, hasta. Varınca boş dizi |
| `estimate` | Her zaman `true`: rota ve süre tahmindir, navigasyon değildir |
| `remainingM` | Kalan rota uzunluğu (10 m'ye yuvarlanmış) |
| `etaSeconds`, `etaMinutes` | Kalan süre. Ambulans P1 45 km/s, diğer 35 km/s (düz mesafe × 1,35, ekip önerisiyle aynı kural), gönüllü 7 km/s. Simülatör aynı hızları kullanır, işaretçi hastaya varınca süre 0 olur. `etaMinutes` öneriyle aynı yuvarlanır (499 sn = 8 dk), varana kadar en az 1 |
| `arrived` | Varış bildirildi (ekip `arrived`/`handover`, gönüllü `arrived`/`cpr_started`/`aed_arrived`) veya hastaya 25 m içinde (AED koşucusu için AED alınmış olmalı) |
| `bearing` | Sonraki ara noktaya yön, tam derece (0 kuzey, 90 doğu), işaretçi döndürmek için. Varınca `null` |

Rol kuralları: hasta, dispeçer ve sağlık personeli bütün işaretçileri, sürücü yalnız kendi ambulansını, atanmış gönüllü yalnız kendi işaretçisini (rota kendi AED'si üzerinden) alır. Davetli gönüllü ve hastane işaretçi almaz. İşaretçiler aktör kimliği içermez. Dispeçer ve sağlık personeli `volunteers[]` satırını aynı `markerId` ile işaretçiye bağlar.

**Statik katmanlar.** `GET /api/map/layers` (oturum gerekir) her zaman `{role, synthetic: true, label, labelCode, hour, brigades, hospitals, aeds, volunteers, districts}` döndürür, role kapalı diziler boştur:

| Rol | Katmanlar |
| --- | --- |
| Dispeçer | `brigades` (`base`, kapanmamış vakadaysa canlı `position`, `availability` `free`/`busy`, `caseId`), `hospitals` (`capabilities`, `capabilityLabels`, `load`, `loadLabel`), `aeds` (`openNow`, `openLabel`, saatler), `volunteers` (doğrulanmış ve sertifikası geçerli veya vakada olanlar: `markerId` `vol-N`, `label` `Meýletinçi N`, `status` `available`/`on_case`, kimlik yok), `districts` (ilçe merkezi ve o saatin sentetik talebi, `estimate: true`) |
| Gönüllü | Yalnız `aeds` |
| Sağlık personeli | Yalnız `hospitals` |
| Hastane | Yalnız kendi tesisi (`hospitals`) |
| Hasta, sürücü | Boş katmanlar |

## REST hataları

REST hata gövdesinin biçimi `{"error":{"code":"NOT_FOUND","message":"Resurs tapylmady.","messageKey":"error.not_found"}}`. `message` seçilen dilde (varsayılan `tk`) üretilir. `messageKey` sözlük anahtarıdır, değişken içeren iletilerde `params` de gelir (örnek `{"field":"category","allowed":"heart, trauma, …"}`). Arayüz akışını HTTP durumuna veya `error.code` alanına bağlayın, kendi sözlüğünüz için `messageKey` ve `params` kullanın. `code` ve HTTP durumu dilden bağımsızdır. Her hata iletisi sözlükten gelir, `messageKey` her zaman bulunur.

| HTTP durumu | Anlam |
| --- | --- |
| 400 | `INVALID_REQUEST` · Hatalı JSON, eksik alan veya geçersiz girdi |
| 401 | `UNAUTHENTICATED` · Demo kimliği ya da Bearer oturumu geçersiz |
| 403 | `FORBIDDEN`, `ORIGIN_NOT_ALLOWED` · Rol işlem yetkisine sahip değil veya origin izin dışında |
| 404 | `NOT_FOUND` · Kaynak yok veya vaka aktöre görünmüyor |
| 409 | `CONFLICT` · Vaka aşaması, aktif atama veya çağrı anahtarı çakışıyor |
| 413 | `PAYLOAD_TOO_LARGE` · İstek gövdesi 8192 baytı aşıyor |
| 415 | `UNSUPPORTED_MEDIA_TYPE` · JSON gövde için `application/json` gerekiyor |
| 500 | `INTERNAL_ERROR` · Beklenmeyen sunucu hatası |
| 503 | `/health`: veritabanına ulaşılamıyor (`database: down`) |

## Saha, gönüllü ve demo işlemleri

**Gönüllü daveti.** Şüpheli arrest vakasında vaka oluşurken davet listesi bir kez hesaplanıp saklanır. Uygun gönüllü: müsait, doğrulanmış, CPR sertifikası geçerli (son gün dahil, Asia/Ashgabat tarihi), vakaya en fazla 800 m. En yakından başlayarak en çok 4 kişi. Birinci kabul `cpr` alır. İkinci kabul, açık bir AED üzerinden (gönüllü → AED → hasta, 7 km/sa) ambulans ETA'sından en az 1 dakika hızlıysa `aed`, değilse ikinci `cpr` olur. Ambulans ETA'sı: ekip atanmışsa son konumundan, atanmamışsa en yakın boş ekip fixture'ından, düz mesafe × 1,35, vakanın önceliğine göre 45 km/sa (P1) veya 35 km/sa (ekip önerisiyle aynı kural). En çok 3 kabul. Üçüncü kabulden, hastane hazır olduktan veya ekip `handover` dedikten sonra yanıt vermemiş davetliler `released` görünümü alır ("Sag boluň. Bu çagyryşa ýeterlik meýletinçi barýar, siz boşadyldyňyz.") ve konumu görmez. Reddeden gönüllü vakayı artık görmez. `volunteer-status` hasta, dispeçer ve atanan sağlık personeline yansır. Hastaya kimlik gösterilmez.

**Çevrimdışı akış.** `POST /api/cases/sms-code` yanıtı `{text, humanText, humanTextCode, number, numberNeedsVerification: false, priority, suspectedArrest, triageReason, triageReasonCode, triageReasonFactors}`. Örnek metin `AM H P1 37.93800,58.39500 C0 B0 R?`. Alanlar: kategori kodu (H heart, T trauma, C child, P pregnancy, O other), öncelik, koordinat, bilinç (`C1` evet, `C0` hayır, `C?` bilinmiyor), nefes (`B1` normal, `B2` zor, `B0` yok, `B?`), kırmızı bayrak (`R1`, `R0`, `R?`). `number` değeri super admin ayarından (başlangıçta `EMS_SMS_NUMBER`, varsayılan `03`) gelir; `numberNeedsVerification` artık `false`'tur (03 ekip tarafından doğrulandı). Ağ dönünce `POST /api/cases/sync` aynı gövdeye ISO 8601 `createdOffline` ekler (gelecekte olamaz). `Idempotency-Key` zorunludur ve vaka `source: sms` ile açılır.

**Hazır mesajlar.** Hasta ön ayarları: `door_open`, `floor_n` (`number` 1–30), `cant_speak`, `alone`, `child_present`. Dispeçer ön ayarları: `help_coming`, `unlock_door`, `which_floor`, `stay_calm`, `start_cpr`. Metinleri seçilen dilde `GET /api/message-presets` verir. Serbest metin yoktur. Gönüllü, sürücü ve hastane mesajları görmez.

**Ekip durumu.** `crew-status` yalnız birincil ekibin sürücüsünden veya sağlık personelinden gelir. İkincil ekip yalnız kendi konumunu (`ambulance2`) paylaşır. Yetki `cases.ts` içindeki `crewLink` (ekip ve vaka bağı) ve `primaryMedic` yardımcılarında toplanır. Durum yalnız ileri gider (`en_route` → `arrived` → `handover`).

**İptal ve sıfırlama.** `cancel` kapanmamış her vakayı `closed` yapar, `cancelled: true` işaretler, ekibi, gönüllüleri ve konumları serbest bırakır. `POST /api/demo/reset` vaka, atama, konum, audit, mesaj ve davet kayıtlarını siler, fixture kayıtlarını yeniden yükler ve boş anlık görüntü yayınlar. Fixture kayıtları her başlangıçta upsert edilir. Çalışma sırasında değiştirilmiş fixture verisi yeniden başlatmada fixture değerine döner.

**Fixture'lar.** `volunteer-1..4` geçerli ve sahne konumuna 420–700 m uzaklıkta. `volunteer-5` sertifikası süresi dolmuş, `volunteer-6` doğrulanmamış, `volunteer-7` 770 m ile 800 m içinde ama dördüncüden uzak, `volunteer-8` ve `volunteer-9` 800 m dışında. AED noktaları `aed-1` (7/24), `aed-2` (09:00–18:00), `aed-3` (07:00–15:00). Demo ekibi `brigade-1` hastadan yaklaşık 4,6 km uzaktadır (ETA yaklaşık 8,3 dk).

**Analitik.** `GET /api/analytics` yanıtı: `totals`, `byCategory`, `byPriority`, `byHour` (Asia/Ashgabat saati), `intervals` (`callToDispatch`, `dispatchToArrival`, `arrivalToHandover`, `callToClose`, her biri `{count, medianSeconds}`), `volunteers` (`timeToFirstVolunteer`, `timeToAed`), `cprBeforeAmbulance` (`{suspectedArrests, withCprBeforeAmbulance, percent}`) ve vaka başına `cases`. Süreler audit zamanlarından üretilir, eksik adım `null` verir. İptal edilen vakalar şüpheli arrest yüzdesine girmez. CPR başlangıcı kaydı olup ambulans varışı kaydı yoksa CPR "önce" sayılır. Audit kayıtlarında `detail` JSON alanı bulunur.

[Makinece okunabilir REST sözleşmesi ve WebSocket mesajları](openapi.json) · [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html)

## Web panel ve Android SMS ağ geçidi

Backend, `frontend/` klasöründeki web paneli kendisi sunar: tarayıcıda `http://<dizüstü-ip>:3001/` açılır. Panel derleme adımı, CDN veya dış yazı tipi kullanmaz (Leaflet `frontend/vendor/leaflet` içindedir), bu yüzden internetsiz sahne ağında da çalışır. Yalnız harita döşemeleri (OpenStreetMap) internet ister; erişilemezse işaretçiler ve rotalar ızgaralı zeminde çizilmeye devam eder. HTML yanıtları sıkı bir Content-Security-Policy taşır. Rollere göre ekranlar: dispeçer (canlı kuyruk, harita, öneri, sevk, simülasyon, mesaj, öncelik, iptal, kapatma), sağlık personeli (vital bulgular ve NEWS2, hastane seçimi, geçmiş, aile bildirimi, ekip durumu), hastane (ön bildirimler, "Taýýar, garaşýarys ✓", yetenek panosu), admin (özet, analitik, gönüllüler, ön konumlandırma, audit, salt okunur çağrılar), super admin (ek olarak hesaplar ve ayarlar). Hasta, gönüllü ve sürücü mobil uygulamayı kullanır.

Android ağ geçidi isteğe bağlıdır. Sürekli açık bir telefona "SMS Gateway for Android" kurulur ve "Local server" modu açılır. Backend `SMS_GATEWAY_URL`, `SMS_GATEWAY_USER`, `SMS_GATEWAY_PASSWORD` ve `SMS_WEBHOOK_SECRET` ile başlatılır. Telefonda `sms:received` webhook'u `http://<dizüstü-ip>:3001/api/sms/inbound?secret=<gizli>` adresine kaydedilir. Böylece internetsiz bir hastanın hazırladığı kodlu SMS gerçek vaka açar, aile bildirimi de gerçek SMS olarak gider. Uygulamanın gövde biçimi sürüme göre değişebilir; kurulumdan sonra panelin Ayarlar ekranındaki durum ve bir deneme SMS'i ile doğrulayın. Kaynak: [SMS Gateway for Android](https://docs.sms-gate.app/features/webhooks/).

## Telefonla giriş ve terminal çıktısı

Uygulama localde çalıştığı için doğrulama kodu SMS ile gönderilmez: backend kodu kendi terminaline büyük bir kutu içinde basar, kullanıcı numarasını yazar, kodu terminalden okuyup girer ve JWT alır. Her verilen JWT de (PIN veya kodla) terminale hesap, yöntem ve süreyle birlikte yazılır. Bu çıktı stdout bir terminalse kendiliğinden açıktır; `AUTH_TERMINAL_LOG=1` zorla açar, `0` kapatır. Kod veritabanında yalnız HMAC özeti olarak durur. Gerçek kullanımda aynı uç kodu SMS ile göndermelidir (Android ağ geçidi buna hazırdır).

## Harita döşemesi önbelleği

Panel harita döşemelerini backend'den ister: `GET /tiles/{z}/{x}/{y}.png`. Backend bir döşemeyi OpenStreetMap'ten bir kez indirir (tanıtıcı User-Agent, en çok 4 eşzamanlı istek, toplu ön indirme yok: yalnız birinin görüntülediği döşemeler), `backend/data/tiles/` altında 7 gün saklar ve sonra yerel ağdan anında sunar. İnternet yoksa eski kopyayı verir; hiç yoksa 404 ve panel sırayla doğrudan OpenStreetMap, Esri ve internetsiz ızgaraya geçer. OSM'nin bazı reddettiği isteklere 200 ile döndürdüğü "Access blocked" görseli tanınır ve önbelleğe alınmaz. Sahneden önce provada haritayı gezmek, kullanılacak bölgeyi önbelleğe almak için yeterlidir. `TILE_CACHE=0` kapatır, `TILES_DIR` klasörü değiştirir.

## Hastaneye götürme, ilerleme çizgisi ve reyting

- **`crewStatus`**: `en_route` → `arrived` → `transporting` → `handover`. `transporting` ön bildirim yoksa önerilen hastaneye otomatik ön bildirim yapar (`pre_alert`, `detail.auto: true`), bekleyen gönüllüleri serbest bırakır ve çalışan simülasyonu yeniden başlatır (araç hastaneye gider). `handover` çağrıyı kendiliğinden kapatır (`close`, `detail.auto: "handover"`). Dispeçer `close` artık ekip yerindeyken veya hastane yolundayken de mümkündür.
- **`phase`** (her rol görünümünde): `received`, `en_route`, `on_scene`, `transporting`, `closed`, `cancelled`. Bütün ekranların gösterdiği tek ilerleme çizgisi budur; hastaneye ön bildirim tek başına "hastane yolunda" demek değildir.
- **Yol ağı**: işaretçi `route` alanı sokak noktalarıdır; `heading: "hospital"` iken birincil ekip hastaneye gider. Hastane görünümünde `hospitalEtaMinutes.seconds` canlı kalan saniyedir.
- **Reyting**: `GET /api/volunteers/leaderboard` (gönüllü, dispeçer, admin, super admin) ilk 10'u ve gönüllünün kendi satırını (`me`) döner; başkalarının kimliği yoktur, yalnız adı. `GET /api/volunteers/me` ve `GET /api/admin/volunteers` her gönüllü için `rating` (`points`, `missions`, `stars` 1–5, `level`, `rank`) içerir.
