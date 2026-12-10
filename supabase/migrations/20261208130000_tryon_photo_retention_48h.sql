/*
  Fotos de quem prova a roupa ficam 48 horas.

  - Apaga objetos em tryon-images/tryon-models e tryon-images/self-hosted-results
    com mais de 48 horas. tryon-garments guarda cópia da foto do produto, não da pessoa.
  - Limpa as URLs guardadas na sessão.
  - Tira a leitura anônima de tryon-models e tryon-garments e a leitura autenticada
    do bucket inteiro. Quem está logado na loja continua lendo as imagens das
    próprias sessões. O widget recebe URL assinada de 30 minutos pela função
    tryon-upload-url.

  Agendar, no SQL editor, se pg_cron estiver habilitado:

    select cron.schedule(
      'cleanup-tryon-photos',
      '15 * * * *',
      $$select public.cleanup_expired_tryon_photos();$$
    );

  Sem pg_cron, agendar a função cleanup-tryon-photos a cada hora no painel.
*/

CREATE OR REPLACE FUNCTION public.cleanup_expired_tryon_photos()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  removed integer := 0;
BEGIN
  DELETE FROM storage.objects
  WHERE bucket_id = 'tryon-images'
    AND split_part(name, '/', 1) IN ('tryon-models', 'self-hosted-results')
    AND created_at < now() - interval '48 hours';
  GET DIAGNOSTICS removed = ROW_COUNT;

  UPDATE public.tryon_sessions
  SET
    model_image = '',
    result_image = NULL
  WHERE created_at < now() - interval '48 hours'
    AND (
      coalesce(model_image, '') LIKE '%tryon-models/%'
      OR coalesce(result_image, '') LIKE '%self-hosted-results/%'
      OR coalesce(result_image, '') LIKE '%tryon-models/%'
    );

  RETURN removed;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_tryon_photos() FROM public;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_tryon_photos() TO service_role;

DROP POLICY IF EXISTS "Anon read tryon input folders only" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated read all tryon-images" ON storage.objects;
DROP POLICY IF EXISTS "Merchants read their try-on images" ON storage.objects;

CREATE POLICY "Merchants read their try-on images"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'tryon-images'
  AND EXISTS (
    SELECT 1
    FROM public.tryon_sessions AS session
    WHERE session.user_id = auth.uid()
      AND (
        coalesce(session.model_image, '') LIKE '%' || storage.objects.name || '%'
        OR coalesce(session.result_image, '') LIKE '%' || storage.objects.name || '%'
      )
  )
);
