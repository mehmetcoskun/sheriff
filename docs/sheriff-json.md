# sheriff.json

İsteğe bağlı, proje kökünde durur.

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
- `ignore`: ek dışlama desenleri; her uygulamanın klasörüne göre (`src/legacy/**`) ya da köke göre, uygulama klasörüyle başlayarak (`web/src/legacy/**`) yazılır. Desenler her adımda `.gitignore` ve `.prettierignore` gibi okunur, aynı desen yerel `ignorePatterns`'a ve `.prettierignore`'a da yazılır: sonda `/` yalnız klasör demektir; başta ya da içte `/` olan desen uygulama klasörüne bağlıdır (`/scripts`, `src/legacy`); `/` içermeyen desen her derinlikteki adla eşleşir (`*.local.ts`, `tmp`); dışlanan klasörün içindeki her şey dışlanır. Köke göre yazılan desen uygulama klasörüne bağlı kalır (`web/gen` o uygulamanın `/gen`'idir). Üç aracın aynı okumadığı desen kırmızıdır ve kullanılmaz: olumsuzlama (`!`), süslü parantez, başta `#`, `\` kaçışı, sonda boşluk. Dosyaya yalnız büyük-küçük harf farkıyla uyan desen de kırmızıdır, çünkü Prettier harfe bakmaz, oxlint ve sheriff bakar. Hiçbir uygulamada hiçbir dosyaya uymayan desen kırmızı değil, `discovery` adımında not olarak görünür (büyük olasılıkla yazım hatası ya da yanlış taban). Çeviri dosyaları da bu listeden okunur.
- `externalNames`: dış bir protokolün alanını yerel tiple yansıtan evet/hayır adları (ör. WhatsApp'ın `fromMe`). Yalnız tip üyesi ve sınıf alanı olarak muaftır; aynı adlı yerel değişken ya da parametre muaf değildir (`isFromMe` gibi adlandırılır, alanı adıyla okuyan kısa yazımlı yapı bozma `{ fromMe }` serbest). Raporda istisna olarak görünür.
- `lintExceptions`: bir oxlint kuralının belirli dosyalarda kapatılması; uygulamanın kendi ayarına istisna yazılamaz (ayar profille aynı olmalı), istisna buradan profile `overrides` olarak girer. Her öğe `app`, `rule`, tek tek yazılmış `files` ve `reason` taşır. Tek doğrulayıcı profil, config ve sync için aynı kararı verir; geçersiz istisna kırmızıdır, profile hiç girmez ve not olarak listelenmez (not yalnız geçerli istisnalar içindir); lint'in okumadığı dosyaya (JS/TS/Astro dışı) istisna yazılamaz:
  - Kural oxlint'in kural listesindeki `eklenti/ad` yazımıyla birebir yazılır ve profilde açık olmalı (`no-debugger`, `@typescript-eslint/…`, büyük harf ya da bilinmeyen kural kırmızı). Çekirdek ya da sheriff'in kendi denetlediği kural hiçbir yazımla (son ad parçası da karşılaştırılır) istisna olamaz.
  - Her dosya uygulamanın denetlenen dosya listesinde birebir bulunmalı: desen, klasör, mutlak ya da uygulama dışı yol ve olmayan dosya kırmızı. `[id]` gibi desen karakterli gerçek dosya adı override'a kaçışlanarak yazılır.
  - `react/incompatible-library` istisnası React Compiler kuruluyken (`babel-plugin-react-compiler`, `react-compiler-runtime`) verilmez.
  - Hakem istisnasız profille lint eder, yalnız istisnanın kuralının istisnanın dosyalarındaki bulgularını düşer; kuralın çıkmadığı adlı dosya `gereksiz istisna` olarak kırmızıdır, böylece liste bütün dosyaları kapsayacak biçimde büyütülemez.
  - Geçerli istisna `config` adımında gerekçesiyle not olarak görünür. Sync kendi yazdığı istisna override'ını liste değiştikçe yeniden yazar. Genel kapatma (bütün dosyalar) yoktur.
- Her uygulamada en az bir denetlenen kaynak dosya kalmalı; `ignore` ile dışlanan dosya sayısı yapı adımının notlarında görünür.
