# Altyn Minut mimarisi

Altyn Minut, acil çağrıdan hastane devrine kadar hasta, gönüllü, dispeçer, sürücü, sağlık personeli ve hastane ekranlarını tek bir olay akışında buluşturan hackathon prototipidir. Demoda yalnızca kurgusal veriler kullanılır. Yazılım tıbbi karar desteği prototipidir. Çağrı önceliği ve gönüllü çağrısı sunucuda, kurgusal bir triyaj tablosuyla hesaplanır. Bu tablo klinik olarak doğrulanmış bir algoritma değildir. NEWS2 puanı, ekip ve hastane önerileri hesaplanmış tahminlerdir. Ambulans atamasını dispeçer onaylar.

## Bileşenler

```mermaid
flowchart LR
    UI["Mobil uygulama (hasta, gönüllü, sürücü)"]
    PANEL["Web panel: dispeçer, sağlık personeli, hastane, admin, super admin"]
    MAP["Leaflet harita"]
    GW["Android SMS ağ geçidi (isteğe bağlı)"]
    HTTP["Node.js HTTP / TypeScript"]
    AUTH["Oturum ve vaka yetkisi"]
    RULES["Vaka komutları ve geçiş kuralları"]
    DB[("PostgreSQL")]
    VIEW["Rol bazlı veri görünümü"]
    WS["WebSocket vaka anlık görüntüleri"]
    I18N["Yerelleştirme (tk, ru, en)"]
    SIM["Hareket simülatörü (bellek içi)"]
    GEO["Harita geometrisi: rota, ETA, yön (map.ts)"]

    UI -->|"REST / Bearer JWT"| HTTP
    PANEL -->|"REST / Bearer JWT"| HTTP
    PANEL --- MAP
    GW -->|"sms:received webhook"| HTTP
    HTTP -->|"aile SMS'i"| GW
    HTTP --> AUTH
    AUTH --> RULES
    RULES --> DB
    DB --> VIEW
    AUTH --> VIEW
    VIEW -->|"HTTP JSON"| UI
    VIEW --> WS
    I18N --> VIEW
    SIM -->|"yazma işlemi"| RULES
    GEO --> VIEW
    WS -->|"Yetkili vaka anlık görüntüsü"| UI
    WS -->|"Yetkili vaka anlık görüntüsü"| PANEL
```

- **Mobil uygulama** (`mobile/`, Expo) hasta, gönüllü ve sürücü ekranlarıdır. Backend durumunu API üzerinden okur. Tarayıcıda veya telefonda hesaplanan görsel öneriler sunucu yetkilerini veya resmi vaka durumunu değiştirmez.
- **Web panel** (`frontend/`) dispeçer, hastane ve dolandyryş (admin, super admin) ekranları ile **telefon için tiz kömek topary** ekranıdır (sürüji: rota, ETA, durum, navigasyon, hedef hassahana; lukman: görkezijiler/NEWS2, hassahana, taryh). Tasarım mobil uygulamayla aynı dildedir. Canlı ekranlar anahtarlı bölümlerle çizilir; bir bölüm yalnız kendi verisi değişince yenilenir. Derleme adımı olmayan ES modülleridir ve backend'in kendisi tarafından `/` altında sunulur (aynı origin, CORS yok, CDN yok, internetsiz çalışır; yalnız harita döşemeleri internet ister: OpenStreetMap, ulaşılamazsa Esri; OSM bir Referer başlığı ister, panel bunu gönderir). HTML yanıtları sıkı Content-Security-Policy taşır. Canlı listeyi aynı WebSocket akışından alır, bağlantı koparsa üstte uyarı bandı gösterir ve kendiliğinden yeniden bağlanır.
- **HTTP katmanı** JSON isteklerini doğrular, JWT'den aktörü çıkarır ve komutu ilgili rol ile vaka üzerinde kontrol eder.
- **Kimlik doğrulama** (`auth.ts`, `admin.ts`) HS256 JWT kullanır (bağımlılıksız, `node:crypto`). İmza anahtarı `JWT_SECRET` veya ilk açılışta üretilip `server_secrets` tablosunda saklanan anahtardır; bu yüzden backend yeniden başlasa da cihazların oturumu düşmez. Her istekte imza ve süreden sonra hesap okunur: rol aynı mı, hesap kapalı mı, `token_version` aynı mı. PIN değişikliği, hesap kapatma ve "her yerden çık" sürümü artırır, eski token'lar 401 alır ve açık WebSocket'ler `1008` ile kapanır. Kendi PIN'i olan hesaplar scrypt özetiyle saklanır; diğerleri demo PIN'i (2026) kullanır. Telefonla girişte (`otp.ts`) 6 haneli tek kullanımlık kod yalnız HMAC olarak `login_codes` tablosunda durur (5 dakika, 5 deneme, 10 dakikada 5 kod) ve lokal demoda SMS yerine sunucunun terminaline basılır (`terminal.ts`); verilen JWT'ler de oraya yazılır. Yanlış kod denemesi, hata yanıtından önce commit edilir, yani deneme sınırı geri sarılamaz.
- **Android SMS ağ geçidi** (`smsGateway.ts`) isteğe bağlıdır. Sürekli açık bir telefon "SMS Gateway for Android" uygulamasıyla gelen SMS'i webhook olarak `/api/sms/inbound`'a iletir (gizli anahtar, isteğe bağlı HMAC imza) ve backend aile bildirimini telefona `POST /message` ile gönderir. Gönderim yazma işleminden sonra yapılır, telefon yavaşsa kilit tutulmaz; numara ve metin denetime yazılmaz.
- **PostgreSQL** vaka durumunun ortak kaynağıdır. Tek Node.js süreci tüm cihazların komutlarını aynı veri tabanında işler.
- **Veri görünümü** her HTTP yanıtını ve WebSocket anlık görüntüsünü alıcının rolüne ve vakayla ilişkisine göre üretir. UI'da bir alanı gizlemek yetki kontrolünün parçası sayılmaz.
- **Yerelleştirme** (`backend/src/i18n/`) insan tarafından okunan her metni `tk` (varsayılan), `ru` ve `en` sözlüklerinden üretir. `en.ts` anahtar kaynağıdır, `tk.ts` ve `ru.ts` aynı anahtarları zorunlu kılan türle yazılır, birim test yer tutucu uyumunu da denetler. Dil önceliği `?lang=` > oturum dili > `Accept-Language` > `tk`. `Cases` sınıfı istek başına dille oluşturulur: veritabanında çevrilmiş metin saklanmaz, gerekçeler ve mesajlar okuma sırasında kayıtlı cevaplardan ve anahtarlardan üretilir. Her metnin yanında makine kodu (`…Code`, `…Params`) ve hata gövdesinde `messageKey` döner. Anlık görüntü önbelleği aktör ve dil çiftine göre tutulur. Türkmence ve Rusça metinlerin ana dili konuşan biri tarafından okunması gerekir (dosya başlığında TODO).
- **Hareket simülatörü** (`simulator.ts`, saf adım mantığı `simulation.ts`) süreç içinde, bellekte çalışan tek bir `setInterval` zamanlayıcısıdır (`unref`, `close()` ile temizlenir). Dispeçer `POST /api/demo/simulation` ile bir vaka için başlatır. Her saniyede tek yazma işleminde ambulans ve kabul eden gönüllülerin konumunu ilerletir ve mevcut komut yollarıyla gönüllü ve ekip durumlarını yazar (kendi izin kontrolleri geçerli). Durum veritabanında tutulmaz: çalışan simülasyonlar bellektedir, yeniden başlatmada kaybolur ve `demo/reset` ile durur. Başlat ve durdur denetime yazılır, tick konumları yazılmaz. Tick yazmaları dil üretmediği için varsayılan `tk` ile çalışır.
- **Harita geometrisi** (`map.ts`, saf fonksiyonlar) vaka görünümündeki her işaretçi için düz çizgi rota, kalan mesafe, rolün hızıyla ETA, varış bayrağı ve yön üretir. Hızlar simülatörle ve ekip önerisinin ETA kuralıyla aynıdır (ambulans 45/35 km/s ve 1,35 yol katsayısı, gönüllü 7 km/s). Açılış harita görünümü (`scenario.map`) ve rol bazlı statik katmanlar (`GET /api/map/layers`) da buradan ve `cases.ts` içindeki `mapLayers` yöntemiyle üretilir. İşaretçiler aktör kimliği taşımaz, gönüllüler kabul sırasıyla numaralanır.
- **WebSocket** canlı vaka listesini API ile aynı yetki sınırında taşır. İstemci yeniden bağlandığında sunucudan güncel listeyi alır.

Yerel kurulumda PostgreSQL ayrı bir servis olarak çalışır. Node.js süreci HTTP ve WebSocket bağlantılarını birlikte yönetir. Tek uygulama süreci sayesinde canlı yayın için ek mesaj aracısı gerekmez. Çok süreçli işletim, dağıtık yayın ve gerçek kurum entegrasyonları sonraki aşamanın konusudur. Oturumlar JWT olduğu için tek süreç yeniden başlatmadan etkilenmez.

## Vakanın akışı

```mermaid
sequenceDiagram
    participant P as Hasta
    participant A as API
    participant D as Dispeçer
    participant V as Gönüllüler
    participant M as Sağlık personeli
    participant H as Hastane
    P->>A: Konum onayı ile demo çağrısı
    A-->>D: Vaka görünümü
    A-->>V: Gönüllü çağrısına açık vaka
    V->>A: Çağrıyı kabul et
    A-->>V: CPR veya AED görevi
    D->>A: Ekibi ata
    M->>A: Hastaneye ön bildirim
    H->>A: Hazır olduğunu bildir
    D->>A: Vakayı kapat
    A-->>P: Kapalı vaka, haritayı temizle
```

Gönüllü kabulü, atama ve hastane bildirimi ayrı komutlardır. UI bu adımları HTTP yanıtları ve yetkili vaka anlık görüntüleriyle izler. Kullanıcı düğmeye bastığında geçici bir bekleme durumu gösterebilir. Kesin sonucu sunucunun yanıtından alır.

## Vaka durumu ve veri tutarlılığı

```mermaid
stateDiagram-v2
    [*] --> open: Hasta çağrı açar
    open --> dispatched: Dispeçer ekip atar
    dispatched --> pre_alerted: Personel hastaneyi bilgilendirir
    pre_alerted --> ready: Hastane hazır
    ready --> closed: Dispeçer kapatır
    closed --> [*]
```

- Çağrı anahtarı hasta hesabı kapsamında tektir. Aynı anahtarla aynı çağrıyı yeniden gönderme mevcut kaydı döndürür. Aynı anahtarla farklı bir çağrı göndermek çakışma sayılır.
- Gönüllü başına bir aktif görev, ekip başına bir aktif vaka ve vaka başına en çok üç kabul (CPR, AED, ikinci CPR) tutulur. Gönüllü kabulü vaka aşamasından ayrı bir ilişkidir; hastane hazır olduktan veya ekip devrinden sonra yeni kabul alınmaz. Ekip durumu yalnız ileri gider (`en_route` → `arrived` → `handover`), aynı durum veya gönüllü olayının tekrarı denetime ikinci kez yazılmaz.
- Vaka komutlarıyla kayıt ve denetim izi aynı veritabanı işlemi içinde yazılır. Atama, bildirim ve kapanış, ilgili aşama ile yetkinin doğrulanmasıyla ilerler.
- Kapanış koordinatları temizler ve gönüllüleri serbest bırakır. Hasta ve operasyon ekranları yeni görünümü alır. Yayın, tamamlanmış işlemlerden üretilir.

## PostgreSQL modeli

| Tablo | İçerik |
| --- | --- |
| `actors` | Kurgusal demo hesapları ve super admin'in açtığı hesaplar: rol, görünen ad, scrypt PIN özeti (isteğe bağlı), kapalı bayrağı, `token_version` (JWT iptali), fixture bayrağı (şema sürümü 6) |
| `facilities` | Ekip, hastane ve AED fixture kayıtları |
| `cases` | Vaka durumu, hasta bağı, idempotency anahtarı, konum ve atamalar |
| `assignments` | Gönüllünün vakaya bağı, CPR veya AED görevi, AED kimliği, aktiflik, debrief yanıtı ve kabul sırası (`seq`, şema sürümü 5; harita etiketleri ve listeler bu sırayı kullanır) |
| `positions` | Vaka başına son simüle konum: `ambulance`, `ambulance2`, `cpr:<aktör>`, `aed:<aktör>` (CHECK kısıtı yok) |
| `case_brigades` | Vaka başına en çok iki ekip (birincil ve ikincil) ve çift sevk |
| `volunteers` | Gönüllü fixture konumu, doğrulama, sertifika bitişi ve uygunluk |
| `invitations` | Vaka başına sabit gönüllü davet listesi (sıra, mesafe, durum) |
| `volunteer_events` | Gönüllü ilerleme olayları (yolda, vardı, CPR başladı, AED alındı, AED vardı) |
| `messages` | Hasta ve dispeçerin hazır mesajları |
| `vitals` | Sağlık personelinin yaşam bulguları ve çağrı kartı kayıtları (NEWS2 okuma anında hesaplanır) |
| `case_history` | Onaylanan kurgusal hasta geçmişi ve hastaneyle paylaşılan girdiler |
| `hospital_state` | Hastane yetenek ve doluluk durumu (çalışma zamanı, yeniden başlatmada korunur) |
| `medical_ids` | QR tıbbi kimlik: vaka başına tek satır (`data` JSONB, `source` app\|qr, zaman). Onay geri çekilince satır silinir, vaka silinince birlikte silinir (şema sürümü 4) |
| `audit` | Vaka (boş olabilir), aktör, komut, zaman ve `detail` JSON bilgisi |
| `settings` | Super admin'in çalışma ayarları: simülasyon, demo sıfırlama, SMS numarası (sıfırlamada korunur) |
| `server_secrets` | `JWT_SECRET` verilmediğinde üretilen JWT imza anahtarı |
| `login_codes` | Telefonla giriş kodları: numara, kod HMAC'i, bitiş, deneme ve istek sayacı (şema sürümü 7). `actors.phone` benzersiz giriş numarasıdır |
| `schema_versions` | Uygulanmış veritabanı şema geçişleri |

PostgreSQL işlemleri atama, aşama, konum ve denetim izi değişikliklerini aynı işlemde kalıcılaştırır. Yazma komutları (simülatör tikleri, demo sıfırlama ve şema geçişi dahil) işlem kapsamlı PostgreSQL kilidiyle sıraya girer. Sunucu her listeyi tutarlı bir okuma işlemi içinde hazırlar. [node-postgres işlem kılavuzu](https://node-postgres.com/features/transactions)

## Yetki ve veri sınırları

| Rol | Erişim sınırı |
| --- | --- |
| Hasta | Yalnız kendisine ait çağrılar, açık vakasının izleme görünümü ve kendi tıbbi kimliği |
| Gönüllü | Gönüllü çağrısına açık vakalar, kendi görevi, kendi işaretçisi ve AED katmanı |
| Dispeçer | Operasyon görünümü, ekip ataması ve vaka kapatma |
| Sürücü | Atandığı ekibin vakaları, yalnız kendi aracının rota ve ETA'sı, ön bildirimden sonra hedef hastanenin adı ve konumu (`destination`); klinik veri yok |
| Sağlık personeli | Atandığı ekibin vakaları ve hastane katmanı. Birincil ekip: ölçümler, çağrı kartı, demo geçmişi, tıbbi kimlik ve hastane ön bildirimi. İkincil (çift sevk) ekip yalnız operasyon görünümü |
| Hastane | Kendi kurumuna gönderilen ön bildirimler, hazırlık durumu, (hedef olduğu sürece) tıbbi kimlik ve paylaşılan geçmiş girdileri; vaka konumu yok |
| Admin | Dispeçerin operasyon görünümünü yalnız okur (hasta–dispeçer mesajları hariç), analitik, audit, ön konumlandırma, gönüllü kaydını yönetir. Vakaya komut veremez |
| Super admin | Admin'in her şeyi; hesaplar ve PIN'ler, ayarlar, SMS ağ geçidi durumu, demo sıfırlama ve simülasyon |

Tıbbi kimlik onama bağlıdır: dispeçer yalnız `medicalIdAttached` bayrağını görür, gönüllü ve sürücü hiçbir şey görmez, denetim kaydı veri taşımaz. Demoda QR verinin kendisini taşır, üretimde opak kimlik taşıması gerekir.

[API rehberi](API.md), sürücü, gönüllü ve hastane gibi kısıtlı rollerin kesin alanlarını açıklar. UI mümkün olan en küçük rol görünümüyle çalışır. Kapatma durumunda arayüz vaka koordinatlarını ve ekip izlerini haritadan kaldırır. Geç gelen bir istek veya önceki akıştan kalmış bir veri bu konumları tekrar göstermemelidir.

## Demo sınırı

Konum ve rota bilgileri kurgusaldır. Harita işaretçileri, düz çizgi rotalar ve sahne konum güncellemeleri simülasyondur, her işaretçi `estimate: true` taşır ve senaryo `labels.routeEstimate` metnini verir. Simülatör çalışırken vaka görünümü `simulation: {running, speed}` taşır ve arayüz bunu etiketlemelidir. Ön konumlandırma önerisi sabit tohumdan üretilmiş sentetik geçmiş çağrılara dayanır (`prepositioning.ts`), canlı analitiğe karışmaz ve yalnız tahmindir. SMS numarası 03'tür (ekip doğruladı). Gerçek SMS gönderimi ve alımı yalnız Android ağ geçidi bağlandığında çalışır; bağlı değilse mobil uygulama hazır SMS'i açar ve kullanıcı gönderir. Kardiyak arrest senaryosunda ön bildirim için kurgusal ICU yetkinliğine sahip hastane seçilir. NEWS2 ve triyaj kuralları uygulanmıştır, ancak gerçek kullanımdan önce klinik doğrulama ve inceleme gerektirir.

Canlı veriye geçiş kurum onayı, klinik doğrulama, hukuki inceleme, güvenlik değerlendirmesi ve erişim kayıtlarının tasarlanmasını gerektirir. Kaynak, TDLU yarışma şartnamesi md. 6.5–6.6 ve 11.4–11.5.

## Teknik başvurular

- [Kurulum ve belgeler](../README.md)
- [API rehberi](API.md)
- [Serdar için React entegrasyonu](SERDAR_FRONTEND.md)
- [Sprint ve sahne kapsamı](SPRINT_SCOPE.md)
