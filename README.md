# Istanbul Smart Parking & Urban Mobility

Boğaziçi Üniversitesi MIS 233 Advanced Web Development final projesi. Grafana dashboard’u İstanbul’daki sekiz simüle otoparkın doluluğunu, park yeri arama süresini, PM2.5 değerlerini, doluluk tahminlerini ve senaryoya dayalı CO₂ tasarrufunu gösterir.

| Ekip üyesi | Sorumluluk |
| --- | --- |
| Muhammet Furkan Yılmaz | Ortak Grafana dashboard’u, AI tahmin paneli ve KPI paneli |
| Özgür Keş | Urban Mobility veri kaynağı, WebSocket sunucusu ve simülasyon modeli |

## Mimari

1. [`ws-server`](ws-server/README.md), 233 varsayılan tohumuyla dört bölgede sekiz otoparkı simüle eder. `urban-mobility.v1` protokolü üzerinden geçmiş kayıtları ve canlı örnekleri `ws://127.0.0.1:8080/v1/stream` adresinde sunar. İstemciye bildirilen provenance değeri `simulated` olur.
2. [`ozgur-mobility-datasource`](plugins/ozgur-mobility-datasource/README.md), WebSocket’i Grafana’yı açan tarayıcıdan kurar. Gözlemleri `time`, `district`, `lot_name`, `occupancy_rate`, `traffic_density`, `pm25` ve `cruising_minutes` alanlarına sahip Grafana DataFrame’lerine dönüştürür. Veri kaynağı bağlantı, sorgu modu ve provenance bilgisini frame metadata’sına ekler. [Veri sözleşmesi](plugins/ozgur-mobility-datasource/docs/DATA_CONTRACT.md)
3. [`mis233-smartparking-kpi-panel`](plugins/mis233-smartparking-kpi-panel/README.md), her tesisin zaman damgası en yeni olan kaydından doluluk, eşik durumu, PM2.5 ve filo CO₂ senaryosunu hesaplar. [`mis233-smartparkingai-panel`](plugins/mis233-smartparkingai-panel/README.md), tesis bazında doluluk tahminini ve alternatif otopark senaryosunu gösterir. Her iki panel de `ozgur-urban-mobility` UID’li kaynağı All metrics ile sorgular.
4. [Grafana 13.3.2](docker-compose.yml), eklentileri ve [dashboard’u](provisioning/dashboards/smart-parking-dashboard.json) repo kökündeki Compose yapılandırmasından yükler. Dashboard yenilemesi kapalıdır. Varsayılan canlı sorgu beş saniyede bir yeni gözlem alır. Geçmiş aralıklar snapshot olarak, tamamen gelecekteki aralıklar boş olarak gösterilir. Kesinti sırasında son veri zamanıyla birlikte stale etiketi görünür. Panel içi demo veri seçeneği varsayılan olarak kapalıdır.

## Implemented Bonus Features & Architecture Highlights

| Bonus / Architecture Area | Implementation & Engineering Value |
| :--- | :--- |
| **Custom Data Source + Custom Panel Synergy** | End-to-end integration between a bespoke WebSocket data source (`ozgur-mobility-datasource`) and custom visualization panels under the unified **Istanbul Smart Parking & Urban Mobility** dashboard. |
| **Real-Time Streaming, Backfill & Resilience** | Live streaming over `ws://127.0.0.1:8080/v1/stream` with historical backfill, explicit `stale` / connection-status awareness, and automatic reconnection handling. |
| **Client-Side AI Forecasting & Walk-Forward Benchmark** | Interactive prediction horizons, model comparison/benchmarking, and live occupancy forecasting paired with cruising/emission insights. |
| **Sustainability & CO₂ Estimation Model** | Transparent parking-search cruising and CO₂ emission calculations with documented assumptions and configurable operational thresholds. |
| **Automated Verification & Provisioning** | Comprehensive test coverage across server, data source, and browser verification flows alongside reproducible Docker Compose provisioning (`datasources` & `dashboards`). |

## Kurulum ve çalıştırma

Node.js 24.5 veya üzeri, npm 11 ve Docker Compose gerekir. Dört paketi depodaki lockfile’larla kurmak ve production çıktılarını almak için repo kökünde çalıştırın.

```bash
for package in ws-server plugins/ozgur-mobility-datasource plugins/mis233-smartparking-kpi-panel plugins/mis233-smartparkingai-panel; do
  (cd "$package" && npm ci && npm run build) || break
done
```

WebSocket sunucusunu bir terminalde derlenmiş çıktıdan başlatın.

```bash
npm --prefix ws-server start
```

İkinci terminalde Grafana’yı başlatın.

```bash
docker compose up -d grafana
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:3000/api/health
```

[Dashboard’u açın](http://127.0.0.1:3000/d/mis233-smart-parking-ai). Aynı makinedeki tarayıcı `127.0.0.1:8080` adresine doğrudan bağlanır. Compose konfigürasyonu yerel demo için imzasız eklentileri ve anonim Admin erişimini etkinleştirir, Grafana’yı loopback’e bağlar. Eklentileri yeniden derledikten sonra Grafana’yı `docker compose restart grafana` ile yeniden başlatın ve sayfayı yenileyin.

## Simülasyon, tahmin ve CO₂ varsayımları

- **Park yeri arama süresi.** `cruising_minutes`, sürücünün yer ararken harcadığı tahmini dakikadır. Doluluk `O` ve trafik yoğunluğu `T` yüzde ölçeğindedir. Simülatör `clamp(3 + 19 × sigmoid((O − 85) / 4) + 0.04 × max(0, T − 50) + gürültü, 2, 25)` formülünü kullanır. `sigmoid(x) = 1 / (1 + exp(−x))`. 85% doluluk çevresinde arama süresi hızla artar. Yer arama süresi, ayrı bir kuyrukta bekleme veya rölanti süresine ayrıştırılmaz. [Simülasyon modeli](ws-server/docs/SIMULATION.md)
- **AI tahmini.** Holt-Winters trendi ve çok değişkenli ridge modelleri, son gözleme hizalanmış beş dakikalık aralıklarla örneklenir. Sonraki 15, 30 veya 60 dakika için doluluk yüzdesi üretirler. Kısa geçmişte model son değeri sürdürebilir. Grafik, kartlar ve AI eşikleri seçili modeli kullanır. Eşikler varsayılan olarak 75% uyarı ve 90% kritik seviyesidir. KPI son doluluğu, AI son doluluk ile seçili tahmin adımlarının en yüksek değerini değerlendirir. Ensemble bandı model hatasından türetilen yaklaşık bir aralıktır. Model tablosundaki MAE ve RMSE yüzde puan cinsindendir.
- **AI panelinde araç başına tahmin.** Alternatif, sonuçtaki en düşük doluluk tahminine sahip tesistir. `tasarruf (g/araç) = max(0, mevcut tesisin arama süresi − alternatifin arama süresi) × 132`. Örneğin 3 dakika fark, 396 g CO₂/araç senaryosu üretir. Hesap, alternatif tesise ulaşma süresini veya seyahat mesafesini içermez. İki tesisten birinin arama süresi eksikse karşılaştırma kullanılamaz.
- **KPI panelinde filo tahmini.** `tasarruf (kg/saat) = max(0, tesislerin ortalama arama süresi − en kısa arama süresi) × 132 × araç/saat ÷ 1000`. Tesisler eşit ağırlıklıdır. Varsayılan 120 araç/saat panel ayarıdır ve bu araçların en kısa arama süreli tesise yönlendirilebildiğini varsayar. Hesap için tüm tesislerin arama süresi gerekir.
- **Emisyon katsayısı ve PM2.5.** 132 g CO₂/araç-dakika ders demosu için seçilmiş sabit bir senaryo katsayısıdır. Yakıt cinsi, araç karması, hız ve sürüş koşulları bazında kalibre edilmemiştir. PM2.5 ise `µg/m³` cinsinden simüle ortam konsantrasyonudur. Arka plan, trafik, arama süresi ve gürültü bileşenleriyle üretilir. CO₂ formüllerine girmez.

## Testler

Repo kökünden tip denetimi ve birim/entegrasyon testlerini çalıştırın.

```bash
npm --prefix ws-server run typecheck
npm --prefix ws-server test
npm --prefix ws-server run contract:check

for plugin in plugins/ozgur-mobility-datasource plugins/mis233-smartparking-kpi-panel plugins/mis233-smartparkingai-panel; do
  (cd "$plugin" && npm run typecheck && npm run lint && npm run test:ci) || break
done
```

Grafana ve WebSocket sunucusu çalışırken Chromium testlerini başlatın. AI paketi içindeki suite ortak dashboard’u ve iki paneli birlikte sınar. Veri kaynağı suite’i ayrı geçici WebSocket sunucuları başlatır.

```bash
(cd plugins/mis233-smartparkingai-panel && npx playwright install chromium)
npm --prefix plugins/mis233-smartparkingai-panel run e2e -- --workers=1
npm --prefix plugins/ozgur-mobility-datasource run e2e -- --workers=1
```

## Dashboard ekran görüntüleri

9 Aralık 2026 tarihinde Grafana 13.3.2 üzerinde provision edilen dashboard’dan alındı. Veriler simülasyon çalıştıkça değişir.

| Görünüm | Ekran görüntüsü |
| --- | --- |
| Canlı akış, ekip katkıları ve simülasyon açıklaması | [dashboard-live.png](docs/screenshots/dashboard-live.png) |
| Geçmiş aralık ve son gözlem zamanı | [dashboard-historical.png](docs/screenshots/dashboard-historical.png) |
| WebSocket kesintisinde iki panelin son gözlem zamanı | [dashboard-stale.png](docs/screenshots/dashboard-stale.png) |
