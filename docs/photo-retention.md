# Retenção de fotos do provador (48 horas)

Fotos enviadas por quem prova a roupa ficam na pasta `tryon-models` do bucket `tryon-images`. O resultado gerado a partir dessa foto fica em `self-hosted-results`. Os dois são apagados depois de 48 horas. A pasta `tryon-garments` guarda uma cópia da imagem do produto para o trabalho de geração e não entra nessa limpeza.

Os arquivos saem pela Storage API, na função `cleanup-tryon-photos`. Ela apaga `tryon-images/tryon-models`, `tryon-images/self-hosted-results` e o bucket `self-hosted-results`. Apagar só a linha em `storage.objects` deixaria o arquivo no storage. A função SQL `public.cleanup_expired_tryon_photos()` só zera `model_image` e `result_image`. O SQL também deixa os buckets `tryon-images` e `self-hosted-results` privados: bucket público ignora a política de leitura. O arquivo está em `supabase/migrations/20261208130000_tryon_photo_retention_48h.sql`. O visitante recebe uma URL assinada de 30 minutos. Quem administra a loja lê as imagens das próprias sessões. `tryon-upload-url` assina a foto da pessoa só antes de ela ficar gravada numa sessão.

## O que aplicar no Supabase

1. Rodar o SQL dessa migration no editor SQL.
2. Publique a função `cleanup-tryon-photos` e agende-a a cada hora no painel. Ela apaga os arquivos e depois chama o SQL que limpa as URLs. Um cron só do SQL não apaga os arquivos.

As medidas (altura, peso, tamanho recomendado) podem continuar nas tabelas de estatística depois que a foto some. O perfil salvo pelo visitante, quando a função `shopper-profile` estiver no projeto, também guarda medidas sem precisar da foto. Essa função não está neste repositório.
