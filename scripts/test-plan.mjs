/* Tests del motor: node scripts/test-plan.mjs */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {
  porcionesEquivalentes, porcionNino, fmtNum, formatearCantidad, scaleIngredientes,
  filtrarRecetas, generatePlan, swapMeal, buildShoppingList,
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

console.log(`\n${ok} tests OK${process.exitCode ? ' (con fallas)' : ''}`);
