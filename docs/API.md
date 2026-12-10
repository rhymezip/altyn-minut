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
| `driver` | `driver-1` … `driver-5` (`driver-N` yalnız `brigade-N` ekibine bağlı) |
| `medic` | `medic-1` … `medic-5` (`medic-N` yalnız `brigade-N` ekibine bağlı) |
| `hospital` | `hospital-1`, `hospital-2`, `hospital-3` (açık eşleme: aktör → tesis) |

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
| `POST /api/cases` | `{category, priority, volunteerAlert, location: {lat, lng}, locationConsent}` | Hasta kendi vakasını oluşturur |
| `GET /api/cases/:id` | | Erişilebilir bir vakanın rol görünümü |
| `POST /api/cases/:id/accept` | Boş | Uygun gönüllü çağrıyı kabul eder |
| `POST /api/cases/:id/dispatch` | `{brigadeId}` | Dispeçer ekibi atar. Çift sevk için ikinci (en çok 2) ekip aynı uçla atanır |
| `POST /api/cases/:id/location` | `{lat, lng}` | İlişkili katılımcının demo konumunu günceller |
| `POST /api/cases/:id/pre-alert` | `{hospitalId}` | Atanan sağlık personeli bir hastaneye ön bildirim gönderir. `pre_alerted` veya `ready` iken başka hastaneye yönlendirir, durum yeni hastane için `pre_alerted` olur, eski hastane vakayı görmez |
| `POST /api/cases/:id/ready` | Boş | Bildirimi alan hastane hazır olduğunu bildirir |
| `POST /api/cases/:id/close` | Boş | Dispeçer hazır vaka akışını kapatır |
| `GET /api/cases/:id/recommendation` | | Yalnız dispeçer. Boş ekipler için en iyi 3 öneri, gerekçe ve çift sevk önerisi (tahmin) |
| `GET /api/cases/:id/hospital-recommendation` | | Dispeçer ve atanan sağlık personeli. En yakın uygun hastane ve ikinci seçenek |
| `POST /api/cases/:id/vitals` | `{respiratoryRate?, spo2?, oxygen?, systolicBp?, pulse?, consciousness?, temperature?, patientGroup?, checklist?, notes?}` | Atanan (birincil ekip) sağlık personeli. Kısmi gönderim serbest, en az bir alan gerekir |
| `POST /api/cases/:id/priority` | `{priority, reason}` | Dispeçer önceliği değiştirir. `reason` 1–280 karakter zorunlu, denetim kaydına yazılır |
| `POST /api/cases/:id/history/search` | `{firstName, lastName}` | Atanan sağlık personeli. Yalnız demo kimlikli adaylar döner, tıbbi veri yok |
| `POST /api/cases/:id/history/confirm` | `{demoId, consent:true}` | Geçmiş girdilerini açar (kaynak ve tarihle), onam denetime yazılır |
| `POST /api/cases/:id/history/share` | `{entryIds}` | Seçilen girdileri ön bildirime ekler, hastane yalnız bunları görür. Boş liste paylaşımı kaldırır |
| `POST /api/cases/:id/family-notification` | `{consent:true}` | Hazır SMS metni (yalnız hastane adı, tıbbi ayrıntı yok), denetime yazılır |
| `POST /api/hospitals/me/capabilities` | `{capabilities?: {cardiology: bool, …}, load?}` | Hastane aktörü kendi tesisinin yetkinlik ve yoğunluk durumunu günceller, veritabanında saklanır |
| `/api/events` | WebSocket | İlk mesajda demo oturumu doğrulanır |

## Vaka komutları

Vaka aşamaları `open → dispatched → pre_alerted → ready → closed`. İlk gönüllü CPR, ikinci AED görevini alır. Farklı iki gönüllü hesabını kullanın. Gönüllü kabulü çağrının aşamasını değiştirmez. Demoda beş ekip vardır (`brigade-1` reanimation, `brigade-2` general, `brigade-3` cardiology, `brigade-4` trauma, `brigade-5` pediatric). ICU yetkinliğine sahip hastane `hospital-1`.

Kabul için çağrı gönüllülere açık olmalı, gönüllünün başka aktif görevi olmamalı ve pozisyonlardan biri boş olmalıdır. Kabulü tekrarlayan aynı gönüllü kendi mevcut görev görünümünü alır. Ekip açık veya atanmış vakaya atanır ve bir aktif vaka taşıyabilir. Vaka başına en çok iki ekip atanır (çift sevk). İlk ekip birincil ekiptir (`brigadeId`), ikincisinin ambulans işaretçisi `ambulance2` olur. Klinik yazma işlemlerini yalnız birincil ekibin sağlık personeli yapar. Sağlık personeli atama sonrasında ön bildirim gönderir. Sadece bildirimin gönderildiği hastane hazır komutunu verebilir. Dispeçer hazır durumundaki vakayı kapatabilir.

Çağrı oluştururken özgün bir `Idempotency-Key` gönderin. Anahtar 1–128 karakterden oluşur. Harf, rakam ve `._:-` karakterleri kullanılabilir. Yeni çağrı `201`, aynı anahtar ve gövdeyle tekrarlanan çağrı `200` döndürür. Ağ hatasından sonra aynı çağrıyı yeniden göndermek gerekirse aynı anahtar ve gövdeyi kullanın. Yeni bir vaka oluşturmak için yeni anahtar üretin. `locationConsent` ancak açık onaydan sonra `true` gönderilir. Aşağıdaki gövde sahne örneğidir.

```json
{
  "category": "heart",
  "priority": "P1",
  "volunteerAlert": true,
  "location": { "lat": 37.946, "lng": 58.397 },
  "locationConsent": true
}
```

## Rol görünümleri

Vaka listesi `{"cases":[]}` zarfını kullanır. Detay ve başarılı komutlar doğrudan vaka nesnesini döndürür. Her görünümde `id`, `status`, `priority`, `createdAt` ve `updatedAt` bulunur. Zamanlar ISO 8601 biçimindedir. Aşağıdaki diğer alanlar koşula göre eklenir.

| Alan | Göründüğü durum |
| --- | --- |
| `category` | Hasta, gönüllü, dispeçer, sağlık personeli, hastane |
| `volunteerAlert` | Hasta, dispeçer, sağlık personeli |
| `brigadeId` | Ekip atandığında dispeçer, sürücü (kendi ekibi) ve sağlık personeli (birincil ekip) |
| `brigadeIds` | Dispeçer ve sağlık personeli. Atanan ekipler, birincil ilk sırada |
| `suspectedArrest` | Dispeçer, sağlık personeli, hastane. Sütun `cases.suspected_arrest` |
| `vitals` | Yalnız dispeçer, atanan sağlık personeli ve ön bildirim alan hastane. `{current, patientGroup, updatedAt, news2, history}`. Sürücü, gönüllü ve hasta asla görmez |
| `priorityReviewSuggested` | Dispeçer. NEWS2 yüksek ve öncelik P1 değilse `true` |
| `callCard` | Yalnız sağlık personeli. `{checklist, notes}` |
| `readiness` | Dispeçer, sağlık personeli, hastane. `ecg`, `shock_room`, `trauma_bay`, `pediatric_resus`, `maternity` |
| `hospitalEtaMinutes` | `{minutes, estimate:true}` ambulanstan hastaneye tahmini süre. Hastane vaka konumunu görmez |
| `history` | Sağlık personeli onaylanan kaydı, hastane yalnız paylaşılan girdileri alır. `label` her zaman `Fictional demo data` |
| `hospitalId` | Ön bildirim gönderildiğinde dispeçer, sağlık personeli ve ilgili hastane |
| `location` | Vaka kapanana kadar hasta, gönüllü, dispeçer, sürücü ve sağlık personeli |
| `responders` | Vaka kapanana kadar hasta, dispeçer ve sağlık personeli bütün aktif işaretçileri, sürücü yalnız ambulans işaretçisini alır. Her işaretçi `{responder, lat, lng}` içerir. İşaretçi türleri `ambulance`, `ambulance2` (ikinci ekip), `cpr`, `aed`. |
| `volunteer` | Gönüllü için `{state:"invited"}` veya `{state:"assigned",assignment:"cpr"\|"aed"}`. AED görevinde ek olarak `aedId` bulunur. |

`category` değerleri `heart`, `trauma`, `child`, `pregnancy`, `other`. `priority` değerleri `P1`, `P2`, `P3`. Hasta kendi vakalarını, ekip atandığı vakaları ve hastane kendisine bildirilen vakaları alır. Gönüllü davet için uygun olduğu vakaları ve kendi görevlerini alır. Dispeçer bütün demo vakalarını görür.

`GET /api/roster`, `brigades`, `hospitals` ve `aeds` dizilerini döndürür. Dispeçere üç kaynak türü de açıktır. Sağlık personeli hastaneleri ve gönüllü AED noktalarını alır. Role kapalı diziler boştur. Her kaynakta `id`, `label` ve `location` bulunur. Ekipte ayrıca `profile` (`reanimation`, `cardiology`, `trauma`, `pediatric`, `general`), `crew` ve dispeçer için `availability` (`free`/`busy`), hastanede `capabilities` (`cardiology`, `stroke`, `trauma`, `pediatrics`, `maternity`, `icu`, `general`) ve `load` (`normal`/`busy`/`full`) vardır. Hastane aktörü yalnız kendi tesisini alır.

## Klinik ve sevk kuralları

- **Ekip önerisi:** gerekli profil `suspectedArrest` → reanimation, heart → cardiology, trauma → trauma, child → pediatric, diğer → general. Tahmini süre = kuş uçuşu × 1,35, P1 için 45 km/s, diğerleri için 35 km/s (her zaman `estimate`). Puan = süre + uyumsuzluk cezası (tam eşleşme 0, uzmanlık gereken vakada general 4, diğer 8). Yalnız boş ekipler, en iyi 3. P1 vakada doğru profildeki ekip en yakın ekipten 5 dakikadan fazla yavaşsa `dualDispatch.suggested=true`. Sistem kendi başına atama yapmaz.
- **Hastane önerisi:** gerekli yetkinlik arrest → icu, heart → cardiology, trauma → trauma, child → pediatrics, pregnancy → maternity, diğer → general. Yetkinliği olmayan veya `full` hastane atlanır, `busy` +5 dk ekler. `recommended` ve `runnerUp` döner, ikisi de `null` olabilir.
- **NEWS2:** RCP standardı, SpO2 ölçek 1. Risk: toplam 0–4 `low` (tek parametre 3 ise `low-medium`), 5–6 `medium`, 7+ `high`. Hiç parametre yoksa `risk:null`. `patientGroup` verilmezse kategoriden türetilir (child → child, pregnancy → pregnant). Çocuk ve gebelikte `news2 = {applicable:false, notApplicable:true, reason}`. Aralıklar: `respiratoryRate` 0–80, `spo2` 50–100, `systolicBp` 30–300, `pulse` 20–300, `temperature` 25–45, `consciousness` A/C/V/P/U, `oxygen` boolean. `checklist` en çok 20 madde (boolean), `notes` en çok 1000 karakter. Her gönderim zaman damgalı geçmişe eklenir, `current` alan alan en son değerlerdir.
- **Demo hastane geçmişi (kurgusal veri):** `search` sonucu `result: none|single|several`. Birden çok eşleşmede `candidates` boş döner ve sağlık personeli hasta demo kimliğini sorup `confirm` çağırır (örnek: `DEMO-001` Mergen Demoýew, 12 Ekim 2026, Demo Hospital A, cardiology, planlı kontrol; `Selbi Meredowa` iki kayıtla çoklu eşleşme dalını verir). Ad aramasında aksan duyarsızdır. Bu adım diğer akışları engellemez.
- **Aile bildirimi:** önce ön bildirim ile hastane seçilmiş olmalıdır. Tarayıcı SMS göndermez, hazır metin açılır.
- Her yazma işlemi `audit` tablosuna yazılır. `detail` (JSONB) öncelik gerekçesi, onam ve hedef hastane gibi ayrıntıları taşır. Hastane yetkinlik değişikliklerinde `case_id` boştur.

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

[Makinece okunabilir REST sözleşmesi ve WebSocket mesajları](openapi.json) · [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html)
