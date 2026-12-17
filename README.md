# sheriff

Bir projenin "temiz" tanımını tek komutta denetler. Proje kökünden çalışır. Uygulamalar: kök `package.json` `workspaces` tanımlıyorsa o desenlerin `package.json` taşıyan klasörleri, tanımlamıyorsa `package.json` taşıyan birinci düzey klasörler; git'in yok saydığı klasörler sayılmaz. Kök `package.json` ve `src/` taşıyorsa kök de uygulamadır. `sheriff.json#apps` listeyi elle verir. Kaynak klasörleri `src` ve varsa `test`; tespit edilen router'ın klasörü bunların dışındaysa (Expo `app/`, TanStack `routesDirectory`) o da.

Bir uygulamada denetlenecek dosyalar: git'te izlenen ya da izlenmeyen ama yok sayılmayan dosyalar, üretilmiş kod, `sheriff.json#ignore` desenleri ve içindeki başka uygulamaların klasörleri hariç (kök uygulama `web/` uygulamasının dosyalarını denetlemez, onun ayarlarını ikinci ayar kaynağı saymaz). Bu liste bütün adımlarda ortaktır.

Denetimlerin tamamı sheriff'in kendi bağımlılıklarıyla çalışır: oxlint ve tip bilgili motoru, Prettier ve eklentileri, knip, oxc-parser, Astro derleyicisi. Lint ve biçim sheriff'in profilini açıkça kullanır: profil her koşuda üretilip geçici bir dosyaya yazılır ve araca verilir, dosya listesini sheriff belirler; uygulamanın kendi ayarı, ignore dosyası ya da `lint` betiği denetimi daraltamaz. Aynı profil `sheriff sync` ile uygulamaya da yazılır, böylece uygulamanın kendi `bun run lint` / `bun run format` komutları sheriff'le aynı sonucu verir. Tip denetimi ve testler uygulamanın kendi `typescript`, `vitest` ya da `jest` kurulumuyla çalışır.

## Ne denetler

Her uygulama için:

- `packages`
  - `package.json` ile `bun.lock` uyumlu (paketler `bun add` / `bun remove` ile değişmiş) ve yalnız `bun.lock` var.
  - `dependencies` ve `devDependencies`'teki her paket uygulamadan proje köküne kadar bir `node_modules` içinde, okunabilir ve semver aralığına uyan sürümle bulunmalı. Ön sürüm (`1.5.0-beta.1`) yalnız aralık aynı sürümün bir ön sürümünü adlandırıyorsa uyar (semver'in kendi kuralı). `workspace:`, `github:`, `file:` gibi semver dışı aralıklarda yalnız paketin varlığına bakılır, `version` alanı aranmaz. Okunamayan `package.json` eksik listesinde hata koduyla yazılır (`ad (package.json okunamadı: EACCES)`); semver aralıklı paketin `version` alanı yoksa `ad (bozuk kurulum)`. Uymayan varsa packages adımına "bağımlılıklar kurulu değil: bun install (eksik: …)" bulgusu eklenir (öteki paket bulgularının yanına); kurulum gerektiren adımlar (`config`, `types`, `lint`, `format`, `booleans`, `unused`, `tests`) `na` olur.
  - Bun kayıt deposuna gitmek isterse sonuç "bun.lock doğrulanamadı" olur, uyuşmazlık sayılmaz.
- `config`: uygulamanın ayarları sheriff'in ürettiği profille aynı (`sheriff sync --write` üretir). Profil dosyaları (`oxlint.base.json`, `oxlint.node.json`, `oxlint.react.json`) katlanırken tanınmayan anahtar araç hatasıdır, sessizce düşmez; sheriff'in kendi çalıştırdığı paketler tam sürümle sabittir.
  - `.oxlintrc.json` ve `.prettierrc.json` profille ayrıştırılmış içerik olarak karşılaştırılır: boşluk ve anahtar sırası önemsiz, dizi sırası ve kural seçenekleri önemli. Fark adıyla söylenir: `extends` (ayar bağımsız ve tam olmalı), eksik ya da gevşetilmiş kural (`gevşetilmiş kural: …`), profilden farklı ya da profilde olmayan kural, kuralı kapatan yerel override, eksik override, öteki anahtarlar.
  - Profilde uygulamaya göre değişen yalnız şunlar: React ya da Node kural seti (`hasReact`), router klasörü için `filename-case` override'ı (TanStack'te `tsr.config.json`'daki ya da Vite eklentisinde düz metin olarak yazılı `routesDirectory`, yoksa TanStack'in varsayılanı `src/routes`; her `routes` klasörü değil), ORM'li uygulamada (`typeorm`, `@mikro-orm/core`) `*.entity.ts` için `import/no-cycle` override'ı, `sheriff.json#lintExceptions` istisnaları, üretilmiş kod ve o uygulamaya düşen `sheriff.json#ignore` desenleri (`ignorePatterns`), Prettier eklentileri (Astro uygulamasında `prettier-plugin-astro` ve `*.astro` için `parser: astro`; Tailwind uygulamasında `prettier-plugin-tailwindcss`) ve Tailwind yolu: Tailwind 4'te `tailwindcss` içe aktaran stil dosyası (`tailwindStylesheet`), Tailwind 3'te `tailwind.config.*` (`tailwindConfig`). Aday birden çoksa ayarda yazılı olan korunur; hiçbiri yazılı değilse ya da aday yoksa kırmızı. İçe aktarma gerçek `@import` bildirimi olmalı; CSS yorumundaki ya da metin değerindeki yazı sayılmaz. Tailwind sürümü `package.json`'daki aralıktan, aralık değilse (`latest`, `catalog:`) kurulu paketten okunur; ikisi de yoksa kırmızı. Expo uygulamasında `tailwindConfig: './tailwind.config.js'`.
  - İçerik eşitliği ayrıştırılmış JSON üzerindedir: boşluk ve anahtar sırası önemsiz; eksik anahtar ile `null` farklıdır, kural adı yazıldığı gibi karşılaştırılır (`@typescript-eslint/no-explicit-any`, `typescript/no-explicit-any` yerine geçmez).
  - İkinci ayar kaynağı kırmızı: uygulamada ya da alt klasörlerinde araçların okuduğu adlarla başka `.prettierrc`, `.prettierrc.{json,json5,yaml,yml,toml,js,cjs,mjs,ts,cts,mts}`, `prettier.config.*`, `.oxlintrc.json(c)`, `oxlint.config.*`, `.eslintignore`, `.oxlintignore` ya da herhangi bir derinlikteki `package.json#prettier` (eski `.prettierrc.mjs` dahil; `.prettierrc.json.backup` gibi kopyalar araçların okumadığı adlardır). Git'in tek tek yok saydığı ayar dosyası da sayılır, git'in yok saydığı klasörün içi sayılmaz (araçlar o klasörü zaten okumaz). Ignore dosyası yerel lint'i daraltır, hakemi daraltmaz; ikisi ayrışmasın diye kırmızı.
  - Yerel araçlar: profilin araçları (`oxlint`, `oxlint-tsgolint`, `prettier`, eklentiler) ve TypeScript dosyası olan uygulamada `typescript` uygulamanın `devDependencies`'inde bildirilmeli (`yerel paket eksik`; başka grupta olması yetmez). Araç sheriff'in sabitlediği tam sürümle yazılır (`^1.98.0` kırmızı). `bun.lock`'ta araç kendi adı ve o sürümle çözülmüş olmalı (`prettier@3.10.2`; `npm:başka-paket@…` takma adı `kilitte farklı araç sürümü`, girdisi olmayan araç `kilitte bulunamadı`). TypeScript'in sürümü uygulamanın seçimidir.
  - Yerel `lint` ve `format` betikleri ile `.prettierignore` sync'in ürettiğiyle aynı; farklıysa yerel komut sheriff'ten başka dosya okur ve kırmızıdır.
  - Çekirdek kurallar (any, `!`, `as`, iç içe üçlü, dosya 300 / fonksiyon 80 satır, karmaşıklık 15, iç içe 3, döngüsel import, dosya adı, ts-ignore) ve sheriff'in kendi denetlediği kurallar (`max-params`, `id-length`, `no-magic-numbers`) için istisna yazılamaz.
  - tsconfig'te `noImplicitAny` ve `strictNullChecks` açık.
  - eslint ve `expo lint` yok (ayar dosyası, paket ya da betik).
  - Expo uygulaması geliştirme derlemesiyle çalışır (KK 10): `expo-dev-client` bağımlılığı şart; `ios`/`android` betikleri varsa `expo run:ios`/`expo run:android` olmalı (betik kabuk komutu olarak okunur: baştaki ortam atamaları `APP_VARIANT=dev`, çalıştırıcılar `npx`/`bunx`/`bun x`/`pnpm dlx`/`pnpm exec`/`yarn` ve seçenekleri, `&&` ile önceki komutlar ve ek seçenekler serbest; `echo expo run:ios` derleme değildir).
  - Expo uygulamasında test yalnız jest + `jest-expo` preset (`package.json#jest` ya da jest ayar dosyası); `@testing-library/react-native` ve `vitest` paketi, `maestro/` ya da `.maestro/` klasörü kırmızı.
  - knip ve jscpd uygulamaya kurulmaz (knip'i sheriff getirir, kopya kodu sheriff kendisi arar). Prettier eklentileri ise profilin parçasıdır, `sheriff sync` sabit sürümle kurar.
- `types`: tsconfig projelerinin her biri uygulamanın kendi `tsc`'siyle. Hiçbir projeye girmeyen kaynak dosya kırmızı.
- `lint`: oxlint, tip bilgili, `--deny-warnings`, sheriff'in profiliyle (override desenleri uygulamanın gerçek yoluna bağlanır); uygulamanın `.oxlintrc.json`'u okunmaz, `--no-ignore` ile `.eslintignore` / `.oxlintignore` da okunmaz. Ortak listedeki bütün JS/TS dosyaları ve `.astro` dosyaları (frontmatter ve `<script>` blokları) lint edilir: kaynak ve test klasörleri gibi `scripts/`, `tests/`, `e2e/` ve kök ayar dosyaları (`vite.config.ts`, `astro.config.mjs`) da. Yerel `lint` betiği aynı kapsamı okur (`oxlint --type-aware --deny-warnings .`); üretilen ayarın `ignorePatterns`'ı sheriff'in dışladığını (üretilmiş kod, `ignore` desenleri, iç içe uygulamalar) ve oxlint'in okuyup sheriff'in okumadığı `*.vue` / `*.svelte` dosyalarını dışarıda bırakır. Git'in izlediği ama bir ignore kuralına uyan dosyayı yerel araçlar atlar, sheriff denetler: config adımı bunu `kapsam çelişkisi` olarak kırmızı gösterir. Tip bilgili kurallar yalnız bir tsconfig projesine giren TS dosyasında tam çalışır; projeye girmeyen dosyayı `types` adımı kırmızı gösterir, tsconfig uygulamanındır ve sync yazmaz.
- `format`: Prettier `--check`, sheriff'in profiliyle ve eklentilerin sheriff'teki kopyasıyla, ortak dosya listesinin tamamı (kod dışı dosyalar dahil); kilit dosyaları ve `.d.ts` hariç. Uygulamanın `.prettierrc.json`, `.prettierignore` ve `.editorconfig` dosyaları okunmaz. `.astro` dosyaları ayrı çalıştırılır ve açıkça `--parser astro` ile okunur: Astro eklentisi profilde yoksa (uygulamanın `astro` bağımlılığı yoksa) dosya atlanmaz, araç hatası olur.
- `structure`: oxc-parser AST'si üzerinden. `.astro` dosyaları Astro derleyicisiyle (`@astrojs/compiler-rs`) okunur: frontmatter ve her `<script>` bloğu kendi modülü olarak import ve yorum kurallarından geçer (bulgular `.astro` dosyasındaki satır:sütunda), şablon yorumları (`<!-- … -->`) yorum kurallarından geçer, derleyicinin okuyamadığı yer `Astro okuyamıyor` ile kırmızı; JSON `<script>` blokları kod değildir.
  - **Bozuk JSON:** her dosya kendi aracının okuduğu biçimde okunur. JSONC (yorum ve sondaki virgül serbest, başka hiçbir gevşeklik yok; jsonc-parser ile): `.jsonc`, `tsconfig*.json`/`jsconfig*.json` (`tsconfig.build.prod.json` gibi çok noktalı adlar dahil), `.oxlintrc.json`, `turbo.json`, `biome.json`, `knip.json`, `.eslintrc.json`, `sheriff.json`, `.vscode/*.json`, `.devcontainer/devcontainer.json`. Geri kalan her `.json` (`package.json`, çeviri dosyaları, `.devcontainer/package.json`) katı JSON: yorum, sondaki virgül, tek tırnak, tırnaksız anahtar, `undefined`, boş öğe yok. Config adımı, sheriff.json, knip ayarı ve çeviri dosyaları aynı tanımla okunur. Okunamayan dosya nedeniyle dosya:satırda kırmızı (ayarı okuyan araç sessizce boş saymasın).
  - **Sözdizimi hatası:** ayrıştırıcının toparlanarak okuduğu her hata, gösterdiği dosya:satır:sütunda kırmızı (öteki denetimler o dosyada yazarın kastettiği kodu değil bir tahmini okur).
  - **Adlar:**
    - Dosya ve klasör adları kebab-case.
    - Adlar İngilizce: dosya/klasör adında ve kodun tanımladığı her adda (değişken, parametre ve destructure, fonksiyon, sınıf ve üyesi, sabit string ya da `${…}` içermeyen şablonla yazılmış hesaplanan üye anahtarı, tip ve tip üyesi, adlı demet üyesi (`[ürün: string]`), fonksiyon tipi, `declare` fonksiyon ve arayüz metodu/çağrı imzası parametresi, enum ve üyesi, catch bağı, tip parametresi, etiket, yazarın seçtiği import adı) ASCII dışı harf (`ç ğ ı ö ş ü` …; ad NFC'ye birleştirilip okunur, ayrışık yazılmış harf ve hiçbir harfle birleşmeyen işaretli harf dahil) kırmızı; emoji, emoji varyasyon seçicisi ve sembol harf değildir. Sınır: Türkçeye özgü harf taşımayan Türkçe ad (`hesapla`, `Sepet`) yakalanmaz, elle bakılır. Nesne literal anahtarları, metinler, yorumlar ve kütüphanenin kendi adıyla gelen import serbest.
    - Router klasörlerinde router'ın kendi dilbilgisi geçerli; oxlint'in `filename-case` kuralı da yalnız orada düşülür. TanStack (`@tanstack/react-router`; `tsr.config.json#routesDirectory`, yoksa her `routes/` klasörü): `$param`, `{-$param}`, `$`, `__root`, `_layout`, `layout_`, `(grup)`, `-dışlanan`, `[.]`. Expo Router (`expo-router`; `src/app` ya da `app`): `(grup)`, `(a,b)`, `[param]`, `[...rest]`, `_layout`, `+not-found`, `+html`, `ad+api`, platform ekleri (`.ios`, `.android`, `.web`, `.native`). Parametre adları camelCase (`$postId`, `[userId]`); `$PostId` ve `$post_id` kırmızı.
  - **Bileşen** (yalnız React uygulamasının `.tsx`/`.jsx` dosyaları): Dosya başına tek dışa açık React bileşeni ve dosya adı bileşen adının kebab biçimi (`XMLPanel` → `xml-panel.tsx`); route dosyalarında ad şartı yok. Bileşen: JSX, React'ın `createElement`'i (takma adla ya da `React.createElement`; `document.createElement` ve aynı adlı yerel değer sayılmaz) ya da öğe dönüş tipi (`ReactNode`, `JSX.Element`…) taşıyan PascalCase fonksiyon; `memo`/`forwardRef` sarmalayıcısı; `Component`/`PureComponent`'ten türeyen sınıf (react'tan takma adla gelenler dahil); adsız default bileşen. Yalnız PascalCase ad bileşen yapmaz.
  - **Hook:** Dosya başına tek dışa açık hook, dosya adı hook adının kebab biçimi. Bileşenle hook aynı dosyadan açılmaz.
  - **TanStack Query:** `@tanstack/*-query`'den gelen `useQuery` / `useMutation` ve kardeşleri (takma adla, namespace üzerinden ya da namespace kopyasıyla; kopya fonksiyon içinde, destructure ya da parantezle yapılmış olsa da) yalnız `use-*` hook dosyalarında (`.ts`, `.tsx`, `.js`…). Her ad en yakın bildirimine kadar izlenir; gölgeleyen yerel ad ya da parametre sayılmaz.
  - **Import:**
    - `../` hiçbir yazımda yok: import, re-export, dinamik import, `require`, `require.resolve`, `vi.mock` / `jest.mock` ve benzerleri, `import.meta.glob`, tip importu. Yol çalışmadan önce belli olmalı: string, sabit şablon ya da onların `+` birleşimi (parantez ve `as` içinde de); değişken içeren yol okunmaz. `vi` / `jest` global ya da `vitest`, `@jest/globals`, `bun:test`'ten (takma adla da) gelmeli; yerel bir `require` ya da `vi` parametresi veya nesnesi modül çağrısı sayılmaz.
    - Önerilen yol: hedef aynı klasörün içindeyse düz göreli yol (`./a/../b` → `./b`), değilse hedefi kapsayan kök takma adı (`../api` → `@/api`); hiçbir takma ad kapsamıyorsa bunu söyler.
    - Aynı klasör takma adla yazılmaz (`./` kullanılır). Takma ad gerçek dosyaya çözülür; alt klasörün `index` dosyası aynı klasör sayılmaz. Alt klasöre `./alt/dosya` serbest.
  - **Yorum:**
    - Çok satırlı yorum yok; yorumlar İngilizce. Yorumlar uygulamanın bütün JS/TS dosyalarında taranır (kaynak klasörü dışındaki `tailwind.config.js`, `codegen.ts`, `vitest.config.ts`, betikler dahil; üretilmiş kod hariç). Harfler arasındaki kesme işareti (`'` ve `’`) eki sözcüğüne katar: `Tailwind'in` tek sözcüktür, İngilizce `in` sayılmaz; `Nest's`, `don't` da tek sözcüktür.
    - Bastırma yönergeleri (`eslint-disable`, `oxlint-disable`, `prettier-ignore`, `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error`, `jscpd:ignore`) yok.
  - **Parametre:** En çok 4; TypeScript'in `this` parametresi sayılmaz. Üç dar istisna (KK 10):
    - `@nestjs/*` paketinden bir dekoratörle işaretli sınıfın kurucusu (Nest bağımlılıkları kendisi verir).
    - Paket arayüzünün imzası: sınıfın `implements` ettiği arayüzün aynı adlı üyesi yalnız `node_modules` içinde bildirilmişse ve uygulamanın tip denetleyicisi metodun tipinin o üyeye atanabildiğini doğrularsa, metot sözleşmenin kapsadığı kadar parametre alabilir. Sözleşmeden fazla parametre, rest parametresi, rest alan sözleşme, yerel arayüz, `extends` ve sırf `implements` yazılması istisna sağlamaz. Her istisna metodun yerinde not olarak görünür (`istisna: exchangeAuthorizationCode 5 parametre; imzayı @modelcontextprotocol/sdk arayüzü belirliyor`). TypeScript projesi ya da paketi yoksa kanıt aranmaz, bulgu kalır.
    - GraphQL sorgusu: `@nestjs/graphql`'den (takma adla ya da namespace üzerinden) gelen `@Resolver` sınıfında `@Query` ile bağlı ve bütün parametreleri adlandırılmış `@Args('ad', …)` olan metot (argüman listesi API'nin kendisidir). Karışık imza, adsız `@Args()`, yerel dekoratör, `@Mutation`, controller ve servis istisna değildir.
  - **Sihirli sayı:** -1, 0, 1, 2 dışındaki her sayı adı olan bir sabitte durur. Muaf: değişkenin doğrudan başlangıç değeri, modül düzeyindeki UPPER_SNAKE sabitin değeri (sayı ya da nesne/dizi tablosu; tuttuğu fonksiyonun içindeki sayılar değil), `readonly` sınıf alanı, enum, tip konumu ve global `parseInt` / `Number.parseInt` tabanı (aynı adlı yerel fonksiyonunki değil). JSX ve stil değerleri de sayıdır.
  - **Boş test:** test dosyasında gövdesi yalnız `expect(…).toBeDefined()` olan `it` / `test` kırmızı: tek ifade ya da tek `return`, parantez ve `await` içinde, `.resolves` / `.rejects` üzerinden de. Test çağrısı zincir olarak çözülür: `only`, `skip`, `concurrent`, `each(…)(…)`, `skipIf(…)(…)` gibi değiştiriciler ve içe aktarılan takma ad (`import { it as spec }`) dahil; seçenek nesnesi ya da sondaki süre gövdeyi kaydırmaz. `test.helper(…)` ya da yerel `it` parametresi test sayılmaz.
  - **Migration yok (KK 25):** şema varlıklardan `synchronize` ile gelir. Her uygulamada `.sql` dosyası kırmızı. Kodda typeorm import'una çözülen (takma ad, `orm.MigrationInterface`) `MigrationInterface` uygulayan sınıf; `new DataSource(…)`, `TypeOrmModule.forRoot/forRootAsync` (`useFactory` ifade gövdesi ya da bloktaki `return`'leri) ya da typeorm/`@nestjs/typeorm` import'una çözülen `DataSourceOptions`/`TypeOrmModuleOptions` tipli (ad üzerinde, `satisfies` ya da `as` ile) ayarda kanıtlanmış dolu `migrations` alanı veya `migrationsRun: true` kırmızı. Ayar ve değerleri dosyalar arasında, hiçbir yerde yazılmayan sabitler ve yaymalar üzerinden izlenir (`const off = false` kapalıdır); izlenemeyen değer, yayma ya da dönüş hüküm almaz. ORM/DB bağımlılığı (typeorm, prisma, drizzle, sequelize, knex, kysely, @mikro-orm/*) olan uygulamada ayrıca `migrations/` klasöründeki dosyalar (uygulama kökü dahil) ve `migration:*` adlı ya da bir migration aracını çalıştıran betik (`typeorm migration:*`, `prisma migrate`, `drizzle-kit migrate|generate`, `knex migrate:*`, `sequelize db:migrate`, `mikro-orm migration:*`; betik kabuğun okuduğu gibi sözcüklere ayrılır: tırnak ve kaçış içindeki `;`/`&&` ayırıcı değildir; ortam ataması ve çalıştırıcılar — `bunx`, `npx` (`-p paket` dahil), `npm exec --`, `bun x`, `pnpm dlx`, `yarn dlx`, `node`, `tsx` — atlanır, `sh -c '…'` içi de okunur) kırmızı. Boş ya da kapalı ayar (`[] as const`, `false`), TypeORM'a bağlanmayan `migrations` anahtarı, istemci durum sürüm geçişi ve komut olmayan metin (`echo migration:demo`) serbest.
  - **Tekrar eden sabit:** aynı UPPER_SNAKE adlı modül düzeyi `const` aynı uygulamanın iki kaynak dosyasında kanıtlanmış aynı değerle tanımlıysa kopya kırmızı (KK 9: birden çok dosyada kullanılan sabit ortak dosyada durur; görünüm ayarı `ICON_SIZE` da dahil). Bulgu kopyaya düşer: asıl tanım `constants` adlı dosyadaki (`mcp.constants.ts`), yoksa `export` edilen, yoksa yol sırasında ilk olandır. Değer yalnız literal, literal dizi/nesne, regex, bunlar üzerindeki işlem ve hiçbir yerde yazılmayan sabit üzerinden kanıtlanır: `1_000` = `1000`, `'a'` = `"a"`, `x as const` = `x`, boşluk fark etmez; string içeriği korunur (`'a  b'` ≠ `'a b'`); iki dosyanın kendi `SECONDS = 30` / `15`'i farklıdır. Çağrı, `new`, fonksiyon, çalışma anı okuması (`process.env`, `import.meta`, `window`) ya da okunamayan yayma içeren değer ve yerinde değiştirilen sabit (`CACHE.set(…)`, `STATE.count += 1`, başka bir adla değiştirilen dahil: `const other = KEY`, `const list = KEYS.list`, `const { list } = KEYS`, sonradan `other = KEY`; yalnız kopyası `[...KEY]` değiştirilen değişmemiş sayılır) hüküm almaz. Test kodu (test dosyaları ve `test/` altındaki yardımcılar) muaf: test beklenen değeri bağımsız yazar. Aynı ad farklı değerle, camelCase ya da fonksiyon içindeki sabit ve `.d.ts` sayılmaz.
  - **Yerel derleme klasörü:** Expo uygulamasında (`expo` bağımlılığı) `ios/` veya `android/` kırmızı; Expo'suz (bare) React Native kendi native projesini git'te tutar, aranmaz (KK 10: yerel derleme çıktısı git'e girmez): git'in izlediği dosyalar ya da klasörün kendisi alt modül veya bağlantı olarak izleniyorsa "git'te izleniyor", izlenmiyor ama hiçbir ignore dışlamıyorsa ".gitignore'da değil". Git deposu dışında envanterdeki dosyalar izleniyor sayılır. Klasör başına bir bulgu.
  - **Tekrar eden sorgu:** paketten gelen sorgu hook'u (`useQuery`, `useSuspenseQuery`, `useInfiniteQuery`, Apollo `useLazyQuery` …; takma adla da) iki ayrı çağrıda birebir aynı, tamamen statik `queryKey` (her öğe sabitler üzerinden tek bir literale iner) ya da aynı GraphQL belge sabitini aynı statik değişkenlerle gönderiyorsa sonraki çağrı kırmızı. Belge yalnız gönderildiği yerde okunur: hook'un ilk argümanı (Apollo `useQuery(DOC, { variables })`), `query`/`document` seçeneği (urql) ya da `queryFn` içinde yalnız tanınan gönderim noktaları, her biri kendi değişkenleriyle (`request`/`rawRequest(DOC, vars)`, `client.query`/`mutate({ query: DOC, variables })`, fetch gövdesinde `JSON.stringify({ query, variables })`, `withRetry(request(DOC, vars))`); belgeyi okuyan başka çağrı (`getOperationName(DOC)`, `console.debug(DOC)`) gönderim değildir; belgeyi yalnız içe aktarılan `print` taşır (`graphql`/`graphql-tag`/Apollo, ad ya da ad alanı ile: `print(DOC)`, `graphql.print(DOC)`), bilinmeyen sarmalayıcıdan geçen belge ve başka çağrıya değişkensiz verilen çağrı hüküm almaz; belge kimliği bildirildiği yerdir (iki fonksiyonun kendi `QUERY` sabiti iki belgedir); `meta`, `select` ve öteki seçenekler sayılmaz. Seçenek nesnesi ve `queryFn` sabit üzerinden (başka dosyada da) okunur. Ortak kök (`['customers', id]` ile `['customers', 'count']`) ve uygulamanın kendi `useQuery` adlı fonksiyonu sayılmaz.
  - **Tek harfli ad:** değişken, parametre, fonksiyon, sınıf, tip, interface, enum, catch bağı, kendi seçilmiş import adı ve tip parametresi (`<T>` dahil) tek harf olamaz. Serbest: sayan `for (;;)` döngüsünün başlığındaki sayaç (`for…of` öğesi ve `for…in` anahtarı sayaç değildir, kırmızı); dizi geri çağrısının sıra parametresi olarak `i`/`j`; kütüphanenin kendi adıyla gelen import (`import { z } from 'zod'`); nesne özellik adları; çeviri fonksiyonu `t` (`useTranslation()`/`i18n.t`'den ya da `(key: string) => string` biçimli çeviri tipiyle); kendi kapsamında okunmayan `_`. Çeviri tipi uygulamanın her dosyasında izlenir: göreli yol, tsconfig `paths` ve `package.json#imports` takma adları (`@/`, `#/`), yeniden adlandırılmış import (`import { Translate as Tr }`), yeniden dışa aktarım (`export … from`, `export * from`), takma ad zinciri; nesne tipinin `t` üyesi de (`({ t }: StepContext)`, arayüz dahil; `const { t }: Context = …`; tipi yazılı parametreden `const { t } = context`). Paketten gelen `TFunction` çeviricidir; aynı adlı ilgisiz tip, aynı adlı yerel arayüz ya da tipi yazılmamış değer değildir; döngü durur.
- `booleans`: evet/hayır değeri taşıyan her ad `is`, `has` ya da `can` ile başlar (sabitlerde `IS_`, `HAS_`, `CAN_`; baştaki `_` yok sayılır). Tip, uygulamanın TypeScript denetleyicisiyle bulunur.
  - Muaf: kütüphane tipine aynı adla aktarılan değer, kütüphane tipini uygulayan üye, bileşen props tipinde HTML boolean nitelik adları ve `asChild` (props tipi, bileşenin ilk parametresinin ya da `FC<Props>` gibi kendi tipinin tip denetleyicisinde çözüldüğü bildirim; aynı adlı başka tip muaf olmaz, `import type { Props as Data }` gibi takma adlar izlenir; bileşen JSX ya da React'ın `createElement`'ini çağıran fonksiyondur), `_` önekli ve okunmayan parametre, `sheriff.json#externalNames`.
  - Hiçbir tsconfig projesinde olmayan dosyalar notlarda listelenir.
- `strings`: aynı yazı bir uygulamanın kodunda iki ya da daha çok değer konumunda geçiyorsa adlı bir sabite taşınır (KK 45). Yalnız aynı anlamı taşıdığı kanıtlanabilen yazı sayılır (kesinlik ilkesi): boşluk ya da noktalama içeren, en az 3 karakterli ve harfli metin, biçim, yol, MIME tipi, yerel ayar kodu, yetki adı (`'customers:update'`), `htmlFor`/`id` çifti. Sayılmaz: tek bir ad ya da noktalı ad yolu (`'POST'`, `'user_id'`, `'Müşteri'`, `'sale.lines'`: sütun, alan, sorgu anahtarı parçası, QueryBuilder takma adı ilgisiz şeyleri adlandırabilir), sorgunun kendi takma adıyla sütuna erişen SQL (`'c.id = :id'`), boyut ve renk (`'0px'`, `'#ffffff'`), herhangi bir uygulamanın çeviri dosyasında anahtar olan ya da anahtarın sonu olan değer (`errors.${messageKey}` ile çevrilen backend anahtarı dahil) ve uygulamanın kendi çeviri çağrılarının okuduğu anahtar, `i18nKey` / `ns` (süslü parantez içinde de), sınıf ve stil yazısı (`className`, `classNames`, `style`, `…ClassName`, `…Style`, `fill`, `stroke` niteliği ya da nesne alanı, `cn` / `clsx` / `classNames` / `twMerge` / `twJoin` / `cva` / `tv` argümanı ve bu konumlarda okunan tablonun değerleri: `cn(sizes[size])`; tekrar eden görünüm KK 44'e göre bileşen olur), import/export kaynağı ve `require`/`declare module` adı, tip konumu, nesne anahtarı, `obj['ad']` ve `'ad' in obj`, test kodu, yönerge, modül düzeyi UPPER_SNAKE sabitin değeri, JSX metin içeriği, `localesDirs` altındaki dosyalar ve decorator argümanındaki boşluksuz ad. Bağlam tipi o yazıyı üye olarak sayan bir string literal birleşimi ya da enum olan konum da muaftır (atama, argüman, dönüş, `===` / `!==` karşılaştırmasının öteki yanı, `switch` öznesine göre `case`); tip uygulamanın TypeScript denetleyicisiyle bulunur, denetleyicinin yanıtlayamadığı yer sayılmaz. Bulgu ilk yerde durur, öteki yerleri sayar. Hiçbir tsconfig projesinde olmayan TypeScript dosyaları notlarda listelenir.
- `duplicates`: iki yerde aynı olan en az 6 anlamlı satır, bir uygulamanın ortak dosya listesindeki kod dosyaları arasında; `.js`/`.jsx`/`.ts`/`.tsx` (ve `.mjs`/`.cts` …) ile `.graphql`/`.gql` birbiriyle de karşılaştırılır. Kopyayı sheriff kendisi arar (harici araç yok): yorumlar ve import/re-export ifadeleri sözdizimi ağacındaki aralıklarıyla maskelenir (aynı satırdaki kod sayılır), boş satır ve yalnız kapanış ya da noktalama satırı (`});`, `</Tag>`, `) : (`, `return (`) sayılmaz, kalan satırlar belirteç belirteç karşılaştırılır: belirteçler arası boşluk fark etmez (`x(i+1)` = `x(i + 1)`), çok karakterli operatörler tek belirteçtir (`a++ + b` ≠ `a + ++b`), string, sayı, regex ve şablon içeriği (satır içi girinti dahil) olduğu gibi korunur (`'a b'` ≠ `'a  b'`). Ölçü satırdır (KK "6 satır"; Prettier satır kırılımını sabitler): aynı ifade bir dosyada tek satır, ötekinde Prettier'in böldüğü birkaç satır olarak yazılmışsa (ör. farklı girinti derinliğinde ya da yeniden adlandırma satırı uzattığında) satırlar eşleşmez; bu kabul edilen bir sınırdır. Yerel bağlar (parametre, fonksiyon ya da blok içindeki değişken; yazılı adıyla değil bildirimiyle) kopya boyunca bire bir ve tutarlı biçimde yeniden adlandırılmışsa aynı sayılır (`prev` → `previous`); literal, operatör, özellik ve JSX nitelik adı, çağrılan API ile modül düzeyi ve import edilen adlar korunur (alan adı farklı iki DTO aynı sayılmaz). Aynı işin başka adla yazılması elle bakılan listede kalır (KK 61). `gql`/`graphql` şablonları ve `.graphql` belgeleri GraphQL olarak belirteçlenir (`#` yorumları atılır, string içindeki `#` yorum değildir); yalnız işlem ve fragment gövdesindeki seçim kümesi satırları sayılır; işlem başlığı, değişken tanımı, argüman satırları ve şema tanımları (`type`, `input`, `interface`, `enum` alanları) sayılmaz. Çözüm fragment; ortak arayüzü olmayan ayrı tiplerde (ör. her listenin kendi sayfalama tipi) şemada ortak bir `interface` ve onun üzerine fragment. Bulgu kopyanın sonraki yerinde, sayılan ilk satırda durur ve ilk yerini gösterir; aynı parça birçok dosyadaysa her biri ilk yere karşı bir kez yazılır. Varlık/DTO alan bildirimleri muaf değildir. Çeviri ve veri JSON'u karşılaştırılmaz. Uygulamalar arası kopya (ör. web ile mobil) bu sürümde denetlenmez. Sınır: süre, aynı 6 satırla başlayan yer sayısının karesiyle büyür (birebir aynı dosyalar tek kopya olarak ayrılır; 800 neredeyse aynı dosya ~2 sn).
- `unused`: knip ile kullanılmayan dosya, export (giriş dosyalarınınki dahil, `includeEntryExports`), paket ve knip'in bildirdiği her tür (bilinmeyen tür kendi adıyla, girdisi geldiği gibi); `duplicates` iki adı birlikte yazar, knip'in çalışamaması bulgudur.
  - **Ayar:** uygulamanın JSON knip ayarı ya da `package.json#knip` sheriff'in varsayılanıyla geçici bir kopyada birleştirilir; `includeEntryExports` üst düzeyde ve her workspace'te açılır. Kod biçimindeki ayar (`knip.ts` …) kendi hâliyle çalışır (notta yazar), değeri okunup denetlenir. Okunamayan ayar, `exclude`, `include` ya da `rules: { tür: 'off' }` ile bir türün kapatılması ve kod biçimli ayarda `includeEntryExports: false` kırmızıdır.
  - **İstisnalar:** çalışma anında yüklenen ve knip'in eklentisiyle çözülemeyen paket (Apollo'nun `@as-integrations/express5`'i gibi) projenin knip ayarında `ignoreDependencies` ile verilir; rapor bu istisnaları notta listeler. Nest GraphQL'e `registerEnumType` ile verilen enum'un üyeleri API'nin parçası sayılır. Paketin `exports` alanının (string, alt yol, koşullu, iç içe) gösterdiği dosyaların export'ları düşülür ve notta yazar.
  - `sheriff.json#ignore` ile dışlanan dosya varsa knip deponun o dosyalar çıkarılmış bir kopyasında çalışır. Üretilmiş koddaki bulgular düşülür.
- `i18n`: `locales` klasörü olan uygulamada; kodda olup çeviride olmayan (kullanım yerinin `dosya:satır`'ında), çeviride olup kullanılmayan (çeviri dosyasındaki `dosya:satır`'da) anahtarlar ve diller arası eksikler (istisnasız: bilerek boş bırakılan dil de eksik sayılır).
  - **Çeviri dosyası:** her dil için bir dosya (`tr.json`, `en.ts`) ya da dil klasöründe ekran dosyaları (`tr/cart.json` → `cart.*`; `tr/index.ts` dilin köküdür). `.ts`/`.js` dosyası çalıştırılmadan okunur: `export default { … }` ya da aynı dosyadaki sabit, yayma, iç içe nesne, `as const`/`satisfies`. Yalnız envanterdeki çeviri dosyalarını kendi adlarıyla toplayan index (`import cart from './cart.json'; export default { cart }`) ve yalnız tip içeren dosya anahtar kaynağı değildir. Dil adı taşımayan betik (`locales/load.ts`) yardımcı modüldür, okunmaz.
  - **Kırmızı okuma hataları:** ayrıştırılamayan JSON, sözdizimi hatalı betik, başka modülden gelen nesne ya da yayma, çalışırken hesaplanan anahtar, statik metin olmayan değer, default export'u olmayan dil dosyası.
  - **Kullanım:** yalnız `t()`'ye ya da `i18nKey`'e ulaşan değerler; düz string ve `t()`'ye ulaşmayan şablon kullanım sayılmaz. Her ad yazıldığı kapsamda bağlandığı bildirime izlenir: sabit, import edilen sabit (yeniden export ve `as` dahil, göreli yol ya da alias), dal (`a ? 'x' : 'y'`), sabit indeks (`labels['a']` yalnız `a`'yı, bilinmeyen indeks bütün üyeleri), geri çağrının yürüdüğü liste (`map`, `forEach`, `filter`…), fonksiyonun bütün çağıranlarının argümanı, bileşenin JSX öznitelikleri (`{...props}` ve `({ a, ...rest })` dahil), `filter`/`map`/`flatMap` ile kurulan liste, fonksiyonun döndürdüğü değer, parametre olarak geçirilen `t` ya da onu saran fonksiyon. ``t(`durum.${x}`)`` `durum.` önekini kullanır. `useTranslation('ns', { keyPrefix: 'p' })` anahtarı `ns.p.` ile, `t('ns:anahtar')` `ns.anahtar` olarak okunur; çağrının `{ ns }` seçeneği ve `<Trans ns>` ad alanını belirler. Çeviri fonksiyonu bağıyla tanınır: `const { t: tr } = useTranslation()`, `const say = i18n.t`. Bir kolu izlenemeyen çağrı (`t(a ? 'x' : değer)`) izlenen anahtarları sayar; izlenemeyen kolu kırmızı değil, aşağıdaki gibi çağrının yerinde nottur.
  - **İzlenemeyen çağrı:** hiçbir anahtara ya da öneke ulaşılamayan `t()` çağrısı (ya da bir kolu) kırmızı değil, çağrının yerinde "çeviri anahtarı statik izlenemiyor; denetlenemedi" notudur (sessiz yeşil yok, R10.0). Böyle bir çağrı her anahtarı okuyabileceği için o uygulamada kullanılmayan anahtar da kırmızı olmaz; kaç anahtarın kullanılmadığının kanıtlanamadığı not olarak yazılır. Eksik anahtar ve dil eşliği yine kırmızıdır.
  - **Koddaki Türkçe:** locales dışındaki kaynakta Türkçeye özgü harf (`çğıöşü`) taşıyan, tek karakterden uzun string, şablon ya da JSX metni kırmızıdır: kullanıcıya görünüyorsa çeviri dosyasına, görünmüyorsa (log, geliştirici hatası) İngilizceye. Türkçe örnek/önizleme verisi (`'Ayşe'`) de kırmızıdır. JSX'teki karakter referansları (`&#350;ifre`) ve ayrışık yazılmış harfler gösterildiği gibi okunur. Yorumlar, testler, çeviri dosyaları, nesne anahtarı ve sabit anahtarla okuma (`labels['şehir']`), tip, import/`require` modül yolları ile dil seçicide dil koduyla eşleştirilmiş dilin kendi adı (`{ value: 'tr', label: 'Türkçe' }`, `{ tr: 'Türkçe' }`) muaftır; başka yerde `'Türkçe'` kırmızıdır. Sınır: Türkçeye özgü harf taşımayan Türkçe metin (`'Kapat'`, `'Pzt'`) yakalanmaz.
  - **Çoğul:** `count`'suz çağrı tam anahtarı arar (`items_one`/`items_other` varken `t('items')` eksiktir). Seçenekte yalnız kazanan son girdi sayılır (`{ count: undefined, ...{ count: 2 } }` sayılıdır); izlenemeyen ya da sonradan değiştirilen seçenek (parametre, `Object.assign`) iki yoldan birini kanıtlamaz: düz anahtar ya da çoğul biçimlerden biri yeter, hiçbiri yoksa eksiktir. `count` ile çağrılan anahtarın her dilde `Intl.PluralRules` kategorilerinin hepsi bulunmalı (`en`: `_one`, `_other`; `ru`: `_one`, `_few`, `_many`, `_other`); `ordinal: true` ile `_ordinal_*` biçimleri. Sayıdan sonra adın çekimlenmediği dillerde (`tr`, `az`, `hu`, `kk`, `ky`, `uz`, `tk`) düz anahtar yeter; düz anahtar yokken eksik bir biçim seti her dilde kırmızıdır. `<Trans count>` sayılı çağrıdır. Diller taban anahtarla karşılaştırılır. Dil etiketi dosya adından okunur (`en_US` → `en-US`); geçerli etiket olmayan ad bulgudur. Çoğul bulgusu çağrının, diller arası eksik bulgusu anahtarı yazan dosyanın satırındadır.
- `tests`: birim testleri, uygulamanın vitest ya da jest kurulumuyla; raporda kaç testin çalıştığı, geçtiği, kaldığı ve atlandığı not olarak görünür (koşucunun JSON raporundan). Test dosyası olmayan uygulama kırmızı değil, nedenli na. `ignore` ile dışlanan test dosyaları hiç çalışmaz: vitest'e `--exclude` ile verilir, jest'e kalan test dosyaları `--runTestsByPath` ile verilir (jest'in `testMatch` ayarı yine geçerlidir). `--exclude` bilmeyen eski vitest sürümünde dışlanan her test dosyası için bulgu çıkar. Uçtan uca testler pre-push kancasında çalışır.

Depo için:

- `discovery`: uygulamalar bulundu, `sheriff.json` geçerli.
- `setup`:
  - `core.hooksPath` `.githooks`'u gösterir. `pre-commit` ve `commit-msg` kancaları var ve çalıştırılabilir; `test:e2e` betiği olan bir uygulama varsa `pre-push` da.
  - Kanca kabuk betiği olarak ayrıştırılır (tırnak, `$(…)`, `&&`/`||`, boru, `if`/`case`/döngü/fonksiyon/grup). Komut koşulsuz yolda çalışır: `if`, `case`, döngü, fonksiyon içinde ya da `||` ardında çalışan komut kırmızı; komuttan önce herhangi bir yolda başarılı `exit` (`[ -n "$SKIP" ] && exit 0`) yok, `cd` yalnız depo köküne. Komutun hatası kancayı durdurur: komut son ifadedir, `exec` ile çalışır, `set -e` altındadır ya da `|| exit 1` (çıplak `exit`, `exit $?` de) ile biter; `cmd && …` son ifade olarak geçerli, `if ! cmd; then exit 1; fi` geçerli; `|| true`, `|| exit 0`, `pipefail`'siz boru, `if cmd; then …` ve ardında satır olan `a && cmd` (set -e altında `a` başarısız olursa komut atlanır) kırmızı. `set -n` / `set +e` yok, `exec` yalnız son ifadede. Bunların dışında başka komutlar (lint-staged, echo…) serbesttir; okunamayan betik kırmızı.
  - `pre-push`, `test:e2e` betiği olan her uygulamayı çalıştırır.
  - Kök `package.json`'da betik yalnız `check`, bağımlılık (dependencies, devDependencies, optional/peer dahil) yalnız `sheriff`; ad, sürüm, açıklama, lisans, `workspaces`, `packageManager`, `engines` gibi metaveri serbest. Kökün kendisi bir uygulamaysa bu şart aranmaz.
- `commits`: push edilmemiş commit başlıkları `[FEAT]:`, `[UPDATE]:` ya da `[FIX]:` ile başlar ve İngilizce cümle değildir; mesajda `Co-Authored-By:`, `Claude-Session:` ve "Generated with Claude" satırları yoktur.
- `privateNotes`: `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `roadmap.md` repoda değildir.

Testlerde dosya sınırı 600 satır ve sihirli sayı serbest. Fonksiyon 80 satır sınırı `describe` dahil geçerli.

Üretilmiş kod (`**/gql/**`, `**/*.gen.ts`, `**/*.d.ts`) ve git'in yok saydığı dosyalar denetlenmez; knip modül grafiğini kurmak için elle yazılmış `.d.ts` dosyalarını yine okur.

## sheriff.json (isteğe bağlı, kökte)

```json
{
  "apps": ["backend", "frontend"],
  "ignore": ["**/legacy/**"],
  "externalNames": ["fromMe"],
  "lintExceptions": [
    {
      "app": "frontend",
      "rule": "react/incompatible-library",
      "files": ["src/components/ui/data-table.tsx"],
      "reason": "React Compiler kullanılmıyor"
    }
  ]
}
```

- `apps`: uygulama listesi. Listede olup bulunamayan klasör kırmızıdır.
- `ignore`: ek dışlama desenleri; her uygulamanın klasörüne göre (`src/legacy/**`) ya da köke göre, uygulama klasörüyle başlayarak (`web/src/legacy/**`) yazılır. Hiçbir uygulamada hiçbir dosyaya uymayan desen kırmızı değil, `discovery` adımında not olarak görünür (büyük olasılıkla yazım hatası ya da yanlış taban). Çeviri dosyaları da bu listeden okunur.
- `externalNames`: dış bir protokolün alanını yerel tiple yansıtan evet/hayır adları (ör. WhatsApp'ın `fromMe`). Yalnız tip üyesi ve sınıf alanı olarak muaftır; aynı adlı yerel değişken ya da parametre muaf değildir (`isFromMe` gibi adlandırılır, alanı adıyla okuyan kısa yazımlı yapı bozma `{ fromMe }` serbest). Raporda istisna olarak görünür.
- `lintExceptions`: bir oxlint kuralının belirli dosyalarda kapatılması; uygulamanın kendi ayarına istisna yazılamaz (ayar profille aynı olmalı), istisna buradan profile `overrides` olarak girer. Her öğe `app`, `rule`, tek tek yazılmış `files` ve `reason` taşır. Tek doğrulayıcı profil, config ve sync için aynı kararı verir; geçersiz istisna kırmızıdır ve profile hiç girmez:
  - Kural oxlint'in kural listesindeki `eklenti/ad` yazımıyla birebir yazılır ve profilde açık olmalı (`no-debugger`, `@typescript-eslint/…`, büyük harf ya da bilinmeyen kural kırmızı). Çekirdek ya da sheriff'in kendi denetlediği kural hiçbir yazımla (son ad parçası da karşılaştırılır) istisna olamaz.
  - Her dosya uygulamanın denetlenen dosya listesinde birebir bulunmalı: desen, klasör, mutlak ya da uygulama dışı yol ve olmayan dosya kırmızı. `[id]` gibi desen karakterli gerçek dosya adı override'a kaçışlanarak yazılır.
  - `react/incompatible-library` istisnası React Compiler kuruluyken (`babel-plugin-react-compiler`, `react-compiler-runtime`) verilmez.
  - Hakem istisnasız profille lint eder, yalnız istisnanın kuralının istisnanın dosyalarındaki bulgularını düşer; kuralın çıkmadığı adlı dosya `gereksiz istisna` olarak kırmızıdır, böylece liste bütün dosyaları kapsayacak biçimde büyütülemez.
  - Geçerli istisna `config` adımında gerekçesiyle not olarak görünür. Sync kendi yazdığı istisna override'ını liste değiştikçe yeniden yazar. Genel kapatma (bütün dosyalar) yoktur.
- Her uygulamada en az bir denetlenen kaynak dosya kalmalı; `ignore` ile dışlanan dosya sayısı yapı adımının notlarında görünür.

## Kurulum

```sh
bun add -d github:mehmetcoskun/sheriff
```

## Projeye eklenecek dosyalar

1. Kök `package.json` içinde `check` betiği:

   ```sh
   bun pm pkg set scripts.check="sheriff"
   ```

2. `.githooks/` altında iki kanca, uçtan uca testi (`test:e2e` betiği) olan projede üçüncüsü olarak `pre-push` (hepsi çalıştırılabilir), ardından bir kez `git config core.hooksPath .githooks`:

   ```sh
   # .githooks/pre-commit
   #!/bin/sh
   exec bun run --silent check --quiet
   ```

   ```sh
   # .githooks/commit-msg
   #!/bin/sh
   exec bun run --silent check commit-msg "$1"
   ```

   ```sh
   # .githooks/pre-push (yalnız test:e2e betiği olan projede)
   #!/bin/sh
   set -e
   bun run --cwd backend test:e2e
   bun run --cwd frontend test:e2e
   ```

3. Her uygulamanın lint ve biçim ayarları `sheriff sync` ile üretilir (bkz. Kullanım): bağımsız ve tam `.oxlintrc.json` (`extends` yok), `.prettierrc.json`, `.prettierignore`; araçlar (`oxlint`, `oxlint-tsgolint`, `prettier` ve eklentiler) sheriff'in sabitlediği sürümle `bun add -d -E` ile, `lint` ve `format` betikleri `bun pm pkg set` ile. Uygulamaya özgü lint istisnası `sheriff.json#lintExceptions`'ta yazılır.

4. Her uygulamada `tsconfig.json` (`noImplicitAny` ve `strictNullChecks` açık; `strict: true` yeter); tip bilgili lint TypeScript 7 tabanlı olduğundan `baseUrl` yazılmaz, `paths` girdileri `./` ile başlar.

`typecheck` ve `test` betiği gerekmez: sheriff tsc, oxlint, Prettier ve vitest/jest'i kendisi çalıştırır; uygulamadaki betikler denetimde okunmaz. `lint` ve `format` betiklerini `sheriff sync` yazar, yerelde sheriff'le aynı sonucu versinler diye. knip ve jscpd uygulamalara kurulmaz; kurulursa kırmızıdır. Uygulamada `knip.json` gerekmez.

## Kullanım

```sh
bun run check            # tüm uygulamalar
bun run check frontend   # tek uygulama
bun run check --quiet    # yalnız kırmızı adımlar (pre-commit)
bun run check --json     # Karne için tek JSON rapor; ilerleme stderr'de KARNE_STEP satırları
bun run check --hook     # kanca kipi (git kancasında kendiliğinden açılır)
bunx sheriff sync            # her uygulamada üretilen ayarla farkı, kurulacak paketleri ve betikleri gösterir
bunx sheriff sync --write    # uygular; bunx sheriff sync frontend --write tek uygulama
```

**`sheriff sync`:** varsayılan kip yalnız gösterir (git farkı, `$ bun remove …`, `$ bun add -d -E …`, `$ bun pm pkg set 'scripts.…'`, değişen betiğin eski değeri) ve bekleyen değişiklik varsa çıkış kodu 1'dir. `--write` önce bun komutlarını çalıştırır (sheriff'i çalıştıran bun ile; PATH'te bun olmasa da): başka grupta duran aracı `bun remove` ile çıkarıp `bun add -d -E` ile `devDependencies`'e sabit sürümle kurar, eksik TypeScript'i sheriff'in denediği sürümle kurar, betikleri yazar. Bir bun komutu başarısızsa ayar dosyalarına dokunulmaz; hepsi geçince dosyalar Prettier'in JSON biçimiyle yazılır ve eski `.prettierrc.mjs` silinir. İki kez çalıştırmak aynı sonucu verir (ikinci çalıştırma "✓ güncel"). Sync bir ayarı sessizce silmez; aşağıdakilerden biri varsa o uygulamaya hiçbir şey yazılmaz (ayar, paket, kilit) ve neden söylenir:

- okunamayan ya da nesne olmayan `.oxlintrc.json` / `.prettierrc.json` (ör. başka dosyayı gösteren `"./shared.json"`),
- üreticinin bilmediği yerel ayar: eski `rules`, yabancı `extends`, eski Prettier ayarında fazladan anahtar,
- üretilmemiş `ignorePatterns` deseni ya da `.prettierignore` satırı (`sheriff.json#ignore`'a taşınır),
- config adımının saydığı ikinci ayar kaynağı (her derinlikte),
- sheriff'in yazmadığı `lint` / `format` betiği (eski ve yeni değer gösterilir, elle değiştirilir; sheriff'in önceki `oxlint --type-aware --deny-warnings src` biçimi değiştirilir).

Sync kendi yazdığı istisna override'ını (`sheriff.json#lintExceptions`) liste değiştikçe yeniden yazar.

Herhangi bir adım kırmızıysa çıkış kodu 1'dir. Kod içindeki bulgular `dosya:satır:sütun` biçimindedir; kopya bulguları yalnız satır taşır (kopya bütün satırlardan oluşur); dosyanın bütününe ait bulgular (dosya ve klasör adı, bileşen/hook dosyası, paket, ayar dosyası, commit) yalnız dosya yolu ya da commit kısa kimliği taşır.

**Kanca kipi:**

- Denetim çalışma ağacında değil, commit edilecek içeriğin (index) bir görüntüsünde yapılır. Sahnelenmemiş değişiklikler ve izlenmeyen dosyalar commit'i ne engeller ne de gizler.
- Yok sayılan klasörler (`node_modules`, üretilmiş tipler) görüntüye kopyalanmaz, bağlanır.
- Görüntü kurulamazsa tek kırmızı adım (`repo.snapshot`) raporlanır.

**Commit denetimi:**

- Yukarı akış dalı varsa yalnız orada olmayan commit'lere bakar.
- Yukarı akış yoksa hiçbir uzak dalda olmayan commit'lere bakar; hiç uzak yoksa hepsine. Uzak dallar fetch edilmemişse fazladan commit denetlenebilir.

## Sheriff'in bildiği istisnalar

Ayar yazmadan geçerli olan, kuralın amacından gelen muafiyetler:

- **Üretilmiş ve dışlanan kod:** git'in yok saydığı dosyalar, üretilmiş kod (`gql/` klasörleri, `*.gen.ts`, `.d.ts`), `sheriff.json#ignore` desenleri; uçtan uca testler (`*.e2e-spec.*`) birim test adımına girmez.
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

## Çalışma

Uygulamalar ve adımlar aynı anda çalışır; dış araçlar (tsc, oxlint, prettier, vitest/jest, git) makinenin çekirdek sayısı (`os.availableParallelism()`) kadar süreçle sınırlı bir kuyruktan, dosyalar en çok 64'ü aynı anda açık olacak biçimde okunur. Bir araç 10 dakikada bitmezse durdurulur ve o adımda tek bulgu olarak "araç hatası: … zaman aşımı" görünür; süre `SHERIFF_TOOL_TIMEOUT_MINUTES` ile değiştirilebilir. Bulgu sayısı gerçek tanı sayısıdır: yalnız aynı aracın iki çalıştırmasında (iki tsconfig projesi) tekrarlanan tanı bir kez sayılır; aynı ad ve iletiyle kalan iki test iki bulgudur (konumuyla ya da `(#2)` ile ayrılır). Araç hatası (aracın çökmesi, zaman aşımı, rapor üretmeyen test koşucusu, çalışamayan tip denetleyicisi, adımda beklenmeyen hata) bulgunun kendi alanıyla (`isToolError`) taşınır ve birkaç parçada çalışsa da adımda tek bulgudur ve aracın son 30 satırını taşır (uzun satırlar kısaltılır); günlükte stdout ve stderr geliş sırasıyla durur. Rapor (düz, `--quiet`, `--json`, Karne) aynı durumları gösterir: ✓ geçti, ✗ kural ihlali, ⚠ araç hatası (JSON'da `status: "fail"` ve `isToolError: true`; commit'i yine durdurur), · uygulanmıyor (her zaman nedeniyle). `--quiet` yalnız kırmızıyı (araç hatası dahil) basar.

## Sınırlar (statik çözümlemenin kanıtlayamadığı)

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
- **Astro:** `.astro` dosyalarında yalnız import, yorum ve biçim denetlenir; ad, bileşen, sayı, tek harf ve kopya kurallarına girmez. Lint `.astro` dosyasının frontmatter ve script bloklarını okur; tip bilgili kurallar (ör. `no-floating-promises`) `.astro` ve düz JS dosyalarında tam tip kapsamıyla çalışmaz, bu dosyalar için tam TypeScript denetimi vaat edilmez. Fresh bir klonda Astro'nun ürettiği tipler (`.astro/`, `astro sync`) yoksa içerik koleksiyonu tipleri `any` gibi okunur ve tip bilgili lint kırmızı verir; bu kodun değil üretim adımının eksiğidir.
- **Paket arayüzü imzası:** kanıt uygulamanın TypeScript'iyle aranır; TypeScript projesi ya da paketi olmayan uygulamada istisna uygulanmaz (bulgu kalır, notta yazar). Yalnız `implements` edilen arayüz okunur; aynı sözleşmeyi bir fonksiyon tipine ya da nesneye veren yazım istisna değildir.
- **Çeviri tipinin izlenmesi:** `t`'nin tipi yalnız yazılı tipten okunur; çıkarımla gelen tip (`const { t } = makeContext()`) ve tipi yazılmamış değer izlenmez, `t` kırmızı kalır.
- **İzlenemeyen çeviri seçeneği:** `t('items', opts)` gibi okunamayan seçenekle yapılan çağrıda düz anahtar ya da herhangi bir çoğul biçim yeter; çoğul biçimlerin tamlığı denetlenmez.
- **Tekrar eden yazının kapsamı:** `strings` yalnız TypeScript dosyalarını okur; `.js`/`.jsx` dosyaları hiç okunmaz (not da yazılmaz), hiçbir tsconfig projesinde olmayan TypeScript dosyası notta listelenir. Aynı anlamı kanıtlanamayan yazı sayılmaz: tek ad ya da noktalı ad yolu (`'POST'`, `'sale.lines'`), takma adla sütuna erişen SQL, boyut/renk, decorator argümanındaki boşluksuz ad; bunlar gerçekten tekrar etse de yeşil kalır. Tekrar eden uzun sınıf listesi (KK 44) bu sürümde denetlenmez: sınıf listesi her konumda `strings`'ten muaftır.

## Sürüm notu

`strict-checks` dalı (yayımlanmadı; `main` 6f37c94'ün üstünde):

- **Kesinlik ilkesi:** kanıtlanamayana kırmızı yok. Yeniden atanan, yerinde değiştirilen (başka ad, üye ya da yıkım üzerinden dahil), çağrıyla, `new` ile ya da çalışma anında kurulan değer "bilinmiyor" sayılır. Kalan yanlış yeşil sınıfları "Sınırlar"da.
- **Yeni denetimler:** tekrar eden yazı (`strings`, KK 45), sözdizimi hatası ve bozuk JSON/JSONC (2.18), tekrar eden sorgu ve GraphQL belgesi, tekrar eden sabit (asıl tanım `constants` dosyası ya da `export` edilen), migration (TypeORM, Prisma, Drizzle, Knex, Sequelize, MikroORM; betikler kabuk gibi ayrıştırılır), yerel derleme klasörü, i18n çoğul biçimleri.
- **Testler:** koşucunun JSON raporundan çalışan/geçen/kalan/atlanan sayısı not olarak görünür; test dosyası olmayan uygulama nedenli na.
- **Sağlamlık:** dış araçlar çekirdek sayısıyla sınırlı kuyrukta, okumalar sınırlı, araç başına 10 dakika zaman aşımı; araç hatası tek bulgu ve kısa günlük, raporun her biçiminde ⚠ ile ayrı durum.
- **Okuma:** JSONC jsonc-parser ile ve tek dosya listesinden; React, React Native ve Expo uygulamalarında `.js` dosyaları JSX ile okunur.
- **Tek profil ve `sheriff sync`:** uygulamanın lint ve biçim ayarı sheriff'in ürettiği bağımsız profil; config adımı içerik eşitliği, ikinci ayar kaynağı, yerel paket ve kilit sürümü arar; lint ve format profili açıkça kullanır. Eski `extends` ve `sheriff/prettier` paketi kalktı; istisna `sheriff.json#lintExceptions`'ta.
- **Astro, çeviri tipi, parametre istisnaları, yorum dili:** `.astro` biçimi ve yapı denetimi; çeviri tipi takma ad, yeniden dışa aktarım ve nesne üyesi üzerinden; paket arayüzü ve GraphQL `@Args` için dar istisnalar; kesme işaretli ek sözcüğüne katılır, yorumlar bütün JS/TS dosyalarında.
