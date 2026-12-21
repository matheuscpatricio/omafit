export const loader = async () => {
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>E-mail confirmado · Omafit</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f9fafb; color: #111827; padding: 16px; }
    .card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 28px 24px; max-width: 380px; text-align: center; box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
    .badge { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 9999px; background: #ecfdf5; color: #059669; font-size: 22px; margin-bottom: 12px; }
    h1 { font-size: 18px; margin: 0 0 8px; font-weight: 600; color: #111827; }
    p { font-size: 14px; line-height: 1.5; margin: 0; color: #4b5563; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">✓</div>
    <h1>E-mail confirmado!</h1>
    <p>Sua conta Omafit está ativa e suas medidas ficaram salvas. Você já pode fechar esta aba e voltar para a loja.</p>
  </div>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
    },
  });
};
