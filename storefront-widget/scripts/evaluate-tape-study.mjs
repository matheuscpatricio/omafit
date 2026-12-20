/**
 * Compara o prior altura+peso com uma planilha de fita métrica.
 * Colunas: sex, age_years, height_cm, weight_kg, chest_cm, waist_cm, hip_cm, shoulder_cm
 * Ver docs/size-recommendation-study.md.
 *
 * node storefront-widget/scripts/evaluate-tape-study.mjs medidas.csv
 */
import { readFileSync } from 'node:fs';
import { predict, MEASUREMENT_KEYS } from './body-prior-predict.mjs';

const file = process.argv[2];
if (!file) {
  console.error('Uso: node storefront-widget/scripts/evaluate-tape-study.mjs medidas.csv');
  process.exit(1);
}

function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  const header = lines.shift().split(',').map((cell) => cell.trim());
  return lines.map((line) => {
    const cells = line.split(',');
    const row = {};
    header.forEach((name, index) => {
      row[name] = (cells[index] ?? '').trim();
    });
    return row;
  });
}

const rows = parseCsv(readFileSync(file, 'utf8'));
const stats = Object.fromEntries(MEASUREMENT_KEYS.map((key) => [key, { n: 0, bias: 0, sq: 0, within1: 0, within2: 0 }]));

for (const row of rows) {
  const sex = row.sex === 'female' ? 'female' : row.sex === 'male' ? 'male' : null;
  const height = Number(row.height_cm);
  const weight = Number(row.weight_kg);
  if (!sex || !(height > 0) || !(weight > 0)) continue;
  const age = row.age_years === '' ? null : Number(row.age_years);
  const predicted = predict({ sex, heightCm: height, weightKg: weight, ageYears: Number.isFinite(age) ? age : null });
  for (const key of MEASUREMENT_KEYS) {
    const tape = Number(row[`${key}_cm`]);
    if (!(tape > 0)) continue;
    const estimate = predicted[key];
    const error = estimate.cm - tape;
    const bucket = stats[key];
    bucket.n += 1;
    bucket.bias += error;
    bucket.sq += error * error;
    if (Math.abs(error) <= estimate.uncertaintyCm) bucket.within1 += 1;
    if (Math.abs(error) <= 2 * estimate.uncertaintyCm) bucket.within2 += 1;
  }
}

console.log('medida      n    viés_cm   rmse_cm   dentro_1sd   dentro_2sd');
for (const key of MEASUREMENT_KEYS) {
  const bucket = stats[key];
  if (!bucket.n) {
    console.log(`${key.padEnd(10)}  sem dados`);
    continue;
  }
  const bias = bucket.bias / bucket.n;
  const rmse = Math.sqrt(bucket.sq / bucket.n);
  const p1 = (100 * bucket.within1) / bucket.n;
  const p2 = (100 * bucket.within2) / bucket.n;
  console.log(
    `${key.padEnd(10)} ${String(bucket.n).padStart(3)} ${bias.toFixed(2).padStart(10)} ${rmse.toFixed(2).padStart(9)} ${p1.toFixed(0).padStart(10)}% ${p2.toFixed(0).padStart(10)}%`
  );
}
