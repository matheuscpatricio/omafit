/*
  Fotos de quem prova a roupa ficam 48 horas.

  Este SQL não apaga o arquivo. Apagar a linha em storage.objects deixa o
  arquivo no storage. A função cleanup-tryon-photos é que remove os arquivos
  pela Storage API e, em seguida, chama cleanup_expired_tryon_photos() para
  limpar as URLs da sessão. Agende essa função a cada hora. Não basta o cron
  só deste SQL.

  Pastas e buckets da pessoa: tryon-images/tryon-models,
  tryon-images/self-hosted-results e o bucket self-hosted-results.
  tryon-garments é cópia da foto do produto e não entra nessa limpeza.

  tryon-images e self-hosted-results ficam privados. Leitura pública ignora
  RLS. O widget recebe URL assinada de 30 minutos. Quem administra a loja lê
  as imagens das próprias sessões.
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
  GET DIAGNOSTICS removed = ROW_COUNT;

  RETURN removed;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_tryon_photos() FROM public;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_tryon_photos() TO service_role;

UPDATE storage.buckets
SET public = false
WHERE id IN ('tryon-images', 'self-hosted-results')
   OR name IN ('tryon-images', 'self-hosted-results');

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
