/**
 * Ajusta de novo os coeficientes em src/measurement/ansurCoefficients.ts.
 *
 * Baixa os CSV públicos do ANSUR II (Gordon et al., 2014; redistribuição
 * pública em texto) e imprime o JSON do modelo
 * ln(mm) = b0 + b1 ln(estatura_mm) + b2 ln(peso_kg) + b3 idade.
 *
 * Uso: node scripts/fit-ansur-prior.mjs
 * Os números commitados foram gerados por este script. Rode de novo se a
 * fonte mudar e atualize ansurCoefficients.ts com a saída.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const MALE_URL = 'https://raw.githubusercontent.com/senihberkay/US-Army-ANSUR-II/master/ANSUR%20II%20MALE%20Public.csv';
const FEMALE_URL = 'https://raw.githubusercontent.com/senihberkay/US-Army-ANSUR-II/master/ANSUR%20II%20FEMALE%20Public.csv';

const TARGETS = {
  chest: 'chestcircumference',
  waist: 'waistcircumference',
  hip: 'buttockcircumference',
  shoulder: 'bideltoidbreadth',
  sleeve: 'sleevelengthspinewrist',
  crotch: 'crotchheight',
};

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') quoted = false;
      else cell += char;
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') {
      cell += char;
    }
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const header = rows.shift().map((name) => name.replace(/^\uFEFF/, ''));
  return rows.filter((cells) => cells.length > 1).map((cells) => {
    const record = {};
    header.forEach((name, index) => {
      record[name] = cells[index];
    });
    return record;
  });
}

function ols(X, y) {
  const n = X.length;
  const p = X[0].length;
  const A = Array.from({ length: p }, () => Array(p + 1).fill(0));
  for (let i = 0; i < n; i += 1) {
    for (let a = 0; a < p; a += 1) {
      for (let b = 0; b < p; b += 1) A[a][b] += X[i][a] * X[i][b];
      A[a][p] += X[i][a] * y[i];
    }
  }
  for (let col = 0; col < p; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < p; r += 1) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    }
    [A[col], A[pivot]] = [A[pivot], A[col]];
    const div = A[col][col];
    for (let j = col; j <= p; j += 1) A[col][j] /= div;
    for (let r = 0; r < p; r += 1) {
      if (r === col) continue;
      const factor = A[r][col];
      for (let j = col; j <= p; j += 1) A[r][j] -= factor * A[col][j];
    }
  }
  return A.map((row) => row[p]);
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
}

function fitSex(records) {
  const people = records.map((row) => ({
    h: Number(row.stature),
    w: Number(row.weightkg) / 10,
    age: Number(row.Age),
    chestB: Number(row.chestbreadth),
    chestD: Number(row.chestdepth),
    waistB: Number(row.waistbreadth),
    waistD: Number(row.waistdepth),
    hipB: Number(row.hipbreadth),
    hipD: Number(row.buttockdepth),
    ...Object.fromEntries(Object.entries(TARGETS).map(([key, column]) => [key, Number(row[column])])),
  }));
  const bmis = people.map((person) => person.w / (person.h / 1000) ** 2);
  const measurements = {};
  for (const key of Object.keys(TARGETS)) {
    const y = people.map((person) => Math.log(person[key]));
    const X = people.map((person) => [1, Math.log(person.h), Math.log(person.w), person.age]);
    const coef = ols(X, y);
    const errors = people.map((person, index) => {
      const predicted = Math.exp(coef.reduce((sum, c, i) => sum + c * X[index][i], 0)) / 10;
      return person[key] / 10 - predicted;
    });
    const rmse = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
    measurements[key] = {
      coef: coef.map((value) => Number(value.toFixed(6))),
      rmseCm: Number(rmse.toFixed(3)),
    };
  }
  const ratio = (depth, breadth) => {
    const values = people.map((person) => person[depth] / person[breadth]);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
    return { mean: Number(mean.toFixed(4)), sd: Number(sd.toFixed(4)) };
  };
  return {
    n: people.length,
    ageDefault: Number(percentile(people.map((person) => person.age), 0.5).toFixed(1)),
    bounds: {
      heightCm: [percentile(people.map((person) => person.h / 10), 0.05), percentile(people.map((person) => person.h / 10), 0.95)].map((value) => Number(value.toFixed(2))),
      weightKg: [percentile(people.map((person) => person.w), 0.05), percentile(people.map((person) => person.w), 0.95)].map((value) => Number(value.toFixed(2))),
      bmi: [percentile(bmis, 0.05), percentile(bmis, 0.95)].map((value) => Number(value.toFixed(2))),
      age: [percentile(people.map((person) => person.age), 0.05), percentile(people.map((person) => person.age), 0.95)],
    },
    measurements,
    depthToWidth: {
      chest: ratio('chestD', 'chestB'),
      waist: ratio('waistD', 'waistB'),
      hip: ratio('hipD', 'hipB'),
    },
  };
}

const dir = path.join(tmpdir(), 'ansur-fit');
await mkdir(dir, { recursive: true });
const [maleCsv, femaleCsv] = await Promise.all([
  fetch(MALE_URL).then((response) => response.text()),
  fetch(FEMALE_URL).then((response) => response.text()),
]);
await writeFile(path.join(dir, 'male.csv'), maleCsv);
await writeFile(path.join(dir, 'female.csv'), femaleCsv);
const result = {
  male: fitSex(parseCsv(maleCsv)),
  female: fitSex(parseCsv(femaleCsv)),
};
console.log(JSON.stringify(result, null, 2));
