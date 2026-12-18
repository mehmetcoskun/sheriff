# sheriff

Bir projenin "temiz" tanımını tek komutta denetler: biçim, lint, tipler, yapı, adlar, kopya kod, kullanılmayan kod, çeviriler, testler ve commit'ler. Kanıtlayamadığına kırmızı demez.

```sh
bun run check
```

| Bölüm                               | İçerik                                            |
| ----------------------------------- | ------------------------------------------------- |
| [Nasıl çalışır](#nasıl-çalışır)     | Uygulamaları bulma, dosya listesi, adımlar, rapor |
| [Adımlar](#adımlar)                 | 16 adımın tek satırlık özeti                      |
| [Sınır değerleri](#sınır-değerleri) | Satır, parametre, karmaşıklık eşikleri            |
| [Kurulum](#kurulum)                 | Paket, betik, ayarlar, git kancaları              |
| [Kullanım](#kullanım)               | `check` ve `sync` komutları                       |
| [Ayrıntılar](#ayrıntılar)           | `docs/` altındaki tam tanımlar                    |

## Nasıl çalışır

```mermaid
flowchart TD
    run["bun run check"] --> discovery{"Uygulamaları bul"}
    discovery -->|"sheriff.json › apps"| apps["Uygulama listesi"]
    discovery -->|"kök package.json › workspaces"| apps
    discovery -->|"package.json taşıyan birinci düzey klasörler"| apps
    apps --> files["Uygulama başına ortak dosya listesi"]
    files --> appSteps[["12 uygulama adımı, paralel"]]
    run --> repoSteps[["Depo adımları: setup, commits, privateNotes"]]
    appSteps --> report["Rapor: düz, --quiet, --json"]
    repoSteps --> report
    report --> verdict{"Kırmızı var mı?"}
    verdict -->|"evet"| fail["çıkış kodu 1"]
    verdict -->|"hayır"| pass["çıkış kodu 0"]
```

**Uygulama nedir:** `sheriff.json#apps` varsa o liste; yoksa kök `workspaces` desenleri; o da yoksa `package.json` taşıyan birinci düzey klasörler. Kök `package.json` ve `src/` taşıyorsa kök de uygulamadır. Git'in yok saydığı klasörler sayılmaz.

**Ortak dosya listesi:** bütün adımlar aynı listeyi okur.

```mermaid
flowchart LR
    tracked["Git'in izlediği ya da yok saymadığı dosyalar"] --> minusGen["− üretilmiş kod: gql/, *.gen.ts, *.d.ts"]
    minusGen --> minusIgnore["− sheriff.json › ignore"]
    minusIgnore --> minusNested["− içteki başka uygulamalar"]
    minusNested --> list["Denetlenen dosyalar"]
```

**Kaynak klasörleri:** `src`, varsa `test` ve dışarıdaysa router klasörü (Expo `app/`, TanStack `routesDirectory`).

**Araçlar:** oxlint (tip bilgili), Prettier, knip, oxc-parser ve Astro derleyicisi sheriff'in kendi bağımlılıklarıdır. Tip denetimi ve testler ise uygulamanın kendi `typescript`, `vitest` ya da `jest` kurulumuyla çalışır.

**Tek profil:** sheriff lint ve biçim profilini her koşuda üretir ve araca açıkça verir. Uygulamanın kendi ayarı ya da ignore dosyası denetimi daraltamaz. Aynı profili `sheriff sync` uygulamaya yazar; böylece yereldeki `bun run lint` / `bun run format` sheriff'le aynı sonucu verir.

### Kurulum eksikse

`packages` adımı bağımlılıkları kurulu bulamazsa `bun install` ister; kurulum gerektiren adımlar `na` olur:

```mermaid
flowchart LR
    packages{"packages: bağımlılıklar kurulu mu?"} -->|"evet"| all["Bütün adımlar çalışır"]
    packages -->|"hayır"| skip["config, types, lint, format, booleans, unused, tests → na"]
```

### Rapor durumları

| İşaret | Anlamı                                                                  | Commit'i durdurur mu? |
| :----: | ----------------------------------------------------------------------- | :-------------------: |
|   ✓    | Geçti                                                                   |         Hayır         |
|   ✗    | Kural ihlali                                                            |         Evet          |
|   ⚠    | Araç hatası: çökme, zaman aşımı, rapor yok. JSON'da `isToolError: true` |         Evet          |
|   ·    | Uygulanmıyor, her zaman nedeniyle                                       |         Hayır         |
|   ℹ    | Not: geçerli istisna, test sayısı, okunamayan dosya                     |         Hayır         |

Bulgular `dosya:satır:sütun` biçimindedir. Kopya kod bulgusu yalnız satır taşır. Dosyanın bütününe ait bulgu (ad, paket, ayar, commit) yalnız yol ya da commit kimliği taşır.

## Adımlar

Uygulama başına:

| Adım         | Ne denetler                                                                                     | Araç                          |
| ------------ | ----------------------------------------------------------------------------------------------- | ----------------------------- |
| `packages`   | `package.json` ↔ `bun.lock` uyumu; paketler kurulu ve sürümleri uyuyor                          | bun                           |
| `config`     | Ayarlar profille aynı, ikinci ayar kaynağı yok, yerel araç sürümleri sabit, eslint yok          | sheriff                       |
| `types`      | Her tsconfig projesi temiz; hiçbir projeye girmeyen kaynak dosya yok                            | uygulamanın `tsc`'si          |
| `lint`       | Tip bilgili lint, 0 hata ve 0 uyarı                                                             | oxlint + tsgolint             |
| `format`     | Prettier biçimi, kod dışı dosyalar dahil                                                        | Prettier                      |
| `structure`  | Adlar, import yolları, yorumlar, parametre, sihirli sayı, migration, tekrar eden sorgu ve sabit | oxc-parser, Astro derleyicisi |
| `booleans`   | Evet/hayır adları `is` / `has` / `can` ile başlar                                               | TypeScript denetleyicisi      |
| `strings`    | Aynı anlamdaki yazı iki yerde geçiyorsa adlı sabite taşınır                                     | TypeScript denetleyicisi      |
| `duplicates` | En az 6 anlamlı satırlık kopya kod; tutarlı yeniden adlandırılmış kopya da                      | sheriff                       |
| `unused`     | Kullanılmayan dosya, export ve paket                                                            | knip                          |
| `i18n`       | Eksik ve kullanılmayan çeviriler, çoğul biçimler, koddaki Türkçe                                | sheriff                       |
| `tests`      | Birim testleri; çalışan, geçen, kalan sayısı notta                                              | vitest / jest                 |

Depo için:

| Adım           | Ne denetler                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------- |
| `discovery`    | Uygulamalar bulundu, `sheriff.json` geçerli                                                                          |
| `setup`        | Git kancaları kurulu ve hatada gerçekten durduruyor; kök `package.json` sade                                         |
| `commits`      | Push edilmemiş commit'ler `[FEAT]:` / `[UPDATE]:` / `[FIX]:` ile başlar, İngilizce cümle değil, co-author satırı yok |
| `privateNotes` | `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `roadmap.md` repoda değil                                               |

Her adımın tam tanımı: [docs/checks.md](docs/checks.md).

## Sınır değerleri

| Ölçü                                       | Sınır                                 | İstisna                                       |
| ------------------------------------------ | ------------------------------------- | --------------------------------------------- |
| Dosya uzunluğu                             | 300 satır (testte 600)                | Yok                                           |
| Fonksiyon uzunluğu                         | 80 satır (`describe` dahil)           | Yok                                           |
| Karmaşıklık                                | 15                                    | Yok                                           |
| İç içe derinlik                            | 3                                     | Yok                                           |
| Parametre                                  | 4                                     | Nest kurucusu, paket arayüzü, GraphQL `@Args` |
| Sihirli sayı                               | -1, 0, 1, 2 dışındakiler adlı sabitte | Testlerde serbest                             |
| Tek harfli ad                              | Yasak                                 | `for` sayacı, `i`/`j` sırası, çeviri `t`      |
| Kopya kod                                  | 6 anlamlı satır                       | Yok                                           |
| `any`, `!`, `as`, iç içe üçlü, `ts-ignore` | Yasak                                 | Yok                                           |
| Araç süresi                                | 10 dakika                             | `SHERIFF_TOOL_TIMEOUT_MINUTES`                |

Öteki oxlint kurallarına, tek tek yazılmış dosyalar için gerekçeli istisna `sheriff.json#lintExceptions`'ta verilir: [docs/sheriff-json.md](docs/sheriff-json.md).

## Kurulum

```sh
bun add -d github:mehmetcoskun/sheriff
bun pm pkg set scripts.check="sheriff"
bunx sheriff sync --write
git config core.hooksPath .githooks
```

1. **Kök `package.json`:** betik yalnız `check`, bağımlılık yalnız `sheriff`.
2. **Ayarlar:** `sheriff sync --write` her uygulamaya bağımsız `.oxlintrc.json`, `.prettierrc.json` ve `.prettierignore` yazar; araçları sabit sürümle kurar, `lint` ve `format` betiklerini yazar.
3. **tsconfig:** her uygulamada `noImplicitAny` ve `strictNullChecks` açık (`strict: true` yeter). `baseUrl` yazılmaz, `paths` girdileri `./` ile başlar.
4. **Git kancaları:** `.githooks/` altında, hepsi çalıştırılabilir.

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

`typecheck` ve `test` betikleri gerekmez; denetimde okunmazlar. knip ve jscpd uygulamaya kurulmaz, kurulursa kırmızıdır.

### Kancalar ne zaman çalışır

```mermaid
sequenceDiagram
    actor dev as Geliştirici
    participant git
    participant hooks as .githooks
    dev->>git: git commit
    git->>hooks: pre-commit → sheriff check --quiet
    Note over hooks: Çalışma ağacında değil, commit edilecek içeriğin görüntüsünde denetler
    hooks-->>git: kırmızı varsa commit durur
    git->>hooks: commit-msg → sheriff check commit-msg
    hooks-->>git: başlık biçimi yanlışsa commit durur
    dev->>git: git push
    git->>hooks: pre-push → her uygulamanın test:e2e'si
    hooks-->>git: test kalırsa push durur
```

## Kullanım

```sh
bun run check              # tüm uygulamalar
bun run check frontend     # tek uygulama
bun run check --quiet      # yalnız kırmızı adımlar
bun run check --json       # Karne için JSON rapor; ilerleme stderr'de KARNE_STEP satırları
bun run check --hook       # kanca kipi (git kancasında kendiliğinden açılır)
bunx sheriff sync          # üretilen ayarla farkı gösterir; bekleyen değişiklik varsa çıkış 1
bunx sheriff sync --write  # uygular; tek uygulama: bunx sheriff sync frontend --write
```

### `sheriff sync` akışı

```mermaid
flowchart TD
    start["sheriff sync"] --> blocked{"Sessizce silinecek bir ayar var mı?"}
    blocked -->|"evet"| stop["O uygulamaya hiçbir şey yazılmaz, nedeni söylenir"]
    blocked -->|"hayır"| write{"--write?"}
    write -->|"hayır"| show["Farkı ve bun komutlarını göster"]
    write -->|"evet"| backup["package.json ve bun.lock'u sakla"]
    backup --> bun["bun remove / bun add -d -E / bun pm pkg set"]
    bun --> ok{"Hepsi geçti mi?"}
    ok -->|"hayır"| restore["İki dosyayı bayt bayt geri yaz ve doğrula"]
    ok -->|"evet"| files["Ayar dosyalarını yanına yazıp üzerine taşı"]
    files --> idem["İkinci çalıştırma: ✓ güncel"]
```

Engel sayılan durumlar ve geri alma ayrıntısı: [docs/sync.md](docs/sync.md).

## Ayrıntılar

| Belge                                        | İçerik                                                            |
| -------------------------------------------- | ----------------------------------------------------------------- |
| [docs/checks.md](docs/checks.md)             | Kapsam ve her adımın tam tanımı                                   |
| [docs/sheriff-json.md](docs/sheriff-json.md) | `apps`, `ignore`, `externalNames`, `lintExceptions`               |
| [docs/sync.md](docs/sync.md)                 | `sheriff sync`'in yazdıkları, engelleri ve geri alma              |
| [docs/runtime.md](docs/runtime.md)           | Paralellik, zaman aşımı, bulgu sayımı, kanca kipi, commit aralığı |
| [docs/limits.md](docs/limits.md)             | Kendiliğinden istisnalar, elle bakılanlar, yakalanmayan yazımlar  |
| [docs/changelog.md](docs/changelog.md)       | Değişiklikler                                                     |
