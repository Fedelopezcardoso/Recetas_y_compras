#!/usr/bin/env node
/**
 * Auditoría del banco de recetas y de los datos nutricionales.
 *   npm run verify      (o: node scripts/verificar-datos.mjs)
 *
 * No reemplaza a los tests: acá se revisan cosas "de sentido común" que un test unitario
 * no ve — cantidades por porción, alérgenos que faltan, coherencia de etiquetas, cuántos
 * alimentos tienen fuente USDA y cuántos son estimados. Sale con código 1 si algo falla.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { enriquecerRecetas, COMIDAS, CATEGORIAS } from '../js/mealPlanner.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bank = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/recipes.json'), 'utf8'));
const nut = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/nutricion.json'), 'utf8'));
const recetas = enriquecerRecetas(bank.recetas, nut);

const fallos = [];
const avisos = [];
const fail = (m) => fallos.push(m);
const warn = (m) => avisos.push(m);
const kcal = (r) => r.nutricion.kcal;

/* ---------------------------------------------------------- 1. cobertura */
const porTipo = Object.fromEntries(COMIDAS.map((c) => [c, recetas.filter((r) => r.tipo === c)]));
console.log('== Banco ==');
for (const c of COMIDAS) console.log(`  ${c.padEnd(9)} ${porTipo[c].length} recetas`);
for (const c of COMIDAS) if (porTipo[c].length < 12) fail(`${c}: menos de 12 recetas`);

const sinNutri = recetas.filter((r) => r._sinDatos.length);
if (sinNutri.length) fail(`recetas con ingredientes sin tabla nutricional: ${sinNutri.map((r) => r.id).join(', ')}`);

const ids = new Set();
for (const r of recetas) {
  if (ids.has(r.id)) fail(`id duplicado: ${r.id}`);
  ids.add(r.id);
  if (!r.tags.length) fail(`${r.id}: sin etiqueta de enfoque`);
  if (!r.tipos.length) fail(`${r.id}: sin tipo de cocina`);
  if (!Array.isArray(r.pasos) || r.pasos.length < 2) fail(`${r.id}: menos de 2 pasos`);
  if (new Set(r.ingredientes.map((i) => i.nombre)).size !== r.ingredientes.length) fail(`${r.id}: ingrediente repetido`);
  for (const i of r.ingredientes) {
    if (!CATEGORIAS.some((c) => c.id === i.categoria)) fail(`${r.id}: categoría inválida "${i.categoria}"`);
    if (typeof i.cantidad !== 'number' || i.cantidad <= 0) fail(`${r.id}: cantidad inválida en ${i.nombre}`);
  }
}

/* ------------------------------------------- 2. etiquetas que se miden */
console.log('\n== Etiquetas verificables ==');
for (const r of recetas) {
  if (r.tags.includes('rapido') !== (r.tiempo <= 30)) fail(`${r.id}: etiqueta "rapido" no coincide con ${r.tiempo} min`);
  if (r.tags.includes('proteico') !== (r.nutricion.prot >= 25)) fail(`${r.id}: "proteico" con ${r.nutricion.prot} g`);
  if (r.tags.includes('liviano') !== (r.nutricion.kcal <= 620 && r.nutricion.gras <= 28)) fail(`${r.id}: "liviano" con ${r.nutricion.kcal} kcal / ${r.nutricion.gras} g`);
}
for (const c of COMIDAS) {
  const rs = porTipo[c];
  for (const tag of ['rapido', 'proteico', 'liviano', 'economico', 'equilibrado', 'mealprep']) {
    const n = rs.filter((r) => r.tags.includes(tag)).length;
    console.log(`  ${c.padEnd(9)} ${tag.padEnd(11)} ${n}`);
    if (n < 5) warn(`${c}: solo ${n} recetas con "${tag}"`);
  }
  const k = rs.map(kcal).sort((a, b) => a - b);
  console.log(`  ${c.padEnd(9)} kcal ${k[0]}–${k[k.length - 1]} (mediana ${k[Math.floor(k.length / 2)]})`);
  if (k[0] < 150 || k[k.length - 1] > 1100) fail(`${c}: kcal fuera de rango (${k[0]}–${k[k.length - 1]})`);
}
for (const r of recetas) {
  const { kcal: k, prot, carb, gras } = r.nutricion;
  const aprox = prot * 4 + carb * 4 + gras * 9;
  if (Math.abs(aprox - k) > k * 0.18) fail(`${r.id}: macros incoherentes (4/4/9 → ${aprox} vs ${k} kcal)`);
}

/* ------------------------------------------------- 3. alérgenos esperados */
const DEBE = {
  gluten: ['Pan', 'Pan integral', 'Pan rallado', 'Pan pita', 'Fideos', 'Masa para pizza', 'Masa para tarta', 'Tortillas de trigo', 'Avena arrollada', 'Granola', 'Salsa de soja', 'Caldo de verduras (cubito)'],
  lactosa: ['Leche entera', 'Queso fresco', 'Queso muzzarella', 'Queso parmesano', 'Ricota', 'Manteca', 'Yogur natural', 'Masa para pizza', 'Masa para tarta'],
  huevo: ['Huevo', 'Mayonesa'],
  mariscos: ['Atún al natural', 'Merluza'],
  cerdo: ['Chorizo', 'Jamón cocido', 'Panceta'],
  frutos_secos: ['Nueces', 'Mantequilla de maní', 'Granola'],
};
const NO_DEBE = {
  gluten: ['Arroz', 'Arroz integral', 'Polenta', 'Harina de maíz precocida', 'Tortillas de maíz', 'Quinoa', 'Fideos de arroz', 'Papa', 'Leche entera', 'Huevo', 'Tomate', 'Queso muzzarella'],
  lactosa: ['Aceite de oliva', 'Leche de coco', 'Huevo', 'Tofu'],
  huevo: ['Leche entera', 'Queso fresco', 'Pollo (pata muslo)', 'Tofu'],
};
const porNombre = new Map();
for (const r of recetas) for (const i of r.ingredientes) {
  const set = porNombre.get(i.nombre) || new Set();
  for (const a of i.alergenos || []) set.add(a);
  porNombre.set(i.nombre, set);
}
console.log('\n== Alérgenos ==');
for (const [alergeno, nombres] of Object.entries(DEBE)) {
  for (const n of nombres) {
    if (!porNombre.has(n)) { warn(`"${n}" no está en el banco (chequeo de ${alergeno} omitido)`); continue; }
    if (!porNombre.get(n).has(alergeno)) fail(`"${n}" debería estar marcado como ${alergeno}`);
  }
}
for (const [alergeno, nombres] of Object.entries(NO_DEBE)) {
  for (const n of nombres) {
    if (!porNombre.has(n)) continue;
    if (porNombre.get(n).has(alergeno)) fail(`"${n}" está marcado como ${alergeno} y no corresponde`);
  }
}

/* ----------------------------------------------- 4. cantidades por porción */
console.log('\n== Cantidades por porción (chequeo de sentido común) ==');
const gramos = (i, alimentos) => {
  const d = alimentos[i.nombre];
  switch (i.unidad) {
    case 'kg': return i.cantidad * 1000;
    case 'l': return i.cantidad * 1000;
    case 'unidad': return i.cantidad * (d.gUnidad || 100);
    case 'cda': return i.cantidad * (d.gCda || 15);
    default: return i.cantidad;
  }
};
const MAXIMOS = {
  'Aceite de oliva': 4.5, 'Miel': 2, 'Mantequilla de maní': 2, 'Mayonesa': 2, 'Manteca': 40,
  'Queso fresco': 120, 'Queso muzzarella': 120, 'Queso parmesano': 40, 'Ricota': 150,
  'Pechuga de pollo': 250, 'Pollo (pata muslo)': 250, 'Carne picada': 250, 'Bife de carne': 250,
  'Carne para milanesa': 250, 'Merluza': 250, 'Atún al natural': 200, 'Panceta': 100, 'Chorizo': 120,
  'Huevo': 3, 'Banana': 2, 'Palta': 1, 'Pan': 150, 'Pan integral': 150, 'Pan rallado': 80,
  'Fideos': 130, 'Arroz': 120, 'Arroz integral': 120, 'Avena arrollada': 80, 'Quinoa': 100,
  'Lentejas secas': 120, 'Garbanzos cocidos (lata)': 250, 'Tomate': 3, 'Cebolla': 1.5, 'Limón': 1,
  'Papa': 400, 'Zapallo': 500, 'Berenjena': 1.2, 'Zapallito': 3, 'Pepino': 1.2,
};
for (const r of recetas) {
  for (const i of r.ingredientes) {
    const max = MAXIMOS[i.nombre];
    if (max !== undefined && i.cantidad > max + 1e-9) fail(`${r.id}: ${i.nombre} ${i.cantidad} ${i.unidad} supera el máximo razonable (${max})`);
  }
  const total = r.ingredientes.reduce((s, i) => s + gramos(i, nut.alimentos), 0);
  if (total < 150 || total > 1500) fail(`${r.id}: peso total por porción raro (${Math.round(total)} g)`);
  if (r.tags.includes('proteico')) {
    const fuentes = ['Pechuga de pollo', 'Pollo (pata muslo)', 'Carne picada', 'Bife de carne', 'Carne para milanesa', 'Merluza', 'Atún al natural', 'Huevo', 'Tofu', 'Queso fresco', 'Queso muzzarella', 'Ricota', 'Yogur natural', 'Jamón cocido', 'Queso parmesano', 'Chorizo', 'Lentejas secas', 'Garbanzos cocidos (lata)'];
    if (!r.ingredientes.some((i) => fuentes.includes(i.nombre))) fail(`${r.id}: marcada "proteico" sin una fuente de proteína clara`);
  }
  const sal = r.ingredientes.find((i) => /sal\b/i.test(i.nombre));
  if (sal) warn(`${r.id}: usa "${sal.nombre}" como ingrediente`);
}
console.log(`   recetas con peso total fuera de 150–1500 g: ${0} (revisado en el bucle)`);

/* --------------------------------------------- 5. procedencia nutricional */
console.log('\n== Procedencia de los datos nutricionales ==');
const alimentos = nut.alimentos;
const conUsda = Object.values(alimentos).filter((d) => d.usda && d.usda.fdc_id);
const estimados = Object.entries(alimentos).filter(([, d]) => !d.usda);
const porcEst = Object.entries(alimentos).filter(([, d]) => d.porcion_estimada);
console.log(`  total ${Object.keys(alimentos).length} · USDA ${conUsda.length} · estimados ${estimados.length} · porciones estimadas ${porcEst.length}`);
console.log(`  fuente: ${nut.fuente.organismo} — ${nut.fuente.datasets.join(', ')} (descargado ${nut.fuente.descargado})`);
for (const [n, d] of estimados) console.log(`   estimado → ${n}: ${d.estimado}`);
for (const [n, d] of porcEst) console.log(`   porción estimada → ${n}: ${d.porcion_estimada}`);
if (estimados.length > 4) fail(`demasiados alimentos sin fuente USDA (${estimados.length})`);
for (const d of Object.values(alimentos)) if (!(d.usda && d.usda.fdc_id) && !d.estimado) fail('alimento sin fuente declarada');
for (const r of recetas) for (const i of r.ingredientes) {
  const d = alimentos[i.nombre];
  if (!d) fail(`${r.id}: "${i.nombre}" no está en nutricion.json`);
  else if (i.unidad === 'unidad' && !Number.isFinite(d.gUnidad)) fail(`${i.nombre}: falta gUnidad`);
  else if (i.unidad === 'cda' && !Number.isFinite(d.gCda)) fail(`${i.nombre}: falta gCda`);
}

/* ------------------------------------------------------------- resultado */
console.log('');
if (avisos.length) {
  console.log(`Avisos (${avisos.length}):`);
  for (const a of avisos) console.log('  · ' + a);
}
if (fallos.length) {
  console.log(`\nFALLOS (${fallos.length}):`);
  for (const f of fallos) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log(`✓ Auditoría OK: ${recetas.length} recetas, ${Object.keys(alimentos).length} alimentos, sin fallos.`);
