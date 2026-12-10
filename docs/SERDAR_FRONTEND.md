# Serdar için React entegrasyonu

Backend'i [README'deki](../README.md) adımlarla ayağa kaldır. React arayüzünde aktör seçici, rol ekranı ve ortak API istemcisiyle başla. Haritayı her rolün dönen vaka görünümüne bağla. Sunucu sözleşmesi için [OpenAPI dosyası](openapi.json) ve [API rehberi](API.md) birlikte kullanılabilir.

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

## Ekran ve komut eşleşmesi

| Ekran | İlk okuma | Kullanıcı işlemi |
| --- | --- | --- |
| Rol seçici | | `POST /api/demo/session`, token ve aktör kimliğini oturuma al |
| Hasta | `GET /api/cases` ve canlı WebSocket görünümü | Konum onayı, vaka oluşturma ve takip |
| Gönüllü | `GET /api/cases`, `GET /api/roster` ve canlı WebSocket görünümü | Bildirimi aç, kabul et, görevini göster ve demo konumunu ilet |
| Dispeçer | `GET /api/cases`, `GET /api/roster` ve canlı WebSocket görünümü | Ekibi seç ve ata, hazırlık sonrası vakayı kapat |
| Sürücü | `GET /api/cases` ve canlı WebSocket görünümü | Kendisine atanan açık vakayı haritalandır ve demo konumu ilet |
| Sağlık personeli | `GET /api/cases`, `GET /api/roster` ve canlı WebSocket görünümü | Hastaneyi seç ve ön bildirimi gönder |
| Hastane | `GET /api/cases` ve canlı WebSocket görünümü | Ön bildirimi aç ve hazır durumunu bildir |

Ağ katmanı ham token, rol ve vaka görünümünden oluşan oturum durumunu yönetir. Ekranlar arası seçim ve form değerlerini ayrı UI durumunda tut. Rolü oturum yanıtındaki `actor.role` üzerinden seç. Ekran URL’sinden yetki veya ekip kimliği türetme. Rol değişince önceki akışı durdur ve listeyi temizle. Demo için her cihazda bir rol açmak, iki gönüllüyü ayrı oturumlarda göstermeyi kolaylaştırır.

## Prova girdileri

| İşlem | Aktör | JSON |
| --- | --- | --- |
| Demo çağrısı | `patient-1` | `{"category":"heart","priority":"P1","volunteerAlert":true,"location":{"lat":37.946,"lng":58.397},"locationConsent":true}` |
| CPR görevine ilk kabul | `volunteer-1` | `{}` |
| AED görevine ikinci kabul | `volunteer-2` | `{}` |
| Ekip ata | `dispatcher-1` | `{"brigadeId":"brigade-1"}` |
| Simüle ekip konumu | `driver-1` | `{"lat":37.944,"lng":58.394}` |
| ICU hastanesine ön bildirim | `medic-1` | `{"hospitalId":"hospital-1"}` |
| Hazır | `hospital-1` | `{}` |
| Kapat | `dispatcher-1` | `{}` |

Vaka oluşturmada yeni bir `Idempotency-Key` gönder. Bir önceki deneme belirsiz kaldığında anahtarı aynı gövdeyle yeniden kullan. Tablodaki sonraki komutlara ilk yanıtın vaka kimliğini ver. Canlı ekranlarda geçişi belirleyen veri sunucunun tam vaka listesidir.

## Terminalden ilk çağrı

Aşağıdaki örneği çalıştırmak için backend ve `jq` gerekir. Çıktı bir sonraki komutta kullanacağın vaka kimliğini içerir.

```bash
API=http://127.0.0.1:3001

token=$(curl -fsS "$API/api/demo/session" \
  -H 'Content-Type: application/json' \
  -d '{"actorId":"patient-1","pin":"2026"}' | jq -er .token)

curl -fsS "$API/api/cases" \
  -H "Authorization: Bearer $token" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(node -p 'crypto.randomUUID()')" \
  -d '{"category":"heart","priority":"P1","volunteerAlert":true,"location":{"lat":37.946,"lng":58.397},"locationConsent":true}' \
  | jq '{id, status, category, priority, location}'
```

## WebSocket bağlantısı

Arayüzü hazır göstermek için ilk `cases` mesajını bekleyebilirsin. REST ile ilk listeyi de alıyorsan bağımsız GET yanıtının daha yeni bir WebSocket görünümünün üzerine yazmasına izin verme. Vite proxy kullanıldığında aşağıdaki örnek, sayfanın origin'inden bağlanır.

```ts
const url = new URL("/api/events", window.location.origin)
url.protocol = window.location.protocol === "https:" ? "wss:" : "ws:"

const socket = new WebSocket(url)
socket.addEventListener("open", () => {
  socket.send(JSON.stringify({ type: "authenticate", token }))
})
socket.addEventListener("message", ({ data }) => {
  const snapshot = JSON.parse(data)
  if (snapshot.type === "cases" && Array.isArray(snapshot.cases)) {
    setCases(snapshot.cases)
  }
})
```

Bağlantı kesilirse 1 saniyeden başlayan, üst sınırı 10 saniye olan bir geri çekilme ile yeniden bağlan. Her yeni bağlantıya ilk `authenticate` mesajını gönder ve tam listeyi al. Ekran veya aktör değişiminde socket'i, abonelikleri ve planlanmış yeniden bağlantıları temizle. Önceki oturumun callback'lerini devre dışı bırak. `1008` kodunda WebSocket oturumu kapatılmıştır. Bu durumda ve REST `401` durumunda yeniden giriş akışını göster.

## Harita ve erişilebilirlik

Hasta, ekip ve gönüllü işaretçilerini yalnızca ilgili rol görünümündeki koordinatlar üzerinden çiz. Veriler temizlenince işaretçileri ve vaka rotasını kaldır. AED fixture işaretçileri, gönüllünün açık vakasındaki görevindeyken bağlam sağlar. Simüle rota açarsan düz çizgiyi ve süreyi ekranda tahmin olarak etiketle. İnternet bağlantısına ihtiyaç duymayan bir düz harita zemini prova için yeterlidir. OSM tile kullanırsan haritada kaynak atfını göster, çevrimdışı prova için yerel demo zeminini kullan. [OSM tile kullanım politikası](https://operations.osmfoundation.org/policies/tiles/)

Önceliği hem metin hem renkle göster. Buton metnini rolün günlük diliyle yaz ve ağ beklerken tekrarlanan tıklamaları engelle. Hastaya vaka kapanınca konum paylaşımının bittiğini göster. Sağlık personeli, dispeçer ve hastane ekranındaki karar desteği ibaresi, arayüzün kapsamını açık tutar.
