# API rehberi

Temel adres yerel geliştirmede `http://127.0.0.1:3001`. Korunan uçlara `Authorization: Bearer <token>` gönderin. JSON gövdesi olan isteklerde `Content-Type: application/json` kullanın. Oturum anahtarı yalnız ilgili rol oturumunda tutulur. Demo anahtarının süresi 12 saattir. Backend yeniden başlayınca bellek içi oturumlar sona erer. Sahne provasından önce kullandığınız her cihazda ilgili aktörle oturum açın.

| Ortam değişkeni | Varsayılan |
| --- | --- |
| `HOST` | `127.0.0.1` |
| `PORT` | `3001` |
| `DATABASE_URL` | `postgres://altyn:altyn_demo@127.0.0.1:54329/altyn_minut` |
| `CORS_ORIGIN` | `http://localhost:5173`, `http://127.0.0.1:5173` |

`backend/.env.example` örnek ortam dosyasıdır. `backend/.env` içindeki ayarlar başlatma, şema geçişi ve test komutlarında yüklenir. Kabukta tanımlanan değişkenler önceliklidir. `CORS_ORIGIN` değişkeni verilirse varsayılan listenin yerini alır. Birden çok origin değerini virgülle ayırın.

## Demo aktörleri

Her aktörün PIN'i `2026`.

| Rol | Aktör kimlikleri |
| --- | --- |
| `patient` | `patient-1`, `patient-2` |
| `volunteer` | `volunteer-1`, `volunteer-2`, `volunteer-3`, `volunteer-4` |
| `dispatcher` | `dispatcher-1` |
| `driver` | `driver-1` |
| `medic` | `medic-1` |
| `hospital` | `hospital-1`, `hospital-2` |

Aşağıdaki gövde `POST /api/demo/session` için örnektir.

```json
{"actorId":"patient-1","pin":"2026"}
```

Örnek yanıt gövdesi.

```json
{"token":"<token>","actor":{"id":"patient-1","role":"patient"}}
```

## Endpoint tablosu

| Yöntem ve yol | Gövde | Erişim ve sonuç |
| --- | --- | --- |
| `GET /health` | | Sağlık kontrolü |
| `POST /api/demo/session` | `{actorId, pin}` | Demo oturumu açar |
| `GET /api/roster` | | Role uygun ekip, hastane ve AED fixture kayıtları |
| `GET /api/cases` | | Rol ve vaka bağıyla süzülmüş liste |
| `POST /api/cases` | `{category, conscious, breathing, redFlag, location, locationConsent, source?, cantSpeak?, medicalIdConsent?}` | Hasta kendi vakasını oluşturur. Öncelik ve gönüllü çağrısı sunucuda hesaplanır |
| `POST /api/cases/sms-code` | `{category, conscious, breathing, redFlag, location}` | Hasta, çevrimdışı SMS kodunu alır. Kayıt oluşturmaz |
| `POST /api/cases/sync` | Vaka gövdesi + `createdOffline` | Hasta, çevrimdışı kaydedilen çağrıyı `source: sms` ile gönderir |
| `GET /api/message-presets` | | Rolün hazır mesaj listesi (hasta, dispeçer) |
| `GET /api/analytics` | | Dispeçer: sayımlar ve audit zamanlarından süreler |
| `GET /api/audit?caseId=` | | Dispeçer: audit kaydı, isteğe bağlı vaka süzgeci |
| `POST /api/demo/reset` | Boş | Dispeçer: demo verisini sıfırlar ve fixture kayıtlarını yeniden yükler. `DEMO_RESET=0` ise 403 |
| `GET /api/cases/:id` | | Erişilebilir bir vakanın rol görünümü |
| `POST /api/cases/:id/accept` | Boş | Davet edilen gönüllü çağrıyı kabul eder |
| `POST /api/cases/:id/decline` | Boş | Davet edilen gönüllü reddeder. Vaka görünümünden kalkar |
| `POST /api/cases/:id/volunteer-status` | `{status}` | Atanan gönüllü: `en_route`, `arrived`, `cpr_started`, `aed_picked`, `aed_arrived` |
| `POST /api/cases/:id/debrief` | `{wellbeing}` | Vaka kapandıktan sonra gönüllü: `ok` veya `need_support` |
| `POST /api/cases/:id/worsened` | Boş | Vaka sahibi hasta durumun kötüleştiğini bildirir |
| `POST /api/cases/:id/messages` | `{presetId, number?}` | Hasta veya dispeçer hazır mesaj gönderir |
| `POST /api/cases/:id/crew-status` | `{status}` | Atanan sürücü veya sağlık personeli: `en_route`, `arrived`, `handover` |
| `POST /api/cases/:id/cancel` | `{reason}` | Dispeçer kapanmamış vakayı iptal eder, kaynakları serbest bırakır |
| `POST /api/cases/:id/dispatch` | `{brigadeId}` | Dispeçer ekibi atar |
| `POST /api/cases/:id/location` | `{lat, lng}` | İlişkili katılımcının demo konumunu günceller |
| `POST /api/cases/:id/pre-alert` | `{hospitalId}` | Atanan sağlık personeli bir hastaneye ön bildirim gönderir |
| `POST /api/cases/:id/ready` | Boş | Bildirimi alan hastane hazır olduğunu bildirir |
| `POST /api/cases/:id/close` | Boş | Dispeçer hazır vaka akışını kapatır |
| `/api/events` | WebSocket | İlk mesajda demo oturumu doğrulanır |

## Vaka komutları

Vaka aşamaları `open → dispatched → pre_alerted → ready → closed`. İlk gönüllü CPR, ikinci AED görevini alır. Farklı iki gönüllü hesabını kullanın. Gönüllü kabulü çağrının aşamasını değiştirmez. Demodaki ekip `brigade-1`, ICU yetkinliğine sahip hastane `hospital-1`.

Kabul için çağrı gönüllülere açık olmalı, gönüllünün başka aktif görevi olmamalı ve pozisyonlardan biri boş olmalıdır. Kabulü tekrarlayan aynı gönüllü kendi mevcut görev görünümünü alır. Ekip yalnız açık vakaya atanır ve bir aktif vaka taşıyabilir. Sağlık personeli atama sonrasında ön bildirim gönderir. Sadece bildirimin gönderildiği hastane hazır komutunu verebilir. Dispeçer hazır durumundaki vakayı kapatabilir.

Çağrı oluştururken özgün bir `Idempotency-Key` gönderin. Anahtar 1–128 karakterden oluşur. Harf, rakam ve `._:-` karakterleri kullanılabilir. Yeni çağrı `201`, aynı anahtar ve gövdeyle tekrarlanan çağrı `200` döndürür. Ağ hatasından sonra aynı çağrıyı yeniden göndermek gerekirse aynı anahtar ve gövdeyi kullanın. Yeni bir vaka oluşturmak için yeni anahtar üretin. `locationConsent` ancak açık onaydan sonra `true` gönderilir. Aşağıdaki gövde sahne örneğidir.

```json
{
  "category": "heart",
  "conscious": "no",
  "breathing": "no",
  "redFlag": "unknown",
  "location": { "lat": 37.946, "lng": 58.397 },
  "locationConsent": true
}
```

Eski `priority` ve `volunteerAlert` alanları kaldırıldı, gönderilirse `400` döner. İstemci yalnız cevapları gönderir. `conscious` ve `redFlag` için `yes|no|unknown`, `breathing` için `normal|difficult|no|unknown`. `redFlag` kategoriye özgü kırmızı bayrak sorusudur. İsteğe bağlı alanlar: `source` (`app` varsayılan, `qr`, `sms`), `cantSpeak` (varsayılan `false`), `medicalIdConsent` (varsayılan `false`).

Öncelik kuralı: nefes yok, bilinç yok veya kırmızı bayrak evet ise `P1`. Aksi halde herhangi bir `unknown`, zor nefes veya `heart`, `child`, `pregnancy` kategorisi `P2`. Geri kalanı `P3`. `unknown` önceliği hiçbir zaman düşürmez. `suspectedArrest` = bilinç yok ve nefes yok veya bilinmiyor. Bu durumda gönüllü çağrısı başlar. Yanıtta okunabilir `triageReason` bulunur.

## Rol görünümleri

Vaka listesi `{"cases":[]}` zarfını kullanır. Detay ve başarılı komutlar doğrudan vaka nesnesini döndürür. Her görünümde `id`, `status`, `priority`, `createdAt` ve `updatedAt` bulunur. Zamanlar ISO 8601 biçimindedir. Aşağıdaki diğer alanlar koşula göre eklenir.

| Alan | Göründüğü durum |
| --- | --- |
| `category` | Hasta, gönüllü, dispeçer, sağlık personeli, hastane |
| `volunteerAlert` | Hasta, dispeçer, sağlık personeli |
| `brigadeId` | Ekip atandığında dispeçer, sürücü ve sağlık personeli |
| `hospitalId` | Ön bildirim gönderildiğinde dispeçer, sağlık personeli ve ilgili hastane |
| `location` | Vaka kapanana kadar hasta, gönüllü, dispeçer, sürücü ve sağlık personeli |
| `responders` | Vaka kapanana kadar hasta, dispeçer ve sağlık personeli bütün aktif işaretçileri, sürücü yalnız ambulans işaretçisini alır. Her işaretçi `{responder, lat, lng}` içerir. İşaretçi türleri `ambulance`, `cpr`, `aed`. |
| `volunteer` | Gönüllü için `{state:"invited",distanceM,distance:"420 m"}`, `{state:"assigned",assignment:"cpr"\|"aed",status,events}` veya üç kabulden sonra `{state:"released",message}`. AED görevinde `aedId` ve `aed` (etiket, konum metni, saatler) bulunur |
| `suspectedArrest`, `triageReason`, `source`, `cantSpeak`, `medicalIdConsent` | Hasta, dispeçer, sağlık personeli |
| `triage` | Cevaplar `{conscious, breathing, redFlag}`. Dispeçer ve sağlık personeli |
| `worsened`, `worsenedAt` | Hasta, dispeçer, sağlık personeli |
| `messages` | `{id, from, presetId, number?, text, at}` dizisi. Yalnız hasta sahibi, dispeçer, atanan sağlık personeli |
| `crewStatus` | Hasta, dispeçer, sürücü, sağlık personeli |
| `volunteers` | Dispeçer ve sağlık personeli: `{role, status, events, aedId?}`. `actorId` yalnız dispeçerde |
| `invitations` | Yalnız dispeçer: `{actorId, rank, distanceM, status}` |
| `volunteerSupport` | Yalnız hasta: `{count, stage}`. Gönüllü kimliği yok |
| `debrief` | Kapanmış vakada atanan gönüllü: `{thanks, wellbeing, supportContact}` |
| `cancelled`, `cancelReason`, `createdOffline` | İptal ve çevrimdışı bilgisi. `cancelled` hasta, dispeçer ve sağlık personelinde. `cancelReason` yalnız dispeçerde. `createdOffline` dispeçer ve sağlık personelinde |

`category` değerleri `heart`, `trauma`, `child`, `pregnancy`, `other`. `priority` değerleri `P1`, `P2`, `P3`. Hasta kendi vakalarını, ekip atandığı vakaları ve hastane kendisine bildirilen vakaları alır. Gönüllü davet için uygun olduğu vakaları ve kendi görevlerini alır. Dispeçer bütün demo vakalarını görür.

`GET /api/roster`, `brigades`, `hospitals` ve `aeds` dizilerini döndürür. Dispeçere üç kaynak türü de açıktır. Sağlık personeli hastaneleri ve gönüllü AED noktalarını alır. Role kapalı diziler boştur. Her kaynakta `id`, `label` ve `location` bulunur. Ekipte ayrıca `profile`, hastanede `capabilities` vardır.

## Canlı WebSocket akışı

WebSocket uç noktası `/api/events`. Tarayıcıda sayfayla aynı origin'den açılır. HTTPS sayfasında `wss:`, yerel HTTP geliştirmede `ws:` kullanılır. Bağlantı açılınca 5 saniye içinde ilk metin mesajını gönderin.

```json
{"type":"authenticate","token":"<token>"}
```

Kimlik doğrulandıktan sonra ilk tam liste, ardından yetkili vaka görünümü değiştikçe güncel tam liste gelir.

```json
{"type":"cases","cases":[]}
```

Listeyi her mesajda tek işlemde değiştirin. Bağlantı kesilince yeniden açın ve tekrar kimlik mesajı gönderin. Sonraki ilk liste kesinti sırasında oluşan değişiklikleri de içerir. Protokol geçmiş mesajları saklayıp tekrar oynatmaz. Sunucu geçersiz veya eksik kimlik mesajında ve süresi dolan oturumda bağlantıyı `1008` koduyla kapatır. Bu kodda yeniden giriş isteyin. İlk kimlik mesajından sonra vaka komutlarını REST ile gönderin. Sunucu aynı WebSocket üzerinde ikinci bir uygulama mesajını `1008` ile reddeder. Token’ı URL sorgu dizesine yazmayın.

Tarayıcıdaki WebSocket bağlantısı açılmadan kesiliyorsa önce Vite proxy yolunu, HTTPS sayfasında `wss:` kullanımını ve izin verilen origin’i kontrol edin. Sunucu aynı anda en fazla 100 WebSocket bağlantısı açar. Anlık görüntü üretilirken sunucu hatası oluşursa bağlantı `1011` koduyla kapanır. Bu durumda gecikmeli yeniden bağlantı başlatın.

## Harita

Haritada yalnız yetkili görünümdeki koordinatları kullanın. `lat` ve `lng` ondalık dereceyle WGS84 koordinatlarıdır. Leaflet'e `[lat, lng]` sırasıyla aktarılır. Konum kayıtlarından gerçek rota veya doğrulanmış varış tahmini çıkarmayın. Vaka kapanınca backend konum görünümünü kaldırır ve istemci eski işaretçileri temizler.

## REST hataları

REST hata gövdesinin biçimi `{"error":{"code":"NOT_FOUND","message":"Resource not found."}}`. Arayüz akışını HTTP durumuna veya `error.code` alanına bağlayın. `error.message` metni demo tanılaması içindir.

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
| 503 | `SESSION_LIMIT` · Demo oturum kapasitesi dolu |

## Saha, gönüllü ve demo işlemleri

**Gönüllü daveti.** Şüpheli arrest vakasında vaka oluşurken davet listesi bir kez hesaplanıp saklanır. Uygun gönüllü: müsait, doğrulanmış, CPR sertifikası geçerli (son gün dahil, Asia/Ashgabat tarihi), vakaya en fazla 800 m. En yakından başlayarak en çok 4 kişi. Birinci kabul `cpr` alır. İkinci kabul, açık bir AED üzerinden (gönüllü → AED → hasta, 7 km/sa) ambulans ETA'sından en az 1 dakika hızlıysa `aed`, değilse ikinci `cpr` olur. Ambulans ETA'sı: ekip atanmışsa son konumundan, atanmamışsa en yakın boş ekip fixture'ından, düz mesafe × 1,35 ve 45 km/sa. En çok 3 kabul. Üçüncü kabulden sonra davetliler `released` görünümü alır. Reddeden gönüllü vakayı artık görmez. `volunteer-status` hasta, dispeçer ve atanan sağlık personeline yansır. Hastaya kimlik gösterilmez.

**Çevrimdışı akış.** `POST /api/cases/sms-code` yanıtı `{text, number, numberNeedsVerification: true, priority, suspectedArrest, triageReason}`. Örnek metin `AM H P1 37.93800,58.39500 C0 B0 R?`. Alanlar: kategori kodu (H heart, T trauma, C child, P pregnancy, O other), öncelik, koordinat, bilinç (`C1` evet, `C0` hayır, `C?` bilinmiyor), nefes (`B1` normal, `B2` zor, `B0` yok, `B?`), kırmızı bayrak (`R1`, `R0`, `R?`). `number` değeri `EMS_SMS_NUMBER` ortam değişkeninden gelir, varsayılan `03` ve doğrulanmalıdır. Ağ dönünce `POST /api/cases/sync` aynı gövdeye ISO 8601 `createdOffline` ekler (gelecekte olamaz). `Idempotency-Key` zorunludur ve vaka `source: sms` ile açılır.

**Hazır mesajlar.** Hasta ön ayarları: `door_open`, `floor_n` (`number` 1–30), `cant_speak`, `alone`, `child_present`. Dispeçer ön ayarları: `help_coming`, `unlock_door`, `which_floor`, `stay_calm`, `start_cpr`. Serbest metin yoktur. Gönüllü, sürücü ve hastane mesajları görmez.

**Ekip durumu.** `crew-status` atanan sürücü veya sağlık personelinden gelir. Yetki `cases.ts` içindeki `isAssignedCrew` yardımcısında toplanır.

**İptal ve sıfırlama.** `cancel` kapanmamış her vakayı `closed` yapar, `cancelled: true` işaretler, ekibi, gönüllüleri ve konumları serbest bırakır. `POST /api/demo/reset` vaka, atama, konum, audit, mesaj ve davet kayıtlarını siler, fixture kayıtlarını yeniden yükler ve boş anlık görüntü yayınlar. Fixture kayıtları her başlangıçta upsert edilir. Çalışma sırasında değiştirilmiş fixture verisi yeniden başlatmada fixture değerine döner.

**Fixture'lar.** `volunteer-1..4` geçerli ve yakın. `volunteer-5` sertifikası süresi dolmuş, `volunteer-6` doğrulanmamış, `volunteer-7` 800 m içinde ama dördüncüden uzak, `volunteer-8` ve `volunteer-9` 800 m dışında. AED noktaları `aed-1` (7/24), `aed-2` (09:00–18:00), `aed-3` (07:00–15:00). Demo ekibi `brigade-1` hastadan yaklaşık 4 km uzaktadır (ETA yaklaşık 8 dk).

**Analitik.** `GET /api/analytics` yanıtı: `totals`, `byCategory`, `byPriority`, `byHour` (Asia/Ashgabat saati), `intervals` (`callToDispatch`, `dispatchToArrival`, `arrivalToHandover`, `callToClose`, her biri `{count, medianSeconds}`), `volunteers` (`timeToFirstVolunteer`, `timeToAed`), `cprBeforeAmbulance` (`{suspectedArrests, withCprBeforeAmbulance, percent}`) ve vaka başına `cases`. Süreler audit zamanlarından üretilir, eksik adım `null` verir. İptal edilen vakalar şüpheli arrest yüzdesine girmez. CPR başlangıcı kaydı olup ambulans varışı kaydı yoksa CPR "önce" sayılır. Audit kayıtlarında `detail` JSON alanı bulunur.

[Makinece okunabilir REST sözleşmesi ve WebSocket mesajları](openapi.json) · [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html)
