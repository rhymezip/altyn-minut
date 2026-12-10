# Sprint ve sahne kapsamı

## Demo akışı

| Sıra | Ekran | Gösterilen işlem |
| --- | --- | --- |
| 1 | Hasta | Kurgusal konumu onaylar ve gönüllü çağrısına açık bir yüksek öncelikli demo vakası açar. |
| 2 | Gönüllü 1 ve 2 | İki ayrı oturumdan sırayla kabul edilir. Birinci gönüllü CPR, ikinci gönüllü AED görevini görür. |
| 3 | Dispeçer | Vaka kuyruğa gelir. Dispeçer ekibi elle atar. |
| 4 | Sürücü ve sağlık personeli | Sürücü ulaşım görünümünü, sağlık personeli kendi ekibinin vaka görünümünü açar. |
| 5 | Sağlık personeli ve hastane | Personel ICU yetkinlikli kurgusal hastaneye ön bildirim gönderir. Hastane hazır olduğunu bildirir. |
| 6 | Dispeçer ve hasta | Dispeçer vakayı kapatır. Hastanın izleme ekranından konum paylaşımı kalkar. |

Bu senaryo ekip içi entegrasyon kontrolü olarak da kullanılabilir. Seyirciye yalnız tamamlanmış işlevleri çalışır durumda gösterin. Maket harita, rota ve SMS ekranlarını simülasyon ibaresiyle sunun. Kaynak, TDLU yarışma şartnamesi md. 3.1 ve 8.4.

## İş bölümü

| Durum | Kapsam |
| --- | --- |
| Backend | Demo oturumları, yetkili vaka komutları, PostgreSQL kayıtları ve canlı rol görünümleri |
| Frontend entegrasyonu | Serdar'ın React rol ekranları, Leaflet katmanları, bağlantı durumu ve sahne akışı |
| Sunum simülasyonu | Tahmini harita hareketi, AED görevi, kurgusal hastane kapasitesi ve istenirse maket SMS ekranı |
| Sonraki sprintler | PWA ve çevrimdışı teslimat, klinik inceleme sonrası triyaj ve NEWS2, tıbbi kimlik kartı, aile bildirimi, gerçek rota ve kayıt sistemleri, istatistikler, eğitim ve gönüllü debrief |

Önce çağrı, iki gönüllü kabulü, dispeçer ataması, hastane ön bildirimi ve kapanışı çalıştırın. Sahneye çıkmadan önce farklı tarayıcı oturumlarıyla baştan sona prova yapın. Bağlantıyı kesip geri açarak açık vakanın güncel görünümle yeniden geldiğini ve kapanmış vaka konumlarının geri dönmediğini kontrol edin.

Demo test ve sunum amaçlıdır. Kütüphane ile harita kaynaklarını belgelerin ilgili bölümlerinde belirtin. Gerçek kullanıma geçiş teknik, tıbbi, hukuki ve bilgi güvenliği incelemelerine tabidir. Kaynak, TDLU yarışma şartnamesi md. 6.4–6.6 ve 11.4–11.5.
