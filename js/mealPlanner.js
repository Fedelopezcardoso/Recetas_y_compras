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
 *   scaleIngredientes(receta, porciones) -> [{ nombre, cantidadEscalada, texto }]
 *   buildShoppingList(plan) -> [{ id, nombre, emoji, items:[{ key, nombre, texto }] }]
 *   construirPrompt(prefs) -> string           (para el swap a LLM)
 *   planDesdeJSON(data, prefs) -> Plan          (valida/normaliza respuesta LLM)
 *
 * ESQUEMA DEL PLAN (lo que devuelve generatePlan y lo que debe devolver el LLM)
 * {
 *   id, creado, dias, enfoque, tipos: [], restricciones: [], evitar: [],
 *   comensales: { adultos, ninos: [{edad}], porciones },
 *   menu: [ { dia: 1, comidas: { desayuno: <Receta>, almuerzo: <Receta>, cena: <Receta> } } ],
 *   avisos: []
 * }
 * RECETA = {
 *   id, tipo: 'desayuno'|'almuerzo'|'cena', nombre, tiempo: minutos,
 *   tags: ['economico'|'rapido'|'proteico'|'liviano'|'equilibrado'|'mealprep'],
 *   tipos: ['casera'|'argentina'|'mediterranea'|'asiatica'|'vegetariana'|'bajocarbo'],
 *   ingredientes: [{ nombre, cantidad, unidad, categoria, alergenos?: [], comprar?: false }],
 *   pasos: [ '...' ]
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
  economico: { nombre: 'Económico', emoji: '💰', desc: 'Gastar menos y rendir la compra' },
  rapido: { nombre: 'Rápido', emoji: '⚡', desc: 'Listo en menos de 30 min' },
  proteico: { nombre: 'Alto en proteína', emoji: '💪', desc: 'Proteína en cada comida' },
  liviano: { nombre: 'Liviano', emoji: '🥗', desc: 'Comidas suaves y digestivas' },
  equilibrado: { nombre: 'Equilibrado', emoji: '⚖️', desc: 'Variado y balanceado' },
  mealprep: { nombre: 'Meal prep', emoji: '🥡', desc: 'Cocinar y guardar porciones' },
};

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

  const avisos = [];
  const escasos = COMIDAS.filter((c) => pool[c].length < dias * 2);
  if (escasos.length) {
    avisos.push('Hay pocas recetas compatibles con tus filtros, así que algunas se van a repetir.');
  }
  if (tipos.length && COMIDAS.some((c) => !pool[c].some((r) => r.tipos.some((t) => tipos.includes(t))))) {
    avisos.push('Para alguna comida no había recetas de tu estilo preferido: mezclamos otros estilos.');
  }

  return {
    id: nuevoId(),
    creado: new Date().toISOString(),
    dias,
    enfoque,
    tipos,
    restricciones,
    evitar,
    comensales,
    menu,
    avisos,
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
  };

  const nueva = elegir(candidatos, ctx);
  if (!nueva) return { plan, cambiada: false };

  const nuevoPlan = {
    ...plan,
    menu: plan.menu.map((d) =>
      d.dia === dia ? { ...d, comidas: { ...d.comidas, [tipo]: nueva } } : d
    ),
  };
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

/** Consolida ingredientes de todo el plan sumando repetidos por unidad. */
export function buildShoppingList(plan) {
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

  const grupos = CATEGORIAS.map((c) => ({ ...c, items: [] }));
  for (const it of mapa.values()) {
    const grupo = grupos.find((g) => g.id === it.categoria) || grupos[grupos.length - 1];
    let texto = formatearCantidad(it.base, UNIDAD_BASE[it.familia]);
    // "67 cda" no sirve para comprar: sumamos el equivalente en ml/l (1 cda ≈ 15 ml)
    if (it.familia === 'cda' && it.base > 8) {
      texto += ` (≈ ${formatearCantidad(it.base * 15, 'ml')})`;
    }
    grupo.items.push({
      key: it.key,
      nombre: it.nombre,
      texto,
      veces: it.veces,
    });
  }
  for (const g of grupos) g.items.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return grupos.filter((g) => g.items.length);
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
    comensales,
    menu,
    avisos: ['Plan generado por IA: revisá ingredientes y alérgenos antes de comprar.'],
  };
}
