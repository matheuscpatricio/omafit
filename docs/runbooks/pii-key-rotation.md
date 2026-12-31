# Rotação da chave de criptografia de dados pessoais

Este procedimento troca a chave usada para criptografar dados pessoais no formato `enc:v1:<base64(iv + texto cifrado + tag)>` (AES-256-GCM), definido em `supabase/functions/_shared/pii-crypto.ts`.

Toda gravação nos dados de produção depende da aprovação explícita do responsável antes de ser executada.

## Onde a chave fica

A chave precisa ser **a mesma** em todos estes lugares:

- Supabase: secret `OMAFIT_PII_ENCRYPTION_KEY` das Edge Functions.
- Railway: variável `OMAFIT_PII_ENCRYPTION_KEY` nos serviços `omafit`, `omafit-nuvem` e `omafit-crm`.

Nunca coloque a chave no repositório, em logs, em tickets ou em mensagens. Guarde-a apenas nesses serviços e no gerenciador de senhas da equipe.

## Colunas criptografadas

| Tabela | Coluna | Observação |
|---|---|---|
| `shopper_shop_profiles` | `phone_e164` | Telefone do comprador por loja |
| `whatsapp_campaign_recipients` | `phone_e164` | Telefone do destinatário da campanha |
| `shoppers` | `phone_e164_encrypted` | Telefone da conta do comprador; alguns registros antigos podem estar sem criptografia |
| `shop_whatsapp_connections` | `access_token` | Token de acesso do WhatsApp da loja |

Outro formato que também pode depender desta chave: `crm_calendar_connections.encrypted_access_token` e `crm_calendar_connections.encrypted_refresh_token`. O CRM grava esses tokens como `v1.<iv>.<tag>.<texto cifrado>` e usa `CRM_TOKEN_ENCRYPTION_KEY`; se ela não estiver definida, usa `OMAFIT_PII_ENCRYPTION_KEY` (`crm/server/src/config.ts`). Nesse caso, inclua essas duas colunas na recriptografia, respeitando o formato próprio do CRM.

Antes de começar, confira se surgiram colunas novas, procurando por `encryptPii`, `encryptPhoneE164`, `encryptAccessToken` e `enc:v1` nos repositórios `omafit` e `omafit-nuvem`.

## Gerar e guardar as chaves

1. Guarde a chave atual no gerenciador de senhas da equipe, identificada como chave anterior, antes de alterar qualquer serviço. Mantenha-a até o fim da recriptografia e da verificação. Se ela se perder, os dados gravados com ela não poderão ser recuperados.
2. Gere a nova chave em uma sessão local e salve-a diretamente no gerenciador de senhas: são 32 bytes aleatórios em base64.

   ```sh
   openssl rand -base64 32
   ```

## Script de recriptografia

Use um script revisado que leia a chave anterior de uma variável temporária (por exemplo, `OMAFIT_PII_ENCRYPTION_KEY_OLD`) e a nova de `OMAFIT_PII_ENCRYPTION_KEY`, sem receber chaves pela linha de comando. Em 31/12/2026 ainda não havia um script desse tipo nos repositórios; é preciso prepará-lo e revisá-lo antes de iniciar a rotação.

O script deve:

- começar sempre em **dry-run**, que é o padrão, e somente gravar com uma opção explícita de escrita;
- descriptografar com a chave anterior e gravar com a nova, no mesmo formato `enc:v1` e com um IV novo;
- ser **idempotente**: tentar primeiro a chave nova e pular as linhas que já abrem com ela, para que possa ser executado de novo com segurança;
- não alterar valores em texto puro nem linhas que não abrem com nenhuma das chaves;
- atualizar cada linha somente se o valor não tiver mudado desde a leitura, para não sobrescrever uma gravação concorrente;
- mostrar apenas contagens por tabela (total criptografado, já na chave nova, recuperáveis com a chave anterior, irrecuperáveis) e, em caso de erro, somente a tabela e o id da linha.

Rode primeiro o **dry-run**. Se o resultado esperado estiver correto e a gravação tiver sido aprovada, rode a **escrita** e, em seguida, rode o dry-run de novo.

## Ordem da rotação

1. **Preparar a transição.** Publique uma versão que leia com as duas chaves (a atual e a anterior), nas Edge Functions e nos serviços do Railway. Se isso não for possível, abra uma janela de manutenção e pause as gravações e os envios que usam esses dados. Hoje o código lê apenas uma chave, então, sem esse preparo, use a janela de manutenção.
2. **Atualizar todos os lugares ao mesmo tempo.** Troque `OMAFIT_PII_ENCRYPTION_KEY` no Supabase e nos serviços `omafit`, `omafit-nuvem` e `omafit-crm` do Railway. Reinicie ou publique de novo o que for necessário, porque a Edge Function mantém a chave em cache, e confira que todos estão usando a nova chave.
3. **Recriptografar** todas as colunas listadas: dry-run primeiro, depois a escrita.
4. **Verificar as contagens.** Rode o dry-run de novo e confirme que cada tabela tem todas as linhas criptografadas na chave nova e nenhuma pendente. Um segundo dry-run deve pular as linhas já convertidas.
5. **Somente então apagar a chave anterior**: remova o suporte de leitura dupla, publique essa mudança e exclua a chave anterior do gerenciador de senhas e de qualquer variável temporária. Encerre a janela de manutenção, se houver.

Se algo falhar antes da exclusão da chave anterior, mantenha as duas chaves e investigue; não apague a chave anterior enquanto existirem linhas que só abrem com ela.
