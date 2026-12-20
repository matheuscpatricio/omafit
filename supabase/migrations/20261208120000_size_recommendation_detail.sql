/*
  Medidas com método, incerteza e retorno de caimento.

  Não altera dados existentes. As colunas novas ficam vazias até o widget
  passar a enviá-las. A tabela fit_feedback guarda, depois da compra ou da
  prova, se o tamanho ficou apertado, bom ou folgado.

  Aplicar no SQL editor do Supabase (o projeto não foi migrado por este PR).
*/

ALTER TABLE user_measurements
  ADD COLUMN IF NOT EXISTS measurement_method text,
  ADD COLUMN IF NOT EXISTS photo_used boolean,
  ADD COLUMN IF NOT EXISTS recommendation_mode text,
  ADD COLUMN IF NOT EXISTS recommendation_probability numeric,
  ADD COLUMN IF NOT EXISTS uncertainty_cm jsonb,
  ADD COLUMN IF NOT EXISTS age_years integer,
  ADD COLUMN IF NOT EXISTS fit_breakdown text;

CREATE TABLE IF NOT EXISTS fit_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tryon_session_id uuid,
  shop_domain text,
  recommended_size text,
  alternate_size text,
  recommendation_mode text,
  fit_result text,
  created_at timestamptz DEFAULT now(),
  CONSTRAINT fit_feedback_result_check
    CHECK (fit_result IS NULL OR fit_result IN ('small', 'good', 'large'))
);

ALTER TABLE fit_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role manages fit feedback" ON fit_feedback;
CREATE POLICY "Service role manages fit feedback"
  ON fit_feedback
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
