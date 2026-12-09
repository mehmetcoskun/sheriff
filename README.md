# sheriff

Bir projenin "temiz" tanımını tek komutta denetler. Proje kökünden çalışır; `package.json` taşıyan her alt klasör bir uygulamadır (kökün kendisi de `package.json` ve `src/` varsa). Kaynak klasörleri `src` ve varsa `test`tir.

## Ne denetler

Her uygulama için:

- `packages`: `package.json` ile `bun.lock` uyumlu mu (paketler `bun add` ile kurulmuş mu).
- `types`: uygulamanın `typecheck` betiği.
- `lint`: uygulamanın `lint` betiği, `--format unix --deny-warnings` ile.
- `format`: Prettier `--check`.
- `structure`: oxc-parser ile AST üzerinden; kebab-case dosya ve klasör adları (`routes/` altında TanStack adları serbest), dosya başına tek dışa açık React bileşeni ve dosya adının bileşen adına uyması, `useQuery` / `useMutation` yalnız `use-*.ts` hook dosyalarında, `../` ile üst klasöre çıkan import yok (yerine tsconfig `paths` ya da package.json `imports` ile tanımlı kök takma adı, ör. `@/`, `#/`), çok satırlı yorum yok, yorumlar İngilizce.
- `duplicates`: jscpd ile 6 satır / 50 token ve üstü kopya kod; yalnız import listesinden oluşan kopyalar sayılmaz.
- `unused`: knip ile kullanılmayan dosya, export ve paket.
- `i18n`: kaynakta bir `locales` klasörü varsa; kodda olup çeviride olmayan, çeviride olup kullanılmayan anahtarlar ve diller arası eksikler. Çoğul ekleri (`_one`, `_other`) ve `` t(`durum.${x}`) `` önekleri tanınır.
- `tests`: uygulamanın `test` betiği.

Depo için:

- `commits`: push edilmemiş commit başlıkları `[FEAT]:`, `[UPDATE]:` ya da `[FIX]:` ile başlar, co-author satırı yoktur.
- `privateNotes`: `CLAUDE.md`, `AGENTS.md`, `roadmap.md` repoda değildir.

Üretilmiş kod (`**/gql/**`, `**/*.gen.ts`, `**/*.d.ts`) denetlenmez. Kökte isteğe bağlı `sheriff.json` uygulama listesini ve ek dışlamaları belirler:

```json
{ "apps": ["backend", "frontend"], "ignore": ["**/legacy/**"] }
```

## Kurulum

```sh
bun add -d github:mehmetcoskun/sheriff
```

## Projeye eklenecek dosyalar

1. Kök `package.json` içinde `check` betiği:

   ```sh
   bun pm pkg set scripts.check="sheriff"
   ```

2. `.githooks/pre-commit` (çalıştırılabilir; bir kez `git config core.hooksPath .githooks`):

   ```sh
   #!/bin/sh
   # A red check means the commit would break the project's definition of clean.
   exec bun run --silent check --quiet
   ```

3. Her uygulamada tek satırlık `.oxlintrc.json`. React uygulaması, Node uygulaması ya da yalnız ortak kurallar için sırasıyla:

   ```json
   { "extends": ["../node_modules/sheriff/oxlint.react.json"] }
   ```

   ```json
   { "extends": ["../node_modules/sheriff/oxlint.node.json"] }
   ```

   ```json
   { "extends": ["../node_modules/sheriff/oxlint.base.json"] }
   ```

   `oxlint.react.json` ve `oxlint.node.json` ortak `oxlint.base.json` dosyasını zaten içerir. Uygulamaya özgü ayarlar (üretilmiş dosyalar için `ignorePatterns`, belirli dosyalara `overrides`) aynı dosyada `extends` yanına yazılır.

4. Her uygulamada `.prettierrc.mjs`:

   ```js
   export { default } from 'sheriff/prettier';
   ```

   Tailwind kullanan uygulamada:

   ```js
   import tailwind from 'sheriff/prettier-tailwind';

   export default { ...tailwind, tailwindStylesheet: './src/styles/theme.css' };
   ```

Prettier eklentileri, knip, jscpd ve oxc-parser sheriff ile gelir; uygulamalara ayrıca kurulmaz. Uygulamada `knip.json` gerekmez; yoksa sheriff üretilmiş kodu dışlayan kendi varsayılanını kullanır.

## Kullanım

```sh
bun run check            # tüm uygulamalar
bun run check frontend   # tek uygulama
bun run check --quiet    # yalnız kırmızı adımlar (pre-commit)
bun run check --json     # Karne için tek JSON rapor; ilerleme stderr'de KARNE_STEP satırları
```

Herhangi bir adım kırmızıysa çıkış kodu 1'dir.
