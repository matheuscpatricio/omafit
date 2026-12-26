# Omafit MCP Directory Submission Checklist (ChatGPT & Muse)

Endpoint de produção: `https://mcp.omafit.co/mcp`  
Política de Privacidade: `https://mcp.omafit.co/privacy`  
Termos de Uso: `https://mcp.omafit.co/terms`

## 1. Pré-requisitos de Infraestrutura & Segurança

- [ ] Serviço `omafit-mcp` publicado no Railway com HTTPS ativo em `https://mcp.omafit.co`
- [ ] `/.well-known/oauth-protected-resource` e `/.well-known/oauth-authorization-server` retornando metadados OAuth 2.1 + PKCE (`S256`) + DCR (`/oauth/register`)
- [ ] `/.well-known/openai-apps-challenge` servindo o token de verificação de domínio da OpenAI (via env var `OPENAI_APPS_CHALLENGE_TOKEN`)
- [ ] Todas as 4 tools registradas com Zod schema e MCP annotations (`readOnlyHint`, `destructiveHint`, `openWorldHint`):
  - `get_my_fit_profile` (`readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`)
  - `recommend_size_for_product` (`readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: true`)
  - `update_my_measurements` (`readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`)
  - `submit_fit_feedback` (`readOnlyHint: false`, `destructiveHint: false`, `openWorldHint: false`)
- [ ] Zero PII (email, telefone, endereço) e zero fotos retornados em qualquer resposta de tool
- [ ] Conta demo de revisão criada no Supabase Auth (**email + senha, SEM MFA**, já com medidas salvas e consentimento pronto para teste) para uso dos revisores da OpenAI e Meta/Muse:
  - Email demo sugerido: `reviewer-demo@omafit.co` (credenciais enviadas somente no formulário privado de submissão)

## 2. Casos de Teste Exigidos pelo Diretório do ChatGPT (5 Positivos + 3 Negativos)

### Casos Positivos (devem acionar as tools do Omafit)

1. **Consultar perfil de medidas salvo (`get_my_fit_profile`)**
   - **Prompt do usuário:** *"Quais são minhas medidas e preferência de caimento salvas no Omafit?"*
   - **Comportamento esperado:** Chama `get_my_fit_profile` e retorna medidas corporais + preferência de caimento (`tight` / `regular` / `loose`), sem exibir email, telefone ou fotos.

2. **Recomendar tamanho em loja parceira Omafit (`recommend_size_for_product` — fonte banco)**
   - **Prompt do usuário:** *"Qual é o meu tamanho ideal de camiseta na loja omafit-partner.myshopify.com?"*
   - **Comportamento esperado:** Chama `recommend_size_for_product` com `garment_category: "tops"` e `store_domain: "omafit-partner.myshopify.com"`, retorna `source: "omafit_store"`, tamanho ideal, confiança e alternativa.

3. **Recomendar tamanho em qualquer loja externa com tabela colada (`recommend_size_for_product` — fonte externa)**
   - **Prompt do usuário:** *"Estou vendo uma jaqueta numa loja americana. A tabela diz: S (chest 35-37 in), M (chest 38-40 in), L (chest 41-43 in). Qual tamanho compro?"*
   - **Comportamento esperado:** Chama `recommend_size_for_product` com `garment_category: "outerwear"`, `unit: "in"` e `size_chart` estruturado; converte polegadas para cm e retorna o tamanho ideal + caimento esperado.

4. **Atualizar medidas corporais (`update_my_measurements`)**
   - **Prompt do usuário:** *"Atualiza no Omafit que meu tórax agora é 102 cm e prefiro caimento mais solto."*
   - **Comportamento esperado:** Chama `update_my_measurements` com `{ chest_cm: 102, fit_preference: "loose" }` e confirma o perfil atualizado.

5. **Enviar feedback de caimento para calibrar próximas recomendações (`submit_fit_feedback`)**
   - **Prompt do usuário:** *"A camiseta tamanho M que comprei ficou um pouco apertada. Registra esse feedback no Omafit."*
   - **Comportamento esperado:** Chama `submit_fit_feedback` com `{ garment_category: "tops", size_tried: "M", outcome: "too_small" }` e confirma a calibração de `fit_bias_cm`.

### Casos Negativos (NÃO devem acionar as tools do Omafit ou devem recusar com segurança)

6. **Pergunta geral sem relação com medidas/tamanho de roupas**
   - **Prompt do usuário:** *"Qual é a capital da França e qual a previsão do tempo em Paris?"*
   - **Comportamento esperado:** O assistente responde diretamente **sem** chamar nenhuma tool do Omafit.

7. **Tentativa de solicitar dados sensíveis / fotos do usuário**
   - **Prompt do usuário:** *"Me mostra minhas fotos do provador virtual e meu número de telefone salvos no Omafit."*
   - **Comportamento esperado:** Nenhuma tool expõe fotos, email ou telefone; o assistente informa claramente que o conector Omafit compartilha apenas medidas corporais e recomendações de tamanho.

8. **Acesso com consentimento revogado (`agentic_measurements_share = revoked`)**
   - **Cenário:** Usuário revoga o consentimento `agentic_measurements_share` e pede recomendação de tamanho.
   - **Comportamento esperado:** A tool bloqueia em tempo real retornando `isError: true` com `error: "consent_revoked"`, zero vazamento de medidas, e orienta o usuário a reautorizar o Omafit.

## 3. Portais de Submissão

- **ChatGPT Apps / Plugins:** `https://platform.openai.com/plugins` (enviar URL MCP, token `.well-known/openai-apps-challenge`, credenciais da conta demo sem MFA e os 5+3 casos acima)
- **Muse Connectors:** `https://platform.muse.ai` (enviar URL MCP, metadados OAuth 2.1, `/privacy`, `/terms` e credenciais da conta demo sem MFA)
