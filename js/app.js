/* ============================================================================
 * app.js — UI del Planificador de comida (wizard + resultados)
 * ==========================================================================*/
import {
  COMIDAS, NOMBRE_COMIDA, ETIQUETAS, TIPOS_COMIDA, RESTRICCIONES, CATEGORIAS,
  generatePlan, swapMeal, intercambiarComida, buildShoppingList, resumenHeladera, filtrarRecetas,
  scaleIngredientes, enriquecerRecetas, nutricionComida, nutricionDia, kcalDiaPromedio, alertaIngrediente,
  porcionesEquivalentes, porcionNino, rangoEdad, fmtNum,
} from './mealPlanner.js';

const LS_KEY = 'mealplanner.v1';
const RECETAS_URL = './data/recipes.json';
const NUTRICION_URL = './data/nutricion.json';
const NS = 'http://www.w3.org/2000/svg';
const PASOS = 6;

let RECETAS = [];
let NUTRICION = null;
let INGREDIENTES = [];   // [{nombre, categoria}] para el picker de la heladera
let estado = estadoInicial();
let modal = null;        // { tipo:'receta', dia, comida } | { tipo:'nuevo' }
let ultimoPasoRender = null;
let toastTimer = null;
let heladeraAbierta = false;

const norm = (s) => String(s ?? '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

function estadoInicial() {
  return {
    vista: 'wizard',
    paso: 1,
    respuestas: {
      adultos: 2,
      hayNinos: false,
      ninos: [],
      dias: 5,
      enfoque: 'equilibrado',
      tipos: ['mediterranea'], // la más sana: viene marcada por defecto
      restricciones: [],
      evitar: '',
      objetivoKcal: null,      // kcal por persona y por día (null = sin objetivo)
      heladera: [],            // "lo que tengo en la heladera": nombres de ingredientes
    },
    plan: null,
    checks: {},
    tab: 'menu',
  };
}

/* ------------------------------------------------------------------ utils */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/* Imágenes generadas con IA (assets/img/*.webp): reemplazan a los emojis grandes */
const IMG = './assets/img/';
const img = (nombre, cls = '', alt = '') =>
  `<img class="${cls}" src="${IMG}${nombre}.webp" alt="${esc(alt)}" loading="lazy" decoding="async">`;
/* Imagen propia de cada receta; si todavía no existe, cae a la foto genérica de su tipo de comida */
const imgReceta = (r, cls = '', alt = '', eager = false) =>
  `<img class="${cls}" src="${IMG}recetas/${esc(r.id)}.webp" data-fallback="${IMG}meal-${r.tipo}.webp" alt="${esc(alt)}" loading="${eager ? 'eager' : 'lazy'}" decoding="async">`;

function guardar() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ v: 1, ...estado }));
  } catch (e) { /* modo privado / cuota llena: seguimos sin persistir */ }
}

function cargar() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return;
    const base = estadoInicial();
    estado = {
      ...base,
      ...data,
      respuestas: { ...base.respuestas, ...(data.respuestas || {}) },
      checks: data.checks && typeof data.checks === 'object' ? data.checks : {},
    };
    if (!Array.isArray(estado.respuestas.ninos)) estado.respuestas.ninos = [];
    if (!Array.isArray(estado.respuestas.tipos)) estado.respuestas.tipos = [];
    if (!Array.isArray(estado.respuestas.restricciones)) estado.respuestas.restricciones = [];
    if (!Array.isArray(estado.respuestas.heladera)) estado.respuestas.heladera = [];
    estado.respuestas.objetivoKcal = (Number.isFinite(+estado.respuestas.objetivoKcal) && +estado.respuestas.objetivoKcal >= 1200)
      ? Math.min(3500, Math.round(+estado.respuestas.objetivoKcal / 10) * 10)
      : null;
    if (estado.plan && !Array.isArray(estado.plan.heladera)) estado.plan.heladera = estado.respuestas.heladera.slice();
    estado.respuestas.hayNinos = estado.respuestas.ninos.length > 0;
    estado.respuestas.adultos = Math.min(12, Math.max(1, Number(estado.respuestas.adultos) || 2));
    estado.respuestas.dias = Math.min(14, Math.max(1, Number(estado.respuestas.dias) || 5));
    estado.paso = estado.plan ? 1 : Math.min(PASOS, Math.max(1, Number(estado.paso) || 1));
    estado.vista = estado.plan ? 'resultados' : 'wizard';
    if (estado.tab !== 'lista') estado.tab = 'menu';
  } catch (e) { estado = estadoInicial(); }
}

function toast(msg) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
}

/* --------------------------------------------------------------- render */

function render() {
  const app = $('#app');
  app.className = estado.vista === 'resultados' && estado.plan ? 'vista-resultados' : 'vista-wizard';
  app.innerHTML = estado.vista === 'resultados' && estado.plan ? htmlResultados() : htmlWizard();
  if (estado.vista === 'wizard' && estado.paso === 1) syncPaso1();
  renderModal();
}

function htmlWizard() {
  const paso = estado.paso;
  const esNuevo = ultimoPasoRender !== paso;
  ultimoPasoRender = paso;
  const contenido = paso === 1 ? paso1()
    : paso === 2 ? paso2()
    : paso === 3 ? pasoObjetivo()
    : paso === 4 ? pasoEnfoque()
    : paso === 5 ? pasoTipos()
    : pasoRestricciones();
  return `
    <div class="progress" aria-hidden="true"><span style="width:${(paso / PASOS) * 100}%"></span></div>
    <main class="paso ${esNuevo ? 'paso--in' : ''}">
      ${contenido}
    </main>
    <div class="barra">
      <button class="btn-atras" data-action="atras" aria-label="Volver" ${paso === 1 ? 'disabled' : ''}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
      </button>
      <button class="btn-continuar" data-action="continuar">
        ${paso === PASOS ? '✨ Generar mi plan' : '➡️ Continuar'}
      </button>
    </div>`;
}

/* ------------------------------------------------------------- paso 1 */

function paso1() {
  return `
    <header class="paso-head inicio">
      <div class="marca">
        <img class="marca-logo" src="${IMG}logo.webp" alt="" width="44" height="44" decoding="async">
        <div class="marca-txt">
          <b>Planificador de comida</b>
          <small>Menú semanal + lista de compras automática</small>
        </div>
      </div>
      <span class="eyebrow">Paso 1 de ${PASOS} · Comensales</span>
      <h1>¿Para cuántos cocinas?</h1>
      <p class="sub">Ajustamos cada receta y la lista de compras a las porciones reales.</p>
    </header>

    <div class="atajos">
      <button class="atajo atajo--azar" data-action="receta-random">
        <span class="atajo-img">${img('atajo-receta', '', '')}</span>
        <span class="atajo-txt"><b>🎲 Receta al azar</b><small>¿Qué comemos hoy?</small></span>
        <span class="atajo-brillo" aria-hidden="true"></span>
        <span class="destello destello--1" aria-hidden="true">✦</span>
        <span class="destello destello--2" aria-hidden="true">✦</span>
        <span class="destello destello--3" aria-hidden="true">✦</span>
      </button>
      <button class="atajo" data-action="ir-heladera">
        <span class="atajo-img">${img('atajo-heladera', '', '')}</span>
        <span class="atajo-txt"><b>🧊 Mi heladera</b><small>Lo que ya tenés en casa</small></span>
      </button>
    </div>

    <div class="tablero">
      <svg id="mesa-svg" class="mesa-svg" viewBox="0 20 340 196" role="img" aria-label="Mesa con platos">
        <defs>
          <radialGradient id="gMesa" cx="46%" cy="34%" r="78%">
            <stop offset="0%" stop-color="#FDBA74"/>
            <stop offset="42%" stop-color="#F59E0B"/>
            <stop offset="100%" stop-color="#9A3412"/>
          </radialGradient>
          <radialGradient id="gCentro" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="rgba(255,255,255,.22)"/>
            <stop offset="100%" stop-color="rgba(255,255,255,0)"/>
          </radialGradient>
        </defs>
        <ellipse cx="170" cy="123" rx="88" ry="57" fill="rgba(0,0,0,.55)"/>
        <ellipse cx="170" cy="115" rx="82" ry="52" fill="url(#gMesa)" stroke="#7C2D12" stroke-opacity=".55" stroke-width="2"/>
        <ellipse cx="170" cy="115" rx="71" ry="43" fill="none" stroke="#7C2D12" stroke-opacity=".28" stroke-width="1.4"/>
        <ellipse cx="170" cy="115" rx="60" ry="36" fill="url(#gCentro)"/>
        <g id="platos"></g>
      </svg>
      <div class="tablero-legend" id="mesa-legend"></div>
    </div>

    <section class="card">
      <div class="fila">
        <div class="fila-txt">
          <div class="fila-titulo">🧑 Adultos</div>
          <div class="fila-hint">Porción completa (×1)</div>
        </div>
        <div class="stepper">
          <button class="stepper-btn" data-action="adultos-menos" aria-label="Quitar adulto">−</button>
          <span class="stepper-val" id="adultos-val">2</span>
          <button class="stepper-btn" data-action="adultos-mas" aria-label="Agregar adulto">+</button>
        </div>
      </div>

      <div class="sep"></div>

      <div class="fila">
        <div class="fila-txt">
          <div class="fila-titulo">👶 ¿Hay niños?</div>
          <div class="fila-hint">La porción se ajusta según la edad</div>
        </div>
        <button id="sw-ninos" class="switch" role="switch" aria-checked="false" aria-label="¿Hay niños?" data-action="ninos-toggle">
          <span class="switch-knob"></span>
        </button>
      </div>

      <div id="ninos-cont" class="ninos"></div>
      <button id="nino-add" class="btn-add" data-action="nino-mas" hidden>＋ Agregar niño</button>
    </section>

    <div class="porciones">
      <div class="porciones-top">
        <span class="porciones-label">Porciones equivalentes</span>
        <span class="porciones-val" id="porciones-val">2 porciones</span>
      </div>
      <div class="porciones-det" id="porciones-det"></div>
    </div>`;
}

function tarjetaNino(n, i) {
  const rango = rangoEdad(n.edad);
  const edadTxt = n.edad === 1 ? '1 año' : `${n.edad} años`;
  return `
    <div class="nino">
      <div class="nino-top">
        <div>
          <div class="nino-nombre">Niño ${i + 1}</div>
          <div class="nino-rango">${rango.texto} · ${fmtNum(rango.porcion)} de porción</div>
        </div>
        <button class="nino-del" data-action="nino-quitar" data-idx="${i}" aria-label="Quitar niño ${i + 1}">✕</button>
      </div>
      <div class="stepper stepper--sm">
        <button data-action="edad-menos" data-idx="${i}" aria-label="Restar un año" ${n.edad <= 0 ? 'disabled' : ''}>−</button>
        <span class="stepper-val">${edadTxt}</span>
        <button data-action="edad-mas" data-idx="${i}" aria-label="Sumar un año" ${n.edad >= 17 ? 'disabled' : ''}>+</button>
      </div>
    </div>`;
}

function detallePorciones(r) {
  const partes = [`${r.adultos} adulto${r.adultos === 1 ? '' : 's'} × 1`];
  const grupos = new Map();
  for (const n of r.ninos) {
    const rango = rangoEdad(n.edad);
    const g = grupos.get(rango.texto) || { cant: 0, porcion: rango.porcion };
    g.cant += 1;
    grupos.set(rango.texto, g);
  }
  for (const [texto, g] of grupos) {
    partes.push(`${g.cant} niño${g.cant === 1 ? '' : 's'} (${texto}) × ${fmtNum(g.porcion)}`);
  }
  return partes.join('  +  ');
}

function syncPaso1() {
  const val = $('#adultos-val');
  if (!val) return;
  const r = estado.respuestas;

  val.textContent = r.adultos;
  $('[data-action="adultos-menos"]').disabled = r.adultos <= 1;
  $('[data-action="adultos-mas"]').disabled = r.adultos >= 12;

  const sw = $('#sw-ninos');
  sw.classList.toggle('on', r.hayNinos);
  sw.setAttribute('aria-checked', String(r.hayNinos));

  $('#ninos-cont').innerHTML = r.hayNinos ? r.ninos.map(tarjetaNino).join('') : '';
  const add = $('#nino-add');
  add.hidden = !r.hayNinos;
  add.disabled = r.ninos.length >= 6;
  add.textContent = r.ninos.length >= 6 ? 'Máximo 6 niños' : '＋ Agregar niño';

  const p = porcionesEquivalentes(r);
  $('#porciones-val').textContent = `${fmtNum(p)} ${p === 1 ? 'porción' : 'porciones'}`;
  $('#porciones-det').textContent = detallePorciones(r);

  syncPlatos(r.adultos, r.ninos.length);
  $('#mesa-legend').innerHTML = r.ninos.length
    ? `<span class="lg"><i class="dot dot--adulto"></i>Adulto</span><span class="lg"><i class="dot dot--nino"></i>Niño</span>`
    : '';
}

/* ---- SVG: platos alrededor de la mesa ---- */
const MESA = { cx: 170, cy: 115, ext: { rx: 113, ry: 74 }, int: { rx: 42, ry: 26 } };

function crearPlato(tipo) {
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('class', 'plato plato--' + tipo);
  g.dataset.tipo = tipo;
  const c = tipo === 'adulto'
    ? { borde: '#FB923C', base: '#FFF7ED', dentro: '#FDE3C8', comida: '#FB923C' }
    : { borde: '#4ADE80', base: '#F0FDF4', dentro: '#D8F7E3', comida: '#22C55E' };
  const mk = (rx, ry, fill, extra = {}) => {
    const e = document.createElementNS(NS, 'ellipse');
    e.setAttribute('rx', rx); e.setAttribute('ry', ry); e.setAttribute('fill', fill);
    for (const [k, v] of Object.entries(extra)) e.setAttribute(k, v);
    return e;
  };
  g.append(
    mk(25, 16.5, c.base, { stroke: c.borde, 'stroke-width': 2.6 }),
    mk(16.5, 10, c.dentro),
    mk(9, 5, c.comida, { opacity: 0.55, cy: 0.3 })
  );
  return g;
}

function posEnAnillo(i, n, ring) {
  const a = -Math.PI / 2 + Math.PI / n + (i / n) * Math.PI * 2;
  return { x: MESA.cx + ring.rx * Math.cos(a), y: MESA.cy + ring.ry * Math.sin(a) };
}

function syncPlatos(adultos, ninos) {
  const g = $('#platos');
  if (!g) return;

  const comensales = [...Array(adultos).fill('adulto'), ...Array(ninos).fill('nino')];
  const ext = comensales.slice(0, 12);
  const intr = comensales.slice(12);
  const escalaExt = ext.length > 8 ? 0.84 : 1;

  const specs = [
    ...ext.map((tipo, i) => ({ tipo, ...posEnAnillo(i, ext.length, MESA.ext), escala: (tipo === 'adulto' ? 1 : 0.82) * escalaExt })),
    ...intr.map((tipo, i) => ({ tipo, ...posEnAnillo(i, intr.length, MESA.int), escala: (tipo === 'adulto' ? 0.62 : 0.5) })),
  ];

  const actuales = $$('.plato', g);
  for (let i = 0; i < Math.max(actuales.length, specs.length); i++) {
    const spec = specs[i];
    let el = actuales[i];

    if (!spec) {
      if (el && !el.classList.contains('saliendo')) {
        el.classList.add('saliendo');
        el.style.opacity = '0';
        el.style.transform = `${el.style.transform || ''} scale(.2)`;
        setTimeout(() => el.remove(), 300);
      }
      continue;
    }
    if (el && el.dataset.tipo !== spec.tipo) { el.remove(); el = null; }

    if (!el) {
      el = crearPlato(spec.tipo);
      el.style.opacity = '0';
      el.style.transform = `translate(${spec.x}px, ${spec.y}px) scale(${spec.escala * 0.3})`;
      g.appendChild(el);
      // Flush de layout síncrono (no rAF: en pestañas en segundo plano se demora
      // y pisaría la posición final con la de entrada).
      void el.getBoundingClientRect();
      el.style.opacity = '1';
      el.style.transform = `translate(${spec.x}px, ${spec.y}px) scale(${spec.escala})`;
    } else {
      el.classList.remove('saliendo');
      el.style.opacity = '1';
      el.style.transform = `translate(${spec.x}px, ${spec.y}px) scale(${spec.escala})`;
    }
  }
}

/* ------------------------------------------------------------- paso 2 */

function paso2() {
  const d = estado.respuestas.dias;
  return `
    <header class="paso-head">
      <span class="eyebrow">Paso 2 de ${PASOS} · Días</span>
      <h1>📅 ¿Para cuántos días vas a comprar?</h1>
      <p class="sub">Armamos 3 comidas por día: desayuno, almuerzo y cena.</p>
    </header>

    <div class="dias-quick">
      ${[3, 5, 7].map((n) => `
        <button class="dia-quick ${d === n ? 'is-on' : ''}" data-action="dias-set" data-dias="${n}" aria-pressed="${d === n}">
          <b>${n}</b><span>días</span>
        </button>`).join('')}
    </div>

    <section class="card">
      <div class="fila">
        <div class="fila-txt">
          <div class="fila-titulo">Otro número de días</div>
          <div class="fila-hint">De 1 a 14 días</div>
        </div>
        <div class="stepper">
          <button class="stepper-btn" data-action="dias-menos" aria-label="Un día menos" ${d <= 1 ? 'disabled' : ''}>−</button>
          <span class="stepper-val">${d}</span>
          <button class="stepper-btn" data-action="dias-mas" aria-label="Un día más" ${d >= 14 ? 'disabled' : ''}>+</button>
        </div>
      </div>
    </section>

    <div class="pills pills--center">
      <span class="pill">🍽️ ${d * 3} comidas</span>
      <span class="pill">🛒 ${d} ${d === 1 ? 'día' : 'días'} de compras</span>
    </div>`;
}

/* ------------------------------------------------- objetivo calórico */

const OBJETIVOS = [1600, 1800, 2000, 2200];

function textoObjetivo(valor) {
  if (!valor) return 'Sin objetivo: armamos un menú variado sin apuntar a un número.';
  return `Vamos a buscar que cada día sume ≈ ${valor.toLocaleString('es-AR')} kcal por persona (desayuno + almuerzo + cena).`;
}

function pasoObjetivo() {
  const obj = estado.respuestas.objetivoKcal;
  const esCustom = obj !== null && !OBJETIVOS.includes(obj);
  return `
    <header class="paso-head">
      <span class="eyebrow">Paso 3 de ${PASOS} · Objetivo</span>
      <h1>🎯 ¿Tenés un objetivo calórico?</h1>
      <p class="sub">Por persona y por día. Es opcional: si no tenés uno, no apuntamos a ningún número.</p>
    </header>

    <div class="chips-grid chips-grid--obj">
      <button class="chip chip--obj ${obj === null ? 'is-on' : ''}" data-action="obj" data-obj="" aria-pressed="${obj === null}">
        <span class="chip-nombre">Sin objetivo</span>
      </button>
      ${OBJETIVOS.map((n) => `
        <button class="chip chip--obj ${obj === n ? 'is-on' : ''}" data-action="obj" data-obj="${n}" aria-pressed="${obj === n}">
          <span class="chip-nombre">${n.toLocaleString('es-AR')}</span>
          <span class="chip-unit">kcal/día</span>
        </button>`).join('')}
    </div>

    <section class="card card--obj">
      <label class="fila-titulo" for="obj-input">Otro valor</label>
      <div class="obj-row">
        <input id="obj-input" class="campo campo--num" type="number" inputmode="numeric" min="1200" max="3500" step="50"
               placeholder="2000" value="${esCustom ? obj : ''}" aria-label="Objetivo calórico personalizado">
        <span class="obj-unit">kcal por persona / día</span>
      </div>
      <p class="hint">Entre 1.200 y 3.500 kcal. Referencia orientativa: 1.800–2.200 para un adulto promedio. Si tenés una indicación médica o nutricional, usá ese número.</p>
    </section>

    <p class="nota" id="obj-nota">${textoObjetivo(obj)}</p>
    <p class="nota">El plan cubre las tres comidas principales (no incluye colaciones). Las porciones de los chicos se escalan solas.</p>`;
}

/* ------------------------------------------------------------- paso 4 */

function pasoEnfoque() {
  const sel = estado.respuestas.enfoque;
  return `
    <header class="paso-head">
      <span class="eyebrow">Paso 4 de ${PASOS} · Enfoque</span>
      <h1>⚡ ¿Cuál es tu enfoque?</h1>
      <p class="sub">Elegí uno: define qué recetas priorizamos en todo el plan.</p>
    </header>
    <div class="opciones">
      ${Object.entries(ETIQUETAS).map(([k, e]) => `
        <button class="opcion ${sel === k ? 'is-on' : ''}" data-action="enfoque" data-enfoque="${k}" aria-pressed="${sel === k}">
          <span class="opcion-emoji">${img('enfoque-' + k)}</span>
          <span class="opcion-txt"><b>${e.nombre}</b><small>${e.desc}</small></span>
          <span class="radio" aria-hidden="true"></span>
        </button>`).join('')}
    </div>`;
}

/* ------------------------------------------------------------- paso 4 */

const ORDEN_TIPOS = ['mediterranea', 'casera', 'argentina', 'asiatica', 'vegetariana', 'bajocarbo'];

function pasoTipos() {
  const sel = estado.respuestas.tipos;
  return `
    <header class="paso-head">
      <span class="eyebrow">Paso 5 de ${PASOS} · Cocina</span>
      <h1>🍽️ ¿Qué tipo de comida preferís?</h1>
      <p class="sub">Podés elegir varias. La mediterránea viene marcada porque es la más equilibrada y saludable.</p>
    </header>
    <div class="chips-grid">
      ${ORDEN_TIPOS.map((k) => {
        const t = TIPOS_COMIDA[k];
        const on = sel.includes(k);
        return `
          <button class="chip chip--tipo ${on ? 'is-on' : ''}" data-action="tipo" data-tipo="${k}" aria-pressed="${on}">
            <span class="chip-emoji chip-emoji--img">${img('tipo-' + k)}</span>
            <span class="chip-nombre">${t.nombre}</span>
            ${k === 'mediterranea' ? '<span class="badge-sano">Más sano</span>' : ''}
          </button>`;
      }).join('')}
    </div>
    <p class="nota" id="tipos-nota">${textoNotaTipos(sel)}</p>`;
}

function textoNotaTipos(sel) {
  return sel.length === 0
    ? 'Sin selección: mezclamos todos los estilos.'
    : `Elegiste ${sel.length}: lo usamos como preferencia, no como filtro rígido.`;
}

/* ------------------------------------------------------------- paso 5 */

function pasoRestricciones() {
  const r = estado.respuestas;
  return `
    <header class="paso-head">
      <span class="eyebrow">Paso 6 de ${PASOS} · Restricciones</span>
      <h1>🚫 Restricciones y preferencias</h1>
      <p class="sub">Las restricciones se respetan siempre. Si falta variedad, primero relajamos el estilo de cocina.</p>
    </header>

    <h3 class="sec-title">🚫 Restricciones</h3>
    <div class="chips-wrap">
      ${Object.entries(RESTRICCIONES).map(([k, v]) => {
        const on = r.restricciones.includes(k);
        return `
          <button class="chip ${on ? 'is-on' : ''}" data-action="restr" data-restr="${k}" aria-pressed="${on}">
            <span class="chip-emoji">${v.emoji}</span><span>${v.nombre}</span>
          </button>`;
      }).join('')}
    </div>

    <h3 class="sec-title">🙅 ¿Qué ingredientes querés evitar?</h3>
    <textarea id="evitar" class="campo" rows="2" placeholder="Ej: cilantro, aceitunas, hígado" autocomplete="off" spellcheck="false">${esc(r.evitar)}</textarea>
    <p class="hint">Separalos con comas. Si evitás un ingrediente, sacamos toda receta que lo use.</p>

    ${htmlPickerHeladera()}`;
}

function htmlPickerHeladera() {
  const r = estado.respuestas;
  const sel = r.heladera || [];
  const selNorm = new Set(sel.map(norm));

  const bloques = CATEGORIAS.map((cat) => {
    const items = INGREDIENTES.filter((i) => i.categoria === cat.id);
    if (!items.length) return '';
    return `
      <div class="hcat">
        <span class="hcat-nombre">${cat.emoji} ${esc(cat.nombre)}</span>
        <div class="chips-wrap">
          ${items.map((i) => {
            const on = selNorm.has(norm(i.nombre));
            return `<button class="chip chip--sm ${on ? 'is-on' : ''}" data-action="heladera-item" data-nombre="${esc(i.nombre)}" aria-pressed="${on}">${esc(i.nombre)}</button>`;
          }).join('')}
        </div>
      </div>`;
  }).join('');

  return `
    <div class="heladera ${heladeraAbierta ? 'abierta' : ''}">
      <button class="heladera-head" data-action="heladera-toggle" aria-expanded="${heladeraAbierta}">
        <span class="heladera-ico" aria-hidden="true">🧊</span>
        <span class="heladera-txt">
          <b>Lo que tengo en la heladera</b>
          <small>Lo que marques no entra en la lista de compras y lo priorizamos en el menú.</small>
        </span>
        <span class="heladera-count" id="heladera-count" ${sel.length ? '' : 'hidden'}>${sel.length}</span>
        <span class="chev" aria-hidden="true">▾</span>
      </button>
      <div class="heladera-body" id="heladera-body" ${heladeraAbierta ? '' : 'hidden'}>
        <input id="heladera-buscar" class="campo campo--buscar" type="search" placeholder="Buscar ingrediente…" autocomplete="off" aria-label="Buscar ingrediente">
        <div class="heladera-lista" id="heladera-chips">
          ${bloques || '<p class="hint">Cargando ingredientes…</p>'}
        </div>
        <p class="hint" id="heladera-hint">${textoHeladeraHint()}</p>
      </div>
    </div>`;
}

function textoHeladeraHint() {
  const n = (estado.respuestas.heladera || []).length;
  return n === 0
    ? 'Marcá lo que ya tenés: huevos, queso, tomate, arroz…'
    : `Marcaste ${n} ingrediente${n === 1 ? '' : 's'}: no se compran.`;
}

/* ----------------------------------------------------------- resultados */

function checksPlan() {
  const id = estado.plan.id;
  if (!estado.checks[id]) estado.checks[id] = {};
  return estado.checks[id];
}

function contarPendientes() {
  if (!estado.plan) return 0;
  const ch = checksPlan();
  let n = 0;
  for (const g of buildShoppingList(estado.plan)) {
    for (const it of g.items) if (!ch[it.key]) n++;
  }
  return n;
}

function htmlResultados() {
  const p = estado.plan;
  const c = p.comensales;
  const enf = ETIQUETAS[p.enfoque] || ETIQUETAS.equilibrado;
  const pendientes = contarPendientes();
  const kcalDia = kcalDiaPromedio(p);
  return `
    <div class="res-head">
      <div class="res-top">
        <div>
          <span class="eyebrow">Plan de ${p.dias} ${p.dias === 1 ? 'día' : 'días'}</span>
          <h1>🍽️ Tu menú</h1>
        </div>
        <button class="btn-ghost" data-action="nuevo">↺ Nuevo plan</button>
      </div>
      <div class="pills">
        <span class="pill">👥 ${c.adultos} adulto${c.adultos === 1 ? '' : 's'}${c.ninos.length ? ` + ${c.ninos.length} niño${c.ninos.length === 1 ? '' : 's'}` : ''}</span>
        <span class="pill">🍽️ ${fmtNum(c.porciones)} porciones</span>
        <span class="pill">${enf.emoji} ${enf.nombre}</span>
        ${kcalDia ? `<span class="pill pill--kcal" title="Promedio por persona, por día">🔥 ≈ ${kcalDia.toLocaleString('es-AR')} kcal/día</span>` : ''}
      </div>
      ${p.objetivoKcal ? htmlObjetivoResumen(p) : ''}
    </div>

    <div class="tabs" role="tablist">
      <button class="tab ${estado.tab === 'menu' ? 'is-on' : ''}" role="tab" aria-selected="${estado.tab === 'menu'}" data-action="tab" data-tab="menu">🍳 Menú y recetas</button>
      <button class="tab ${estado.tab === 'lista' ? 'is-on' : ''}" role="tab" aria-selected="${estado.tab === 'lista'}" data-action="tab" data-tab="lista">
        🛒 Lista de compras${pendientes ? ` <span class="tab-badge">${pendientes}</span>` : ''}
      </button>
    </div>

    <main class="res-body">
      ${estado.tab === 'menu' ? htmlMenu() : htmlLista()}
    </main>`;
}

function htmlObjetivoResumen(p) {
  const b = p.balance;
  const prom = b && b.promedio ? b.promedio : kcalDiaPromedio(p);
  const ok = !!(b && b.logrado);
  const objetivo = p.objetivoKcal.toLocaleString('es-AR');
  const desvio = b ? String(b.desvioMax).replace('.', ',') : '';
  return `
    <div class="obj-res ${ok ? 'is-ok' : 'is-far'}">
      <span class="obj-res-ico" aria-hidden="true">${ok ? '🎯' : '⚠️'}</span>
      <div class="obj-res-txt">
        <b>Objetivo ${objetivo} kcal/día por persona</b>
        <small>${ok
          ? `Promedio del plan ${prom.toLocaleString('es-AR')} kcal · diferencia máxima ${desvio} % entre días.`
          : `Con estos filtros el plan queda en ~${prom.toLocaleString('es-AR')} kcal/día: no llega al objetivo. Probá quitar filtros o bajar el objetivo.`}</small>
      </div>
    </div>`;
}

function htmlMenu() {
  const p = estado.plan;
  // el "No llega a X kcal" ya se muestra en el recuadro del objetivo
  const avisos = (p.avisos || [])
    .filter((a) => !(p.objetivoKcal && /^No llega a /.test(a)))
    .map((a) => `<div class="aviso">⚠️ ${esc(a)}</div>`).join('');
  const dias = p.menu.map((d) => {
    const nd = nutricionDia(d);
    const nb = p.balance && p.balance.dias ? p.balance.dias.find((x) => x.dia === d.dia) : null;
    const clase = nb ? (Math.abs(nb.desvio) <= 10 ? ' is-ok' : ' is-far') : '';
    return `
    <section class="dia">
      <div class="dia-head">
        <h2>📅 Día ${d.dia}</h2>
        ${nd ? `<span class="dia-kcal${clase}" title="Por persona${p.objetivoKcal ? ` · objetivo ${p.objetivoKcal} kcal` : ''}">🔥 ${nd.kcal.toLocaleString('es-AR')}${p.objetivoKcal ? ` / ${p.objetivoKcal.toLocaleString('es-AR')}` : ''} kcal</span>` : ''}
        <span class="dia-line"></span>
      </div>
      <div class="dia-grid">
        ${COMIDAS.map((tipo) => tarjetaComida(d, tipo)).join('')}
      </div>
    </section>`;
  }).join('');
  return `${avisos}${dias}`;
}

function tarjetaComida(dia, tipo) {
  const r = dia.comidas[tipo];
  const porciones = estado.plan.comensales.porciones;
  if (!r) return '';
  const kcal = r.nutricion ? ` · 🔥 ${r.nutricion.kcal} kcal` : '';
  return `
    <button class="meal meal--${tipo}" data-action="abrir" data-dia="${dia.dia}" data-tipo="${tipo}" aria-label="${NOMBRE_COMIDA[tipo]} del día ${dia.dia}: ${esc(r.nombre)}">
      <span class="meal-img">${imgReceta(r, '', '')}</span>
      <span class="meal-body">
        <span class="meal-top">
          <span class="meal-tipo meal-tipo--${tipo}">${NOMBRE_COMIDA[tipo]}</span>
          <span class="meal-time">⏱ ${r.tiempo} min${kcal}</span>
        </span>
        <span class="meal-nombre">${esc(r.nombre)}</span>
        <span class="meal-tags">
          ${(r.tags || []).slice(0, 3).map((t) => `<span class="tag">${ETIQUETAS[t] ? ETIQUETAS[t].emoji + ' ' + ETIQUETAS[t].nombre : esc(t)}</span>`).join('')}
        </span>
        <span class="meal-foot">
          <span>🍽️ ${fmtNum(porciones)} ${porciones === 1 ? 'porción' : 'porciones'}</span>
          <span class="meal-more">Ver receta →</span>
        </span>
      </span>
    </button>`;
}

function htmlLista() {
  const p = estado.plan;
  const grupos = buildShoppingList(p);
  const enCasa = resumenHeladera(p);
  const ch = checksPlan();
  const pendientes = contarPendientes();
  const total = grupos.reduce((acc, g) => acc + g.items.length, 0);

  return `
    <div class="lista-top">
      <span class="lista-falta" id="lista-falta">${pendientes === 0 ? '¡Listo! No falta nada 🎉' : `Faltan ${pendientes} de ${total} ítems`}</span>
    </div>

    <section class="rp">
      <details>
        <summary>
          <span class="rp-titulo">🍽️ Recetas de estos ${p.dias} ${p.dias === 1 ? 'día' : 'días'}</span>
          <span class="rp-hint">tocá una para abrirla</span>
        </summary>
        <div class="rp-lista">
          ${p.menu.map((d) => `
            <div class="rp-dia">
              <span class="rp-dia-num">📅 Día ${d.dia}</span>
              ${COMIDAS.map((t) => {
                const r = d.comidas[t];
                if (!r) return '';
                return `<button class="rp-meal" data-action="abrir" data-dia="${d.dia}" data-tipo="${t}">
                  <span class="rp-img">${imgReceta(r, '', '')}</span>
                  <span class="rp-txt"><small>${NOMBRE_COMIDA[t]} · ${r.tiempo} min</small><b>${esc(r.nombre)}</b></span>
                </button>`;
              }).join('')}
            </div>`).join('')}
        </div>
      </details>
    </section>

    ${enCasa.length ? `
      <section class="grupo grupo--heladera">
        <h2 class="grupo-titulo"><span class="grupo-img grupo-img--heladera">${img('atajo-heladera', '', '')}</span>Lo que tenés en la heladera <span class="grupo-sub">no se compra</span></h2>
        <ul class="items items--heladera">
          ${enCasa.map((it) => `
            <li class="item item--heladera">
              <span class="item-nombre">${esc(it.nombre)}</span>
              <span class="item-cant">${it.texto}</span>
              <button class="item-tengo item-tengo--quitar" data-action="quitar-heladera" data-nombre="${esc(it.nombre)}" aria-label="Sacar ${esc(it.nombre)} de la heladera">✕</button>
            </li>`).join('')}
        </ul>
      </section>` : ''}

    ${grupos.map((g) => `
      <section class="grupo">
        <h2 class="grupo-titulo"><span class="grupo-img">${img('cat-' + g.id, '', g.nombre)}</span>${esc(g.nombre)}</h2>
        <ul class="items">
          ${g.items.map((it) => {
            const done = !!ch[it.key];
            return `
              <li class="item ${done ? 'done' : ''}" role="checkbox" aria-checked="${done}" tabindex="0" data-action="check" data-key="${esc(it.key)}">
                <span class="box" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>
                </span>
                <span class="item-nombre">${esc(it.nombre)}</span>
                <span class="item-cant">${it.texto}</span>
                <button class="item-tengo" data-action="a-heladera" data-nombre="${esc(it.nombre)}" aria-label="Ya lo tengo: ${esc(it.nombre)}" title="Ya lo tengo en la heladera">🧊</button>
              </li>`;
          }).join('')}
        </ul>
      </section>`).join('') || '<p class="nota">No hay ingredientes para comprar.</p>'}

    <div class="lista-acciones">
      <button class="btn btn--primary btn--block" data-action="copiar">📋 Copiar lista para WhatsApp</button>
      ${navigator.share ? '<button class="btn btn--block" data-action="compartir">📤 Compartir lista</button>' : ''}
      <button class="btn btn--ghost btn--block" data-action="nuevo">↺ Empezar un plan nuevo</button>
    </div>`;
}

/* --------------------------------------------------------------- modal */

function renderModal() {
  const root = $('#modal-root');
  if (!root) return;
  if (!modal) {
    root.innerHTML = '';
    document.body.classList.remove('modal-open');
    return;
  }
  document.body.classList.add('modal-open');
  root.innerHTML = modal.tipo === 'nuevo' ? htmlModalNuevo()
    : modal.tipo === 'azar' ? htmlModalAzar()
    : htmlModalReceta();
}

/** Ficha de receta compartida por el plan y por "receta al azar". */
function sheetReceta({ r, porciones, etiqueta, extraBody = '', pie }) {
  const ings = scaleIngredientes(r, porciones);
  const n = r.nutricion || null;
  const total = nutricionComida(r, porciones);
  return `
    <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(r.nombre)}">
      <div class="modal-backdrop" data-action="cerrar-modal"></div>
      <div class="sheet">
        <div class="sheet-hero">
          ${imgReceta(r, 'sheet-hero-img', '', true)}
          <span class="sheet-handle sheet-handle--hero" aria-hidden="true"></span>
        </div>
        <div class="sheet-head">
          <div class="sheet-head-txt">
            ${etiqueta}
            <h2>${esc(r.nombre)}</h2>
            <div class="sheet-meta">⏱ ${r.tiempo} min · 🍽️ ${fmtNum(porciones)} ${porciones === 1 ? 'porción' : 'porciones'}${n ? ` · 🔥 ${n.kcal} kcal por porción` : ''}</div>
            <div class="meal-tags">
              ${(r.tags || []).map((t) => `<span class="tag">${ETIQUETAS[t] ? ETIQUETAS[t].emoji + ' ' + ETIQUETAS[t].nombre : esc(t)}</span>`).join('')}
            </div>
          </div>
          <button class="x" data-action="cerrar-modal" aria-label="Cerrar">✕</button>
        </div>

        <div class="sheet-body">
          ${n ? `
            <div class="nutri">
              <div class="nutri-grid">
                <div class="nutri-item nutri-item--kcal"><b>${n.kcal}</b><small>🔥 kcal</small></div>
                <div class="nutri-item"><b>${n.prot} g</b><small>🥩 proteína</small></div>
                <div class="nutri-item"><b>${n.carb} g</b><small>🍞 carbos</small></div>
                <div class="nutri-item"><b>${n.gras} g</b><small>🥑 grasas</small></div>
              </div>
              <p class="nutri-nota">Total para ${fmtNum(porciones)} ${porciones === 1 ? 'porción' : 'porciones'}: ≈ ${total.kcal.toLocaleString('es-AR')} kcal · ${total.prot} g prot · ${total.carb} g carb · ${total.gras} g grasa</p>
              <p class="nutri-fuente">Valores de USDA FoodData Central. Porción = adulto estándar; puede variar ±10–15 % según marca y cocción.</p>
            </div>` : ''}

          ${extraBody}

          <h4 class="sec-title">🥕 Ingredientes <small>para ${fmtNum(porciones)} ${porciones === 1 ? 'porción' : 'porciones'}</small></h4>
          <ul class="ings">
            ${ings.map((i) => {
              const alerta = alertaIngrediente(i.nombre);
              return `<li><div class="ing-main"><span class="ing-nombre">${esc(i.nombre)}</span><span class="ing-cant">${i.texto}</span></div>${alerta ? `<div class="ing-alerta">⚠️ ${esc(alerta)}</div>` : ''}</li>`;
            }).join('')}
          </ul>

          <h4 class="sec-title">👨‍🍳 Preparación</h4>
          <ol class="pasos">${(r.pasos || []).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>

          ${r.tip ? `<div class="tip">💡 ${esc(r.tip)}</div>` : ''}
        </div>

        <div class="sheet-foot">${pie}</div>
      </div>
    </div>`;
}

function htmlModalReceta() {
  const p = estado.plan;
  const diaObj = p.menu.find((d) => d.dia === modal.dia);
  if (!diaObj) return '';
  const r = diaObj.comidas[modal.comida];
  const porciones = p.comensales.porciones;
  const mismoDia = (otro) => otro && otro.id === r.id;
  const mover = p.menu.length > 1 ? `
            <div class="mover">
              <span class="mover-label">🔀 Mover a otro día</span>
              <div class="mover-dias">
                ${p.menu.map((d) => `<button class="dia-chip ${d.dia === modal.dia ? 'is-on' : ''}" data-action="mover-dia" data-dia="${d.dia}" aria-label="Mover al día ${d.dia}" ${d.dia === modal.dia || mismoDia(d.comidas[modal.comida]) ? 'disabled' : ''}>${d.dia}</button>`).join('')}
              </div>
            </div>` : '';
  return sheetReceta({
    r, porciones,
    etiqueta: `<span class="meal-tipo meal-tipo--${modal.comida}">${NOMBRE_COMIDA[modal.comida]} · Día ${modal.dia}</span>`,
    extraBody: mover,
    pie: `<button class="btn btn--ghost" data-action="cambiar" data-dia="${modal.dia}" data-comida="${modal.comida}">🔄 Cambiar esta comida</button>
          <button class="btn btn--primary" data-action="cerrar-modal">Listo</button>`,
  });
}

function htmlModalAzar() {
  const r = modal.receta;
  const porciones = porcionesEquivalentes(estado.respuestas);
  return sheetReceta({
    r, porciones,
    etiqueta: `<span class="meal-tipo meal-tipo--azar">🎲 ${NOMBRE_COMIDA[r.tipo] || 'Receta'} · al azar</span>`,
    extraBody: '<p class="nota nota--azar">Idea suelta: no está en tu plan. Tocá «Otra al azar» para ver más, o cerrá y armá tu plan como siempre.</p>',
    pie: `<button class="btn btn--ghost btn--brillo" data-action="azar-otra">🎲 Otra al azar</button>
          <button class="btn btn--primary" data-action="cerrar-modal">Listo</button>`,
  });
}

function htmlModalNuevo() {
  return `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Empezar un plan nuevo">
      <div class="modal-backdrop" data-action="cerrar-modal"></div>
      <div class="sheet sheet--chico">
        <div class="sheet-head">
          <div class="sheet-head-txt">
            <h2>¿Empezar de cero?</h2>
            <p class="sub">Se borra este plan y la lista de compras. Tus respuestas vuelven al paso 1.</p>
          </div>
        </div>
        <div class="sheet-foot">
          <button class="btn btn--ghost" data-action="nuevo-no">Cancelar</button>
          <button class="btn btn--primary" data-action="nuevo-si">Sí, plan nuevo</button>
        </div>
      </div>
    </div>`;
}

/* -------------------------------------------------------------- acciones */

function onAppClick(ev) {
  const el = ev.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  const r = estado.respuestas;

  switch (a) {
    /* navegación */
    case 'atras':
      if (estado.paso > 1) { estado.paso -= 1; guardar(); render(); window.scrollTo(0, 0); }
      break;
    case 'continuar':
      if (estado.paso < PASOS) { estado.paso += 1; guardar(); render(); window.scrollTo(0, 0); }
      else generar();
      break;

    /* paso 1 */
    case 'adultos-menos': r.adultos = Math.max(1, r.adultos - 1); guardar(); syncPaso1(); break;
    case 'adultos-mas': r.adultos = Math.min(12, r.adultos + 1); guardar(); syncPaso1(); break;
    case 'ninos-toggle':
      r.hayNinos = !r.hayNinos;
      if (r.hayNinos) { if (!r.ninos.length) r.ninos.push({ edad: 6 }); }
      else r.ninos = [];
      guardar(); syncPaso1();
      break;
    case 'nino-mas': if (r.ninos.length < 6) { r.ninos.push({ edad: 6 }); guardar(); syncPaso1(); } break;
    case 'nino-quitar': {
      r.ninos.splice(Number(el.dataset.idx), 1);
      if (!r.ninos.length) r.hayNinos = false;
      guardar(); syncPaso1();
      break;
    }
    case 'edad-menos': {
      const n = r.ninos[Number(el.dataset.idx)];
      if (n) { n.edad = Math.max(0, n.edad - 1); guardar(); syncPaso1(); }
      break;
    }
    case 'edad-mas': {
      const n = r.ninos[Number(el.dataset.idx)];
      if (n) { n.edad = Math.min(17, n.edad + 1); guardar(); syncPaso1(); }
      break;
    }

    /* paso 2 */
    case 'dias-set': r.dias = Number(el.dataset.dias); guardar(); render(); break;
    case 'dias-menos': r.dias = Math.max(1, r.dias - 1); guardar(); render(); break;
    case 'dias-mas': r.dias = Math.min(14, r.dias + 1); guardar(); render(); break;

    /* paso 3: objetivo calórico */
    case 'obj': {
      const v = el.dataset.obj;
      r.objetivoKcal = v === '' ? null : Number(v);
      guardar();
      render();
      break;
    }

    /* paso 4 */
    case 'enfoque':
      r.enfoque = el.dataset.enfoque;
      $$('.opcion').forEach((o) => {
        const on = o.dataset.enfoque === r.enfoque;
        o.classList.toggle('is-on', on);
        o.setAttribute('aria-pressed', String(on));
      });
      guardar();
      break;

    /* paso 4 */
    case 'tipo': {
      const t = el.dataset.tipo;
      r.tipos = r.tipos.includes(t) ? r.tipos.filter((x) => x !== t) : [...r.tipos, t];
      const on = r.tipos.includes(t);
      el.classList.toggle('is-on', on);
      el.setAttribute('aria-pressed', String(on));
      const nota = $('#tipos-nota');
      if (nota) nota.textContent = textoNotaTipos(r.tipos);
      guardar();
      break;
    }

    /* paso 5 */
    case 'restr': {
      const k = el.dataset.restr;
      r.restricciones = r.restricciones.includes(k) ? r.restricciones.filter((x) => x !== k) : [...r.restricciones, k];
      const on = r.restricciones.includes(k);
      el.classList.toggle('is-on', on);
      el.setAttribute('aria-pressed', String(on));
      guardar();
      break;
    }
    case 'heladera-toggle': {
      heladeraAbierta = !heladeraAbierta;
      const caja = $('.heladera');
      const body = $('#heladera-body');
      if (caja) caja.classList.toggle('abierta', heladeraAbierta);
      if (body) body.hidden = !heladeraAbierta;
      el.setAttribute('aria-expanded', String(heladeraAbierta));
      break;
    }
    case 'heladera-item': {
      const nombre = el.dataset.nombre;
      toggleHeladera(nombre);
      const on = estado.respuestas.heladera.includes(nombre);
      el.classList.toggle('is-on', on);
      el.setAttribute('aria-pressed', String(on));
      actualizarContadorHeladera();
      break;
    }

    /* atajos del inicio */
    case 'receta-random': abrirRecetaAlAzar(); break;
    case 'azar-otra': abrirRecetaAlAzar(); break;
    case 'ir-heladera': irAHeladera(); break;

    /* resultados */
    case 'tab': estado.tab = el.dataset.tab; guardar(); render(); window.scrollTo(0, 0); break;
    case 'abrir': modal = { tipo: 'receta', dia: Number(el.dataset.dia), comida: el.dataset.tipo }; renderModal(); break;
    case 'cerrar-modal': modal = null; renderModal(); break;
    case 'cambiar': cambiarComida(Number(el.dataset.dia), el.dataset.comida); break;
    case 'mover-dia': moverComida(Number(el.dataset.dia)); break;
    case 'check': toggleCheck(el); break;
    case 'copiar': copiarLista(); break;
    case 'compartir': compartirLista(); break;
    case 'a-heladera': agregarAHeladera(el.dataset.nombre); break;
    case 'quitar-heladera': quitarDeHeladera(el.dataset.nombre); break;

    /* nuevo plan */
    case 'nuevo': modal = { tipo: 'nuevo' }; renderModal(); break;
    case 'nuevo-no': modal = null; renderModal(); break;
    case 'nuevo-si': reiniciarPlan(); break;
    default: break;
  }
}

function onAppInput(ev) {
  if (!ev.target) return;
  if (ev.target.id === 'evitar') {
    estado.respuestas.evitar = ev.target.value;
    guardar();
  }
  if (ev.target.id === 'heladera-buscar') filtrarHeladera(ev.target.value);
  if (ev.target.id === 'obj-input') {
    const v = ev.target.value === '' ? null : Number(ev.target.value);
    const valido = v !== null && Number.isFinite(v) && v >= 1200 && v <= 3500;
    estado.respuestas.objetivoKcal = valido ? Math.round(v / 10) * 10 : null;
    const nota = $('#obj-nota');
    if (nota) nota.textContent = textoObjetivo(estado.respuestas.objetivoKcal);
    $$('.chip--obj').forEach((c) => {
      const on = c.dataset.obj === '' ? estado.respuestas.objetivoKcal === null : Number(c.dataset.obj) === estado.respuestas.objetivoKcal;
      c.classList.toggle('is-on', on);
      c.setAttribute('aria-pressed', String(on));
    });
    guardar();
  }
}

function onKeydown(ev) {
  if (ev.key === 'Escape' && modal) { modal = null; renderModal(); return; }
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target && ev.target.matches && ev.target.matches('[data-action="check"]')) {
    ev.preventDefault();
    toggleCheck(ev.target);
  }
}

/* -------------------------------------------------------------- lógica UI */

async function generar() {
  const btn = $('.btn-continuar');
  if (btn) { btn.disabled = true; btn.textContent = 'Armando tu plan…'; }
  try {
    const plan = await generatePlan(estado.respuestas, RECETAS);
    estado.plan = plan;
    estado.tab = 'menu';
    estado.vista = 'resultados';
    estado.checks[plan.id] = estado.checks[plan.id] || {};
    estado.paso = 1;
    guardar();
    render();
    window.scrollTo(0, 0);
    if (plan.avisos && plan.avisos.length) toast(plan.avisos[0]);
  } catch (err) {
    if (btn) { btn.disabled = false; btn.textContent = '✨ Generar mi plan'; }
    toast(err && err.message ? err.message : 'No pudimos generar el plan.');
  }
}

async function cambiarComida(dia, comida) {
  const { plan, cambiada } = await swapMeal(estado.plan, dia, comida, RECETAS);
  if (!cambiada) { toast('No hay otra receta compatible con tus filtros.'); return; }
  estado.plan = plan;
  guardar();
  render();
  renderModal();
  toast('Receta cambiada 🔄');
}

/* ---- atajos del inicio: receta al azar + ir a la heladera ---- */

function recetaAlAzar() {
  const r = estado.respuestas;
  const pool = filtrarRecetas(RECETAS, { restricciones: r.restricciones, evitar: r.evitar });
  const todas = COMIDAS.flatMap((c) => pool[c] || []);
  if (!todas.length) return null;
  const ultima = modal && modal.receta ? modal.receta.id : null;
  const candidatas = todas.filter((x) => x.id !== ultima);
  const lista = candidatas.length ? candidatas : todas;
  return lista[Math.floor(Math.random() * lista.length)];
}

function abrirRecetaAlAzar() {
  const r = recetaAlAzar();
  if (!r) { toast('No hay recetas con esas restricciones. Probá quitar alguna.'); return; }
  modal = { tipo: 'azar', receta: r };
  renderModal();
}

function irAHeladera() {
  estado.paso = PASOS;
  heladeraAbierta = true;
  guardar();
  render();
  setTimeout(() => {
    const caja = $('.heladera');
    if (!caja) return;
    caja.classList.add('heladera--destacada');
    caja.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 60);
  setTimeout(() => {
    const inp = $('#heladera-buscar');
    if (inp) inp.focus({ preventScroll: true });
  }, 700);
}

/* ---- "Lo que tengo en la heladera" ---- */

function toggleHeladera(nombre) {
  const r = estado.respuestas;
  r.heladera = r.heladera.includes(nombre) ? r.heladera.filter((x) => x !== nombre) : [...r.heladera, nombre];
  if (estado.plan) estado.plan.heladera = r.heladera.slice();
  guardar();
}

function actualizarContadorHeladera() {
  const n = estado.respuestas.heladera.length;
  const c = $('#heladera-count');
  if (c) { c.textContent = String(n); c.hidden = n === 0; }
  const hint = $('#heladera-hint');
  if (hint) hint.textContent = textoHeladeraHint();
}

function filtrarHeladera(q) {
  const t = norm(q);
  const cont = $('#heladera-chips');
  if (!cont) return;
  $$('.hcat', cont).forEach((cat) => {
    let visibles = 0;
    $$('.chip', cat).forEach((chip) => {
      const ok = !t || norm(chip.dataset.nombre).includes(t);
      chip.hidden = !ok;
      if (ok) visibles += 1;
    });
    cat.hidden = visibles === 0;
  });
}

function agregarAHeladera(nombre) {
  const r = estado.respuestas;
  if (!r.heladera.includes(nombre)) r.heladera.push(nombre);
  if (estado.plan) estado.plan.heladera = r.heladera.slice();
  guardar();
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
  toast(`🧊 "${nombre}" no se compra: ya lo tenés`);
}

function quitarDeHeladera(nombre) {
  const r = estado.respuestas;
  r.heladera = r.heladera.filter((x) => x !== nombre);
  if (estado.plan) estado.plan.heladera = r.heladera.slice();
  guardar();
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
  toast(`"${nombre}" volvió a la lista de compras`);
}

/* ---- mover una comida a otro día ---- */

function moverComida(diaDestino) {
  if (!modal || modal.tipo !== 'receta') return;
  const { plan, cambiada } = intercambiarComida(estado.plan, modal.dia, diaDestino, modal.comida);
  if (!cambiada) { toast('Ese día ya tiene la misma receta.'); return; }
  estado.plan = plan;
  modal = { ...modal, dia: diaDestino };
  guardar();
  render();
  renderModal();
  toast(`${NOMBRE_COMIDA[modal.comida]} movido al día ${diaDestino} ⇄`);
}

async function compartirLista() {
  try {
    await navigator.share({ title: 'Lista de compras', text: textoWhatsApp() });
  } catch (e) { /* el usuario canceló o no está disponible */ }
}

function toggleCheck(el) {
  const key = el.dataset.key;
  const ch = checksPlan();
  if (ch[key]) delete ch[key]; else ch[key] = true;
  const done = !!ch[key];
  el.classList.toggle('done', done);
  el.setAttribute('aria-checked', String(done));
  guardar();

  const pend = contarPendientes();
  const badge = $('.tab-badge');
  if (badge) { badge.textContent = String(pend); badge.hidden = pend === 0; }
  const falta = $('#lista-falta');
  if (falta) {
    const total = buildShoppingList(estado.plan).reduce((acc, g) => acc + g.items.length, 0);
    falta.textContent = pend === 0 ? '¡Listo! No falta nada 🎉' : `Faltan ${pend} de ${total} ítems`;
  }
}

function textoWhatsApp() {
  const p = estado.plan;
  const c = p.comensales;
  const ch = checksPlan();
  const grupos = buildShoppingList(p);
  const todos = [];
  for (const g of grupos) for (const it of g.items) todos.push({ g, it });
  const pendientes = todos.filter((x) => !ch[x.it.key]);
  const usar = pendientes.length ? pendientes : todos;

  const lineas = [
    `🛒 *Lista de compras — ${p.dias} ${p.dias === 1 ? 'día' : 'días'}*`,
    `👥 ${c.adultos} adulto${c.adultos === 1 ? '' : 's'}${c.ninos.length ? ` + ${c.ninos.length} niño${c.ninos.length === 1 ? '' : 's'}` : ''} · 🍽️ ${fmtNum(c.porciones)} porciones`,
  ];
  for (const g of grupos) {
    const items = usar.filter((x) => x.g.id === g.id);
    if (!items.length) continue;
    lineas.push('');
    lineas.push(`${g.emoji} *${g.nombre}*`);
    for (const x of items) lineas.push(`${ch[x.it.key] ? '✅' : '▢'} ${x.it.nombre} — ${x.it.texto}`);
  }
  if (pendientes.length && pendientes.length < todos.length) {
    lineas.push('');
    lineas.push(`_(${todos.length - pendientes.length} ítems ya tachados no se incluyen)_`);
  }
  const enCasa = resumenHeladera(p);
  if (enCasa.length) {
    lineas.push('');
    lineas.push(`🧊 _Ya tengo en casa: ${enCasa.map((i) => i.nombre).join(', ')}_`);
  }
  lineas.push('');
  lineas.push(`📅 *Recetas de estos ${p.dias} ${p.dias === 1 ? 'día' : 'días'}*`);
  for (const d of p.menu) {
    lineas.push(`*Día ${d.dia}*`);
    for (const t of COMIDAS) {
      const r = d.comidas[t];
      if (r) lineas.push(`${t === 'desayuno' ? '🌅' : t === 'almuerzo' ? '🌞' : '🌙'} ${NOMBRE_COMIDA[t]}: ${r.nombre}`);
    }
  }
  lineas.push('');
  lineas.push('_Armado con Planificador de comida_');
  return lineas.join('\n');
}

async function copiarLista() {
  const texto = textoWhatsApp();
  try {
    await navigator.clipboard.writeText(texto);
    toast('Lista copiada ✅');
  } catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = texto;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast('Lista copiada ✅');
    } catch (e2) {
      toast('No pudimos copiar. Mantené presionado para copiar.');
    }
  }
}

function reiniciarPlan() {
  const checks = estado.checks;
  const heladera = estado.respuestas.heladera.slice(); // lo que hay en casa sigue estando
  estado = estadoInicial();
  estado.checks = checks;
  estado.respuestas.heladera = heladera;
  modal = null;
  ultimoPasoRender = null;
  guardar();
  render();
  window.scrollTo(0, 0);
  toast('Plan reiniciado');
}

/* ------------------------------------------------------------------ init */

async function init() {
  cargar();

  const app = $('#app');
  app.addEventListener('click', onAppClick);
  app.addEventListener('input', onAppInput);
  const modalRoot = $('#modal-root');
  modalRoot.addEventListener('click', onAppClick);
  document.addEventListener('keydown', onKeydown);
  // si una imagen no carga (sin red / falta el archivo), se oculta y queda el fondo del contenedor
  document.addEventListener('error', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'IMG') return;
    const fb = el.dataset && el.dataset.fallback;
    if (fb) {                                          // receta sin imagen propia -> foto del tipo de comida
      el.removeAttribute('data-fallback');
      el.src = fb;
      return;
    }
    el.classList.add('img-rota');
  }, true);

  try {
    const [res, resNut] = await Promise.all([
      fetch(RECETAS_URL, { cache: 'no-store' }),
      fetch(NUTRICION_URL, { cache: 'no-store' }).catch(() => null),
    ]);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const recetas = data.recetas || data;
    if (!Array.isArray(recetas) || !recetas.length) throw new Error('Banco vacío');

    // Nutrición opcional: si falta el archivo, la app funciona igual sin calorías.
    let nutricion = null;
    if (resNut && resNut.ok) {
      try { nutricion = await resNut.json(); } catch (e) { nutricion = null; }
    }
    RECETAS = nutricion ? enriquecerRecetas(recetas, nutricion) : recetas;
    NUTRICION = nutricion;
    INGREDIENTES = listaDeIngredientes(recetas);
    hidratarNutricionDelPlan();
  } catch (e) {
    app.innerHTML = `
      <main class="paso">
        <header class="paso-head">
          <span class="eyebrow">Ups</span>
          <h1>No pudimos cargar las recetas</h1>
          <p class="sub">El banco está en <code>data/recipes.json</code>. Si abriste el archivo con doble clic (file://), el navegador bloquea la lectura: serví la carpeta por HTTP.</p>
          <pre class="code">python3 -m http.server 8000
# luego abrí http://localhost:8000</pre>
          <p class="sub">Detalle: ${esc(e.message || e)}</p>
        </header>
      </main>`;
    return;
  }

  render();
  registrarServiceWorker();
}

/** Planes guardados antes de existir la tabla nutricional: se la agregamos al cargar. */
function hidratarNutricionDelPlan() {
  if (!estado.plan || !NUTRICION) return;
  estado.plan.menu = estado.plan.menu.map((d) => {
    const comidas = { ...d.comidas };
    for (const c of COMIDAS) {
      const r = comidas[c];
      if (r && !r.nutricion) {
        const [enr] = enriquecerRecetas([r], NUTRICION);
        comidas[c] = enr;
      }
    }
    return { ...d, comidas };
  });
}

/** Ingredientes únicos del banco, ordenados por categoría, para el picker de la heladera. */
function listaDeIngredientes(recetas) {
  const vistos = new Map();
  for (const r of recetas) {
    for (const i of r.ingredientes || []) {
      if (i.comprar === false) continue;
      if (!vistos.has(i.nombre)) vistos.set(i.nombre, { nombre: i.nombre, categoria: i.categoria });
    }
  }
  return [...vistos.values()];
}

/** PWA: offline después de la primera visita (en https o con ?sw=1 para probar en local). */
function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const forzar = new URLSearchParams(location.search).has('sw');
  if (location.protocol !== 'https:' && !forzar) return;
  navigator.serviceWorker.register('./sw.js').catch(() => { /* sin SW la app sigue funcionando */ });
}

init();
