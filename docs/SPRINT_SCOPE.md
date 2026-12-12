# Sprint ve sahne kapsamı

## Demo akışı

| Sıra | Ekran | Gösterilen işlem |
| --- | --- | --- |
| 1 | Hasta | Kurgusal konumu onaylar ve triyaj sorularını yanıtlar (kalp, bilinçsiz, nefes yok). Sunucu P1 ve şüpheli arrest hesaplar, gönüllü çağrısı otomatik açılır. |
| 2 | Gönüllü 1 ve 2 | İki ayrı oturumdan sırayla kabul edilir. Birinci gönüllü CPR, ikinci gönüllü AED görevini görür. |
| 3 | Dispeçer | Vaka kuyruğa gelir. Dispeçer ekibi elle atar. |
| 4 | Sürücü ve sağlık personeli | Sürücü yalnız kendi ambulansının rotasını ve ETA'sını, sağlık personeli kendi ekibinin vaka görünümünü açar. |
| 5 | Sağlık personeli ve hastane | Personel ICU yetkinlikli kurgusal hastaneye ön bildirim gönderir. Hastane hazır olduğunu bildirir. |
| 6 | Dispeçer ve hasta | Dispeçer vakayı kapatır. Hastanın izleme ekranından konum paylaşımı kalkar. |

Adım 3 ile 5 arasında dispeçer demo panelinden hareket simülatörünü önerilen hızla (`GET /api/demo/scenario` içindeki `simulation.recommendedSpeed`, şu an 3) başlatırsa gönüllüler yaklaşık 72–120 saniyede, ambulans yaklaşık 166 saniyede hasta konumuna varır, sahne yaklaşık 3 dakika sürer. Hasta isteğe bağlı olarak QR tıbbi kimliğini ekler, sağlık personeli ölçüm girer ve geçmişi hastaneyle paylaşır. Tüm akış kurgusal veriyle ve simülasyon etiketiyle gösterilir.

Bu senaryo ekip içi entegrasyon kontrolü olarak da kullanılabilir: `backend/scripts/demo-walkthrough.sh` sahnenin 12 adımını her cihazın oturumuyla Türkmence döküm halinde oynatır, önce demoyu sıfırlar ve ilk hatada sıfırdan farklı kodla çıkar (`SPEED=20` hızlı kontrol). Seyirciye yalnız tamamlanmış işlevleri çalışır durumda gösterin. Maket harita, rota ve SMS ekranlarını simülasyon ibaresiyle sunun. Kaynak, TDLU yarışma şartnamesi md. 3.1 ve 8.4.

## İş bölümü

| Durum | Kapsam |
| --- | --- |
| Backend | Demo oturumları, yetkili vaka komutları, PostgreSQL kayıtları ve canlı rol görünümleri |
| Mobil uygulama | Serdar'ın Expo uygulaması: hasta, gönüllü ve sürücü ekranları, stage console |
| Web panel (tamamlandı) | Backend'in sunduğu panel (`frontend/`): dispeçer, sağlık personeli, hastane, admin, super admin; Leaflet haritası (gömülü), canlı WebSocket, bağlantı uyarısı, üç dil |
| Sunum simülasyonu | Tahmini harita hareketi, AED görevi, kurgusal hastane kapasitesi ve istenirse maket SMS ekranı |
| Backend'de tamamlandı | Sunucu tarafı triyaj, gönüllü daveti, CPR ve AED görevleri, SMS kodu ve çevrimdışı senkron, hazır mesajlar, NEWS2 ve yaşam bulguları, ekip ve hastane önerisi, çift sevk, öncelik değiştirme, kurgusal hasta geçmişi, aile bildirimi, iptal, istatistikler, audit, gönüllü debrief ve demo sıfırlama. Ayrıca üç dilli (tk varsayılan, ru, en) sunucu metinleri ve makine kodları, herkese açık sahne senaryosu (`/api/demo/scenario`, harita görünümü ve dürüstlük etiketleriyle), QR tıbbi kimlik (onamlı, rol kısıtlı, aile SMS alıcısı), sunucu tarafı hareket simülatörü, ön konumlandırma önerisi (sentetik geçmişten, karar desteği), Leaflet için harita verisi (rol bazlı işaretçiler, düz çizgi rota, canlı ETA, yön, `GET /api/map/layers`) ve sahne prova betiği. Ek olarak JWT oturumları (yeniden başlatmaya dayanıklı, `token_version` ile iptal), admin ve super admin rolleri, hesap ve PIN yönetimi (scrypt), çalışma ayarları, gönüllü kaydı yönetimi, gerçek `/health` ve Android SMS ağ geçidi (gelen kodlu SMS'ten vaka, giden aile SMS'i) |
| Sonraki sprintler | PWA arayüzü ve çevrimdışı teslimat, klinik inceleme sonrası triyaj doğrulaması, gerçek rota ve kayıt sistemleri, eğitim |

### Dürüst durum (kural 8.4)

- **Gerçek değil, simülasyon:** hareket simülatörü düz çizgi ve sabit hızla konum üretir, gerçek GPS veya rota değildir. Haritadaki rotalar düz çizgidir ve ETA'lar tahmindir (yol ağı, trafik yok). Ön konumlandırmanın verisi sentetik tohumdan üretilir, gerçek çağrı verisi değildir ve tahmindir. Kurgusal hastane geçmişi, kurgusal tıbbi kimlik ve hastane kapasiteleri de demo verisidir. Android ağ geçidi bağlı değilse SMS gerçekte gönderilmez, taslak açılır; bağlıysa gerçek SMS gider ve gelir (kurulumda gerçek telefonla doğrulanmalı).
- **Doğrulanmamış:** triyaj tablosu ve NEWS2 yorumları klinik olarak doğrulanmamıştır. Ambulans ve hastane önerileri tahmindir, karar dispeçerindedir.
- **Demoya özgü kısıtlar:** QR tıbbi kimlik verinin kendisini taşır (üretimde opak kimlik olmalı). Simülatör süreç belleğindedir, yeniden başlatmada durur; oturumlar JWT olduğu için korunur. Tek Node.js süreci varsayılır.
- **Eksik veya yarım:** Türkmence ve Rusça metinler ana dili konuşan biri tarafından okunmadı (etkinlikten önce yapılmalı). Tıbbi kimlik QR için kamera ile okutma ön yüz işidir, backend yalnız yük üretir ve çözer. Psikolojik destek hattı numarası yer tutucudur. PWA ve gerçek çevrimdışı teslimat yoktur. Sürücüye hastaneye giden rota verilmez (yalnız hastaya giden rota).

Önce çağrı, iki gönüllü kabulü, dispeçer ataması, hastane ön bildirimi ve kapanışı çalıştırın. Sahneye çıkmadan önce farklı tarayıcı oturumlarıyla baştan sona prova yapın. Bağlantıyı kesip geri açarak açık vakanın güncel görünümle yeniden geldiğini ve kapanmış vaka konumlarının geri dönmediğini kontrol edin.

Demo test ve sunum amaçlıdır. Kütüphane ile harita kaynaklarını belgelerin ilgili bölümlerinde belirtin. Gerçek kullanıma geçiş teknik, tıbbi, hukuki ve bilgi güvenliği incelemelerine tabidir. Kaynak, TDLU yarışma şartnamesi md. 6.4–6.6 ve 11.4–11.5.
