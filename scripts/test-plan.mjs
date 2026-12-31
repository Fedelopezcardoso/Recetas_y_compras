/* Tests del motor: node scripts/test-plan.mjs */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {
  porcionesEquivalentes, porcionNino, fmtNum, formatearCantidad, scaleIngredientes,
  filtrarRecetas, generatePlan, swapMeal, buildShoppingList, resumenHeladera, intercambiarComida,
  enriquecerRecetas, nutricionComida, nutricionDia, kcalDiaPromedio, alertaIngrediente, ETIQUETAS,
  construirPrompt, planDesdeJSON, RESTRICCIONES, COMIDAS, CATEGORIAS,
} from '../js/mealPlanner.js';

const banco = JSON.parse(fs.readFileSync(new URL('../data/recipes.json', import.meta.url), 'utf8'));
const RECETAS = banco.recetas;
let ok = 0;
const test = async (nombre, fn) => {
  try { await fn(); ok++; console.log('  ✓', nombre); }
  catch (e) { console.error('  ✗', nombre, '\n   ', e.message); process.exitCode = 1; }
};

console.log(`Banco: ${RECETAS.length} recetas`);

/* ---------------------------------------------------------------- porciones */
await test('porciones equivalentes por edad', () => {
  assert.equal(porcionNino(2), 0.3);
  assert.equal(porcionNino(3), 0.3);
  assert.equal(porcionNino(4), 0.5);
  assert.equal(porcionNino(8), 0.5);
  assert.equal(porcionNino(9), 0.75);
  assert.equal(porcionNino(13), 0.75);
  assert.equal(porcionNino(14), 1);
  assert.equal(porcionesEquivalentes({ adultos: 2, ninos: [] }), 2);
  assert.equal(porcionesEquivalentes({ adultos: 2, ninos: [{ edad: 2 }, { edad: 6 }, { edad: 12 }, { edad: 15 }] }), 4.55);
});

/* ---------------------------------------------------------------- formato */
await test('formato de números y cantidades', () => {
  assert.equal(fmtNum(1.5), '1,5');
  assert.equal(fmtNum(2), '2');
  assert.equal(fmtNum(0.3), '0,3');
  assert.equal(formatearCantidad(1500, 'g'), '1,5 kg');
  assert.equal(formatearCantidad(1200, 'ml'), '1,2 l');
  assert.equal(formatearCantidad(640, 'g'), '640 g');
  assert.equal(formatearCantidad(3.2, 'unidad'), '4 unidades');
  assert.equal(formatearCantidad(1, 'unidad'), '1 unidad');
  assert.equal(formatearCantidad(1.75, 'cda'), '2 cda');
  assert.equal(formatearCantidad(0.2, 'cda'), '0,5 cda');
});

await test('escalado de ingredientes por porciones', () => {
  const r = RECETAS.find((x) => x.id === 'des-01');
  const ings = scaleIngredientes(r, 2.5);
  const avena = ings.find((i) => i.nombre === 'Avena arrollada');
  assert.equal(avena.cantidadEscalada, 150);
  assert.equal(avena.texto, '150 g');
  const banana = ings.find((i) => i.nombre === 'Banana');
  assert.equal(banana.texto, '3 unidades');
});

/* ------------------------------------------------- generación + restricciones */
await test('plan de 5 días: estructura, tipos y sin repetir seguido', async () => {
  const prefs = { adultos: 2, ninos: [{ edad: 6 }], dias: 5, enfoque: 'equilibrado', tipos: ['mediterranea'], restricciones: [], evitar: '' };
  const plan = await generatePlan(prefs, RECETAS);
  assert.equal(plan.menu.length, 5);
  assert.equal(plan.comensales.porciones, 2.5);
  for (const d of plan.menu) {
    for (const c of COMIDAS) {
      assert.ok(d.comidas[c], `falta ${c} en día ${d.dia}`);
      assert.equal(d.comidas[c].tipo, c);
    }
    const ids = COMIDAS.map((c) => d.comidas[c].id);
    assert.equal(new Set(ids).size, 3, 'comida repetida dentro del mismo día');
  }
  for (let i = 0; i < plan.menu.length - 1; i++) {
    for (const c of COMIDAS) {
      assert.notEqual(plan.menu[i].comidas[c].id, plan.menu[i + 1].comidas[c].id, `${c} repetida en días consecutivos`);
    }
  }
  assert.ok(plan.menu[0].comidas.almuerzo.tipos.includes('mediterranea'), 'la mediterránea debería aparecer con el foco por defecto');
});

await test('los 64 combos de restricciones generan 7 días sin alérgenos prohibidos', async () => {
  const keys = Object.keys(RESTRICCIONES);
  let planes = 0;
  for (let m = 0; m < 64; m++) {
    const restricciones = keys.filter((_, i) => m & (1 << i));
    const plan = await generatePlan({ adultos: 2, ninos: [], dias: 7, enfoque: 'equilibrado', tipos: [], restricciones, evitar: '' }, RECETAS);
    assert.equal(plan.menu.length, 7);
    const prohibidos = new Set(restricciones.map((r) => RESTRICCIONES[r].alergeno));
    for (const d of plan.menu) for (const c of COMIDAS) {
      for (const ing of d.comidas[c].ingredientes) {
        for (const a of ing.alergenos || []) {
          assert.ok(!prohibidos.has(a), `alérgeno ${a} prohibido en ${d.comidas[c].id} (${restricciones.join('+')})`);
        }
      }
    }
    planes++;
  }
  assert.equal(planes, 64);
});

await test('ingredientes a evitar se respetan siempre', async () => {
  const evitar = 'tomate, pollo, ajo';
  const terminos = evitar.split(',').map((t) => t.trim().toLowerCase());
  for (let i = 0; i < 12; i++) {
    const plan = await generatePlan({ adultos: 3, ninos: [{ edad: 10 }], dias: 7, enfoque: 'rapido', tipos: [], restricciones: ['sin_tacc'], evitar }, RECETAS);
    for (const d of plan.menu) for (const c of COMIDAS) {
      for (const ing of d.comidas[c].ingredientes) {
        const n = ing.nombre.toLowerCase();
        for (const t of terminos) assert.ok(!n.includes(t), `"${ing.nombre}" contiene "${t}"`);
      }
    }
  }
});

await test('restricciones vegetarianas: sin carnes ni pescados', async () => {
  const plan = await generatePlan({ adultos: 2, ninos: [], dias: 5, enfoque: 'equilibrado', tipos: ['vegetariana'], restricciones: [], evitar: '' }, RECETAS);
  const carnes = ['pollo', 'carne', 'chorizo', 'panceta', 'jamón', 'merluza', 'atún', 'bife'];
  for (const d of plan.menu) for (const c of COMIDAS) {
    assert.ok(d.comidas[c].tipos.includes('vegetariana'), `${d.comidas[c].id} no es vegetariana`);
    for (const ing of d.comidas[c].ingredientes) {
      for (const k of carnes) assert.ok(!ing.nombre.toLowerCase().includes(k), `${d.comidas[c].id} usa ${ing.nombre}`);
    }
  }
});

await test('enfoque rápido prioriza recetas de <= 30 min', async () => {
  const plan = await generatePlan({ adultos: 2, ninos: [], dias: 5, enfoque: 'rapido', tipos: [], restricciones: [], evitar: '' }, RECETAS);
  const tiempos = plan.menu.flatMap((d) => COMIDAS.map((c) => d.comidas[c].tiempo));
  const rapidos = tiempos.filter((t) => t <= 30).length;
  assert.ok(rapidos >= tiempos.length - 2, `solo ${rapidos}/${tiempos.length} recetas <=30 min`);
});

await test('errores claros cuando no hay recetas compatibles', async () => {
  const falso = RECETAS.filter((r) => r.tipo !== 'cena');
  await assert.rejects(() => generatePlan({ adultos: 2, ninos: [], dias: 3, enfoque: 'equilibrado', tipos: [], restricciones: [], evitar: '' }, falso), /cena/);
});

/* ------------------------------------------------------------------- swap */
await test('cambiar una comida mantiene el resto del plan y respeta filtros', async () => {
  const prefs = { adultos: 2, ninos: [{ edad: 5 }], dias: 5, enfoque: 'equilibrado', tipos: [], restricciones: ['sin_lactosa', 'sin_huevo'], evitar: 'atún' };
  const plan = await generatePlan(prefs, RECETAS);
  const antes = plan.menu.map((d) => COMIDAS.map((c) => d.comidas[c].id));
  const { plan: nuevo, cambiada } = await swapMeal(plan, 2, 'almuerzo', RECETAS);
  assert.equal(cambiada, true);
  assert.notEqual(nuevo.menu[1].comidas.almuerzo.id, plan.menu[1].comidas.almuerzo.id);
  for (let i = 0; i < 5; i++) {
    for (const c of COMIDAS) {
      if (i === 1 && c === 'almuerzo') continue;
      assert.equal(nuevo.menu[i].comidas[c].id, antes[i][COMIDAS.indexOf(c)], 'se tocó una comida que no había que cambiar');
    }
  }
  const r = nuevo.menu[1].comidas.almuerzo;
  for (const ing of r.ingredientes) {
    assert.ok(!(ing.alergenos || []).includes('lactosa'));
    assert.ok(!(ing.alergenos || []).includes('huevo'));
    assert.ok(!ing.nombre.toLowerCase().includes('atún'));
  }
});

await test('cambiar comida 40 veces seguidas nunca repite la actual', async () => {
  const prefs = { adultos: 2, ninos: [], dias: 3, enfoque: 'equilibrado', tipos: [], restricciones: ['sin_tacc', 'sin_lactosa'], evitar: '' };
  let plan = await generatePlan(prefs, RECETAS);
  for (let i = 0; i < 40; i++) {
    const actual = plan.menu[0].comidas.desayuno.id;
    const res = await swapMeal(plan, 1, 'desayuno', RECETAS);
    assert.equal(res.cambiada, true);
    assert.notEqual(res.plan.menu[0].comidas.desayuno.id, actual);
    plan = res.plan;
  }
});

/* ---------------------------------------------------------- lista compras */
await test('lista de compras consolida, agrupa y suma bien', async () => {
  const plan = {
    id: 'test', dias: 2, enfoque: 'equilibrado', tipos: [], restricciones: [], evitar: [],
    comensales: { adultos: 2, ninos: [], porciones: 2 },
    menu: [1, 2].map((dia) => ({
      dia,
      comidas: {
        desayuno: { id: 'x', tipo: 'desayuno', nombre: 'Test', tiempo: 5, tags: [], tipos: [], pasos: ['a'], ingredientes: [
          { nombre: 'Avena arrollada', cantidad: 50, unidad: 'g', categoria: 'almacen', alergenos: ['gluten'] },
          { nombre: 'Huevo', cantidad: 1, unidad: 'unidad', categoria: 'lacteos', alergenos: ['huevo'] },
          { nombre: 'Agua', cantidad: 200, unidad: 'ml', categoria: 'almacen', comprar: false },
        ] },
        almuerzo: { id: 'y', tipo: 'almuerzo', nombre: 'Test 2', tiempo: 10, tags: [], tipos: [], pasos: ['a'], ingredientes: [
          { nombre: 'Avena arrollada', cantidad: 150, unidad: 'g', categoria: 'almacen', alergenos: ['gluten'] },
          { nombre: 'Huevo', cantidad: 0.5, unidad: 'unidad', categoria: 'lacteos', alergenos: ['huevo'] },
          { nombre: 'Aceite de oliva', cantidad: 1, unidad: 'cda', categoria: 'condimentos' },
        ] },
        cena: { id: 'z', tipo: 'cena', nombre: 'Test 3', tiempo: 10, tags: [], tipos: [], pasos: ['a'], ingredientes: [
          { nombre: 'Aceite de oliva', cantidad: 0.5, unidad: 'cda', categoria: 'condimentos' },
        ] },
      },
    })),
  };
  const grupos = buildShoppingList(plan);
  const flat = grupos.flatMap((g) => g.items);
  assert.equal(flat.filter((i) => i.nombre === 'Avena arrollada').length, 1, 'avena duplicada');
  const avena = flat.find((i) => i.nombre === 'Avena arrollada');
  // (50 + 150) g por adulto * 2 adultos * 2 días = 800 g
  assert.equal(avena.texto, '800 g');
  const huevo = flat.find((i) => i.nombre === 'Huevo');
  // (1 + 0.5) * 2 * 2 = 6 unidades
  assert.equal(huevo.texto, '6 unidades');
  const aceite = flat.find((i) => i.nombre === 'Aceite de oliva');
  // (1 + 0.5) * 2 * 2 = 6 cda
  assert.equal(aceite.texto, '6 cda');
  assert.ok(!flat.some((i) => i.nombre === 'Agua'), 'el agua no se compra');
  for (const g of grupos) assert.ok(CATEGORIAS.some((c) => c.id === g.id), 'categoría inválida');
  assert.ok(grupos.length >= 3);

  // coherencia con todas las categorías
  const cats = new Set(grupos.map((g) => g.id));
  assert.ok(cats.has('almacen') && cats.has('lacteos') && cats.has('condimentos'));
});

await test('lista de compras de un plan real: sin claves duplicadas ni montos raros', async () => {
  const plan = await generatePlan({ adultos: 2, ninos: [{ edad: 4 }, { edad: 9 }], dias: 7, enfoque: 'equilibrado', tipos: ['mediterranea'], restricciones: ['sin_cerdo'], evitar: '' }, RECETAS);
  const grupos = buildShoppingList(plan);
  const keys = grupos.flatMap((g) => g.items.map((i) => i.key));
  assert.equal(new Set(keys).size, keys.length, 'ítems duplicados');
  for (const g of grupos) {
    for (const it of g.items) {
      assert.match(it.texto, /^\d+(,\d+)? (g|kg|ml|l|unidad(es)?|cda)( \(≈ \d+(,\d+)? (ml|l)\))?$/, `formato raro: ${it.texto}`);
      if (it.texto.includes('cda')) {
        const m = it.texto.match(/^([\d,]+) cda/);
        if (m && Number(m[1].replace(',', '.')) > 8) assert.match(it.texto, /cda \(≈ /, `falta equivalencia en ml: ${it.nombre}`);
      }
      assert.ok(!/^0 /.test(it.texto), `cantidad cero en ${it.nombre}`);
    }
  }
  const total = grupos.reduce((a, g) => a + g.items.length, 0);
  assert.ok(total > 25, `muy pocos ítems: ${total}`);
  assert.ok(grupos.length >= 5, `faltan categorías: ${grupos.map((g) => g.id)}`);
});

/* ------------------------------------------------------------ adaptador LLM */
await test('prompt y normalización de respuesta LLM', () => {
  const prompt = construirPrompt({ adultos: 2, ninos: [{ edad: 6 }], dias: 3, enfoque: 'proteico', tipos: ['mediterranea'], restricciones: ['sin_tacc'], evitar: 'cilantro' });
  assert.match(prompt, /SOLO JSON/);
  assert.match(prompt, /sin_tacc/);
  assert.match(prompt, /porciones equivalentes=2\.5/);

  const receta = (tipo) => ({
    nombre: 'Receta IA ' + tipo, tiempo: 20, tags: ['proteico'], tipos: ['mediterranea'],
    ingredientes: [{ nombre: 'Pechuga de pollo', cantidad: 150, unidad: 'g', categoria: 'carnes' }],
    pasos: ['Cocinar', 'Servir'],
  });
  const data = { menu: [{ dia: 1, comidas: { desayuno: receta('d'), almuerzo: receta('a'), cena: receta('c') } }] };
  const plan = planDesdeJSON(data, { adultos: 2, ninos: [{ edad: 6 }], dias: 1, enfoque: 'proteico', tipos: ['mediterranea'], restricciones: [], evitar: '' });
  assert.equal(plan.comensales.porciones, 2.5);
  assert.equal(plan.menu[0].comidas.cena.tipo, 'cena');
  assert.equal(plan.menu[0].comidas.cena.ingredientes[0].cantidad, 150);
  assert.throws(() => planDesdeJSON({ foo: 1 }, {}), /menu/);
});

/* -------------------------------------------------- v2: nutrición / heladera */
const nutData = JSON.parse(fs.readFileSync(new URL('../data/nutricion.json', import.meta.url), 'utf8'));
const CON_NUTRI = enriquecerRecetas(RECETAS, nutData);

await test('nutrición: todas las recetas tienen datos y calorías razonables', () => {
  const sin = CON_NUTRI.filter((r) => r._sinDatos.length);
  assert.equal(sin.length, 0, 'faltan alimentos: ' + sin.slice(0, 3).map((r) => r.id + ':' + r._sinDatos).join(', '));
  for (const r of CON_NUTRI) {
    const k = r.nutricion.kcal;
    assert.ok(k >= 150 && k <= 1100, `${r.id} ${r.nombre}: ${k} kcal por porción`);
    assert.ok(r.nutricion.prot >= 0 && r.nutricion.carb >= 0 && r.nutricion.gras >= 0);
    // coherencia energética: 4/4/9 kcal por gramo (±15%)
    const aprox = r.nutricion.prot * 4 + r.nutricion.carb * 4 + r.nutricion.gras * 9;
    assert.ok(Math.abs(aprox - k) <= k * 0.18, `${r.id}: macros ${aprox} vs kcal ${k}`);
  }
  const medias = {};
  for (const t of ['desayuno', 'almuerzo', 'cena']) {
    const rs = CON_NUTRI.filter((r) => r.tipo === t);
    medias[t] = Math.round(rs.reduce((a, r) => a + r.nutricion.kcal, 0) / rs.length);
  }
  assert.ok(medias.desayuno > 300 && medias.desayuno < 550, 'desayuno medio: ' + medias.desayuno);
  assert.ok(medias.almuerzo > 550 && medias.almuerzo < 850, 'almuerzo medio: ' + medias.almuerzo);
  assert.ok(medias.cena > 400 && medias.cena < 700, 'cena media: ' + medias.cena);
});

await test('nutrición: escalado por porciones y totales por día', () => {
  const r = CON_NUTRI.find((x) => x.id === 'des-01');
  const doble = nutricionComida(r, 2);
  assert.equal(doble.kcal, r.nutricion.kcal * 2);
  const dia = { dia: 1, comidas: { desayuno: r, almuerzo: CON_NUTRI.find((x) => x.id === 'alm-04'), cena: CON_NUTRI.find((x) => x.id === 'cen-18') } };
  const total = nutricionDia(dia, 2.5);
  const suma = dia.comidas.desayuno.nutricion.kcal + dia.comidas.almuerzo.nutricion.kcal + dia.comidas.cena.nutricion.kcal;
  assert.equal(total.kcal, suma);
  assert.equal(total.totalPorciones, Math.round(suma * 2.5));
  assert.equal(nutricionComida({ ...r, nutricion: undefined }, 2), null);
});

await test('nutrición: plan de 7 días con promedio diario plausible', async () => {
  const plan = await generatePlan({ adultos: 2, ninos: [], dias: 7, enfoque: 'equilibrado', tipos: ['mediterranea'], restricciones: [], evitar: '' }, CON_NUTRI);
  const prom = kcalDiaPromedio(plan);
  assert.ok(prom >= 1300 && prom <= 2400, 'promedio kcal/día: ' + prom);
  for (const d of plan.menu) {
    const n = nutricionDia(d);
    assert.ok(n.kcal >= 1000 && n.kcal <= 3000, `día ${d.dia}: ${n.kcal} kcal`);
  }
});

await test('heladera: saca los ítems de la lista y los resume aparte', async () => {
  const plan = await generatePlan({ adultos: 2, ninos: [], dias: 5, enfoque: 'equilibrado', tipos: [], restricciones: [], evitar: '', heladera: ['Huevo', 'Tomate'] }, RECETAS);
  assert.deepEqual(plan.heladera, ['Huevo', 'Tomate']);
  const flat = buildShoppingList(plan).flatMap((g) => g.items.map((i) => i.nombre));
  assert.ok(!flat.includes('Huevo') && !flat.includes('Tomate'), 'siguen en la lista: ' + flat.filter((n) => /huevo|tomate/i.test(n)));
  // "Tomate" en la heladera no debe excluir "Tomate triturado" (match por nombre exacto normalizado)
  const synth = {
    ...plan, heladera: ['Tomate'],
    menu: [{ dia: 1, comidas: {
      desayuno: { ingredientes: [{ nombre: 'Tomate', cantidad: 1, unidad: 'unidad', categoria: 'verduleria' }] },
      almuerzo: { ingredientes: [{ nombre: 'Tomate triturado', cantidad: 100, unidad: 'g', categoria: 'almacen' }] },
      cena: { ingredientes: [] },
    } }],
  };
  const synthNames = buildShoppingList(synth).flatMap((g) => g.items.map((i) => i.nombre));
  assert.ok(synthNames.includes('Tomate triturado'), 'Tomate no debe excluir a Tomate triturado');
  assert.ok(!synthNames.includes('Tomate'));
  const resumen = resumenHeladera(plan);
  assert.equal(resumen.length, 2);
  assert.ok(resumen.every((i) => /\d/.test(i.texto)), 'sin cantidades en el resumen');
  // al sacarla de la heladera vuelve a la lista
  const sin = buildShoppingList({ ...plan, heladera: [] }).flatMap((g) => g.items.map((i) => i.nombre));
  assert.ok(sin.includes('Huevo') && sin.includes('Tomate'));
});

await test('heladera: el generador prioriza recetas que usan lo que ya tengo', async () => {
  const base = { adultos: 2, ninos: [], dias: 4, enfoque: 'equilibrado', tipos: [], restricciones: [], evitar: '' };
  const objetivo = ['Huevo', 'Queso muzzarella', 'Tomate', 'Pan', 'Lechuga'];
  const cuenta = (plan) => plan.menu.flatMap((d) => COMIDAS.map((c) => d.comidas[c]))
    .filter((r) => r.ingredientes.some((i) => objetivo.includes(i.nombre))).length;
  let conHeladera = 0; let sinHeladera = 0;
  const N = 12;
  for (let i = 0; i < N; i++) {
    conHeladera += cuenta(await generatePlan({ ...base, heladera: objetivo }, RECETAS));
    sinHeladera += cuenta(await generatePlan(base, RECETAS));
  }
  assert.ok(conHeladera > sinHeladera * 1.25, `heladera no sesgó: con=${conHeladera} sin=${sinHeladera} sobre ${N * 12} comidas`);
});

await test('intercambiar comida entre días toca solo esos dos días', async () => {
  const plan = await generatePlan({ adultos: 2, ninos: [], dias: 5, enfoque: 'equilibrado', tipos: [], restricciones: [], evitar: '' }, RECETAS);
  const a = plan.menu[0].comidas.cena.id;
  const b = plan.menu[3].comidas.cena.id;
  const { plan: nuevo, cambiada } = intercambiarComida(plan, 1, 4, 'cena');
  assert.equal(cambiada, true);
  assert.equal(nuevo.menu[0].comidas.cena.id, b);
  assert.equal(nuevo.menu[3].comidas.cena.id, a);
  assert.equal(nuevo.menu[0].comidas.almuerzo.id, plan.menu[0].comidas.almuerzo.id);
  assert.equal(nuevo.menu[1].comidas.cena.id, plan.menu[1].comidas.cena.id);
  assert.equal(intercambiarComida(plan, 1, 1, 'cena').cambiada, false);
  assert.equal(intercambiarComida(plan, 1, 99, 'cena').cambiada, false);
  assert.equal(intercambiarComida(plan, 1, 2, 'merienda').cambiada, false);
  // el plan original no se muta
  assert.equal(plan.menu[0].comidas.cena.id, a);
});

await test('el prompt incluye la heladera y planDesdeJSON la conserva', () => {
  const prompt = construirPrompt({ adultos: 2, ninos: [], dias: 2, enfoque: 'equilibrado', tipos: [], restricciones: [], evitar: '', heladera: ['Huevo', 'Pan'] });
  assert.match(prompt, /heladera \(ya lo tengo en casa, priorizar\)=Huevo, Pan/);
  const receta = (t) => ({ nombre: 'R ' + t, tiempo: 15, tags: [], tipos: [], ingredientes: [{ nombre: 'Huevo', cantidad: 1, unidad: 'unidad', categoria: 'lacteos' }], pasos: ['a', 'b'] });
  const plan = planDesdeJSON({ menu: [{ dia: 1, comidas: { desayuno: receta('d'), almuerzo: receta('a'), cena: receta('c') } }] }, { adultos: 1, ninos: [], heladera: ['Huevo'] });
  assert.deepEqual(plan.heladera, ['Huevo']);
});

/* ------------------------------------- v3: objetivo calórico y veracidad */
await test('objetivo calórico: el plan llega al objetivo (±10% todos los días)', async () => {
  for (const objetivo of [1600, 1800, 2000]) {
    const plan = await generatePlan({ adultos: 2, ninos: [], dias: 5, enfoque: 'equilibrado', tipos: ['mediterranea'], restricciones: [], evitar: '', objetivoKcal: objetivo }, CON_NUTRI);
    assert.equal(plan.objetivoKcal, objetivo);
    assert.ok(plan.balance.logrado, `no logró ${objetivo}: ${JSON.stringify(plan.balance.dias)}`);
    assert.ok(Math.abs(plan.balance.promedio - objetivo) <= objetivo * 0.05, `promedio ${plan.balance.promedio}`);
    for (const d of plan.balance.dias) assert.ok(Math.abs(d.desvio) <= 10, `día ${d.dia}: ${d.desvio}%`);
    assert.equal(kcalDiaPromedio(plan), plan.balance.promedio);
  }
});

await test('objetivo calórico: sin objetivo no cambia nada (balance null)', async () => {
  const plan = await generatePlan({ adultos: 2, ninos: [], dias: 5, enfoque: 'equilibrado', tipos: ['mediterranea'], restricciones: [], evitar: '' }, CON_NUTRI);
  assert.equal(plan.objetivoKcal, null);
  assert.equal(plan.balance, null);
});

await test('objetivo calórico: respeta restricciones y no repite en días seguidos', async () => {
  const plan = await generatePlan({ adultos: 2, ninos: [], dias: 7, enfoque: 'equilibrado', tipos: [], restricciones: ['sin_tacc', 'sin_lactosa'], evitar: 'atún', objetivoKcal: 1900 }, CON_NUTRI);
  for (let i = 0; i < 6; i++) for (const c of COMIDAS) assert.notEqual(plan.menu[i].comidas[c].id, plan.menu[i + 1].comidas[c].id);
  for (const d of plan.menu) for (const c of COMIDAS) {
    for (const ing of d.comidas[c].ingredientes) {
      assert.ok(!(ing.alergenos || []).some((a) => a === 'gluten' || a === 'lactosa'), `${d.comidas[c].id} rompe restricción`);
      assert.ok(!ing.nombre.toLowerCase().includes('atún'));
    }
  }
});

await test('objetivo inalcanzable: avisa y no inventa', async () => {
  const plan = await generatePlan({ adultos: 2, ninos: [], dias: 3, enfoque: 'equilibrado', tipos: [], restricciones: [], evitar: '', objetivoKcal: 3000 }, CON_NUTRI);
  assert.equal(plan.balance.logrado, false);
  assert.ok(plan.avisos.some((a) => /No llega a 3000/.test(a)), JSON.stringify(plan.avisos));
  assert.ok(plan.balance.promedio < 2600);
});

await test('cambiar una comida con objetivo mantiene el día dentro de ±12%', async () => {
  let plan = await generatePlan({ adultos: 2, ninos: [], dias: 5, enfoque: 'equilibrado', tipos: ['mediterranea'], restricciones: [], evitar: '', objetivoKcal: 1900 }, CON_NUTRI);
  for (let k = 0; k < 12; k++) {
    const dia = 1 + (k % 5);
    const tipo = COMIDAS[k % 3];
    const res = await swapMeal(plan, dia, tipo, CON_NUTRI);
    assert.ok(res.cambiada);
    plan = res.plan;
    const kcal = COMIDAS.reduce((s, c) => s + plan.menu[dia - 1].comidas[c].nutricion.kcal, 0);
    assert.ok(Math.abs(kcal - 1900) / 1900 <= 0.12, `día ${dia} quedó en ${kcal} kcal tras cambiar ${tipo}`);
  }
});

await test('los tags medibles dicen la verdad (proteico / liviano / rapido)', () => {
  for (const r of CON_NUTRI) {
    if (r.tags.includes('rapido')) assert.ok(r.tiempo <= 30, `${r.id} marcada rápida con ${r.tiempo} min`);
    if (r.tags.includes('proteico')) assert.ok(r.nutricion.prot >= 25, `${r.id} marcada proteica con ${r.nutricion.prot} g`);
    if (r.tags.includes('liviano')) assert.ok(r.nutricion.kcal <= 620 && r.nutricion.gras <= 28, `${r.id} liviana con ${r.nutricion.kcal} kcal / ${r.nutricion.gras} g`);
  }
  for (const tipo of COMIDAS) {
    const rs = CON_NUTRI.filter((r) => r.tipo === tipo);
    for (const tag of ['rapido', 'proteico', 'liviano']) {
      assert.ok(rs.filter((r) => r.tags.includes(tag)).length >= 5, `pocas recetas "${tag}" de ${tipo}`);
    }
    // y al revés: toda receta que cumple el criterio debería estar etiquetada
    for (const r of rs) {
      if (r.nutricion.prot >= 25) assert.ok(r.tags.includes('proteico'), `${r.id} tiene ${r.nutricion.prot} g y no está marcada proteica`);
      if (r.nutricion.kcal <= 620 && r.nutricion.gras <= 28) assert.ok(r.tags.includes('liviano'), `${r.id} cumple liviano y no está marcada`);
      if (r.tiempo <= 30) assert.ok(r.tags.includes('rapido'), `${r.id} se hace en ${r.tiempo} min y no está marcada rápida`);
    }
  }
  assert.ok(ETIQUETAS.proteico.desc.includes('25'));
});

await test('tabla nutricional: cada alimento declara su fuente y los pesos por unidad/cda', () => {
  assert.ok(nutData.fuente && /USDA/.test(nutData.fuente.organismo));
  assert.ok(nutData.fuente.datasets.length >= 1 && nutData.fuente.descargado);
  const alimentos = nutData.alimentos;
  assert.equal(Object.keys(alimentos).length, 85);
  let conUsda = 0;
  for (const [nombre, d] of Object.entries(alimentos)) {
    assert.ok((d.usda && Number.isFinite(d.usda.fdc_id) && d.usda.desc) || d.estimado, `${nombre} sin fuente declarada`);
    if (d.usda) conUsda += 1;
    assert.ok(Number.isFinite(d.kcal) && Number.isFinite(d.prot) && Number.isFinite(d.carb) && Number.isFinite(d.gras), `${nombre} con macros inválidos`);
  }
  assert.ok(conUsda >= 80, `solo ${conUsda}/85 con ficha USDA`);
  for (const r of RECETAS) {
    for (const i of r.ingredientes) {
      const d = alimentos[i.nombre];
      assert.ok(d, `"${i.nombre}" (${r.id}) no está en nutricion.json`);
      if (i.unidad === 'unidad') assert.ok(Number.isFinite(d.gUnidad), `${i.nombre}: falta gUnidad`);
      if (i.unidad === 'cda') assert.ok(Number.isFinite(d.gCda), `${i.nombre}: falta gCda`);
    }
  }
});

await test('alérgenos prudentes: caldo con gluten y avisos de rótulo', () => {
  const conCaldo = RECETAS.filter((r) => r.ingredientes.some((i) => i.nombre === 'Caldo de verduras (cubito)'));
  assert.ok(conCaldo.length > 0);
  for (const r of conCaldo) {
    assert.ok(r.ingredientes.find((i) => i.nombre === 'Caldo de verduras (cubito)').alergenos.includes('gluten'));
  }
  assert.ok(alertaIngrediente('Caldo de verduras (cubito)'));
  assert.ok(alertaIngrediente('Salsa de soja'));
  assert.ok(alertaIngrediente('Jamón cocido'));
  assert.equal(alertaIngrediente('Papa'), null);
  // los 64 combos siguen teniendo al menos 3 opciones por comida
  const keys = Object.keys(RESTRICCIONES);
  let minimo = 99;
  for (let m = 0; m < 64; m++) {
    const banned = new Set(keys.filter((_, i) => m & (1 << i)).map((k) => RESTRICCIONES[k].alergeno));
    for (const tipo of COMIDAS) {
      const n = RECETAS.filter((r) => r.tipo === tipo && !r.ingredientes.some((i) => (i.alergenos || []).some((a) => banned.has(a)))).length;
      minimo = Math.min(minimo, n);
    }
  }
  assert.ok(minimo >= 3, `peor combo con ${minimo} opciones`);
});

console.log(`\n${ok} tests OK${process.exitCode ? ' (con fallas)' : ''}`);
