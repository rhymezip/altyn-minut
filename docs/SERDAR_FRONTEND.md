# Serdar için React entegrasyonu

Backend'i [README'deki](../README.md) adımlarla ayağa kaldır. React arayüzünde aktör seçici, rol ekranı ve ortak API istemcisiyle başla. Haritayı her rolün dönen vaka görünümüne bağla. Sunucu sözleşmesi için [OpenAPI dosyası](openapi.json) ve [API rehberi](API.md) birlikte kullanılabilir. Bu belge son sözleşmeyi (triyaj cevapları, yerelleştirme, QR tıbbi kimlik, simülatör, harita verisi) özetler. Ayrıntılı alan listesi API rehberindedir. `docs/openapi.json` bir backend testiyle canlı yanıtlara karşı denetlenir: belgede olmayan alan testten geçmez.

## Yerel Vite bağlantısı

Tarayıcıdaki API isteklerini aynı origin'deki göreli `/api` yoluyla yap. Vite geliştirme sunucusu bunları yerelde çalışan backend'e iletebilir.

```ts
import { defineConfig } from "vite"

export default defineConfig({
  server: {
    proxy: {
      "/api": { target: "http://127.0.0.1:3001", ws: true, changeOrigin: false },
    },
  },
})
```

Telefonla prova için Vite'ı yerel ağda dinlet. Telefonda açılan sayfa ve API aynı Vite adresini kullandığında backend makinenin loopback adresinde kalabilir. Prova origin’ini backend başlatırken `CORS_ORIGIN` listesine tam adresiyle ekle. Örneğin Vite gerçekten bu adreste çalışıyorsa `CORS_ORIGIN=https://192.168.1.50:5173,http://localhost:5173 npm start` kullan. GPS denenecekse telefonda güvenilen HTTPS gerekir. Sahne akışı sabit demo koordinatlarıyla GPS ve tile bağlantısı olmadan da çalışabilmeli. [Vite proxy ayarı](https://vite.dev/config/server-options#server-proxy) · [Geolocation standardı](https://www.w3.org/TR/geolocation/)

## Sunucu sözleşmesinin değişen yerleri

1. **Öncelik istemciden gelmez.** Hasta yalnız triyaj cevaplarını gönderir: `category` (`heart|trauma|child|pregnancy|other`), `conscious` (`yes|no|unknown`), `breathing` (`normal|difficult|no|unknown`), `redFlag` (`yes|no|unknown`). Sunucu `priority`, `suspectedArrest` ve gönüllü çağrısını hesaplar. Eski `priority` ve `volunteerAlert` alanları artık reddedilir (`400`). Yanıttaki `triageReason` (+ `triageReasonCode`, `triageReasonFactors`) kullanıcıya "neden bu öncelik" olarak gösterilir. Bilinmeyen cevap önceliği hiçbir zaman düşürmez.
2. **Sahne konumu sabit koddan değil `GET /api/demo/scenario` yanıtından gelir.** `stageLocation` (37.938, 58.395) hastanın demo konumudur. Gönüllü davetleri, mesafeler ve simülatör bu konuma göre hesaplanır. Konumu sabit kodlama, uygulama açılışında bir kez oku.
3. **Dil.** Varsayılan Türkmencedir (`tk`), ayrıca `ru` ve `en`. Aşağıdaki "Dil" bölümüne bak.
4. **Simülasyon** dispeçer demo panelinden başlar, ekranlar gerçek GPS göndermek zorunda değildir.
5. **Tıbbi kimlik** isteğe bağlıdır ve onamla gider.
6. **Harita verisi hazır gelir.** Vaka görünümündeki `responders[]` her işaretçi için `route`, `etaSeconds`, `etaMinutes`, `arrived`, `bearing`, `markerId` ve çevrilmiş `label` taşır. Statik katmanlar `GET /api/map/layers`, açılış görünümü `scenario.map`. Arayüzde mesafe veya süre hesaplama.
7. **Dürüstlük etiketleri sunucudan gelir.** `scenario.labels` (karar desteği, kurgusal veri, simülasyon, tahmin, rota tahmini) ve önerilerdeki `decisionSupport` metnini ilgili ekranda göster (kural 6.6, 8.4).
8. **Token bir JWT'dir.** Değişen bir şey yok: opak Bearer olarak sakla ve gönder. Yeni olan: backend yeniden başlasa da token geçerli kalır (sahnede yeniden giriş gerekmez). Giriş yanıtına `tokenType`, `displayName` ve `expiresAt` eklendi. 401 veya WebSocket `1008` hesabın kapatıldığı ya da PIN'in değiştiği anlamına da gelebilir: giriş ekranına dön.
9. **Telefonla giriş (isteğe bağlı).** Kullanıcı numarasını yazar → `POST /api/auth/request-code {phone}`; kod SMS ile gelmez, backend terminalinde görünür (lokal demo) → kullanıcı kodu girer → `POST /api/auth/verify {phone, code, lang?}` normal oturum yanıtını (JWT) ve `created` döner. Bilinmeyen numara yeni bir hasta hesabı açar; super admin bir numarayı gönüllü veya personel hesabına bağlayabilir. Hatalar: `401 error.code_invalid`, `429 error.code_attempts` / `error.code_rate`.
10. **`/health` artık veritabanına da bakar:** `{status, mode, database}`, PostgreSQL yoksa 503. "Serwer elýeterli däl" göstergesi için uygundur.
11. **Dispeçer, hastane, dolandyryş ve tiz kömek topary (sürüji + lukman, telefon tarayıcısında) web panelde.** Mobil uygulamada hasta ve gönüllü kalır. Backend `http://<dizüstü-ip>:3001/` adresinde bir web panel sunar; stage console yerine projektörde bu panel açılabilir. Mobil uygulamanın kullandığı uçlar değişmedi.

## Dil

Dil sırası: `?lang=tk|ru|en` sorgu parametresi, oturum dili, `Accept-Language`, en son `tk`. En basit kullanım: dil seçicisinde seçilen değeri oturum açarken gönder ve kimlik mesajında tekrarla.

```ts
const session = await api("/api/demo/session", { actorId, pin, lang })   // lang: "tk" | "ru" | "en"
socket.send(JSON.stringify({ type: "authenticate", token: session.token, lang }))
```

Dil değiştiğinde yeni oturum açmak gerekmez, istekte `?lang=` kullan ve WebSocket'i yeni `lang` ile yeniden kimlik doğrulat. Sunucu insan metinlerini (`triageReason`, `instruction`, `label`, hata `message`, hazır mesajlar, NEWS2 yorumu, öneri gerekçeleri, aile SMS'i, ön konumlandırma gerekçesi) seçilen dilde üretir. Fixture kimlikleri (`brigade-1`, `hospital-1`, `aed-1`, `P1`, durum değerleri) hiçbir dilde değişmez. Mantığı bu kimliklere ve kodlara bağla, metni ekranda göster.

Her çevrilen metnin yanında makine kodu vardır (`…Code`, bazen `…Params`). Arayüz kendi sözlüğüyle çizmek isterse metin yerine kodu kullanır. Hata gövdesi: `{"error":{"code":"CONFLICT","message":"…","messageKey":"error.case_closed","params":{…}}}`. Akışı HTTP durumuna ve `error.code` alanına, gösterimi `message` (veya `messageKey` + kendi sözlüğün) üzerine kur. Türkmence ve Rusça metinler etkinlikten önce ana dili konuşan biri tarafından okunmalıdır (backend sözlük dosyalarında TODO var). Arayüzün kendi sabit metinleri de Türkmence olmalıdır (kural 1.5).

## Ekran ve komut eşleşmesi

| Rol | Ekran | İlk okuma | Kullanıcı işlemi (uç) |
| --- | --- | --- | --- |
| Hepsi | Rol seçici | `GET /api/demo/scenario` (herkese açık: aktör kimlikleri, sahne konumu) | `POST /api/demo/session` `{actorId, pin, lang?}`, token ve `actor.role` oturuma alınır |
| Hasta | SOS | WebSocket vaka listesi | `POST /api/cases` (triyaj cevapları, konum onayı, isteğe bağlı `medicalId` / `qrPayload`). Çevrimdışıysa `POST /api/cases/sms-code`, ağ gelince `POST /api/cases/sync` |
| Hasta | Takip | `GET /api/cases/:id` veya WebSocket (`responders[]`: ambulans ve gönüllüler, ETA geri sayımı, kimlik yok) | `POST /api/cases/:id/messages` `{presetId, number?}` (hazır mesajlar `GET /api/message-presets`), `POST /api/cases/:id/worsened`, `POST /api/cases/:id/medical-id` (ekle ya da onayı geri çek). Hasta konum göndermez, vaka konumu çağrıdaki konumdur. Kapanınca `locationSharingEnded.text` göster |
| Hasta | Tıbbi kimlik / QR | | `POST /api/medical-id/qr` `{medicalId}` ile çıkartma yükü üretir. Okutulunca `POST /api/cases` gövdesinde `source:"qr"` + `qrPayload` |
| Gönüllü | Davet | `GET /api/cases`, WebSocket | `POST /api/cases/:id/accept` veya `/decline`. Kabulden sonra `instruction` (CPR veya AED) gösterilir |
| Gönüllü | Görev ve AED haritası | WebSocket, `GET /api/map/layers` (yalnız AED noktaları) | `POST /api/cases/:id/volunteer-status` `{status}` (`en_route`, `arrived`, `cpr_started`, `aed_picked`, `aed_arrived`; `aed_arrived` için önce `aed_picked`), `POST /api/cases/:id/location`. Kendi işaretçisi `responders[0]`, rotası AED üzerinden. Kapanınca `POST /api/cases/:id/debrief` `{wellbeing}` |
| Dispeçer | Vaka listesi ve harita | `GET /api/cases`, `GET /api/roster`, `GET /api/map/layers`, WebSocket | `GET /api/cases/:id/recommendation` (ekip önerisi), `POST /api/cases/:id/dispatch` `{brigadeId}` (çift sevk için ikinci ekip), `POST /api/cases/:id/priority` `{priority, reason}`, `POST /api/cases/:id/messages`, `POST /api/cases/:id/cancel` `{reason}`, `POST /api/cases/:id/close` |
| Dispeçer | Demo paneli | `GET /api/demo/scenario` | `POST /api/demo/simulation` `{caseId, action:"start"\|"stop", speed?}`, `POST /api/demo/reset` |
| Dispeçer | Analitik ve ön konumlandırma | | `GET /api/analytics`, `GET /api/audit?caseId=`, `GET /api/prepositioning?hour=` |
| Sürücü | Görev | `GET /api/cases`, WebSocket (yalnız kendi ambulansının rotası ve ETA'sı) | `POST /api/cases/:id/crew-status` `{status}` (`en_route`, `arrived`, `handover`, yalnız ileri), `POST /api/cases/:id/location` |
| Sağlık personeli | Vaka ve ölçümler | `GET /api/cases/:id` | `POST /api/cases/:id/vitals` (kısmi gönderim serbest). Yanıtta `vitals.news2`, `vitals.current`, `vitals.history`, `priorityReviewSuggested` |
| Sağlık personeli | Hastane seçimi | `GET /api/roster`, `GET /api/map/layers` (hastaneler), `GET /api/cases/:id/hospital-recommendation` | `POST /api/cases/:id/pre-alert` `{hospitalId}` (yeniden yönlendirme dahil), `POST /api/cases/:id/crew-status` |
| Sağlık personeli | Geçmiş | | `POST /api/cases/:id/history/search` `{firstName,lastName}`, `…/history/confirm` `{demoId,consent:true}`, `…/history/share` `{entryIds}` |
| Sağlık personeli | Aile bildirimi | | `POST /api/cases/:id/family-notification` `{consent:true}`. Yanıtta `smsText`, `smsUri` (varsa `recipient`) |
| Hastane | Gelen vakalar | `GET /api/cases`, WebSocket | `POST /api/cases/:id/ready`, `POST /api/hospitals/me/capabilities` `{capabilities?, load?}` |

Ağ katmanı ham token, rol ve vaka görünümünden oluşan oturum durumunu yönetir. Ekranlar arası seçim ve form değerlerini ayrı UI durumunda tut. Rolü oturum yanıtındaki `actor.role` üzerinden seç. Ekran URL’sinden yetki veya ekip kimliği türetme. Rol değişince önceki akışı durdur ve listeyi temizle. Demo için her cihazda bir rol açmak, iki gönüllüyü ayrı oturumlarda göstermeyi kolaylaştırır.

Ekranların ne göreceği sunucuda rol başına süzülür: gönüllü hastanın kimliğini ve tıbbi verisini görmez, dispeçer tıbbi kimlikte yalnız `medicalIdAttached` bayrağını görür, tıbbi kimlik verisi yalnız hastada, birincil ekibin sağlık personelinde ve ön bildirim hedefi hastanede bulunur. Ölçümler, çağrı kartı ve demo geçmişi de yalnız birincil ekibin sağlık personeline gelir (çift sevkteki ikinci ekip görmez). İstemcide ek süzme yapma, görünümde olmayan alanı varsayma.

### Tıbbi kimlik ve QR akışı

1. Hasta formu `{bloodType, allergies[], chronicConditions[], medications?[], emergencyContact?{name,phone}, birthYear?, notes?}` alanlarını doldurur (yalnız kurgusal veri). Doğrulama hataları `messageKey: medid.*` ile döner.
2. Vaka oluştururken `medicalId` + `medicalIdConsent: true` gönderilir. Onam olmadan `400`. Sonradan eklemek veya geri çekmek için `POST /api/cases/:id/medical-id` (`{medicalId, consent:true}` veya `{consent:false}`).
3. QR çıkartması için `POST /api/medical-id/qr` `{medicalId}` yanıtındaki `payload` (`AM1:…`) bir QR kütüphanesiyle çizilir. Okutulunca (demo panelinde kamera yerine yük metni yapıştırma yeterlidir) `POST /api/cases` gövdesinde `source:"qr"` ve `qrPayload` gönderilir, `medicalId` ile birlikte gönderilmez. `GET /api/demo/scenario` içindeki `medicalId.qrPayload` sahne hastasının hazır yüküdür.
4. Demoda QR verinin kendisini taşır, bunu ekranda "demo" olarak belirt. Üretimde yalnız opak kimlik olurdu.

### Simülasyon

Dispeçer demo panelindeki "Simülasyonu başlat" düğmesi ekibi atadıktan sonra `POST /api/demo/simulation` `{caseId, action:"start", speed}` çağırır. `speed` değerini `GET /api/demo/scenario` yanıtındaki `simulation.recommendedSpeed` alanından al (şu an 3: gönüllüler yaklaşık 72–120 sn, ambulans yaklaşık 166 sn içinde varır, yani sahnede yaklaşık 3 dakika). Hız 1..20 aralığında bir çarpandır. Çalışırken sunucu ambulans ve gönüllü konumlarını ve durumlarını kendisi ilerletir (`en_route`, `arrived`, `cpr_started`, `aed_picked`, `aed_arrived`), WebSocket listesi bunları yansıtır. Telefonlar GPS göndermek zorunda değildir. Vaka görünümündeki `simulation: {running, speed}` alanı hasta, dispeçer ve sağlık personeli ekranında görünür bir "Simülasyon" etiketi çizmelidir (kural 8.4). Durdurmak için `action:"stop"`. Vaka kapanınca, iptal edilince, tüm katılımcılar varınca ve `demo/reset` ile simülasyon kendiliğinden durur. Gönüllüler her zaman ambulanstan önce varır, bunu sahnede anlatabilirsin.

### Harita (Leaflet)

Sunucu mesafe, süre ve yön hesaplar, arayüz yalnız çizer. Açılışta `scenario.map` ile görünümü kur, her vaka anlık görüntüsünde işaretçileri `markerId` anahtarıyla güncelle.

```ts
map.fitBounds(scenario.map.bounds)                     // [[güney, batı], [kuzey, doğu]]
for (const r of view.responders ?? []) {
  upsertMarker(r.markerId, [r.lat, r.lng], { label: r.label, rotation: r.bearing ?? 0, done: r.arrived })
  upsertPolyline(r.markerId, r.route, { dashArray: "6 6" })   // düz çizgi, varınca boş dizi
  setEta(r.markerId, r.arrived ? "✓" : `${r.etaMinutes} min`)
}
// Rota ve süre tahmindir: haritanın köşesinde scenario.labels.routeEstimate.text göster.
```

- `responders` rol başına süzülür: hasta, dispeçer ve sağlık personeli hepsini, sürücü yalnız kendi ambulansını, atanmış gönüllü yalnız kendisini alır. Kimlik yoktur, etiketler `Meýletinçi 1 · CPR` gibidir. Dispeçer listesi (`volunteers[]`) aynı `markerId` ile işaretçiye bağlanır.
- AED koşucusunun rotası `aed_picked` bildirilene kadar AED üzerinden geçer, sonra doğrudan hastaya gider.
- `etaMinutes` ekip önerisiyle aynı yuvarlanır. Geri sayım için `etaSeconds` kullan, her yeni anlık görüntüde yeniden eşitle.
- Statik katmanlar: `GET /api/map/layers`. Dispeçer ekipleri (`base`, canlı `position`, `availabilityLabel`), hastaneleri (`capabilityLabels`, `loadLabel`), AED noktalarını (`openNow`, `openLabel`), aktif gönüllüleri (`Meýletinçi N`, kimliksiz) ve ilçe talebini (`districts`, sentetik, tahmin) alır. Gönüllü yalnız AED, sağlık personeli yalnız hastaneler alır. Katman verisi durağandır, vaka değiştikçe veya birkaç saniyede bir yeniden oku.

### Ölçümler ve NEWS2

`POST /api/cases/:id/vitals` yalnız atanan birincil ekibin sağlık personeli içindir. Alanlar: `respiratoryRate`, `spo2`, `oxygen`, `systolicBp`, `pulse`, `consciousness` (`A|C|V|P|U`), `temperature`, `patientGroup`, `checklist`, `notes`. Sahnede demo adımı 9 için `scenario.vitals` gövdesini gönder (NEWS2 = 8, yüksek risk). Yanıttaki `vitals.news2` toplam puanı, `risk` kodunu, `riskLabel` metnini, parametre puanlarını (`scores`) ve eksik parametreleri (`missing`) verir. Çocuk ve gebelikte `applicable:false` gelir, puan gösterme, açıklamayı (`reason`) göster. `priorityReviewSuggested: true` ise dispeçer ekranında "önceliği gözden geçir" önerisi çıkar, öncelik otomatik değişmez (`POST …/priority`, gerekçe zorunlu).

### Hastane yetkinlikleri

Hastane ekranı kendi tesisinin yetkinliklerini (`cardiology`, `stroke`, `trauma`, `pediatrics`, `maternity`, `icu`, `general`) ve yoğunluğunu (`normal|busy|full`) `POST /api/hospitals/me/capabilities` ile günceller. Dispeçer ve sağlık personeli listesi `GET /api/roster` ve `hospital-recommendation` yanıtı bu değişikliği hemen yansıtır (`full` hastane önerilmez). Değişiklik `demo/reset` ile fixture değerine döner.

### Geçmiş arama ve aile bildirimi

Geçmiş yalnız kurgusal demo verisidir ve her yerde "Kurgusal demo verisi" (`label`) etiketiyle gösterilir. Akış: `search` (ad, soyad) → `result: none|single|several`. Birden çok eşleşmede aday listesi boş döner, personel hastaya demo kimliğini sorar → `confirm` `{demoId, consent:true}` girdileri açar → `share` `{entryIds}` seçilen girdileri hastane ön bildirimine ekler. Aile bildirimi için önce hastane seçilmiş olmalı. Yanıttaki `smsText` bir SMS taslağıdır, tarayıcı göndermez: `smsUri` bağlantısı kullanıcının SMS uygulamasını açar.

### Demo sıfırlama

Provalar arasında dispeçer demo panelinden `POST /api/demo/reset` çağır (`DEMO_RESET=0` ise 403). Vaka, atama, konum, mesaj, denetim kayıtlarını siler, çalışan simülasyonu durdurur, hastane yetkinliklerini fixture değerine döndürür. Cihazlardaki açık oturumlar geçerli kalır. Her cihaz boş liste alır, ekranları temizle.

## Prova girdileri

Tüm PIN değerleri `2026`. Vaka oluşturmada yeni bir `Idempotency-Key` gönder. Tablodaki sonraki komutlara ilk yanıtın vaka kimliğini (`:id`) ver.

| # | İşlem | Aktör | Uç | JSON |
| --- | --- | --- | --- | --- |
| 0 | Senaryoyu oku | herkese açık | `GET /api/demo/scenario` | |
| 1 | Oturumlar | her cihaz | `POST /api/demo/session` | `{"actorId":"patient-1","pin":"2026","lang":"tk"}` (diğerleri: `volunteer-1`, `volunteer-2`, `dispatcher-1`, `driver-1`, `medic-1`, `hospital-1`) |
| 2 | Tıbbi kimlik QR yükü (isteğe bağlı) | `patient-1` | `POST /api/medical-id/qr` | `{"medicalId":{"bloodType":"A+","allergies":["Penisillin"],"chronicConditions":["Gipertoniýa"],"medications":["Aspirin"],"emergencyContact":{"name":"Demo garyndaşy","phone":"+993 12 345678"},"birthYear":1968,"notes":"Toslama demo maglumatlary"}}` (aynısı `scenario.medicalId.data`) |
| 3 | Demo çağrısı (arrest) | `patient-1` | `POST /api/cases` | `{"category":"heart","conscious":"no","breathing":"no","redFlag":"unknown","location":{"lat":37.938,"lng":58.395},"locationConsent":true}` (QR ile: `"source":"qr","qrPayload":"AM1:…"`, onamlı formda: `"medicalId":{…},"medicalIdConsent":true`) |
| 4 | CPR görevine ilk kabul | `volunteer-1` | `POST /api/cases/:id/accept` | `{}` |
| 5 | AED görevine ikinci kabul | `volunteer-2` | `POST /api/cases/:id/accept` | `{}` |
| 6 | Ekip önerisini oku | `dispatcher-1` | `GET /api/cases/:id/recommendation` | |
| 7 | Ekip ata | `dispatcher-1` | `POST /api/cases/:id/dispatch` | `{"brigadeId":"brigade-1"}` |
| 8 | Hazır mesaj (hasta) | `patient-1` | `POST /api/cases/:id/messages` | `{"presetId":"floor_n","number":3}` |
| 9 | Hazır mesaj (dispeçer) | `dispatcher-1` | `POST /api/cases/:id/messages` | `{"presetId":"help_coming"}` |
| 10 | Simülasyonu başlat | `dispatcher-1` | `POST /api/demo/simulation` | `{"caseId":"<id>","action":"start","speed":3}` (hız senaryodaki `simulation.recommendedSpeed`) |
| 11 | Elle ilerletmek istersen: gönüllü durumu | `volunteer-1` | `POST /api/cases/:id/volunteer-status` | `{"status":"en_route"}` sonra `arrived`, `cpr_started` |
| 12 | Elle ekip durumu | `driver-1` | `POST /api/cases/:id/crew-status` | `{"status":"arrived"}` |
| 13 | Ölçümler (NEWS2 = 8) | `medic-1` | `POST /api/cases/:id/vitals` | `{"respiratoryRate":26,"spo2":90,"oxygen":true,"systolicBp":120,"pulse":88,"consciousness":"A","temperature":37}` (aynısı `scenario.vitals`) |
| 14 | Geçmiş ara | `medic-1` | `POST /api/cases/:id/history/search` | `{"firstName":"Mergen","lastName":"Demoýew"}` |
| 15 | Geçmişi aç | `medic-1` | `POST /api/cases/:id/history/confirm` | `{"demoId":"DEMO-001","consent":true}` |
| 16 | Hastane önerisini oku | `medic-1` | `GET /api/cases/:id/hospital-recommendation` | |
| 17 | ICU hastanesine ön bildirim | `medic-1` | `POST /api/cases/:id/pre-alert` | `{"hospitalId":"hospital-1"}` |
| 18 | Geçmişi hastaneyle paylaş | `medic-1` | `POST /api/cases/:id/history/share` | `{"entryIds":["DEMO-001/1"]}` |
| 19 | Aile bildirimi | `medic-1` | `POST /api/cases/:id/family-notification` | `{"consent":true}` |
| 20 | Hastane yoğunluğu (isteğe bağlı) | `hospital-1` | `POST /api/hospitals/me/capabilities` | `{"load":"busy"}` |
| 21 | Hazır | `hospital-1` | `POST /api/cases/:id/ready` | `{}` |
| 22 | Kapat | `dispatcher-1` | `POST /api/cases/:id/close` | `{}` |
| 23 | Gönüllü değerlendirmesi | `volunteer-1` | `POST /api/cases/:id/debrief` | `{"wellbeing":"ok"}` |
| 24 | Ön konumlandırma (isteğe bağlı) | `dispatcher-1` | `GET /api/prepositioning?hour=13` | saat için `prepositioning.suggestedHour` kullan |
| 25 | Provalar arası sıfırlama | `dispatcher-1` | `POST /api/demo/reset` | `{}` |

Adım 10'dan sonra 11 ve 12 gerekmez, simülatör bunları yazar. Bu tablonun tamamını Türkmence dökümle `backend/scripts/demo-walkthrough.sh` çalıştırır (`API=http://127.0.0.1:3001 SPEED=20 ./scripts/demo-walkthrough.sh`), her prova öncesi backend'in hazır olduğunu böyle doğrula. Canlı ekranlarda geçişi belirleyen veri sunucunun tam vaka listesidir. Sahne konumunda davet edilenler en yakından başlayarak `volunteer-1` (420 m), `volunteer-4` (500 m), `volunteer-2` (600 m), `volunteer-3` (700 m). `volunteer-7` (770 m) dördüncüden uzak olduğu için çağrılmaz.

## Terminalden ilk çağrı

Aşağıdaki örneği çalıştırmak için backend ve `jq` gerekir. Çıktı bir sonraki komutta kullanacağın vaka kimliğini içerir.

```bash
API=http://127.0.0.1:3001

token=$(curl -fsS "$API/api/demo/session" \
  -H 'Content-Type: application/json' \
  -d '{"actorId":"patient-1","pin":"2026","lang":"tk"}' | jq -er .token)

curl -fsS "$API/api/cases" \
  -H "Authorization: Bearer $token" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(node -p 'crypto.randomUUID()')" \
  -d '{"category":"heart","conscious":"no","breathing":"no","redFlag":"unknown","location":{"lat":37.938,"lng":58.395},"locationConsent":true}' \
  | jq '{id, status, category, priority, suspectedArrest, triageReason, location}'
```

## WebSocket bağlantısı

Arayüzü hazır göstermek için ilk `cases` mesajını bekleyebilirsin. REST ile ilk listeyi de alıyorsan bağımsız GET yanıtının daha yeni bir WebSocket görünümünün üzerine yazmasına izin verme. Vite proxy kullanıldığında aşağıdaki örnek, sayfanın origin'inden bağlanır.

```ts
const url = new URL("/api/events", window.location.origin)
url.protocol = window.location.protocol === "https:" ? "wss:" : "ws:"

const socket = new WebSocket(url)
socket.addEventListener("open", () => {
  socket.send(JSON.stringify({ type: "authenticate", token, lang }))   // lang isteğe bağlı: tk | ru | en
})
socket.addEventListener("message", ({ data }) => {
  const snapshot = JSON.parse(data)
  if (snapshot.type === "cases" && Array.isArray(snapshot.cases)) {
    setCases(snapshot.cases)
  }
})
```

Bağlantı kesilirse 1 saniyeden başlayan, üst sınırı 10 saniye olan bir geri çekilme ile yeniden bağlan. Her yeni bağlantıya ilk `authenticate` mesajını (gerekirse `lang` ile) gönder ve tam listeyi al. Ekran veya aktör değişiminde socket'i, abonelikleri ve planlanmış yeniden bağlantıları temizle. Önceki oturumun callback'lerini devre dışı bırak. `1008` kodunda WebSocket oturumu kapatılmıştır (geçersiz `lang` dahil). Bu durumda ve REST `401` durumunda yeniden giriş akışını göster. Simülasyon çalışırken liste her tikte güncellenir, durum karşılaştırması yapmadan listeyi olduğu gibi yaz.

## Harita ve erişilebilirlik

Hasta, ekip ve gönüllü işaretçilerini yalnızca ilgili rol görünümündeki `responders[]` üzerinden çiz. Veriler temizlenince (vaka kapanınca `responders` gelmez) işaretçileri ve rotaları kaldır. Gönüllünün AED haritası `GET /api/map/layers` içindeki `aeds` katmanıdır. Düz çizgi rotayı ve süreyi `scenario.labels.routeEstimate.text` ile tahmin olarak etiketle, simülasyon çalışırken `view.simulation.label` metnini göster. İnternet bağlantısına ihtiyaç duymayan bir düz harita zemini prova için yeterlidir. OSM tile kullanırsan haritada kaynak atfını göster, çevrimdışı prova için yerel demo zeminini kullan. [OSM tile kullanım politikası](https://operations.osmfoundation.org/policies/tiles/)

Önceliği hem metin hem renkle göster. Buton metnini rolün günlük diliyle yaz ve ağ beklerken tekrarlanan tıklamaları engelle. Hastaya vaka kapanınca konum paylaşımının bittiğini göster. Sağlık personeli, dispeçer ve hastane ekranındaki karar desteği ibaresi (`scenario.labels.decisionSupport.text`, önerilerde `decisionSupport`) arayüzün kapsamını açık tutar. Ön konumlandırma, öneri süreleri ve NEWS2 gibi tahmin alanlarını "tahmin" veya "karar desteği" olarak etiketle.

## Gönüllü kaydı telefonla (mobil için yapılacak iş)

Backend hazır; bu bölüm mobil uygulamanın gönüllü kayıt ekranında yapılacakları anlatır. Amaç: gönüllü "Hasap ID + PIN" yerine **telefon numarası ve tek kullanımlık kod** ile kaydolur. Lokal demoda kod SMS ile gelmez, backend'in terminalinde büyük bir kutuda görünür (gerçek kullanımda aynı uç SMS gönderir). Sahnede söylenecek cümle: "Gönüllü telefonunu doğrular; gerçek sistemde kod SMS ile gelir."

1. **Numara.** Kayıt formunda (tür ve sertifika tarihi alanlarının yanında) telefon alanı → "Kod al":
   `POST /api/auth/request-code` `{"phone":"+99361234567"}` → `{sent:true, channel:"terminal", phone, expiresInSeconds:300, message}`. `message` metnini göster ("Kod serweriň terminalyna iberildi"). Kod yanıtta **yoktur**.
2. **Kod.** 6 haneli kod alanı → "Hasaba al":
   ```json
   POST /api/auth/verify
   {"phone":"+99361234567","code":"530566","lang":"tk",
    "register":{"role":"volunteer","displayName":"Meýletinçi #42","kind":"student","certExpires":"2027-06-30",
                "location":{"lat":37.938,"lng":58.395}}}
   ```
   `kind`: `student | nurse | doctor | village_health_worker` (uygulamadaki KINDS ile aynı). `location`: gönüllünün şu anki konumu; sahne için geliştirici seçeneklerindeki demo konumu açıksa `scenario.stageLocation`. Yanıt normal oturumdur (`token`, `actor`, `displayName`, `expiresAt`) + `created`. Numara ilk kez geliyorsa yeni gönüllü hesabı (`v-xxxxxxxx`) açılır; tekrar gelirse aynı hesaba girer ve `register` yok sayılır.
3. **Saklama.** `actor.id` gönüllü hesabıdır (bugünkü `volunteerActor` yerine). Bu hesapta PIN yok: oturumu **token ile** tut (JWT 12 saat geçerli, backend yeniden başlasa da düşmez). Token 401 dönerse kayıt ekranına dön ve kodu yeniden iste.
4. **"Häzir kömek edip bilerin" anahtarı ve konum.** `POST /api/volunteers/me` `{"available":true|false, "location":{lat,lng}}` (ikisi de isteğe bağlı). Yanıttaki `alertable` false ise "şu an çağrı almazsınız" göster. Konumu uygulama açılışında ve anahtar açılınca gönder; davetler bu konuma göre (800 m) seçilir.
5. **Hatalar.** `401 error.code_invalid` (yanlış/süresi dolmuş kod), `429 error.code_attempts` / `error.code_rate`, `409 error.phone_not_volunteer` (numara hasta veya personel hesabına bağlı), `400` (form alanı). Metinler istek diline göre çevrilmiş gelir (`error.message`).

`volunteer-1` / `volunteer-2` + PIN ile giriş aynen çalışmaya devam eder; sahnede yedek olarak kalabilir.

## 15 Aralık: mobilde yapılan değişiklikler (bilgi için)

Çıkış günü için mobilde küçük ve test edilmiş değişiklikler yapıldı (`npm run typecheck` ve `npm test` temiz):

- `services/backendMap.ts`: hasta ekranı durumu artık ekibin ilerlemesinden (`phase`) gelir. Hastaneye ön bildirim, ekip daha yoldayken "hastaneye götürülüyor" göstermez. Teslimde çağrı kapanır, bitiş ekranı açılır. Gönüllü, ekip yerine varınca serbest bırakılır.
- `app/patient/triage.tsx`: **"Soraglary geç — derrew çagyr"** butonu; cevaplanmayan sorular "bilmiyorum" sayılır.
- `app/patient/offline.tsx`: **"SMS + jaň"** simülasyonu (SMS gidiyor → 03 aranıyor → "konuşabiliyor musunuz?"). Çağrı `sms_fallback` kanalıyla oluşur, takip ekranı açılır. Gerçek SMS butonu ikincil olarak duruyor.
- `components/RatingCard.tsx` ve `app/volunteer/index.tsx`: gönüllü kendi reytingini (puan, yıldız, sıra) ve ilk 5'i görür (`GET /api/volunteers/leaderboard`).
- Türkmence metinlerde "Brigada" yerine "Topar".
