# Edge Functions da vitrine

A base veio de `matheuscpatricio/omafit-widget` no commit `6b8f690`. Em cima dela ficam o header de cobrança, a recomendação com limiar, o texto do calçado e a retenção de 48 horas. Os nomes publicados não mudam.

| Função | Quem chama |
| --- | --- |
| `tryon` | Provador de roupa |
| `tryon-status` | Provador de roupa |
| `tryon-upload-url` | Provador de roupa |
| `validate-size` | Provador de roupa |
| `track-footwear-tryon` | Calçado |
| `validate-footwear-chat` | Calçado |
| `fit-feedback` | Provador de roupa, depois do resultado |
| `cleanup-tryon-photos` | Agendamento. O navegador da loja não chama esta função |

`tryon` e `track-footwear-tryon` avisam `POST /api/billing/usage` com o header `x-omafit-billing-secret` quando `BILLING_INTERNAL_SECRET` existe. Sem `SHOPIFY_APP_URL`, a URL é `https://omafit-production.up.railway.app`. Se a cobrança falha, o erro fica no log e a imagem ou o cálculo seguem.

Fotos de quem prova e o resultado gerado a partir delas ficam 48 horas. URLs assinadas duram 30 minutos. A sessão não grava endereço de rede em `customer_email`. O SQL está em `supabase/migrations/20261208130000_tryon_photo_retention_48h.sql` e o protocolo em `docs/photo-retention.md`. A recomendação grava método, incerteza e retorno de caimento; o SQL está em `supabase/migrations/20261208120000_size_recommendation_detail.sql` e o protocolo de fita em `docs/size-recommendation-study.md`. Nenhum dos dois SQL foi aplicado.

## Segredos no Supabase (só os nomes)

Já injetados pelo projeto, confirme que continuam:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

Definir com o mesmo valor da Railway antes do deploy destas funções:

- `BILLING_INTERNAL_SECRET`

Opcionais, conforme o provedor que já está em produção:

- `SHOPIFY_APP_URL`
- `TRYON_PROVIDER`
- `SELF_HOSTED_TRYON_URL`
- `SELF_HOSTED_TRYON_TOKEN`
- `OPENAI_API_KEY` (`validate-size` e `validate-footwear-chat`)

A chave da FAL não é variável de ambiente. `tryon` lê `api_config.key_value` (`global_fal_api_key`, ou `fal_api_key` / `fashn_api_key` da loja).

Não crie `OMAFIT_EDGE_SECRET` como exigência destas funções. O bundle da loja chama elas no navegador, com a chave anônima. O PR que autentica `upload-widget-logo` e `ar-eyewear-generate` com `OMAFIT_EDGE_SECRET` não se aplica aqui: esse segredo teria de ir para o JavaScript da loja.

## Deploy

Não rode isto daqui. Na máquina do dono, no projeto Supabase de produção:

```bash
supabase functions deploy tryon
supabase functions deploy tryon-status
supabase functions deploy tryon-upload-url
supabase functions deploy validate-size
supabase functions deploy track-footwear-tryon
supabase functions deploy validate-footwear-chat
supabase functions deploy fit-feedback
supabase functions deploy cleanup-tryon-photos
```

`cleanup-tryon-photos` apaga os arquivos pela Storage API e depois chama `public.cleanup_expired_tryon_photos()` para limpar as URLs. Agende a função, como em `docs/photo-retention.md`, depois do SQL. Não publique isso como rota aberta do provador. O SQL deixa `tryon-images` e `self-hosted-results` privados.

Faça isso antes do próximo deploy da Railway que passa a recusar `/api/billing/usage` sem o segredo. A imagem continua a ser gerada se a cobrança falhar; o que para é o registro do uso.

## `shopper-profile`

O bundle chama `/functions/v1/shopper-profile`. Esse código não está neste repositório nem em `omafit-widget`. Antes de deixar de publicar funções a partir do outro repositório, baixe a função que está no ar e grave em `supabase/functions/shopper-profile/`. Este ambiente não alcançou o projeto, então o arquivo não entrou neste PR.
