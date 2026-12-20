# Schema que o app Shopify usa

O histórico que criou estas tabelas está nas migrations de `matheuscpatricio/omafit-widget` (98 arquivos). Este repositório não replica essa cadeia. `supabase/migrations/` continua reservado para SQL novo que alguém vai aplicar de propósito. O arquivo `supabase/schema/storefront-dependency-baseline.sql` fica fora dessa pasta de propósito: ele só avisa se um objeto falta e não deve ser promovido a migration.

Não rode as 98 migrations no projeto de produção. Não rode os patches duplicados de `supabase/patches/` em cima do que já existe sem saber qual script foi o último.

## Tabelas

O admin e as funções de try-on leem e gravam, com a service role:

| Tabela | Uso |
| --- | --- |
| `shopify_shops` | Plano, `billing_status`, contador do mês, `shop_domain` |
| `widget_keys` | `public_id`, loja, ativo |
| `widget_configurations` | Cor, texto, logo e layout do provador |
| `size_charts` | Tabela de medidas da loja |
| `tryon_sessions` | Sessão de geração |
| `session_analytics` | Analytics da sessão |
| `user_measurements` | Medidas do shopper |
| `subscriptions` | Contador legado quando a sessão não é de uma loja Shopify |

`tryon` também lê `api_config` (chave da FAL) e, no caminho que não é widget Shopify, `shopify_stores.store_url`.

Tabelas que já têm patch só neste repositório, e não fazem parte desse baseline: `shop_klaviyo_connections`, `widget_email_leads`, `order_analytics_omafit`, `partners_expenses`, `nuvemshop_stores`, `ar_eyewear_assets`, `whatsapp_message_billing_events`.

## RPCs

A vitrine e `app/storefront-config.server.js` chamam:

- `get_widget_public_id_by_shop(p_shop_domain)` — a resposta usada no app tem `public_id` e `status`
- `get_shop_widget_flags(p_shop_domain, p_public_id)` — a resposta usada no app tem `stylist_enabled`

O corpo dessas funções não está em nenhum dos dois repositórios. Não reescreva as funções a partir deste documento. O PR de RLS por loja parte do princípio de que elas já existem e só devolve `EXECUTE` para `anon` e `authenticated`.

## O que conferir

No SQL Editor do projeto apontado por `SUPABASE_URL` na Railway, o arquivo `supabase/schema/storefront-dependency-baseline.sql` imprime um aviso. Se tudo existe, a mensagem diz que nada foi alterado. Se algo falta, ele lista o nome e para por aí.
