# Altyn Minut

**Ambulans gelýänçä hem kömek ýanyňda**  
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

Varsayılan `DATABASE_URL` her iki seçenekte de aynıdır: `postgres://altyn:altyn_demo@127.0.0.1:54329/altyn_minut`. Şema geçişleri başlangıçta uygulanır, mevcut bir geliştirme veritabanı (örneğin sürüm 3 veya 4) güncel sürüme (5) kendiliğinden yükseltilir ve veri kaybolmaz.

API varsayılan olarak `http://127.0.0.1:3001` adresinde çalışır. API çalışırken ikinci terminalde bu komutları çalıştırın.

```bash
curl -fsS http://127.0.0.1:3001/health

curl -fsS http://127.0.0.1:3001/api/demo/session \
  -H 'Content-Type: application/json' \
  -d '{"actorId":"dispatcher-1","pin":"2026"}'
```

Sahne akışını baştan sona Türkmence prova etmek için API çalışırken `backend/` dizininde `API=http://127.0.0.1:3001 ./scripts/demo-walkthrough.sh` çalıştırın (`SPEED=20` hızlı kontrol). Betik demoyu sıfırlar, 12 adımı her cihazın oturumuyla oynatır ve bir adım başarısız olursa sıfırdan farklı kodla çıkar.

Başlangıçta backend, PostgreSQL şema geçişlerini uygular ve demo kaynaklarını hazırlar. Şema geçişlerini ayrı çalıştırmak için build sonrasında `npm run migrate` kullanın. Backend testlerini `backend/` dizininde `npm test` ile çalıştırın. Testler kendi PostgreSQL şemasını oluşturur ve sonunda kaldırır. Bir test, `docs/openapi.json` sözleşmesini canlı yanıtlara karşı denetler. Ayrı bir test veritabanı için `TEST_DATABASE_URL` tanımlayın. Demo hesabı ve servis yapılandırması [API rehberinde](docs/API.md) listelenir.

## React arayüzü

Serdar, rol ekranlarını `frontend/` altında geliştirir. UI önce oturum açar ve REST çağrıları ile bağlantı kurar. Leaflet haritası için rota, ETA, yön ve rol bazlı katmanlar backend'den hazır gelir. Canlı vaka listesi, aynı oturumla açılan WebSocket akışından gelir. [React entegrasyonu](docs/SERDAR_FRONTEND.md) her ekranın komutlarını, dil seçimini, simülasyon ve QR akışlarını, fixture akışını ve yeniden bağlantı modelini içerir. Arayüz dili varsayılan olarak Türkmencedir, backend `tk`, `ru` ve `en` destekler.

## Belgeler

| Belge | İçerik |
| --- | --- |
| [Mimari](docs/ARCHITECTURE.md) | Bileşenler, durum akışı ve erişim sınırları |
| [API rehberi](docs/API.md) | Demo kimlikleri, endpoint'ler, durumlar ve canlı akış |
| [OpenAPI](docs/openapi.json) | Makinece okunabilir REST sözleşmesi |
| [Serdar için React entegrasyonu](docs/SERDAR_FRONTEND.md) | İlk bağlantı ve sahne akışı |
| [Sprint ve sahne kapsamı](docs/SPRINT_SCOPE.md) | Demo adımları, iş bölümü ve sonraki özellikler |
