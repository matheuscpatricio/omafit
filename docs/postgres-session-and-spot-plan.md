# Plano técnico: Migração da tabela `Session` para Postgres + AWS `g5.xlarge` Spot

## 1. Migração da tabela `Session` (SQLite → Supabase Postgres via Transaction Pooler)

Hoje o app Shopify (`omafit`) armazena `Session`, `WidgetSuggestionPairStat` e `WidgetStoreProfile` em SQLite local (`file:dev.sqlite`), o que impede escalar o serviço no Railway para mais de 1 réplica.

### Passos de virada sem downtime de lojas ativas
1. **Variáveis no Railway (`omafit`):**
   - `DATABASE_URL`: string do **Transaction Pooler** do Supabase (porta `6543`, com `?pgbouncer=true&connection_limit=10`).
   - `DIRECT_URL`: string de conexão direta do Supabase (porta `5432`) usada apenas pelo `prisma migrate deploy`.
2. **Schema Prisma (`prisma/schema.prisma`):**
   - Trocar `provider = "sqlite"` para `provider = "postgresql"`, `url = env("DATABASE_URL")`, `directUrl = env("DIRECT_URL")`.
   - Criar migration Postgres inicial com as 3 tabelas (`Session`, `WidgetSuggestionPairStat`, `WidgetStoreProfile`) em schema dedicado (ex.: `shopify_app`) ou `public` sem conflito com tabelas existentes.
3. **Backup + carga inicial:**
   - Exportar as linhas atuais de `Session` do volume/container ativo antes do deploy e importar no Postgres (lojas com offline token já válido não precisam reautenticar).
4. **Validação:**
   - Confirmar `prisma migrate deploy` limpo no `docker-start`, testar login OAuth e App Proxy em loja de teste, e confirmar no Supabase que as conexões entram pelo pooler (não esgotando `max_connections = 60`).

## 2. Virada da GPU self-hosted (`g5.xlarge`) de On-Demand para AWS Spot

Pré-requisitos já prontos na AWS (`us-east-1`):
- Cota Spot `L-3819A6DF` aprovada em **8 vCPUs** (comporta até 2× `g5.xlarge`).
- AMI base (`ami-0ffeb5474862d88de`) e Launch Template (`lt-007a4c16d44be17fc`, v2) prontos.

### Passos recomendados de cutover
1. **Manter Redis/RQ fora da instância Spot** (ou em nó On-Demand/managed) para que uma interrupção Spot não perca a fila.
2. **Subir Auto Scaling Group (ASG) com 100% Spot** usando `lt-007a4c16d44be17fc` (Min=1, Desired=1 ou 2, Max=2, `capacity-optimized`).
3. **Fallback automático preservado:** durante os ~2 minutos de aviso de interrupção Spot (`instance-action` no IMDSv2) ou cold-start da nova instância, a Edge Function de try-on continua caindo automaticamente no `fal.ai` sem erro para o cliente.
4. **Validar 48h em paralelo** antes de desligar a instância On-Demand `i-05705a294d8f67c81` e reassociar o Elastic IP / endpoint.
