# Değişiklikler

`strict-checks` dalı; `main`'e birleşti (8b22649).

- **Kesinlik ilkesi:** kanıtlanamayana kırmızı yok. Yeniden atanan, yerinde değiştirilen (başka ad, üye ya da yıkım üzerinden dahil), çağrıyla, `new` ile ya da çalışma anında kurulan değer "bilinmiyor" sayılır. Kalan yanlış yeşil sınıfları "Sınırlar"da.
- **Yeni denetimler:** tekrar eden yazı (`strings`, KK 45), sözdizimi hatası ve bozuk JSON/JSONC (2.18), tekrar eden sorgu ve GraphQL belgesi, tekrar eden sabit (asıl tanım `constants` dosyası ya da `export` edilen), migration (TypeORM, Prisma, Drizzle, Knex, Sequelize, MikroORM; betikler kabuk gibi ayrıştırılır), yerel derleme klasörü, i18n çoğul biçimleri.
- **Testler:** koşucunun JSON raporundan çalışan/geçen/kalan/atlanan sayısı not olarak görünür; test dosyası olmayan uygulama nedenli na.
- **Sağlamlık:** dış araçlar çekirdek sayısıyla sınırlı kuyrukta, okumalar sınırlı, araç başına 10 dakika zaman aşımı; araç hatası tek bulgu ve kısa günlük, raporun her biçiminde ⚠ ile ayrı durum.
- **Okuma:** JSONC jsonc-parser ile ve tek dosya listesinden; React, React Native ve Expo uygulamalarında `.js` dosyaları JSX ile okunur.
- **Tek profil ve `sheriff sync`:** uygulamanın lint ve biçim ayarı sheriff'in ürettiği bağımsız profil; config adımı içerik eşitliği, ikinci ayar kaynağı, yerel paket ve kilit sürümü arar; lint ve format profili açıkça kullanır. Eski `extends` ve `sheriff/prettier` paketi kalktı; istisna `sheriff.json#lintExceptions`'ta.
- **Astro, çeviri tipi, parametre istisnaları, yorum dili:** `.astro` biçimi ve yapı denetimi; çeviri tipi takma ad, yeniden dışa aktarım ve nesne üyesi üzerinden; paket arayüzü ve GraphQL `@Args` için dar istisnalar; kesme işaretli ek sözcüğüne katılır, yorumlar bütün JS/TS dosyalarında.
