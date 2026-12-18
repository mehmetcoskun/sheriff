# İstisnalar ve sınırlar

Sheriff'in kendiliğinden bildiği muafiyetler, elle bakılanlar ve statik çözümlemenin kanıtlayamadıkları.

## Sheriff'in bildiği istisnalar

Ayar yazmadan geçerli olan, kuralın amacından gelen muafiyetler:

- **Üretilmiş ve dışlanan kod:** git'in yok saydığı dosyalar, üretilmiş kod (`gql/` klasörleri, `*.gen.ts`, `.d.ts`; elle yazılmış `.d.ts` yalnız yorum taramasına girer), `sheriff.json#ignore` desenleri; uçtan uca testler (`*.e2e-spec.*`) birim test adımına girmez.
- **Parametre sayısı:** TypeScript'in `this` parametresi, `@nestjs/*` dekoratörlü sınıfın kurucusu, tip denetleyicisiyle kanıtlanan paket arayüzü imzası ve `@nestjs/graphql` `@Resolver` sınıfında bütün parametreleri adlı `@Args` olan `@Query` metodu (bkz. `structure` / Parametre).
- **Evet/hayır adı:** kütüphane tipine aynı adla verilen değer, kütüphane tipini uygulayan üye, bileşen props'undaki HTML boolean nitelikleri ve `asChild`, `sheriff.json#externalNames`.
- **Tekrar eden sabit:** test kodu (test dosyaları ve `test/` altındaki yardımcılar), camelCase ve fonksiyon içindeki sabitler.
- **Çoğul biçim:** sayıdan sonra adı çekimlenmeyen dillerde (`tr`, `az`, `hu`, `kk`, `ky`, `uz`, `tk`) düz anahtar yeter.
- **JSON:** okuyan aracı yorum ve sondaki virgül kabul eden dosyalar JSONC okunur (bkz. `structure` / Bozuk JSON).
- **Paketler:** çalışma anında yüklenen paket projenin knip ayarında `ignoreDependencies` ile yazılır; raporda istisna olarak görünür.

Uygulamaya özgü lint istisnaları (`sheriff.json#lintExceptions`) ve kanıtlanan paket arayüzü istisnaları raporda not (ℹ) olarak her zaman görünür.

## Denetlenmeyenler (elle bakılır)

Temiz kod kurallarının bir kısmı makineyle güvenilir biçimde ölçülemez:

- yorumun "neden"i anlatıp anlatmadığı;
- servis ve bileşenin tek iş yapması; resolver ve controller'ın sade kalması;
- tekrar eden sınıf listeleri;
- adların anlamlı olması; aynı işin başka adla tekrarı;
- uygulamalar arası kopya kod (ortak paket mimari bir karardır);
- seed dosyaları (projeye özgü istisnaları var);
- `.env`, Docker, Makefile, nginx ayarları;
- panelyz şemaları;
- iskeletin CLI ile üretilmiş olması.

## Sınırlar

- **oxlint ve Astro:** oxlint yalnız frontmatter ya da `<script>` bloğu olan `.astro` dosyasını okur; dosya adı kuralı (`unicorn/filename-case`) yalnız bu dosyalarda, hem yerelde hem hakemde çalışır. Yalnız şablondan oluşan (ya da BOM'la başlayan) `.astro` dosyasının adı hiçbir adımda denetlenmez: structure adımının ad kuralı `.astro`'ya uygulanmaz (Astro'nun `[...slug].astro` rota adlarını bilmez).
- **oxlint'in Astro bölücüsü:** frontmatter'daki bir şablon dizgesinin içinde satır başında `---` geçerse oxlint frontmatter'ı orada bitmiş sayar ve `Unterminated string` verir (oxlint'in hatası, upstream'e bildirilecek). Böyle bir dizge parçalanarak yazılmalı (`'-'.repeat(3)`).

- **Astro'da Tailwind sırası:** yalnız tırnaklı, statik `class="…"` sıralanır. `class:list`, `class={…}` gibi hesaplanan değerler, HTML varlığı (`&amp;`) ya da ters eğik çizgi içeren ve kaynakla birebir eşlenemeyen değerler olduğu gibi kalır ve sıraları denetlenmez. Astro derleyicisinin okuyamadığı (ya da okurken hata veren) dosyada sıralama yapılmaz, hatayı Astro ayrıştırıcısı bildirir.

Sheriff kanıtlayamadığı şeye kırmızı demez: değeri yeniden atanan ya da yerinde değiştirilen, hesaplanan ya da izlenemeyen ifade "bilinmiyor" sayılır ve hüküm almaz. Bu yüzden şu yazım sınıfları yakalanmaz (yanlış yeşil):

- **Çalışma anında oluşan değer:** her fonksiyon çağrısı ve `new` (aynı kodla yapılan çağrı da: `COUNTRIES.map(…)`, `new QueryClient()`), parametre, ortam ve küresel okuma (`process.env.X`, `import.meta.env.X`, `window.location`), `Date.now()`; bunlardan kurulan `queryKey`, sabit ya da TypeORM ayarı. İki dosyada aynı çağrıyla kurulan aynı adlı sabit bu yüzden yakalanmaz.
- **Yazılan bağ:** yeniden atanan `let`, yerinde değiştirilen nesne ya da dizi (`push`, `Object.assign`, `delete` …); başka bir fonksiyona verilip orada değiştirilen değer de izlenmez, o değerin tanımı ise yazılmamış sayılır.
- **Okunamayan yayma ya da hesaplanan anahtar:** `{ ...seçenekler() }`, `{ [ad]: … }` (`ad` statik değilse); arkasından gelen girdiler yine okunur (`queryKey`, TypeORM ayarı, çeviri seçeneği), tekrar eden sabitin değeri ise bütünüyle bilinmiyor olur.
- **Uygulamanın kendi GraphQL sarmalayıcısı:** `queryFn` içinde `api(DOC, vars)` gibi uygulamaya özgü gönderim fonksiyonu tanınmaz; aynı belge o yoldan gönderilirse yakalanmaz.
- **Dinamik modül yolu:** değişken içeren `import()` / `require()`; paket dışı alias'la çözülemeyen yol.
- **Kabuk betiğinde açılım:** değişken (`$CMD migration:run`), alt kabuk ve başka dosyadan çalıştırılan betik okunmaz.
- **Biçimlenmiş kopya:** Prettier'in farklı böldüğü aynı ifade (bkz. `duplicates`).
- **Türkçe ad ve metin:** Türkçeye özgü harf taşımayan Türkçe ad (`hesapla`, `Sepet`) ve sabit metin (`'Kapat'`, `'Pzt'`).
- **Tekrar eden sabitin kapsamı:** yalnız UPPER_SNAKE adlı, modül düzeyi `const` sayılır; camelCase sabit (`const defaultPageSize = 25`) ve fonksiyon içindeki sabit sayılmaz.
- **Uygulamalar arası tekrar:** kopya kod da tekrar eden sabit de uygulama içinde aranır; iki uygulamanın aynı `SECOND_MS`'i ya da aynı dosyası yakalanmaz.
- **Yerel tip takma adı:** `type Options = DataSourceOptions` ile yazılan TypeORM ayarı tanınmaz (`import { DataSourceOptions as Options }` tanınır).
- **Astro:** `.astro` dosyalarında yalnız import, yorum ve biçim denetlenir; ad, bileşen, sayı, tek harf ve kopya kurallarına girmez. Lint `.astro` dosyasının frontmatter ve script bloklarını okur; tip bilgili kurallar (ör. `no-floating-promises`) `.astro` ve düz JS dosyalarında tam tip kapsamıyla çalışmaz, bu dosyalar için tam TypeScript denetimi vaat edilmez. Taze bir klonda Astro'nun ürettiği tipler (`.astro/types.d.ts`, git'in yok saydığı `astro sync` çıktısı) yoksa `types` ve `lint` kök nedeni söylemeyen kırmızılar yerine tek bulgu verir: `Astro tipleri üretilmemiş; uygulamada bunx astro sync çalıştır`. Bu kodun değil üretim adımının eksiğidir; CI'da denetimden önce `astro sync` çalıştırılmalıdır.
- **Paket arayüzü imzası:** kanıt uygulamanın TypeScript'iyle aranır; TypeScript projesi ya da paketi olmayan uygulamada istisna uygulanmaz (bulgu kalır, notta yazar). Yalnız `implements` edilen arayüz okunur; aynı sözleşmeyi bir fonksiyon tipine ya da nesneye veren yazım istisna değildir.
- **Çeviri tipinin izlenmesi:** `t`'nin tipi yalnız yazılı tipten okunur; çıkarımla gelen tip (`const { t } = makeContext()`) ve tipi yazılmamış değer izlenmez, `t` kırmızı kalır.
- **İzlenemeyen çeviri seçeneği:** `t('items', opts)` gibi okunamayan seçenekle yapılan çağrıda düz anahtar ya da herhangi bir çoğul biçim yeter; çoğul biçimlerin tamlığı denetlenmez.
- **Tekrar eden yazının kapsamı:** `strings` yalnız TypeScript dosyalarını okur; `.js`/`.jsx` dosyaları hiç okunmaz (not da yazılmaz), hiçbir tsconfig projesinde olmayan TypeScript dosyası notta listelenir. Aynı anlamı kanıtlanamayan yazı sayılmaz: tek ad ya da noktalı ad yolu (`'POST'`, `'sale.lines'`), takma adla sütuna erişen SQL, boyut/renk, decorator argümanındaki boşluksuz ad; bunlar gerçekten tekrar etse de yeşil kalır. Tekrar eden uzun sınıf listesi (KK 44) bu sürümde denetlenmez: sınıf listesi her konumda `strings`'ten muaftır.
