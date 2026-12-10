# Provador da vitrine

Fonte usada por `npm run sync:storefront-widget` para gerar `extensions/omafit-theme/assets/omafit-storefront*`.

O código partiu do commit `6b8f690a8af0eb7376560d97b8819e1b8693535c` de `matheuscpatricio/omafit-widget`, o snapshot do bundle que já está no tema. Em cima disso entram o motor de medidas, a recomendação com limiar, a escala de calçado e o texto de consentimento da foto.

O Pose Landmarker full (float16, revisão 1) não vai no git. O arquivo de origem tem 9 398 198 bytes e o mesmo md5 do objeto público `pose_landmarker_full/float16/1`. O build desta pasta não copia `public/` (`publicDir: false`), e o tema só publica os JS e o CSS. `poseLandmarkerModelUrl()` aponta para essa URL versionada. Não use a variante `latest`.

`npm test` nesta pasta roda os testes do motor, da recomendação, da idade e da escala do pé.

O sync instala as dependências desta pasta e compila `entry.tsx`. Não clona outro repositório.

Variáveis do build, sem gravar o valor no git:

- `VITE_OMAFIT_APP_URL`
- `VITE_OMAFIT_WIDGET_HMAC_SECRET` (ou `VITE_WIDGET_CATALOG_HMAC_SECRET`)

O segredo entra no JavaScript só se essa variável estiver definida na hora do sync. Não coloque o valor neste diretório.

`ShoeARWidget` usa o mesmo fallback de URL e chave anônima que `src/utils/supabaseFunctions.ts`. Sem isso, o Vite apagava as chamadas de calçado quando `VITE_SUPABASE_URL` não estava definida. Se a variável existir, ela continua valendo.

O CSS gerado fica menor que o bundle de novembro: o Tailwind antigo varria a landing inteira. Os seletores do build novo são um subconjunto desse CSS. Os chunks de MediaPipe e de visão saem iguais ao arquivo já commitado.

Os arquivos em `extensions/omafit-theme/assets/omafit-storefront*` continuam os do snapshot anterior até alguém rodar `npm run sync:storefront-widget` com `VITE_OMAFIT_APP_URL` e `VITE_OMAFIT_WIDGET_HMAC_SECRET`. Sem esse segredo, o sync compila, mas o JavaScript da loja deixa de assinar a busca do catálogo.
