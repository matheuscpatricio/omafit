# Retenção de fotos do provador (48 horas)

Fotos enviadas por quem prova a roupa ficam na pasta `tryon-models` do bucket `tryon-images`. O resultado gerado a partir dessa foto fica em `self-hosted-results`. Os dois são apagados depois de 48 horas. A pasta `tryon-garments` guarda uma cópia da imagem do produto para o trabalho de geração e não entra nessa limpeza.

A função SQL `public.cleanup_expired_tryon_photos()` apaga esses objetos e zera `model_image` e `result_image` nas sessões mais antigas que 48 horas. O arquivo está em `supabase/migrations/20261208130000_tryon_photo_retention_48h.sql`. Ele também restringe a leitura do bucket: o visitante da loja não lê o bucket direto; recebe uma URL assinada de 30 minutos. Quem administra a loja lê as imagens das próprias sessões.

## O que aplicar no Supabase

1. Rodar o SQL dessa migration no editor SQL.
2. Agendar a limpeza de uma destas formas:

Com `pg_cron` habilitado:

```sql
select cron.schedule(
  'cleanup-tryon-photos',
  '15 * * * *',
  $$select public.cleanup_expired_tryon_photos();$$
);
```

Sem `pg_cron`, publicar a função `cleanup-tryon-photos` e agendá-la a cada hora no painel. Ela só chama a função SQL acima.

As medidas (altura, peso, tamanho recomendado) podem continuar nas tabelas de estatística depois que a foto some. O perfil salvo pelo visitante, quando a função `shopper-profile` estiver no projeto, também guarda medidas sem precisar da foto. Essa função não está neste repositório.
