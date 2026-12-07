# `omafit.netlify.app` nas allowlists

O tema atual não abre o provador nesse host. Em `extensions/omafit-theme/assets/omafit-widget.js`, o modal usa `iframe.srcdoc` com os assets `omafit-storefront*` do próprio tema. `scheduleOmafitWidgetWarmup` retorna na hora e não monta o iframe de warmup.

As mensagens desse `srcdoc` saem com a origem da loja. `isOmafitFrameMessage` já aceita essa origem quando a janela é o iframe ativo.

`https://omafit.netlify.app` continua em dois lugares:

- `OMAFIT_CART_ALLOWED_ORIGINS` em `extensions/omafit-theme/assets/omafit-widget.js`
- `BUILTIN_WIDGET_CORS_ORIGINS` em `app/widget-catalog-auth.server.js`

Um tema já publicado numa loja pode ainda apontar o iframe para a Netlify. Este repositório não enxerga a versão instalada em cada loja. Tirar o host da allowlist quebraria o carrinho e o catálogo dessas lojas. Por isso as listas ficam como estão.

Os textos de pop-up em `omafit-ar-widget.js` só citam o host como exemplo. Não são allowlist.
