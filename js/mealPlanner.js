/* ============================================================================
 * mealPlanner.js — Motor de planificación de comidas
 * ----------------------------------------------------------------------------
 * Toda la lógica de negocio vive acá y NO toca el DOM. La UI sólo consume estas
 * funciones (todas async para que se puedan reemplazar por una llamada a un
 * LLM sin cambiar una línea de app.js).
 *
 * INTERFAZ PÚBLICA
 *   porcionesEquivalentes(comensales) -> number
 *   porcionNino(edad) -> number
 *   filtrarRecetas(recetas, prefs) -> { desayuno: [], almuerzo: [], cena: [] }
 *   generatePlan(prefs, recetas) -> Promise<Plan>
 *   swapMeal(plan, dia, tipo, recetas) -> Promise<{ plan, cambiada }>
 *   intercambiarComida(plan, diaA, diaB, tipo) -> { plan, cambiada }
 *   alertaIngrediente(nombre) -> string|null    (avisos de rótulo para procesados)
 *   scaleIngredientes(receta, porciones) -> [{ nombre, cantidadEscalada, texto }]
 *   buildShoppingList(plan) -> [{ id, nombre, emoji, items:[{ key, nombre, texto }] }]
 *   resumenHeladera(plan) -> [{ nombre, texto }]   (lo que ya tenés y no se compra)
 *   enriquecerRecetas(recetas, nutricion) -> recetas con .nutricion { kcal, prot, carb, gras }
 *   nutricionComida(receta, porciones) -> { kcal, prot, carb, gras }
 *   nutricionDia(diaObj, porciones) -> { kcal, prot, carb, gras }
 *   kcalDiaPromedio(plan) -> number                (por persona / porción)
 *   construirPrompt(prefs) -> string           (para el swap a LLM)
 *   planDesdeJSON(data, prefs) -> Plan          (valida/normaliza respuesta LLM)
 *
 * ESQUEMA DEL PLAN (lo que devuelve generatePlan y lo que debe devolver el LLM)
 * {
 *   id, creado, dias, enfoque, tipos: [], restricciones: [], evitar: [],
 *   heladera: [],   // ingredientes que el usuario ya tiene en casa
 *   objetivoKcal: 2000 | null,   // kcal por persona (porción equivalente) y por día
 *   balance: { objetivo, promedio, desvioMax, logrado, dias: [{ dia, kcal, desvio }] } | null,
 *   comensales: { adultos, ninos: [{edad}], porciones },
 *   menu: [ { dia: 1, comidas: { desayuno: <Receta>, almuerzo: <Receta>, cena: <Receta> } } ],
 *   avisos: []
 * }
 * RECETA = {
 *   id, tipo: 'desayuno'|'almuerzo'|'cena', nombre, tiempo: minutos,
 *   tags: ['economico'|'rapido'|'proteico'|'liviano'|'equilibrado'|'mealprep'],
 *   tipos: ['casera'|'argentina'|'mediterranea'|'asiatica'|'vegetariana'|'bajocarbo'],
 *   ingredientes: [{ nombre, cantidad, unidad, categoria, alergenos?: [], comprar?: false }],
 *   pasos: [ '...' ],
 *   nutricion?: { kcal, prot, carb, gras }   // por 1 porción equivalente (lo agrega enriquecerRecetas)
 * }
 * `cantidad` es SIEMPRE la base por adulto (1 porción equivalente): se multiplica
 * por comensales.porciones al mostrar y al armar la lista de compras.
 *
 * CÓMO CAMBIAR POR UN LLM (DeepSeek / Ollama):
 *   const plan = await fetch('/api/plan', { method:'POST', body: JSON.stringify({ prompt: construirPrompt(prefs) }) })
 *     .then(r => r.json()).then(data => planDesdeJSON(data, prefs));
 *   // ...y para "cambiar esta comida":
 *   // pedir al LLM una receta del mismo `tipo` que respete restricciones y reemplazarla.
 * ==========================================================================*/

export const COMIDAS = ['desayuno', 'almuerzo', 'cena'];

export const NOMBRE_COMIDA = { desayuno: 'Desayuno', almuerzo: 'Almuerzo', cena: 'Cena' };

export const ETIQUETAS = {
  // Criterios verificables (los chequea scripts/verificar-datos.mjs):
  //   rapido   -> tiempo <= 30 min
  //   proteico -> >= 25 g de proteína por porción
  //   liviano  -> <= 620 kcal y <= 28 g de grasa por porción
  // Editoriales (no medibles con los datos que tenemos):
  //   economico (no hay precios), equilibrado, mealprep
  economico: { nombre: 'Económico', emoji: '💰', desc: 'Ingredientes simples y baratos' },
  rapido: { nombre: 'Rápido', emoji: '⚡', desc: 'Listo en 30 min o menos' },
  proteico: { nombre: 'Alto en proteína', emoji: '💪', desc: '25 g de proteína o más por porción' },
  liviano: { nombre: 'Liviano', emoji: '🥗', desc: 'Hasta 620 kcal y 28 g de grasa' },
  equilibrado: { nombre: 'Equilibrado', emoji: '⚖️', desc: 'Variado, sin extremos' },
  mealprep: { nombre: 'Meal prep', emoji: '🥡', desc: 'Se conserva y recalienta bien' },
};

/**
 * Avisos de rótulo para procesados: el alérgeno no está garantizado por la receta
 * (depende de la marca). Se muestran al lado del ingrediente en la receta.
 */
export const ALERTAS = {
  'caldo de verduras (cubito)': 'Los cubitos comerciales suelen tener gluten y mucho sodio: si sos celíaco, usá uno sin TACC.',
  'salsa de soja': 'Si sos celíaco, usá tamari (soja sin trigo).',
  'chorizo': 'Algunas marcas agregan gluten o lactosa: revisá el rótulo.',
  'jamon cocido': 'Algunas marcas agregan gluten o lactosa: revisá el rótulo.',
  'mayonesa': 'Revisá que no tenga ingredientes no permitidos si hay alergia (lleva huevo).',
};

export function alertaIngrediente(nombre) {
  return ALERTAS[norm(nombre)] || null;
}

export const TIPOS_COMIDA = {
  casera: { nombre: 'Casera', emoji: '🏠' },
  argentina: { nombre: 'Argentina / Clásica', emoji: '🇦🇷' },
  mediterranea: { nombre: 'Mediterránea', emoji: '🫒' },
  asiatica: { nombre: 'Asiática', emoji: '🥢' },
  vegetariana: { nombre: 'Vegetariana', emoji: '🌱' },
  bajocarbo: { nombre: 'Baja en carbos', emoji: '🥑' },
};

export const RESTRICCIONES = {
  sin_tacc: { nombre: 'Sin TACC', emoji: '🌾', alergeno: 'gluten' },
  sin_lactosa: { nombre: 'Sin lactosa', emoji: '🥛', alergeno: 'lactosa' },
  sin_frutos_secos: { nombre: 'Sin frutos secos', emoji: '🥜', alergeno: 'frutos_secos' },
  sin_cerdo: { nombre: 'Sin cerdo', emoji: '🐖', alergeno: 'cerdo' },
  sin_mariscos: { nombre: 'Sin mariscos', emoji: '🦐', alergeno: 'mariscos' },
  sin_huevo: { nombre: 'Sin huevo', emoji: '🥚', alergeno: 'huevo' },
};

export const CATEGORIAS = [
  { id: 'verduleria', nombre: 'Verdulería', emoji: '🥬' },
  { id: 'carnes', nombre: 'Carnicería y Proteínas', emoji: '🥩' },
  { id: 'lacteos', nombre: 'Lácteos y Huevos', emoji: '🥚' },
  { id: 'almacen', nombre: 'Almacén y Secos', emoji: '🥫' },
  { id: 'panaderia', nombre: 'Panadería', emoji: '🥖' },
  { id: 'condimentos', nombre: 'Condimentos', emoji: '🧂' },
];

/* ------------------------------------------------------------------ utils */

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const clamp = (n, min, max) => Math.min(max, Math.max(min, Number.isFinite(+n) ? +n : min));

/** 1.5 -> "1,5"  2 -> "2" */
export function fmtNum(n) {
  const r = Math.round(n * 100) / 100;
  return Math.abs(r - Math.round(r)) < 1e-9
    ? String(Math.round(r))
    : r.toFixed(2).replace(/0$/, '').replace('.', ',');
}

/* ------------------------------------------------------- porciones / niños */

/** Porción equivalente de un niño según su edad. */
export function porcionNino(edad) {
  const e = clamp(edad, 0, 17);
  if (e <= 3) return 0.3;
  if (e <= 8) return 0.5;
  if (e <= 13) return 0.75;
  return 1;
}

export function rangoEdad(edad) {
  const e = clamp(edad, 0, 17);
  if (e <= 3) return { texto: '0–3 años', porcion: 0.3 };
  if (e <= 8) return { texto: '4–8 años', porcion: 0.5 };
  if (e <= 13) return { texto: '9–13 años', porcion: 0.75 };
  return { texto: '14+ años', porcion: 1 };
}

/** Adultos = 1.0, niños según edad. Devuelve cantidad de "porciones equivalentes". */
export function porcionesEquivalentes(comensales = {}) {
  const adultos = clamp(comensales.adultos ?? 1, 0, 20);
  const ninos = Array.isArray(comensales.ninos) ? comensales.ninos : [];
  const total = adultos + ninos.reduce((acc, n) => acc + porcionNino(n.edad), 0);
  return Math.round(total * 100) / 100;
}

/* ------------------------------------------------------------- redondeo */

/** Redondea una cantidad según la unidad para que sea comprable/cocinable. */
function redondear(valor, unidad) {
  switch (unidad) {
    case 'g':
    case 'ml':
      if (valor >= 100) return Math.round(valor / 10) * 10;
      if (valor >= 20) return Math.round(valor / 5) * 5;
      return Math.max(1, Math.round(valor));
    case 'kg':
    case 'l':
      return Math.round(valor * 100) / 100;
    case 'unidad':
      return Math.max(1, Math.ceil(valor - 1e-9));
    case 'cda':
      return Math.max(0.5, Math.round(valor * 2) / 2);
    default:
      return Math.round(valor * 100) / 100;
  }
}

/** "250 g", "1,5 kg", "3 unidades", "1,5 cda" */
export function formatearCantidad(cantidad, unidad) {
  if ((unidad === 'g' || unidad === 'ml') && cantidad >= 1000) {
    return `${fmtNum(Math.round((cantidad / 1000) * 100) / 100)} ${unidad === 'g' ? 'kg' : 'l'}`;
  }
  const n = redondear(cantidad, unidad);
  if (unidad === 'unidad') return `${fmtNum(n)} ${n === 1 ? 'unidad' : 'unidades'}`;
  return `${fmtNum(n)} ${unidad}`;
}

/* ------------------------------------------------------------- filtrado */

/**
 * Recorta el banco según restricciones (HARD: nunca se relajan) e ingredientes
 * a evitar. Devuelve las recetas agrupadas por tipo de comida.
 */
export function filtrarRecetas(recetas, prefs = {}) {
  const prohibidos = new Set(
    (prefs.restricciones || []).map((r) => RESTRICCIONES[r] && RESTRICCIONES[r].alergeno).filter(Boolean)
  );
  const evitarRaw = Array.isArray(prefs.evitar) ? prefs.evitar : String(prefs.evitar || '').split(',');
  const evitar = evitarRaw.map(norm).filter((t) => t.length >= 2);

  const permitida = (r) => {
    for (const ing of r.ingredientes || []) {
      if ((ing.alergenos || []).some((a) => prohibidos.has(a))) return false;
      const nombre = norm(ing.nombre);
      for (const t of evitar) if (nombre.includes(t)) return false;
    }
    if (evitar.length) {
      const nombreReceta = norm(r.nombre);
      for (const t of evitar) if (nombreReceta.includes(t)) return false;
    }
    return true;
  };

  const out = { desayuno: [], almuerzo: [], cena: [] };
  for (const r of recetas) {
    if (out[r.tipo] && permitida(r)) out[r.tipo].push(r);
  }
  return out;
}

/* ------------------------------------------------------------- selección */

function puntaje(r, ctx) {
  let p = Math.random() * 2; // variedad
  if (ctx.tipos.length && r.tipos.some((t) => ctx.tipos.includes(t))) p += 4;
  // La mediterránea es la opción recomendada (más sana): bonus extra cuando está elegida.
  if (ctx.tipos.includes('mediterranea') && r.tipos.includes('mediterranea')) p += 1.5;
  if (r.tags.includes(ctx.enfoque)) p += 3;
  if (ctx.enfoque === 'rapido' && r.tiempo <= 30) p += 2;
  if (ctx.tiempoMax && r.tiempo <= ctx.tiempoMax) p += 1;
  // Aprovechar lo que ya hay en la heladera: cuantos más ingredientes, mejor.
  if (ctx.heladera && ctx.heladera.size) {
    let enCasa = 0;
    for (const ing of r.ingredientes || []) if (ctx.heladera.has(norm(ing.nombre))) enCasa += 1;
    if (enCasa) p += Math.min(4, enCasa * 1.2);
  }
  // Objetivo calórico por persona y por día (opcional)
  if (ctx.objetivoDia && r.nutricion) {
    const desvio = Math.abs(ctx.baseDia + r.nutricion.kcal - ctx.objetivoDia) / ctx.objetivoDia;
    if (desvio <= 0.05) p += 6;
    else if (desvio <= 0.10) p += 4;
    else if (desvio <= 0.15) p += 2;
  }
  return p;
}

function cumpleEnfoque(r, enfoque) {
  if (!enfoque) return true;
  return r.tags.includes(enfoque) || (enfoque === 'rapido' && r.tiempo <= 30);
}

/**
 * Elige una receta de `pool` (ya filtrado por restricciones y tipo de comida).
 * Jerarquía: restricciones/evitados (nunca se relajan, ya están aplicados al
 * pool) > estilo de cocina > enfoque > variedad.
 * Orden: tipo+enfoque -> tipo -> enfoque -> cualquiera -> repetir.
 * El "tipo de comida" se relaja antes de fallar, pero recién después de agotar
 * todas las recetas del estilo elegido: así una preferencia fuerte (vegetariana,
 * mediterránea) no se pierde por un simple tag de enfoque.
 */
function elegir(pool, ctx) {
  const recientes = ctx.recientes || new Set();
  const libres = pool.filter((r) => !ctx.usados.has(r.id) && !recientes.has(r.id));
  const cumpleTipo = (r) => ctx.tipos.length > 0 && r.tipos.some((t) => ctx.tipos.includes(t));

  const etapas = [];
  if (ctx.tipos.length) {
    etapas.push(libres.filter((r) => cumpleTipo(r) && cumpleEnfoque(r, ctx.enfoque)));
    etapas.push(libres.filter(cumpleTipo)); // se agota el estilo elegido antes de soltarlo
  }
  etapas.push(libres.filter((r) => cumpleEnfoque(r, ctx.enfoque)));
  etapas.push(libres);
  etapas.push(pool.filter((r) => !recientes.has(r.id))); // permitir repetidas viejas
  etapas.push(pool);

  for (const etapa of etapas) {
    if (!etapa.length) continue;
    const orden = etapa.map((r) => ({ r, p: puntaje(r, ctx) })).sort((a, b) => b.p - a.p);
    const techo = orden[0].p;
    const top = orden.filter((o) => o.p >= techo - 1.2);
    return top[Math.floor(Math.random() * top.length)].r;
  }
  return null;
}

/* --------------------------------------------------------- generar plan */

function nuevoId(prefijo = 'plan') {
  return `${prefijo}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

/**
 * Genera un plan completo. ASYNC a propósito: cambiarlo por un LLM es
 * reemplazar el cuerpo por un fetch que devuelva el mismo esquema.
 */
export async function generatePlan(prefs, recetas) {
  const adultos = clamp(prefs.adultos ?? 2, 1, 12);
  const ninos = (prefs.ninos || []).map((n) => ({ edad: clamp(n.edad, 0, 17) }));
  const dias = clamp(prefs.dias ?? 5, 1, 14);
  const enfoque = ETIQUETAS[prefs.enfoque] ? prefs.enfoque : 'equilibrado';
  const tipos = (prefs.tipos || []).filter((t) => TIPOS_COMIDA[t]);
  const restricciones = (prefs.restricciones || []).filter((r) => RESTRICCIONES[r]);
  const evitarRaw = Array.isArray(prefs.evitar) ? prefs.evitar : String(prefs.evitar || '').split(',');
  const evitar = evitarRaw.map((t) => String(t).trim()).filter((t) => t.length >= 2);

  const comensales = { adultos, ninos, porciones: porcionesEquivalentes({ adultos, ninos }) };
  const pool = filtrarRecetas(recetas, { restricciones, evitar });
  // "Lo que tengo en la heladera": nombres exactos de ingredientes que el usuario ya tiene.
  const heladera = [...new Set((Array.isArray(prefs.heladera) ? prefs.heladera : []).map((h) => String(h).trim()).filter(Boolean))];

  const faltan = COMIDAS.filter((c) => !pool[c].length);
  if (faltan.length) {
    const lista = faltan.map((c) => NOMBRE_COMIDA[c].toLowerCase()).join(', ');
    throw new Error(`No hay recetas para ${lista} que cumplan esas restricciones. Probá quitar alguna.`);
  }

  const ctx = {
    usados: new Set(),
    recientes: { desayuno: [], almuerzo: [], cena: [] },
    enfoque,
    tipos,
    heladera: new Set(heladera.map(norm)),
  };

  const menu = [];
  for (let dia = 1; dia <= dias; dia++) {
    const comidas = {};
    for (const tipo of COMIDAS) {
      const r = elegir(pool[tipo], {
        ...ctx,
        recientes: new Set(ctx.recientes[tipo].slice(-2)), // no repetir en los últimos 2 días
      });
      comidas[tipo] = r;
      ctx.usados.add(r.id);
      ctx.recientes[tipo].push(r.id);
    }
    menu.push({ dia, comidas });
  }

  // Objetivo calórico por persona y por día (opcional)
  const objetivoRaw = prefs.objetivoKcal;
  const objetivoKcal = objetivoRaw === null || objetivoRaw === undefined || objetivoRaw === ''
    ? null
    : (Number.isFinite(+objetivoRaw) && +objetivoRaw >= 800 && +objetivoRaw <= 5000 ? Math.round(+objetivoRaw) : null);
  const balance = objetivoKcal ? balancearMenu(menu, pool, { objetivo: objetivoKcal }) : null;

  const avisos = [];
  const escasos = COMIDAS.filter((c) => pool[c].length < dias * 2);
  if (escasos.length) {
    avisos.push('Hay pocas recetas compatibles con tus filtros, así que algunas se van a repetir.');
  }
  if (tipos.length && COMIDAS.some((c) => !pool[c].some((r) => r.tipos.some((t) => tipos.includes(t))))) {
    avisos.push('Para alguna comida no había recetas de tu estilo preferido: mezclamos otros estilos.');
  }
  if (balance && balance.sinDatos) {
    avisos.push('No pudimos ajustar el objetivo calórico porque faltan datos nutricionales de las recetas.');
  } else if (balance && !balance.logrado) {
    avisos.push(`No llega a ${objetivoKcal} kcal/día con el banco actual y tus filtros: quedó en ~${balance.promedio} kcal/día.`);
  } else if (balance && balance.repeticionesExtra > 0) {
    avisos.push('Para acercarnos al objetivo calórico repetimos algunas recetas.');
  }

  return {
    id: nuevoId(),
    creado: new Date().toISOString(),
    dias,
    enfoque,
    tipos,
    restricciones,
    evitar,
    heladera,
    objetivoKcal,
    balance,
    comensales,
    menu,
    avisos,
  };
}

/* ------------------------------------------------- objetivo calórico */

const kcalDe = (r) => (r && r.nutricion && Number.isFinite(r.nutricion.kcal) ? r.nutricion.kcal : null);

/**
 * Ajusta el menú ya generado para acercar cada día al objetivo calórico
 * (por persona / porción equivalente). Sólo cambia recetas por otras del mismo
 * tipo que ya pasaron los filtros duros, así que restricciones y evitados no se
 * tocan. Fase 1 usa recetas que no están en el plan; fase 2 permite repetir
 * (nunca en días adyacentes ni dos veces el mismo día) si hace falta.
 */
function balancearMenu(menu, pool, { objetivo, soloDias = null, protege = null }) {
  const info = { objetivo, logrado: false, promedio: 0, desvioMax: 0, dias: [], repeticionesExtra: 0 };
  if (!objetivo) return null;
  const todosConDatos = menu.every((d) => COMIDAS.every((c) => kcalDe(d.comidas[c]) !== null));
  if (!todosConDatos) return { ...info, sinDatos: true };

  const tolerancia = Math.max(45, Math.round(objetivo * 0.05));
  const candidatos = {};
  for (const c of COMIDAS) candidatos[c] = pool[c].filter((r) => kcalDe(r) !== null);
  const usos = new Map();
  for (const d of menu) for (const c of COMIDAS) usos.set(d.comidas[c].id, (usos.get(d.comidas[c].id) || 0) + 1);

  const kcalDia = (d) => COMIDAS.reduce((s, c) => s + kcalDe(d.comidas[c]), 0);

  for (const dia of menu) {
    if (soloDias && !soloDias.includes(dia.dia)) continue;
    for (const fase of [1, 2]) {
      for (let paso = 0; paso < 14; paso++) {
        const actual = kcalDia(dia);
        const desvio = Math.abs(actual - objetivo);
        if (desvio <= tolerancia) break;

        let mejor = null;
        for (const c of COMIDAS) {
          // no tocamos la comida que el usuario acaba de elegir a mano
          if (protege && protege.dia === dia.dia && protege.tipo === c) continue;
          const recetaActual = dia.comidas[c];
          const kcalActual = kcalDe(recetaActual);
          for (const cand of candidatos[c]) {
            if (cand.id === recetaActual.id) continue;
            const usada = usos.get(cand.id) || 0;
            if (fase === 1 && usada > 0) continue;
            if (fase === 2) {
              if (COMIDAS.some((x) => dia.comidas[x].id === cand.id && x !== c)) continue;
              const vecinos = menu.filter((d) => Math.abs(d.dia - dia.dia) === 1);
              if (vecinos.some((v) => v.comidas[c].id === cand.id)) continue;
            }
            const nuevo = actual - kcalActual + kcalDe(cand);
            const d2 = Math.abs(nuevo - objetivo);
            if (d2 < desvio - 12 && (!mejor || d2 < mejor.d2)) mejor = { c, cand, d2, usada };
          }
        }
        if (!mejor) break;
        if (mejor.usada > 0) info.repeticionesExtra += 1;
        const vieja = dia.comidas[mejor.c].id;
        usos.set(vieja, Math.max(0, (usos.get(vieja) || 1) - 1));
        usos.set(mejor.cand.id, (usos.get(mejor.cand.id) || 0) + 1);
        dia.comidas = { ...dia.comidas, [mejor.c]: mejor.cand };
      }
      if (Math.abs(kcalDia(dia) - objetivo) <= tolerancia) break;
    }
  }

  Object.assign(info, resumenBalance(menu, objetivo));
  info.repeticionesExtra = info.repeticionesExtra || 0;
  return info;
}

/** Resumen (sin mutar) de qué tan cerca quedó cada día del objetivo. */
export function resumenBalance(menu, objetivo) {
  let suma = 0;
  let desvioMax = 0;
  const dias = [];
  for (const d of menu) {
    const kcal = Math.round(COMIDAS.reduce((s, c) => s + (kcalDe(d.comidas[c]) || 0), 0));
    const desvio = Math.round(((kcal - objetivo) / objetivo) * 1000) / 10;
    dias.push({ dia: d.dia, kcal, desvio });
    suma += kcal;
    desvioMax = Math.max(desvioMax, Math.abs(desvio));
  }
  return {
    objetivo,
    promedio: Math.round(suma / menu.length),
    desvioMax: Math.round(desvioMax * 10) / 10,
    logrado: desvioMax <= 10,
    dias,
  };
}

/**
 * Rota UNA comida puntual manteniendo el resto del plan.
 * Respeta restricciones/evitados (hard) y prefiere recetas no usadas todavía.
 */
export async function swapMeal(plan, dia, tipo, recetas) {
  if (!COMIDAS.includes(tipo)) return { plan, cambiada: false };
  const diaObj = plan.menu.find((d) => d.dia === dia);
  if (!diaObj) return { plan, cambiada: false };
  const actual = diaObj.comidas[tipo];

  const pool = filtrarRecetas(recetas, plan);
  const candidatos = pool[tipo].filter((r) => r.id !== (actual && actual.id));
  if (!candidatos.length) return { plan, cambiada: false };

  const usados = new Set();
  for (const d of plan.menu) for (const c of COMIDAS) {
    const r = d.comidas[c];
    if (r && r.id !== (actual && actual.id)) usados.add(r.id);
  }

  const ctx = {
    usados,
    recientes: new Set(actual ? [actual.id] : []),
    enfoque: plan.enfoque,
    tipos: plan.tipos && plan.tipos.length ? plan.tipos : (actual && actual.tipos) || [],
    heladera: heladeraSet(plan),
    // si el plan tiene objetivo calórico, preferimos sustitutos que no lo rompan
    objetivoDia: plan.objetivoKcal || null,
    baseDia: plan.objetivoKcal
      ? COMIDAS.reduce((s, c) => s + (kcalDe(diaObj.comidas[c]) || 0), 0) - (kcalDe(actual) || 0)
      : 0,
  };

  const nueva = elegir(candidatos, ctx);
  if (!nueva) return { plan, cambiada: false };

  const nuevoPlan = {
    ...plan,
    menu: plan.menu.map((d) =>
      d.dia === dia ? { ...d, comidas: { ...d.comidas, [tipo]: nueva } } : d
    ),
  };
  // Si hay objetivo calórico, ajustamos las otras dos comidas de ese día
  // (nunca la que el usuario acaba de elegir) para no romper el objetivo.
  if (nuevoPlan.objetivoKcal) {
    balancearMenu(nuevoPlan.menu, pool, { objetivo: nuevoPlan.objetivoKcal, soloDias: [dia], protege: { dia, tipo } });
    nuevoPlan.balance = resumenBalance(nuevoPlan.menu, nuevoPlan.objetivoKcal);
  }
  return { plan: nuevoPlan, cambiada: true };
}

/* ------------------------------------------------------- escalado / lista */

/** Ingredientes de una receta escalados a `porciones` equivalentes. */
export function scaleIngredientes(receta, porciones) {
  return (receta.ingredientes || []).map((ing) => {
    const cantidadEscalada = ing.cantidad * porciones;
    return {
      ...ing,
      cantidadEscalada,
      texto: formatearCantidad(cantidadEscalada, ing.unidad),
    };
  });
}

const FAMILIA = { g: 'peso', kg: 'peso', ml: 'vol', l: 'vol', unidad: 'unidad', cda: 'cda' };
const UNIDAD_BASE = { peso: 'g', vol: 'ml', unidad: 'unidad', cda: 'cda' };

function aBase(cantidad, unidad) {
  if (unidad === 'kg' || unidad === 'l') return cantidad * 1000;
  return cantidad;
}

/** Consolida TODOS los ingredientes del plan (sumando repetidos por unidad). */
function consolidar(plan) {
  const porciones = plan.comensales.porciones;
  const mapa = new Map();

  for (const dia of plan.menu) {
    for (const tipo of COMIDAS) {
      const receta = dia.comidas[tipo];
      if (!receta) continue;
      for (const ing of receta.ingredientes || []) {
        if (ing.comprar === false) continue;
        const familia = FAMILIA[ing.unidad] || 'unidad';
        const key = `${ing.categoria}|${norm(ing.nombre)}|${familia}`;
        const base = aBase(ing.cantidad * porciones, ing.unidad);
        const prev = mapa.get(key);
        if (prev) {
          prev.base += base;
          prev.veces += 1;
        } else {
          mapa.set(key, {
            key,
            nombre: ing.nombre,
            categoria: ing.categoria,
            familia,
            base,
            veces: 1,
          });
        }
      }
    }
  }
  return mapa;
}

function textoItem(it) {
  let texto = formatearCantidad(it.base, UNIDAD_BASE[it.familia]);
  // "67 cda" no sirve para comprar: sumamos el equivalente en ml/l (1 cda ≈ 15 ml)
  if (it.familia === 'cda' && it.base > 8) {
    texto += ` (≈ ${formatearCantidad(it.base * 15, 'ml')})`;
  }
  return texto;
}

const heladeraSet = (plan) => new Set((plan.heladera || []).map(norm));

/**
 * Lista de compras consolidada y agrupada por categoría.
 * Lo que está en `plan.heladera` (lo que el usuario ya tiene en casa) NO se incluye.
 */
export function buildShoppingList(plan) {
  const enCasa = heladeraSet(plan);
  const grupos = CATEGORIAS.map((c) => ({ ...c, items: [] }));

  for (const it of consolidar(plan).values()) {
    if (enCasa.has(norm(it.nombre))) continue;
    const grupo = grupos.find((g) => g.id === it.categoria) || grupos[grupos.length - 1];
    grupo.items.push({
      key: it.key,
      nombre: it.nombre,
      texto: textoItem(it),
      veces: it.veces,
    });
  }
  for (const g of grupos) g.items.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return grupos.filter((g) => g.items.length);
}

/** Lo que hay en la heladera y el plan usa: se muestra aparte y no se compra. */
export function resumenHeladera(plan) {
  const enCasa = heladeraSet(plan);
  if (!enCasa.size) return [];
  const out = [];
  for (const it of consolidar(plan).values()) {
    if (enCasa.has(norm(it.nombre))) {
      out.push({ nombre: it.nombre, texto: textoItem(it), categoria: it.categoria });
    }
  }
  return out.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/** Intercambia la misma comida entre dos días (mover, sin perder el plan). */
export function intercambiarComida(plan, diaA, diaB, tipo) {
  if (!COMIDAS.includes(tipo) || diaA === diaB) return { plan, cambiada: false };
  const a = plan.menu.find((d) => d.dia === diaA);
  const b = plan.menu.find((d) => d.dia === diaB);
  if (!a || !b) return { plan, cambiada: false };
  const ra = a.comidas[tipo];
  const rb = b.comidas[tipo];
  if (!ra || !rb || ra.id === rb.id) return { plan, cambiada: false };
  return {
    plan: {
      ...plan,
      menu: plan.menu.map((d) => {
        if (d.dia === diaA) return { ...d, comidas: { ...d.comidas, [tipo]: rb } };
        if (d.dia === diaB) return { ...d, comidas: { ...d.comidas, [tipo]: ra } };
        return d;
      }),
    },
    cambiada: true,
  };
}

/* ------------------------------------------------------------ nutrición */

const PESO_POR_UNIDAD = 100; // fallback si el alimento no declara gUnidad
const PESO_POR_CDA = 15;

/** Acepta { alimentos: {...} } o el mapa directo; indexa por nombre normalizado. */
function indexarNutricion(nutricion) {
  const fuente = nutricion && nutricion.alimentos ? nutricion.alimentos : nutricion || {};
  const idx = new Map();
  for (const [nombre, datos] of Object.entries(fuente)) idx.set(norm(nombre), datos);
  return idx;
}

function gramosDeIngrediente(ing, datos) {
  switch (ing.unidad) {
    case 'g': return ing.cantidad;
    case 'kg': return ing.cantidad * 1000;
    case 'ml': return ing.cantidad;
    case 'l': return ing.cantidad * 1000;
    case 'unidad': return ing.cantidad * ((datos && datos.gUnidad) || PESO_POR_UNIDAD);
    case 'cda': return ing.cantidad * ((datos && datos.gCda) || PESO_POR_CDA);
    default: return ing.cantidad;
  }
}

/** Nutrición de una receta para 1 porción equivalente (las cantidades base). */
export function calcularNutricion(receta, nutricion) {
  const idx = nutricion instanceof Map ? nutricion : indexarNutricion(nutricion);
  let kcal = 0; let prot = 0; let carb = 0; let gras = 0;
  const faltantes = [];
  for (const ing of receta.ingredientes || []) {
    const datos = idx.get(norm(ing.nombre));
    if (!datos) { faltantes.push(ing.nombre); continue; }
    const c = gramosDeIngrediente(ing, datos) / 100;
    kcal += (datos.kcal || 0) * c;
    prot += (datos.prot || 0) * c;
    carb += (datos.carb || 0) * c;
    gras += (datos.gras || 0) * c;
  }
  return {
    kcal: Math.round(kcal),
    prot: Math.round(prot),
    carb: Math.round(carb),
    gras: Math.round(gras),
    faltantes,
  };
}

/** Devuelve una copia del banco con `.nutricion` (por porción) en cada receta. */
export function enriquecerRecetas(recetas, nutricion) {
  const idx = indexarNutricion(nutricion);
  return recetas.map((r) => {
    const { faltantes, ...nutricionReceta } = calcularNutricion(r, idx);
    return { ...r, nutricion: nutricionReceta, _sinDatos: faltantes };
  });
}

export function nutricionComida(receta, porciones) {
  const n = receta && receta.nutricion;
  if (!n) return null;
  return {
    kcal: Math.round(n.kcal * porciones),
    prot: Math.round(n.prot * porciones),
    carb: Math.round(n.carb * porciones),
    gras: Math.round(n.gras * porciones),
  };
}

/** Totales por persona (1 porción equivalente) de un día del plan. */
export function nutricionDia(diaObj, porciones) {
  let kcal = 0; let prot = 0; let carb = 0; let gras = 0;
  let conDatos = false;
  for (const tipo of COMIDAS) {
    const r = diaObj.comidas[tipo];
    const n = r && r.nutricion;
    if (!n) continue;
    conDatos = true;
    kcal += n.kcal; prot += n.prot; carb += n.carb; gras += n.gras;
  }
  if (!conDatos) return null;
  const p = porciones || 1;
  return { kcal: Math.round(kcal), prot: Math.round(prot), carb: Math.round(carb), gras: Math.round(gras), totalPorciones: Math.round(kcal * p) };
}

/** Promedio de kcal por persona y por día del plan (para el resumen). */
export function kcalDiaPromedio(plan) {
  if (!plan || !plan.menu || !plan.menu.length) return null;
  let suma = 0; let dias = 0;
  for (const d of plan.menu) {
    const n = nutricionDia(d);
    if (n) { suma += n.kcal; dias += 1; }
  }
  return dias ? Math.round(suma / dias) : null;
}

/* ------------------------------------------------------- integración LLM */

/** Prompt listo para mandar a DeepSeek/Ollama y obtener el ESQUEMA del plan. */
export function construirPrompt(prefs) {
  const comensales = {
    adultos: clamp(prefs.adultos ?? 2, 1, 12),
    ninos: (prefs.ninos || []).map((n) => ({ edad: clamp(n.edad, 0, 17) })),
  };
  const porciones = porcionesEquivalentes(comensales);
  return [
    'Sos un nutricionista que arma planes de comidas caseros argentinos.',
    'Devolvé SOLO JSON válido, sin markdown, con este esquema:',
    '{"menu":[{"dia":1,"comidas":{"desayuno":RECETA,"almuerzo":RECETA,"cena":RECETA}}]}',
    'RECETA = {"id":string,"tipo":"desayuno|almuerzo|cena","nombre":string,"tiempo":minutos,',
    '  "tags":["economico|rapido|proteico|liviano|equilibrado|mealprep"],',
    '  "tipos":["casera|argentina|mediterranea|asiatica|vegetariana|bajocarbo"],',
    '  "ingredientes":[{"nombre":string,"cantidad":number,"unidad":"g|kg|ml|l|unidad|cda",',
    '    "categoria":"verduleria|carnes|lacteos|almacen|panaderia|condimentos","alergenos":["gluten|lactosa|frutos_secos|cerdo|mariscos|huevo"]}],',
    '  "pasos":[string]}',
    '`cantidad` es por porción equivalente (1 adulto).',
    `Parámetros: días=${clamp(prefs.dias ?? 5, 1, 14)}, enfoque=${prefs.enfoque || 'equilibrado'},`,
    `estilos=${(prefs.tipos || []).join(', ') || 'libre'}, restricciones=${(prefs.restricciones || []).join(', ') || 'ninguna'},`,
    `evitar=${(Array.isArray(prefs.evitar) ? prefs.evitar : String(prefs.evitar || '').split(',')).join(', ') || 'nada'},`,
    `heladera (ya lo tengo en casa, priorizar)=${(prefs.heladera || []).join(', ') || 'nada'},`,
    `porciones equivalentes=${porciones}.`,
    'No repitas la misma receta en días consecutivos ni en la misma comida.',
  ].join('\n');
}

/** Normaliza y valida una respuesta de LLM al esquema interno de Plan. */
export function planDesdeJSON(data, prefs) {
  if (!data || !Array.isArray(data.menu) || !data.menu.length) {
    throw new Error('La respuesta del LLM no tiene el formato esperado (falta "menu").');
  }
  const adultos = clamp(prefs.adultos ?? 2, 1, 12);
  const ninos = (prefs.ninos || []).map((n) => ({ edad: clamp(n.edad, 0, 17) }));
  const comensales = { adultos, ninos, porciones: porcionesEquivalentes({ adultos, ninos }) };

  const menu = data.menu.map((d, i) => {
    const dia = Number(d.dia) || i + 1;
    const comidas = {};
    for (const tipo of COMIDAS) {
      const r = d.comidas && d.comidas[tipo];
      if (!r || !Array.isArray(r.ingredientes) || !Array.isArray(r.pasos)) {
        throw new Error(`Falta la receta de ${tipo} en el día ${dia}.`);
      }
      comidas[tipo] = {
        id: r.id || `${tipo}-llm-${dia}`,
        tipo,
        nombre: String(r.nombre || 'Receta'),
        tiempo: Number(r.tiempo) || 20,
        tags: Array.isArray(r.tags) ? r.tags.filter((t) => ETIQUETAS[t]) : [],
        tipos: Array.isArray(r.tipos) ? r.tipos.filter((t) => TIPOS_COMIDA[t]) : [],
        ingredientes: r.ingredientes.map((ing) => ({
          nombre: String(ing.nombre),
          cantidad: Number(ing.cantidad) || 1,
          unidad: ing.unidad || 'unidad',
          categoria: ing.categoria || 'almacen',
          alergenos: Array.isArray(ing.alergenos) ? ing.alergenos : [],
        })),
        pasos: r.pasos.map(String),
      };
    }
    return { dia, comidas };
  });

  return {
    id: nuevoId('llm'),
    creado: new Date().toISOString(),
    dias: menu.length,
    enfoque: ETIQUETAS[prefs.enfoque] ? prefs.enfoque : 'equilibrado',
    tipos: (prefs.tipos || []).filter((t) => TIPOS_COMIDA[t]),
    restricciones: (prefs.restricciones || []).filter((r) => RESTRICCIONES[r]),
    evitar: (Array.isArray(prefs.evitar) ? prefs.evitar : String(prefs.evitar || '').split(','))
      .map((t) => String(t).trim())
      .filter((t) => t.length >= 2),
    heladera: (Array.isArray(prefs.heladera) ? prefs.heladera : []).map((h) => String(h).trim()).filter(Boolean),
    objetivoKcal: Number.isFinite(+prefs.objetivoKcal) && +prefs.objetivoKcal >= 800 ? Math.round(+prefs.objetivoKcal) : null,
    balance: null,
    comensales,
    menu,
    avisos: ['Plan generado por IA: revisá ingredientes y alérgenos antes de comprar.'],
  };
}
