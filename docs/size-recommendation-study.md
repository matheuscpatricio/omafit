# Estudo de fita métrica para a recomendação de tamanho

O motor (`storefront-widget/src/measurement`) estima peito, cintura, quadril e ombro a partir de altura, peso, sexo e idade, e — quando a foto passa na qualidade — funde isso com a largura do contorno. A incerteza em centímetros é o que decide se o widget afirma um tamanho ou diz "entre X e Y".

Este estudo mede o erro contra fita métrica. Sem ele, o RMSE da ANSUR II só descreve a amostra em que o modelo foi ajustado (militares dos EUA, IMC sobretudo entre 20 e 35).

## Amostra

- Pelo menos **40 pessoas por sexo** (80 no total). Se o público da loja for mais estreito, 30 pessoas desse grupo já mostram o viés principal, mas não substituem a amostra dos dois sexos.
- Incluir de propósito IMC abaixo de 20 e acima de 32, porque é aí que a incerteza do modelo cresce.
- Idade adulta (18+). O widget não recomenda tamanho para medidas de criança.

## Protocolo

Uma pessoa mede, outra anota. Roupa justa (legging e top, ou cueca/sutiã), em pé, peso repartido, fim de uma expiração normal.

- **Peito / busto:** fita horizontal no ponto mais cheio. Homens: na linha dos mamilos. Mulheres: no busto, sem apertar.
- **Cintura:** contorno mais estreito do abdômen, entre as costelas e o umbigo. Não puxar a fita.
- **Quadril:** contorno máximo dos glúteos, fita horizontal.
- **Ombro:** largura bideltoide, de uma ponta do ombro à outra, passando pelas costas.
- **Altura** descalço e **peso** na mesma visita.
- Duas leituras de cada perímetro; usar a média se a diferença for de até 1 cm. Se passar disso, medir uma terceira vez.

Foto, no mesmo momento:

1. Corpo inteiro, de frente, câmera na altura do peito, telefone na vertical.
2. Braços um pouco afastados, fundo liso, luz uniforme.
3. Opcional: segunda foto de lado, mesma distância, para a profundidade.

Guardar também o tamanho que a pessoa diz usar numa camiseta básica e, se comprar, se ficou apertado, bom ou folgado.

## Planilha

`storefront-widget/scripts/evaluate-tape-study.mjs` lê um CSV com cabeçalho:

```
sex,age_years,height_cm,weight_kg,chest_cm,waist_cm,hip_cm,shoulder_cm
female,34,165,62,92,74,98,41
```

`sex` é `female` ou `male`. Medidas em centímetros, peso em quilogramas. Colunas vazias são ignoradas naquela medida.

```
node storefront-widget/scripts/evaluate-tape-study.mjs caminho/fita.csv
```

O script imprime, por medida, o erro médio, o RMSE e a fração dos casos em que a fita cai dentro de 1 e de 2 desvios-padrão previstos. A meta para considerar o prior honesto nesta população:

- RMSE de peito, cintura e quadril **não maior** que o RMSE da ANSUR II mais 1,5 cm (peito masculino ~3 cm, cintura ~4 cm; ver `storefront-widget/src/measurement/ansurCoefficients.ts`).
- Pelo menos **70%** das fitas dentro do intervalo de 1 desvio previsto. Se ficar muito abaixo, a incerteza está otimista e a recomendação afirma tamanho cedo demais.
- Viés médio (previsto − fita) abaixo de **2 cm** em valor absoluto. Viés maior pede um ajuste da população, não um clamp.

Fotos entram numa segunda coluna opcional no futuro (`photo_chest_cm` etc.). Enquanto isso, o caminho sem foto já dá para avaliar com este CSV.
