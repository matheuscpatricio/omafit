# Provador da vitrine

Fonte usada por `npm run sync:storefront-widget` para gerar `extensions/omafit-theme/assets/omafit-storefront*`.

O código veio do commit `6b8f690a8af0eb7376560d97b8819e1b8693535c` de `matheuscpatricio/omafit-widget`, o mesmo snapshot do bundle que já está no tema. No `main` desse repositório (`0ae9bd5`), o único arquivo em `src/` que mudou desde então é `LandingPage.tsx`, que este bundle não importa. As Edge Functions de try-on nesse intervalo também não mudaram.

O sync instala as dependências desta pasta e compila `entry.tsx`. Não clona outro repositório.

Variáveis do build, sem gravar o valor no git:

- `VITE_OMAFIT_APP_URL`
- `VITE_OMAFIT_WIDGET_HMAC_SECRET` (ou `VITE_WIDGET_CATALOG_HMAC_SECRET`)

O segredo entra no JavaScript só se essa variável estiver definida na hora do sync. Não coloque o valor neste diretório.

`ShoeARWidget` usa o mesmo fallback de URL e chave anônima que `src/utils/supabaseFunctions.ts`. Sem isso, o Vite apagava as chamadas de calçado quando `VITE_SUPABASE_URL` não estava definida. Se a variável existir, ela continua valendo.

O CSS gerado fica menor que o bundle de novembro: o Tailwind antigo varria a landing inteira. Os seletores do build novo são um subconjunto desse CSS. Os chunks de MediaPipe e de visão saem iguais ao arquivo já commitado.
