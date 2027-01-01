<div align="center">

<img src="src/assets/icon.svg" width="84" alt="">

# SteamHourBoost

**Yüklü olsun olmasın, aynı anda 32 Steam oyununda saat kas. Sen bu sırada başka oyun oyna.**

[**Windows için indir**](https://github.com/Tarjoy/SteamHourBoost/releases/latest) &nbsp;|&nbsp; [English README](README.md)

![Çalışan sekiz oyun ve oturum saatiyle ana sayfa](docs/tr/home.png)

</div>

## Önce bunu oku

[Steam Abonelik Sözleşmesi](https://store.steampowered.com/subscriber_agreement/) (4. bölüm), oynama süresi dahil oyun istatistiklerini şişirmeyi ve gerçekten oynamadan ödül kazanmayı yasaklar. Oynamadığın oyunları çalıştırmak buna girer. Valve bu yüzden hesapları kısıtlayabilir veya kapatabilir. Hiçbir araç güvenlik garantisi veremez. Durumunu arkadaşlarından gizlemek, Valve'dan gizlemek değildir. **Risk sana aittir.**

SteamHourBoost hile korumasını veya başka bir güvenlik önlemini aşmaz; satış, takas veya envanter işlemi yapmaz.

## Kurulum

1. [Son sürüm sayfasını](https://github.com/Tarjoy/SteamHourBoost/releases/latest) aç, `SteamHourBoost-<sürüm>-Windows-x64.zip` dosyasını indir.
2. Zip'e sağ tıkla, **Tümünü ayıkla**'yı seç. Uygulamayı zip'in içinden çalıştırma.
3. Çıkan klasördeki `SteamHourBoost.exe` dosyasını aç.

Kurulum programı yok, başka bir şey gerekmiyor. 64 bit Windows 10 veya 11 yeterli.

**Mavi "Windows kişisel bilgisayarınızı korudu" penceresi mi çıktı?** Uygulama kod imzalı olmadığı için SmartScreen onu tanımaz. Önce indirdiğin dosyayı kontrol et: zip'in olduğu klasörde aşağıdaki komutu çalıştır, sonucu sürüm sayfasındaki `.sha256` dosyasıyla karşılaştır. Aynıysa **Ek bilgi**'ye, sonra **Yine de çalıştır**'a bas.

```powershell
Get-FileHash .\SteamHourBoost-*-Windows-x64.zip
```

## İlk boost

1. **Bağlan.** Steam bu bilgisayarda açıksa **Yerel Steam**'i seç, giriş istemez. **Steam Guard QR** ile telefonundaki Steam uygulamasından kod da okutabilirsin; CardBoost için bu gerekir.
2. **Oyunlarını seç.** Kütüphanede en fazla 32 kapağa tıkla.
3. **Başlat'a bas.** Ana Sayfa neyin çalıştığını ve ne kadardır çalıştığını gösterir.
4. **Bitince Durdur'a bas.** Steam yeni süreyi birkaç saniye sonra yazar, uygulama da kaç dakika eklendiğini söyler.

### Oyunum Steam'de yeşil yanmıyor

Bu normal. Steam kendi kütüphane listesinde yalnızca **yüklü** oyunları yeşil gösterir. Diğerlerinin süresi de artar: yüklü olmayan bir oyun beş dakikalık testte 1907 dakikadan 1912 dakikaya çıktı. Ana Sayfa, çalışan oyunları Steam'in kendi kaydından okur; oradan kontrol edebilirsin.

## İçinde neler var?

### Kütüphane
Yüklü olsun olmasın hesabındaki tüm oyunlar ve uygulamalar. İsim veya AppID ile ara.

![Kütüphane](docs/tr/library.png)

### HourBoost
Tek oturumda en fazla 32 oyun, kayıtlı üç liste, otomatik durdurma ve olanların kaydı.

![HourBoost](docs/tr/hourboost.png)

### CardBoost
Hangi oyunlarda düşecek kart kaldığını kendi Steam rozet sayfandan okur ve kartları toplar. Kartın ne zaman düşeceğine Steam karar verir.

- **Sıra:** en pahalı kartlar, en çok veya en az kartı kalan, oynama süresi ya da isim. Yıldızlı oyunlar hep öndedir.
- **Üç çalışma şekli:** tek tek, 32 oyuna kadar birlikte veya Akıllı. Akıllı, oyunları birkaç saat birlikte ısıtır, sonra kartları tek tek toplar.
- **Dokunmadıkları:** atladığın oyunlar, hâlâ iade edebileceğin oyunlar ve uzun süre kart düşürmeyenler.
- **Çalışırken masada kartların durur.** Bekleyenler kapalıdır, bir kart ancak gerçekten düşünce açılır.

![CardBoost](docs/tr/cards.png)

### İstatistik
Bu hafta, bu ay veya son bir yılda kasılan saatler, düşen kartlar ve en çok kasılan oyunlar. Kaydı uygulama senin bilgisayarında tutar, 1.4.0 sürümüyle başlar.

![İstatistik](docs/tr/stats.png)

### Temalar ve diller
24 tema. Her biri koyu ve beyaz, istersen Windows'a uyar. Dokuz dil: Türkçe, English, Deutsch, Français, Español, Português, Русский, 中文, 日本語.

![Ayarlar](docs/tr/themes.png)

### Otomatik yanıt
Ana sayfada kendi metnini yaz ve aç. Oturum sürerken sana yazan arkadaşların bu yanıtı alır: 30 dakikada en fazla bir kez, sen o kişiyle yazışıyorsan hiç. Kapalı gelir.

### Ayrıca
- **Windows bildirimi:** Kart düşünce veya oturum kendiliğinden bitince haber verir. Sen durdurursan gelmez. Ayarlar'dan kapatılabilir.
- **Çalışırken oyna.** Steam bu bilgisayarda açıksa bu sırada başka bir oyun oynayabilirsin.
- **Seninle birlikte gizlenir.** Steam'de görünmezsen arkadaşların boost'u da görmez.
- **Bilgisayarı uyanık tutar.** İstersen kapatabilirsin.

| | Yerel Steam | Steam Guard QR |
|---|---|---|
| Giriş | Bu bilgisayarda açık olan hesap | Telefonla kod okutma |
| HourBoost, kütüphane, listeler | Var | Var |
| CardBoost | Yok, Steam kalan kartları yalnızca giriş yapılmış web oturumunda gösterir | Var |
| Otomatik yanıt | Yok | Var |
| Steam açık olmalı mı? | Evet | Hayır |

## Gizlilik

- Sunucu, telemetri ve reklam yok. Uygulama Steam ile konuşur, bir de yeni sürüm var mı diye GitHub'a bakar. Bu kontrol kişisel bilgi göndermez, Ayarlar'dan kapatılabilir.
- Kart fiyatları Steam'in herkese açık pazar aramasından, hesabın kullanılmadan sorulur. Kapatabilirsin.
- Otomatik yanıt arkadaşlarının yazdığını okumaz, saklamaz, kaydetmez.
- Parolanı hiç sormaz. QR girişi, "Bu bilgisayarda oturumu açık tut" seçilmedikçe yalnızca bellekte durur; seçilirse Windows hesabına özel şifrelenir.
- Günlük dosyası yazmaz.
- Ayarlar, listeler ve kapaklar `%APPDATA%\SteamHourBoost` içindedir. Bu klasörü ve uygulama klasörünü silmek her şeyi kaldırır.

## Kaynaktan çalıştırma

Windows ve Node.js 22.12 veya üstü gerekir.

```powershell
git clone https://github.com/Tarjoy/SteamHourBoost.git
cd SteamHourBoost
npm ci
npm start
```

| Komut | Ne yapar? |
|---|---|
| `npm test` | Sahte Steam verisiyle birim testleri |
| `npm run test:ui` | Gerçek pencereyi sahte Steam ile dener, ekran görüntüsü alır |
| `npm run package` | Windows x64 zip'ini `dist` klasöründe oluşturur |

Yayınlanan sürümler bu kaynaktan [GitHub Actions](.github/workflows/build.yml) ile derlenir.

## Henüz doğrulanmayanlar

Yerel oturum, oynama süresi, kütüphane, kapaklar ve görünürlük gerçek Steam ile denendi. CardBoost'un gerçek hesapla kullanımı, otomatik yanıt, Steam'i Görünmez yapma ve 32 oyunla uzun oturumlar yalnızca sahte Steam verisiyle test edildi. Bir sorun görürsen [bildir](https://github.com/Tarjoy/SteamHourBoost/issues).

## Emeği geçenler

Tarjoy tarafından geliştirildi. [MIT lisansı](LICENSE).

[steam-user](https://github.com/DoctorMcKay/node-steam-user), [steam-session](https://github.com/DoctorMcKay/node-steam-session), [steamworks.js](https://github.com/ceifa/steamworks.js), [koffi](https://koffi.dev), [Electron](https://www.electronjs.org), Onest ve Lexend yazı tipleri ve Phosphor simgeleriyle yapıldı (`licenses` klasörüne bak).

Valve ile bağlantılı değildir. Steam ve oyun görselleri sahiplerine aittir.
