import type { ShopperMeasurements } from "../tools/types.js";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const PAGE_STYLES = `
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    background: #16100a;
    color: #f6f0e2;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 20px;
  }
  main {
    width: 100%;
    max-width: 460px;
    background: #241a10;
    border: 1px solid #3f2f1f;
    border-radius: 18px;
    padding: 28px;
    box-sizing: border-box;
  }
  h1 { margin: 0 0 8px; font-size: 22px; }
  p { color: #e2d8c3; font-size: 14px; line-height: 1.55; }
  .pill {
    background: #1f3326;
    color: #b7f0c8;
    border: 1px solid #2e523a;
    border-radius: 12px;
    padding: 12px 14px;
    font-size: 13px;
    line-height: 1.5;
    margin: 14px 0 18px;
  }
  .error {
    background: #461c1a;
    color: #ffd0cc;
    border: 1px solid #7f2f2b;
    border-radius: 10px;
    padding: 12px;
    font-size: 13px;
    margin-bottom: 14px;
  }
  label { display: block; margin-top: 12px; font-size: 13px; color: #f6f0e2; }
  input, select {
    width: 100%;
    box-sizing: border-box;
    margin-top: 6px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid #4c3926;
    background: #16100a;
    color: #f6f0e2;
    font-size: 14px;
  }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  button {
    width: 100%;
    margin-top: 20px;
    padding: 12px 16px;
    border: none;
    border-radius: 12px;
    background: #d96845;
    color: #fff;
    font-size: 15px;
    font-weight: 600;
    cursor: pointer;
  }
  .summary {
    background: #16100a;
    border: 1px solid #3f2f1f;
    border-radius: 12px;
    padding: 14px;
    margin: 16px 0;
    font-size: 13.5px;
  }
  .summary dt { color: #b8aa93; float: left; clear: left; width: 130px; }
  .summary dd { margin: 0 0 6px 136px; font-weight: 600; }
  a { color: #f29a7c; }
`;

export function renderMeasureCapturePage(params: {
  token: string;
  errorMessage?: string;
}): string {
  const err = params.errorMessage
    ? `<div class="error" role="alert">${escapeHtml(params.errorMessage)}</div>`
    : "";

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Calcular minhas medidas · Omafit</title>
  <style>${PAGE_STYLES}</style>
</head>
<body>
  <main>
    <h1>Calcular suas medidas na Omafit</h1>
    <p>Envie uma foto frontal (opcional) junto com sua altura e peso para salvarmos suas medidas em cm e recomendar seu tamanho ideal no ChatGPT ou Muse.</p>
    <div class="pill">
      <strong>Privacidade garantida:</strong> sua foto é processada apenas em memória para estimar suas medidas em cm e <strong>descartada imediatamente</strong> — nunca armazenamos, compartilhamos ou usamos sua foto para treinamento.
    </div>
    ${err}
    <form id="measureForm" method="POST" action="/measure/${encodeURIComponent(params.token)}">
      <div class="grid">
        <label>Altura (cm)
          <input type="number" name="height_cm" min="120" max="230" step="0.5" required placeholder="175" />
        </label>
        <label>Peso (kg)
          <input type="number" name="weight_kg" min="30" max="250" step="0.5" required placeholder="74" />
        </label>
      </div>
      <div class="grid">
        <label>Seção de modelagem
          <select name="gender">
            <option value="unisex">Unissex</option>
            <option value="female">Feminino</option>
            <option value="male">Masculino</option>
          </select>
        </label>
        <label>Caimento preferido
          <select name="fit_preference">
            <option value="regular">Regular</option>
            <option value="tight">Justo</option>
            <option value="loose">Solto</option>
          </select>
        </label>
      </div>
      <label>Foto frontal (opcional · JPEG, PNG ou WebP até 8 MB)
        <input id="photoInput" type="file" accept="image/jpeg,image/png,image/webp" />
      </label>
      <input id="photoBase64" type="hidden" name="photo_base64" value="" />
      <button type="submit">Calcular e salvar medidas</button>
    </form>
    <p style="margin-top:14px;font-size:12px;">Prefere não enviar foto? Basta informar altura e peso acima. <a href="/privacy">Política de Privacidade</a></p>
  </main>
  <script>
    const input = document.getElementById("photoInput");
    const hidden = document.getElementById("photoBase64");
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (!file) { hidden.value = ""; return; }
      const reader = new FileReader();
      reader.onload = () => { hidden.value = typeof reader.result === "string" ? reader.result : ""; };
      reader.readAsDataURL(file);
    });
  </script>
</body>
</html>`;
}

export function renderMeasureSuccessPage(measurements: ShopperMeasurements): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Medidas salvas · Omafit</title>
  <style>${PAGE_STYLES}</style>
</head>
<body>
  <main>
    <h1>Medidas salvas com sucesso!</h1>
    <p>Sua foto foi descartada imediatamente em memória e apenas suas medidas em centímetros foram salvas na sua conta Omafit.</p>
    <dl class="summary">
      <dt>Altura / Peso</dt><dd>${measurements.height_cm ?? "-"} cm · ${measurements.weight_kg ?? "-"} kg</dd>
      <dt>Peito / Busto</dt><dd>${measurements.chest_cm ?? "-"} cm</dd>
      <dt>Cintura</dt><dd>${measurements.waist_cm ?? "-"} cm</dd>
      <dt>Quadril</dt><dd>${measurements.hips_cm ?? "-"} cm</dd>
      <dt>Ombros</dt><dd>${measurements.shoulder_cm ?? "-"} cm</dd>
    </dl>
    <p><strong>Próximo passo:</strong> volte para o ChatGPT ou Muse e peça novamente a recomendação de tamanho para a peça que você quer comprar.</p>
  </main>
</body>
</html>`;
}

export function renderMeasureErrorPage(title: string, message: string): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} · Omafit</title>
  <style>${PAGE_STYLES}</style>
</head>
<body>
  <main>
    <h1>${escapeHtml(title)}</h1>
    <div class="error" role="alert">${escapeHtml(message)}</div>
    <p>Peça ao seu assistente no ChatGPT ou Muse um novo link de medição (cada link vale por 10 minutos e uso único).</p>
  </main>
</body>
</html>`;
}
