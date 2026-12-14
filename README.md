# Altyn Minut

**Tiz kömek gelýänçä hem kömek ýanyňda**  
Ambulans gelene kadar yardım yanında.

Altyn Minut, hasta, gönüllü, dispeçer, ambulans ekibi ve hastane arasındaki acil çağrı sürecini tek demoda gösterir. İki gönüllüden biri CPR, diğeri AED görevini alır. Dispeçer ambulansı onaylar. Sağlık personeli kurgusal hastaneye ön bildirim gönderir. Hastane hazırlığını bildirir ve vaka kapandığında takip konumları kaldırılır.

Yerel demo yalnızca kurgusal vaka, kimlik ve konum verileri içindir. Tıbbi karar ve gerçek acil çağrı işlemleri yetkili sağlık çalışanlarına aittir.

## Yerel backend

Node.js **22.13 veya üstü**, npm ve PostgreSQL gerekir. PostgreSQL için iki yol vardır: Docker Compose veya yerel (Docker'sız) kurulum. Hazır bir PostgreSQL örneği kullanıyorsanız `DATABASE_URL` ile ona bağlanabilirsiniz.

**Seçenek 1: Docker Compose** (PostgreSQL 17 servisi)

```bash
cd backend
docker compose up -d --wait
npm ci
npm run build
npm start
```

**Seçenek 2: Yerel PostgreSQL (Docker yok)** Homebrew veya paket yöneticisiyle kurulu PostgreSQL 15 veya üstü yeterlidir. Veri dizini `backend/pgdata` altında oluşturulur (depoya eklenmemelidir). Compose dosyasındaki bağlantıyla aynı kullanıcı, parola ve port kullanılır.

```bash
# Bir kez: veri dizinini oluştur (parola dosyası geçici olarak yazılır)
printf 'altyn_demo' > /tmp/altyn_pw
initdb -D backend/pgdata -U altyn --auth=scram-sha-256 --locale=C -E UTF8 --pwfile=/tmp/altyn_pw
rm /tmp/altyn_pw

# Ayrı bir terminalde sunucuyu başlat (durdurmak için Ctrl+C)
postgres -D backend/pgdata -p 54329 -c listen_addresses=127.0.0.1

# Bir kez: veritabanını oluştur
createdb -h 127.0.0.1 -p 54329 -U altyn altyn_minut   # parola: altyn_demo

cd backend
npm ci
npm run build
npm start
```

Varsayılan `DATABASE_URL` her iki seçenekte de aynıdır: `postgres://altyn:altyn_demo@127.0.0.1:54329/altyn_minut`. Şema geçişleri başlangıçta uygulanır, mevcut bir geliştirme veritabanı (örneğin sürüm 3–6) güncel sürüme (7) kendiliğinden yükseltilir ve veri kaybolmaz.

Telefonlar ve projektör aynı ağdan bağlanacaksa backend'i `HOST=0.0.0.0 npm start` ile başlatın ve güvenlik duvarında Node'a izin verin.

API varsayılan olarak `http://127.0.0.1:3001` adresinde çalışır. API çalışırken ikinci terminalde bu komutları çalıştırın.

```bash
curl -fsS http://127.0.0.1:3001/health

curl -fsS http://127.0.0.1:3001/api/demo/session \
  -H 'Content-Type: application/json' \
  -d '{"actorId":"dispatcher-1","pin":"2026"}'
```

**Kısayollar (depo kökünden):** `npm run backend` (derler ve `HOST=0.0.0.0` ile başlatır), `npm run preflight`, `npm run mobile`, `npm run walkthrough`, `npm run backend:test`.

**Sahne öncesi kontrol:** backend çalışırken `npm run preflight` (kökten veya `backend/` içinden) Postgres'i, şemayı, backend'i, telefonların erişeceği ağ adreslerini (`HOST=0.0.0.0` gerekip gerekmediği), demo hesaplarını, ayarları, bekleyen çağrıları, gönüllüleri, SMS ağ geçidini ve harita için interneti denetler; panel ve mobil için kullanılacak adresi basar. Hepsi ✔ ise "Sahna taýýar!" yazar.

Sahne akışını baştan sona Türkmence prova etmek için API çalışırken `backend/` dizininde `API=http://127.0.0.1:3001 ./scripts/demo-walkthrough.sh` çalıştırın (`SPEED=20` hızlı kontrol). Betik demoyu sıfırlar, 12 adımı her cihazın oturumuyla oynatır ve bir adım başarısız olursa sıfırdan farklı kodla çıkar.

Başlangıçta backend, PostgreSQL şema geçişlerini uygular ve demo kaynaklarını hazırlar. Şema geçişlerini ayrı çalıştırmak için build sonrasında `npm run migrate` kullanın. Backend testlerini `backend/` dizininde `npm test` ile çalıştırın. Testler kendi PostgreSQL şemasını oluşturur ve sonunda kaldırır. Bir test, `docs/openapi.json` sözleşmesini canlı yanıtlara karşı denetler. Ayrı bir test veritabanı için `TEST_DATABASE_URL` tanımlayın. Demo hesabı ve servis yapılandırması [API rehberinde](docs/API.md) listelenir.

## Tek komutla çalıştırma

```bash
npm start                  # PostgreSQL + backend (ağda) + Expo; linkler ve QR kodlar terminalde
npm start -- --no-mobile   # yalnız backend ve web panel
npm start -- --clear       # Expo önbelleği temiz
```

Runner Docker kullanmaz: PostgreSQL kapalıysa `backend/pgdata` ile kendisi açar, backend'i derleyip `0.0.0.0:3001`'de başlatır, Expo'yu dizüstünün Wi-Fi adresine bağlı başlatır (`EXPO_PUBLIC_API_URL`). Sonunda web panelin yerel ve ağ adresini, telefon için QR kodu, Expo Go QR kodunu ve demo hesaplarını yazar. Ctrl+C yalnız kendi başlattıklarını sırayla kapatır.

## Web panel

Backend çalışırken tarayıcıda `http://127.0.0.1:3001/` (ağdan `http://<dizüstü-ip>:3001/`) açın. Panel `frontend/` klasöründedir, derleme gerektirmez ve backend tarafından sunulur; CDN veya dış yazı tipi kullanmadığı için internetsiz sahne ağında da çalışır. Harita döşemeleri backend'in önbelleğinden gelir: provada bir kez görüntülenen bölge `backend/data/tiles/` altında kalır ve sahnede internet olmasa da keskin açılır (hiç görülmemiş bölgede işaretçiler ve rotalar düz zeminde çizilir).

Tasarım mobil uygulamayla aynı dildedir (renkler, köşe yarıçapları, Lucide ikonları); giriş ekranında dört kapı vardır:

| Kapı | Hesap (PIN 2026) | Cihaz | Ekran |
| --- | --- | --- | --- |
| Dispetçer | `dispatcher-1` | Dizüstü / projektör | Canlı çağrı kuyruğu, **gerçek sokaklar üzerinden** rota ve canlı süre, her çağrı için tek ana eylem (önerilen ekibi **Ugrat**, simülasyon), 5 adımlı ilerleme (Kabul edildi → Topar ýolda → Ýerinde → Hassahana ýolunda → Tabşyryldy), hazır mesajlar. Sağ üstte **Sahna ekrany** (projektör, `F` tam ekran) |
| Tiz kömek topary | `driver-1` … `driver-5`, `medic-1` … `medic-5` | **Telefon** | Sürüji: **Nobata başla** (ses ve titreşimi açar), yeni çağrı uyarısı, harita, büyük geri sayım, tek buton: Ýola çykdym → Ýetip geldim → Hassa bilen ýola çykdyk → Hassahana tabşyrdym. Teslimde çağrı kendiliğinden kapanır. Lukman: Çagyryş, Görkezijiler (NEWS2), Hassahana (öneri, ön bildirim, aile SMS'i) |
| Hassahana | `hospital-1` … `hospital-3` | Dizüstü | Ön bildirimler, hasta yoldayken **canlı geri sayım** ve bildirim, NEWS2, **Taýýar, garaşýarys**, yetenek ve doluluk |
| Dolandyryş | `admin-1`, `superadmin-1` | Dizüstü | Umumy (harita, reyting ilk 5, son hareketler), çagyryşlar (salt okunur), **meýletinçiler ve reyting**; `superadmin-1` için hesaplar ve ayarlar |

Hasta (çağrı yapan) ve gönüllü mobil uygulamayı kullanır. Mobilde hasta triyaj sorularını **"Soraglary geç"** ile atlayabilir; internet yoksa **"SMS + jaň"** simülasyonu konumu ve cevapları kodlu SMS ile 03'e "gönderir", ardından aramada konuşup konuşamadığını sorar (konuşamıyorsa çağrı "gürläp bilmeýär" işaretlenir). Gerçek SMS ya da arama yapılmaz.

**Gerçek yollar.** Tiz kömek, Aşkabat sokak ağı üzerinden gider (OpenStreetMap, `backend/assets/roads.json.gz`, internetsiz çalışır; `node backend/scripts/build-roads.mjs <turkmenistan-latest.osm.pbf>` ile yeniden üretilir). Gönüllüler yaya yollarını kullanır; harita yolu dolambaçlıysa kısa yoldan (düz) yürür. `ROADS=0` düz çizgiye döner.

**Akış.** Ekip hastanın yanına varınca sürücü "Hassa bilen ýola çykdyk" der: ön bildirim yoksa önerilen hastane otomatik bildirilir, araç hastaneye gider, hastane canlı geri sayımı görür. Varışta (simülasyonda otomatik) teslim edilir ve çağrı kendiliğinden kapanır; gönüllülere puan yazılır.

**Gönüllü reytingi.** Ulaşılan her çağrı 10 puan, YÝR başlatma +5, AED getirme +10. Gönüllü kendi puanını, yıldızını ve sırasını mobilde görür; genel sıralama mobilde, admin panelinde ve Umumy ekranında. Demo gönüllülerin sentetik geçmiş puanı vardır.

Giriş iki yolla yapılır: hesap ve PIN, ya da **telefon numarası ve tek kullanımlık kod**. Kod SMS ile gelmez; uygulama localde çalıştığı için backend'in açık olduğu terminalde büyük bir kutu içinde görünür, verilen her JWT de orada yazılır (`AUTH_TERMINAL_LOG=0` kapatır). Super admin bir numarayı herhangi bir hesaba bağlayabilir; bilinmeyen numara yeni bir hasta hesabı açar. Oturumlar JWT'dir ve backend yeniden başlasa da düşmez. Super admin bir hesabın PIN'ini değiştirir veya hesabı kapatırsa o hesabın oturumları anında kapanır. Arayüz varsayılan olarak Türkmencedir (terimler mobil uygulamayla aynı: Tiz kömek, Topar, Meýletinçi, Lukman, YÝR), sağ üstten `RU` seçilebilir.

**Android SMS ağ geçidi (isteğe bağlı).** Sürekli açık bir Android telefona "SMS Gateway for Android" kurulur, "Local server" modu açılır ve backend `SMS_GATEWAY_URL`, `SMS_GATEWAY_USER`, `SMS_GATEWAY_PASSWORD`, `SMS_WEBHOOK_SECRET` ile başlatılır. Böylece internetsiz hastanın kodlu SMS'i gerçek vaka açar ve aile bildirimi gerçek SMS olarak gider. Adımlar panelde Sazlamalar ekranında ve [API rehberinde](docs/API.md#web-panel-ve-android-sms-ağ-geçidi).

## Mobil uygulama

Hasta, gönüllü ve sürücü ekranları `mobile/` altındaki Expo uygulamasıdır (Serdar). UI önce oturum açar ve REST çağrıları ile bağlantı kurar. Leaflet haritası için rota, ETA, yön ve rol bazlı katmanlar backend'den hazır gelir. Canlı vaka listesi, aynı oturumla açılan WebSocket akışından gelir. [React entegrasyonu](docs/SERDAR_FRONTEND.md) her ekranın komutlarını, dil seçimini, simülasyon ve QR akışlarını, fixture akışını ve yeniden bağlantı modelini içerir. Arayüz dili varsayılan olarak Türkmencedir, backend `tk`, `ru` ve `en` destekler.

## Belgeler

| Belge | İçerik |
| --- | --- |
| [Mimari](docs/ARCHITECTURE.md) | Bileşenler, durum akışı ve erişim sınırları |
| [API rehberi](docs/API.md) | Demo kimlikleri, endpoint'ler, durumlar ve canlı akış |
| [OpenAPI](docs/openapi.json) | Makinece okunabilir REST sözleşmesi |
| [Serdar için istemci entegrasyonu](docs/SERDAR_FRONTEND.md) | İlk bağlantı ve sahne akışı |
| [Sahne demosu](mobile/DEMO.md) | 3 dakikalık canlı demo adımları |
| [Sprint ve sahne kapsamı](docs/SPRINT_SCOPE.md) | Demo adımları, iş bölümü ve sonraki özellikler |
