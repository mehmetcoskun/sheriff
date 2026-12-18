# Çalışma

Paralellik, zaman aşımı, bulgu biçimi, kanca kipi ve commit denetimi.

Uygulamalar ve adımlar aynı anda çalışır; dış araçlar (tsc, oxlint, prettier, vitest/jest, git) makinenin çekirdek sayısı (`os.availableParallelism()`) kadar süreçle sınırlı bir kuyruktan, dosyalar en çok 64'ü aynı anda açık olacak biçimde okunur. Bir araç 10 dakikada bitmezse durdurulur ve o adımda tek bulgu olarak "araç hatası: … zaman aşımı" görünür; süre `SHERIFF_TOOL_TIMEOUT_MINUTES` ile değiştirilebilir. Bulgu sayısı gerçek tanı sayısıdır: yalnız aynı aracın iki çalıştırmasında (iki tsconfig projesi) tekrarlanan tanı bir kez sayılır; aynı ad ve iletiyle kalan iki test iki bulgudur (konumuyla ya da `(#2)` ile ayrılır). Araç hatası (aracın çökmesi, zaman aşımı, rapor üretmeyen test koşucusu, çalışamayan tip denetleyicisi, adımda beklenmeyen hata) bulgunun kendi alanıyla (`isToolError`) taşınır ve birkaç parçada çalışsa da adımda tek bulgudur ve aracın son 30 satırını taşır (uzun satırlar kısaltılır); günlükte stdout ve stderr geliş sırasıyla durur. Rapor (düz, `--quiet`, `--json`, Karne) aynı durumları gösterir: ✓ geçti, ✗ kural ihlali, ⚠ araç hatası (JSON'da `status: "fail"` ve `isToolError: true`; commit'i yine durdurur), · uygulanmıyor (her zaman nedeniyle). `--quiet` yalnız kırmızıyı (araç hatası dahil) basar.

Herhangi bir adım kırmızıysa çıkış kodu 1'dir. Kod içindeki bulgular `dosya:satır:sütun` biçimindedir; kopya bulguları yalnız satır taşır (kopya bütün satırlardan oluşur); dosyanın bütününe ait bulgular (dosya ve klasör adı, bileşen/hook dosyası, paket, ayar dosyası, commit) yalnız dosya yolu ya da commit kısa kimliği taşır.

**Kanca kipi:**

- Denetim çalışma ağacında değil, commit edilecek içeriğin (index) bir görüntüsünde yapılır. Sahnelenmemiş değişiklikler ve izlenmeyen dosyalar commit'i ne engeller ne de gizler.
- Yok sayılan klasörler (`node_modules`, üretilmiş tipler) görüntüye kopyalanmaz, bağlanır.
- Görüntü kurulamazsa tek kırmızı adım (`repo.snapshot`) raporlanır.

**Commit denetimi:**

- Yukarı akış dalı varsa yalnız orada olmayan commit'lere bakar.
- Yukarı akış yoksa hiçbir uzak dalda olmayan commit'lere bakar; hiç uzak yoksa hepsine. Uzak dallar fetch edilmemişse fazladan commit denetlenebilir.
