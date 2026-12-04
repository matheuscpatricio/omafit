# Documentação Omafit (Shopify App)

Índice da documentação deste repositório. Código de produção: `app/`, `extensions/`, `prisma/`, `supabase/functions/`.

| Pasta | Conteúdo |
|-------|----------|
| [architecture/](architecture/) | Estado atual da arquitetura, planos de refactor (sem mudança funcional) |
| [setup/](setup/) | Deploy, URLs, public_id, logo upload |
| [shopify/](shopify/) | Instruções de loja, widget_keys, shop_domain; IP allowlist: [README → Security Notes](../README.md#security-notes) |
| [billing/](billing/) | Checklist, planos, usage charges |
| [widget/](widget/) | Embed, postMessage, ATC, Netlify |
| [stylist/](stylist/) | AI Stylist: auditoria de auth, sessões curtas, ferramentas comerciais |
| [supabase/](supabase/) | Storage, RLS storage, setup (SQL em `/supabase`) |
| [ar/](ar/) | Rollout AR eyewear + plano de modularização |
| [troubleshooting/](troubleshooting/) | FIX_*, DIAGNOSTICO_*, EDGE_FUNCTION_*, etc. |
| [historical/](historical/) | Prompts Bolt e soluções pontuais antigas |

SQL operacional: ver [`../supabase/README.md`](../supabase/README.md).

Theme extension: [`../extensions/omafit-theme/README.md`](../extensions/omafit-theme/README.md).
