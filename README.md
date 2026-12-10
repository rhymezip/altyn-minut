# Altyn Minut

**Ambulans gelýänçä hem kömek ýanyňda**  
Ambulans gelene kadar yardım yanında.

Altyn Minut, hasta, gönüllü, dispeçer, ambulans ekibi ve hastane arasındaki acil çağrı sürecini tek demoda gösterir. İki gönüllüden biri CPR, diğeri AED görevini alır. Dispeçer ambulansı onaylar. Sağlık personeli kurgusal hastaneye ön bildirim gönderir. Hastane hazırlığını bildirir ve vaka kapandığında takip konumları kaldırılır.

Yerel demo yalnızca kurgusal vaka, kimlik ve konum verileri içindir. Tıbbi karar ve gerçek acil çağrı işlemleri yetkili sağlık çalışanlarına aittir.

## Yerel backend

Node.js **22.13 veya üstü**, npm ve PostgreSQL gerekir. Aşağıdaki Docker Compose komutu yerel PostgreSQL 17 servisini başlatır. Hazır bir PostgreSQL örneği kullanıyorsanız `DATABASE_URL` ile ona bağlanabilirsiniz.

```bash
cd backend
docker compose up -d --wait
npm ci
npm run build
npm start
```

API varsayılan olarak `http://127.0.0.1:3001` adresinde çalışır. API çalışırken ikinci terminalde bu komutları çalıştırın.

```bash
curl -fsS http://127.0.0.1:3001/health

curl -fsS http://127.0.0.1:3001/api/demo/session \
  -H 'Content-Type: application/json' \
  -d '{"actorId":"dispatcher-1","pin":"2026"}'
```

Başlangıçta backend, PostgreSQL şema geçişlerini uygular ve demo kaynaklarını hazırlar. Şema geçişlerini ayrı çalıştırmak için build sonrasında `npm run migrate` kullanın. Backend testlerini `backend/` dizininde `npm test` ile çalıştırın. Testler kendi PostgreSQL şemasını oluşturur ve sonunda kaldırır. Ayrı bir test veritabanı için `TEST_DATABASE_URL` tanımlayın. Demo hesabı ve servis yapılandırması [API rehberinde](docs/API.md) listelenir.

## React arayüzü

Serdar, rol ekranlarını `frontend/` altında geliştirir. UI önce oturum açar ve REST çağrıları ile bağlantı kurar. Canlı vaka listesi, aynı oturumla açılan WebSocket akışından gelir. [React entegrasyonu](docs/SERDAR_FRONTEND.md) her ekranın komutlarını, fixture akışını ve yeniden bağlantı modelini içerir.

## Belgeler

| Belge | İçerik |
| --- | --- |
| [Mimari](docs/ARCHITECTURE.md) | Bileşenler, durum akışı ve erişim sınırları |
| [API rehberi](docs/API.md) | Demo kimlikleri, endpoint'ler, durumlar ve canlı akış |
| [OpenAPI](docs/openapi.json) | Makinece okunabilir REST sözleşmesi |
| [Serdar için React entegrasyonu](docs/SERDAR_FRONTEND.md) | İlk bağlantı ve sahne akışı |
| [Sprint ve sahne kapsamı](docs/SPRINT_SCOPE.md) | Demo adımları, iş bölümü ve sonraki özellikler |
