# sheriff

Bir projenin "temiz" tanımını tek komutta denetler. Proje kökünden çalışır. `package.json` taşıyan her alt klasör bir uygulamadır; kökün kendisi de `package.json` ve `src/` taşıyorsa uygulamadır. Kaynak klasörleri `src` ve varsa `test`; Expo Router uygulamasında ayrıca `app`.

Denetimlerin tamamı sheriff'in kendi bağımlılıklarıyla çalışır: oxlint ve tip bilgili motoru, Prettier ve eklentileri, knip, jscpd, oxc-parser. Uygulamanın kendi `lint` betiğine bakılmaz. Tip denetimi ve testler uygulamanın kendi `typescript`, `vitest` ya da `jest` kurulumuyla çalışır.

## Ne denetler

Her uygulama için:

- `packages`
  - `package.json` ile `bun.lock` uyumlu (paketler `bun add` / `bun remove` ile değişmiş) ve yalnız `bun.lock` var.
  - Bağımlılıklar kurulu değilse tek bulgu verir ("bağımlılıklar kurulu değil: bun install", eksik paketlerle). Kurulum gerektiren adımlar (`config`, `types`, `lint`, `format`, `booleans`, `unused`, `tests`) o zaman `na` olur.
  - Bun kayıt deposuna gitmek isterse sonuç "bun.lock doğrulanamadı" olur, uyuşmazlık sayılmaz.
- `config`: ayarlar sheriff profilinde.
  - `.oxlintrc.json` yalnız sheriff'in React ya da Node profilini genişletir.
  - Çekirdek kurallar (any, `!`, `as`, iç içe üçlü, dosya 300 / fonksiyon 80 satır, karmaşıklık 15, iç içe 3, döngüsel import, dosya adı, ts-ignore) hiçbir override ile gevşetilemez. Uygulamaya özgü öteki istisnalar raporda not olarak listelenir.
  - Sheriff'in kendi denetlediği kurallar (`max-params`, `id-length`, `no-magic-numbers`) oxlint ayarında olamaz.
  - Prettier ayarı yalnız `sheriff/prettier` ya da `sheriff/prettier-tailwind`.
  - tsconfig'te `noImplicitAny` ve `strictNullChecks` açık.
  - eslint ve `expo lint` yok. Expo uygulamasında test yalnız jest + `jest-expo` preset; Testing Library ve Maestro yok.
- `types`: tsconfig projelerinin her biri uygulamanın kendi `tsc`'siyle. Hiçbir projeye girmeyen kaynak dosya kırmızı.
- `lint`: oxlint, tip bilgili, `--deny-warnings`.
- `format`: Prettier `--check`, uygulamanın git'te izlenen bütün dosyaları.
- `structure`: oxc-parser AST'si üzerinden.
  - **Adlar:**
    - Dosya ve klasör adları kebab-case.
    - Router klasörlerinde router'ın kendi dilbilgisi geçerli. TanStack (`@tanstack/react-router`; `routes/` ya da `tsr.config.json`): `$param`, `$`, `__root`, `_layout`, `(grup)`, `-dışlanan`, `[.]`. Expo Router (`expo-router`; `src/app` ya da `app`): `(grup)`, `(a,b)`, `[param]`, `[...rest]`, `_layout`, `+not-found`, `+html`, `ad+api`.
  - **Bileşen:** Dosya başına tek dışa açık React bileşeni ve dosya adı bileşen adının kebab biçimi (`XMLPanel` → `xml-panel.tsx`). `memo`/`forwardRef` sarmalayıcıları, sınıf bileşenleri ve adsız default bileşen de sayılır.
  - **Hook:** Dosya başına tek dışa açık hook, dosya adı hook adının kebab biçimi. Bileşenle hook aynı dosyadan açılmaz.
  - **TanStack Query:** `useQuery` / `useMutation` ve kardeşleri yalnız `use-*.ts` hook dosyalarında.
  - **Import:**
    - `../` hiçbir yazımda yok: import, re-export, dinamik import, `require`, `vi.mock` / `jest.mock` ve benzerleri, `import.meta.glob`, tip importu. Önerilen yol, hedefin çözüldüğü kök takma adıyla verilir (`../api` → `@/api`).
    - Aynı klasör takma adla yazılmaz (`./` kullanılır).
  - **Yorum:**
    - Çok satırlı yorum yok; yorumlar İngilizce.
    - Bastırma yönergeleri (`eslint-disable`, `oxlint-disable`, `prettier-ignore`, `@ts-ignore`, `@ts-expect-error`, `jscpd:ignore`) yok.
  - **Parametre:** En çok 4. Nest'in kurduğu sınıfların kurucusu muaf.
  - **Sihirli sayı:** -1, 0, 1, 2 dışındaki her sayı adı olan bir sabitte durur. Modül düzeyi UPPER_SNAKE sabit, değişkenin doğrudan başlangıç değeri, `readonly` alan, enum, tip konumu ve `parseInt` tabanı muaf.
  - **Tek harfli ad:** yok. Çeviri fonksiyonu `t` (çeviri kaynağından ya da çeviri tipiyle) ve kullanılmayan `_` serbest.
- `booleans`: evet/hayır değeri taşıyan her ad `is`, `has` ya da `can` ile başlar. Tip, uygulamanın TypeScript denetleyicisiyle bulunur.
  - Muaf: kütüphane tipine aynı adla aktarılan değer, kütüphane tipini uygulayan üye, bileşen prop'unda HTML boolean nitelik adları ve `asChild`, `sheriff.json#externalNames`.
  - Hiçbir tsconfig projesinde olmayan dosyalar notlarda listelenir.
- `duplicates`: jscpd ile 6 satır ve üstü kopya kod. Yalnız import listesinden oluşan kopya sayılmaz.
- `unused`: knip ile kullanılmayan dosya, export ve paket.
- `i18n`: `locales` klasörü olan uygulamada; kodda olup çeviride olmayan, çeviride olup kullanılmayan anahtarlar ve diller arası eksikler. Çoğul ekleri (`_one`, `_other`) ve ``t(`durum.${x}`)`` önekleri tanınır.
- `tests`: birim testleri, uygulamanın vitest ya da jest kurulumuyla. Uçtan uca testler pre-push kancasında çalışır.

Depo için:

- `discovery`: uygulamalar bulundu, `sheriff.json` geçerli.
- `setup`:
  - `core.hooksPath` `.githooks`'u gösterir. `pre-commit`, `commit-msg` ve `pre-push` kancaları var ve çalıştırılabilir.
  - Kanca gövdesi çıkış kodunu yutmaz: tek komut son satırdır ya da ilk satır `set -e`'dir; `exec` yalnız son satırda; `cd` yalnız depo köküne.
  - `pre-push`, `test:e2e` betiği olan her uygulamayı çalıştırır.
  - Kök `package.json` yalnız `check` betiği ve `sheriff` devDependency'si taşır.
- `commits`: push edilmemiş commit başlıkları `[FEAT]:`, `[UPDATE]:` ya da `[FIX]:` ile başlar, co-author satırı yoktur.
- `privateNotes`: `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `roadmap.md` repoda değildir.

Testlerde dosya sınırı 600 satır ve sihirli sayı serbest. Fonksiyon 80 satır sınırı `describe` dahil geçerli.

Üretilmiş kod (`**/gql/**`, `**/*.gen.ts`, `**/*.d.ts`) ve git'in yok saydığı dosyalar denetlenmez.

## sheriff.json (isteğe bağlı, kökte)

```json
{ "apps": ["backend", "frontend"], "ignore": ["**/legacy/**"], "externalNames": ["fromMe"] }
```

- `apps`: uygulama listesi. Listede olup bulunamayan klasör kırmızıdır.
- `ignore`: ek dışlama desenleri.
- `externalNames`: dış bir protokolün alanını yerel tiple yansıtan evet/hayır adları (ör. WhatsApp'ın `fromMe`). Raporda istisna olarak görünür.

## Kurulum

```sh
bun add -d github:mehmetcoskun/sheriff
```

## Projeye eklenecek dosyalar

1. Kök `package.json` içinde `check` betiği:

   ```sh
   bun pm pkg set scripts.check="sheriff"
   ```

2. `.githooks/` altında üç kanca (çalıştırılabilir), ardından bir kez `git config core.hooksPath .githooks`:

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
   # .githooks/pre-push
   #!/bin/sh
   set -e
   bun run --cwd backend test:e2e
   bun run --cwd frontend test:e2e
   ```

3. Her uygulamada tek satırlık `.oxlintrc.json`. React uygulamasında `oxlint.react.json`, öteki uygulamalarda `oxlint.node.json` genişletilir; ortak `oxlint.base.json` ikisinin içindedir ve tek başına kabul edilmez:

   ```json
   { "extends": ["../node_modules/sheriff/oxlint.react.json"] }
   ```

   Uygulamaya özgü ayarlar (üretilmiş dosyalar için `ignorePatterns`, belirli dosyalara `overrides`) aynı dosyada `extends` yanına yazılır. Çekirdek kurallar gevşetilemez.

4. Her uygulamada `.prettierrc.mjs`:

   ```js
   export { default } from 'sheriff/prettier';
   ```

   Tailwind kullanan uygulamada:

   ```js
   import tailwind from 'sheriff/prettier-tailwind';

   export default { ...tailwind, tailwindStylesheet: './src/styles/theme.css' };
   ```

Prettier eklentileri, knip ve jscpd uygulamalara kurulmaz; kurulursa kırmızıdır. Uygulamada `knip.json` gerekmez.

## Kullanım

```sh
bun run check            # tüm uygulamalar
bun run check frontend   # tek uygulama
bun run check --quiet    # yalnız kırmızı adımlar (pre-commit)
bun run check --json     # Karne için tek JSON rapor; ilerleme stderr'de KARNE_STEP satırları
bun run check --hook     # kanca kipi (git kancasında kendiliğinden açılır)
```

Herhangi bir adım kırmızıysa çıkış kodu 1'dir. Bulgular `dosya:satır:sütun` biçimindedir.

**Kanca kipi:**

- Denetim çalışma ağacında değil, commit edilecek içeriğin (index) bir görüntüsünde yapılır. Sahnelenmemiş değişiklikler ve izlenmeyen dosyalar commit'i ne engeller ne de gizler.
- Yok sayılan klasörler (`node_modules`, üretilmiş tipler) görüntüye kopyalanmaz, bağlanır.
- Görüntü kurulamazsa tek kırmızı adım (`repo.snapshot`) raporlanır.

**Commit denetimi:**

- Yukarı akış dalı varsa yalnız orada olmayan commit'lere bakar.
- Yukarı akış yoksa hiçbir uzak dalda olmayan commit'lere bakar; hiç uzak yoksa hepsine. Uzak dallar fetch edilmemişse fazladan commit denetlenebilir.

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
