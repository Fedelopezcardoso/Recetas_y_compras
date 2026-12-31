# 🍽️ Planificador de comida — MVP

Web app **mobile-first** para planificar Desayuno / Almuerzo / Cena y generar automáticamente la **lista de compras consolidada**, sin backend.

**Demo en vivo:** https://fedelopezcardoso.github.io/Recetas_y_compras/

- **Inicio con atajos**: botón «🎲 Receta al azar» (abre una receta suelta, con «Otra al azar», respetando tus restricciones) y «🧊 Mi heladera» (te lleva directo al selector de lo que ya tenés en casa, ya abierto).
- **Imágenes generadas con IA** (Flux vía Pollinations): una por cada receta en `assets/img/recetas/<id>.webp` (tarjeta y cabecera de la ficha), más las ilustraciones de marca, atajos, tipos de comida, enfoques, comidas y categorías de la lista de compras (ver [Imágenes](#imágenes)).
- Wizard de 6 pasos con barra de progreso, botón atrás y CTA fijo abajo.
- Porciones equivalentes: adulto = 1.0 · niño 0–3 = 0.3 · 4–8 = 0.5 · 9–13 = 0.75 · 14+ = 1.0.
- Ilustración SVG dinámica: mesa ámbar con platos (adultos naranja, niños verdes más chicos) que se agregan/quitan y se redistribuyen.
- **Objetivo calórico configurable** (paso 3): sin objetivo, 1.600 / 1.800 / 2.000 / 2.200 o un valor propio entre 1.200 y 3.500 kcal por persona y día. El menú se balancea para caer dentro de ±10 % cada día; si no se puede, lo dice en pantalla en vez de fingir.
- **Calorías y macros** por comida, por día y promedio del plan, con tabla propia de 85 alimentos verificada contra **USDA FoodData Central** (82 con ficha USDA, 3 estimados declarados, 7 pesos de porción estimados y documentados).
- **"Lo que tengo en la heladera"**: se marca en el paso 6 o desde la lista de compras; esos ítems no se compran, se muestran aparte y el generador prioriza recetas que los usen.
- Resultado con 2 pestañas: **Menú y recetas** (por día, tarjetas con foto, modal con foto de cabecera + ingredientes ya escalados + nutrición + alertas de rótulo + pasos + "Cambiar esta comida" + mover a otro día) y **Lista de compras** (consolidada por categoría, checkboxes persistentes, bloque desplegable **"🍽️ Recetas de estos días"** con las 3 comidas de cada día que abren su ficha, copiar para WhatsApp —el texto copiado incluye el menú día por día—, compartir, nuevo plan).
- Banco de **79 recetas** (29 desayunos · 24 almuerzos · 26 cenas) en `data/recipes.json`, con etiquetas de enfoque **verificables** (rápido ≤ 30 min · alto en proteína ≥ 25 g · liviano ≤ 620 kcal y ≤ 28 g de grasa).
- **PWA**: manifest + service worker (offline después de la primera visita) e íconos instalables.
- Estado guardado en `localStorage` (plan, paso del wizard, pestaña activa, ítems tachados y heladera).

## Cómo ejecutarlo

No necesita build ni dependencias. Cualquier servidor estático sirve:

```bash
cd mealplanner
python3 -m http.server 8000      # o: npm run serve
# abrir http://localhost:8000
```

> Abrir `index.html` con doble clic (`file://`) **no** funciona: los módulos ES y el `fetch` de `data/recipes.json` quedan bloqueados por el navegador. La app muestra un aviso con la instrucción en ese caso.

Tests del motor (Node 18+) y auditorías:

```bash
npm test            # node scripts/test-plan.mjs → 29 tests
npm run verify      # auditoría del banco: cantidades, alérgenos, etiquetas, procedencia
npm run audit:usda  # vuelve a bajar los CSV de USDA y compara la tabla (necesita red)
```

El service worker se registra solo en `https` (o sea, en GitHub Pages). Para probar el modo offline en local: abrí `http://localhost:8000/?sw=1`. Si cambiás archivos y no ves los cambios, subí `VERSION` en `sw.js` o desregistrá el SW desde DevTools → Application.

## Publicar en GitHub Pages

Es un sitio estático puro, sin paso de build:

```bash
git init -b main
git add .
git commit -m "Meal planner MVP"
git remote add origin git@github.com:<usuario>/<repo>.git
git push -u origin main
```

Después en el repo: **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)` → Save**.
En ~1 minuto queda en `https://<usuario>.github.io/<repo>/` (y se puede instalar como app desde el navegador).

Este repo ya está publicado: `git push origin main` y en ~1 minuto se actualiza https://fedelopezcardoso.github.io/Recetas_y_compras/. Si cambiás archivos estáticos y el navegador no los toma, subí `VERSION` en `sw.js` (el service worker cachea la versión anterior).

`package.json` y `scripts/` no molestan al sitio publicado (son sólo para tests locales).

## Estructura

```
index.html                shell (sólo #app, #modal-root, #toast) + manifest + íconos
styles.css                tema dark + todos los componentes
js/app.js                 UI: wizard, resultados, modal, persistencia, heladera, copiar/compartir
js/mealPlanner.js         MOTOR: porciones, filtrado, generación, balanceo calórico, swap, lista, nutrición, adaptador LLM
data/recipes.json         banco de recetas (79)
data/nutricion.json       tabla de 85 alimentos con fuente USDA por alimento (ver abajo)
assets/img/*.webp         imágenes ilustrativas generadas con IA (320x320, ~5–15 KB c/u)
assets/img/recetas/*.webp una imagen IA por receta (384x384, se nombra con el id: des-01.webp…)
scripts/generar-imagenes.py  regenera esas imágenes (Pollinations/Flux) y las pasa a webp
manifest.webmanifest      PWA
sw.js                     service worker (cache-first + revalidación)
icons/                    íconos 192 / 512 / maskable / apple-touch
scripts/test-plan.mjs     tests del motor (node)
scripts/verificar-datos.mjs  auditoría del banco (cantidades, alérgenos, etiquetas, procedencia)
scripts/auditoria-usda.py    re-verificación contra los CSV de USDA (descarga y compara)
```

### Modelo de datos

Cada receta:

```json
{
  "id": "des-01", "tipo": "desayuno", "nombre": "Avena con banana y nueces", "tiempo": 5,
  "tags": ["economico", "rapido", "equilibrado", "mealprep"],
  "tipos": ["casera", "vegetariana"],
  "ingredientes": [
    { "nombre": "Avena arrollada", "cantidad": 60, "unidad": "g", "categoria": "almacen", "alergenos": ["gluten"] }
  ],
  "pasos": ["…"], "tip": "opcional"
}
```

`cantidad` es **por porción equivalente** (1 adulto): se multiplica por `comensales.porciones` al mostrar y al armar la lista. `alergenos` es lo que usan las restricciones (`sin_tacc` → `gluten`, `sin_lactosa` → `lactosa`, etc.), así que las restricciones son 100% datos: agregar una receta nueva no requiere tocar código.

### Nutrición

`data/nutricion.json` tiene, por cada alimento, valores por 100 g (o 100 ml): `kcal`, `prot`, `carb`, `gras`, más `gUnidad` (gramos por unidad: huevo 50 g, banana 118 g, tomate 123 g…) y `gCda` (gramos por cucharada: aceite 13,5 g, miel 21 g…). Al arrancar, `enriquecerRecetas(recetas, nutricion)` calcula `receta.nutricion` **por porción**, que viaja con el plan (también se hidrata en planes viejos guardados en `localStorage`). Si el archivo falta o no se puede leer, la app funciona igual sin calorías. Para agregar un alimento nuevo alcanza con sumarlo a la tabla; los tests avisan si alguna receta usa un ingrediente sin datos.

### Precisión de los datos y límites (leer antes de usarlo como base alimentaria)

- **De dónde salen los números.** `data/nutricion.json` se armó contra **USDA FoodData Central** (SR Legacy 2018-04 + Foundation Foods 2025-04-24, descargados el 2026-12-30). Cada alimento guarda su `usda.fdc_id` y la descripción exacta del registro; kcal, proteínas, carbohidratos y grasas son los valores de USDA para 100 g (verificado con `npm run audit:usda`, que vuelve a bajar los CSV y compara).
- **Qué es estimado y está declarado.** 82 de 85 alimentos tienen ficha USDA. Sin equivalente USDA quedaron 3: `Chorizo` (valor típico argentino, varía 250–400 kcal/100 g), `Masa para pizza` (270 kcal/100 g típico de masa de harina) y `Mate cocido (saquitos)` (~5 kcal, es infusión). Los pesos de porción (`gUnidad`/`gCda`) salen de `food_portion.csv` de USDA; 7 son estimados y lo dicen (`porcion_estimada`): cubito de caldo 10 g, ajo 40 g la cabeza, berenjena 400 g, manzana 182 g, mostaza y orégano por conversión de cdita, mantequilla de maní 16 g por cucharada nivelada.
- **Recetas.** Las cantidades por porción son una propuesta culinaria razonable (se auditan con topes por ingrediente en `npm run verify`: aceite ≤ 4,5 cda, carne ≤ 250 g, queso ≤ 120 g, etc.), **no** una prescripción dietética. Los pasos son orientativos.
- **Cuánto puede variar.** Los valores USDA son promedios de laboratorio: entre marcas, cortes y métodos de cocción la diferencia real suele ser ±10–15 %. La app lo avisa en cada receta.
- **Cobertura del plan.** El menú cubre desayuno, almuerzo y cena: sin objetivo, un plan promedio ronda **1.550–1.600 kcal por persona** (déficit para un adulto promedio, y no incluye colaciones). Si necesitás más energía, usá el objetivo calórico (el banco llega hasta ~2.200–2.300 kcal/día; por encima de eso la app avisa que no alcanza).
- **Alérgenos: criterio prudente, no certificación.** Las restricciones son datos (`alergenos` por ingrediente) y se aplican de forma dura. El caldo cubito está marcado con gluten (los comerciales casi siempre lo tienen) y los procesados dudosos (chorizo, jamón cocido, salsa de soja, mayonesa) muestran un aviso de rótulo en la receta. **Para celiaquía o alergias severas hay que verificar cada rótulo**: esto es una ayuda para planificar, no un reemplazo del criterio médico.
- **Lo que NO está medido:** los enfoques "Económico" (no hay precios), "Equilibrado" y "Meal prep" son criterios editoriales. Los otros tres sí son verificables y los chequean los tests: **Rápido** ≤ 30 min, **Alto en proteína** ≥ 25 g de proteína por porción, **Liviano** ≤ 620 kcal y ≤ 28 g de grasa.

### Imágenes

Las fotos de `assets/img/` las generó una IA (Flux, vía la API gratuita de Pollinations.ai) y se convirtieron a webp con `scripts/generar-imagenes.py`. Hay una **imagen por receta** (`assets/img/recetas/<id>.webp`, generada con el nombre de la receta como prompt) y fotos genéricas para marca, atajos, enfoques, estilos, tipos de comida y categorías. **Son ilustrativas**: la IA aproxima el plato, no es la foto exacta de la receta (y a veces confunde ingredientes). Si falta la imagen de una receta, la app cae automáticamente a la foto genérica de su tipo de comida; si tampoco está, queda el fondo del contenedor. Para reemplazarlas por fotos propias: poné el archivo con el mismo nombre (`assets/img/recetas/des-01.webp`, etc.).

### "Lo que tengo en la heladera"

Se guarda como lista de nombres de ingredientes (`respuestas.heladera` / `plan.heladera`). Efecto doble: `buildShoppingList()` excluye esos ítems (y `resumenHeladera()` los devuelve con su cantidad para mostrarlos aparte) y el generador les da un bonus en el scoring a las recetas que los usan. Se puede marcar desde el paso 6 (buscador + chips por categoría) o desde la lista con el botón 🧊 de cada ítem; el "Nuevo plan" conserva la heladera.

### Prioridades del generador

1. **Restricciones y evitados**: duro, nunca se relajan (se filtran antes de elegir).
2. **Estilo de cocina** (`tipos`): se agotan todas las recetas del estilo elegido antes de soltarlo. La mediterránea viene preseleccionada y tiene bonus extra en el scoring.
3. **Enfoque** (`tags` / ≤30 min si es "Rápido").
4. **Variedad**: no repite receta en el mismo día ni en la misma comida en los últimos 2 días; evita repetir en todo el plan mientras haya opciones.
5. **Objetivo calórico** (opcional): al final, `balancearMenu()` cambia comidas del mismo tipo hasta que cada día queda dentro de ±5–10 % del objetivo, primero con recetas que no están en el plan y después permitiendo repetir (nunca en días seguidos). Si no hay forma de llegar, `plan.balance.logrado` queda en `false` y la UI lo muestra. `swapMeal()` vuelve a balancear el día cuando cambiás una comida, sin tocar la que elegiste a mano.

### Cambiar el generador por un LLM

`js/mealPlanner.js` no toca el DOM y sus funciones son `async` a propósito. Para usar DeepSeek/Ollama:

```js
import { construirPrompt, planDesdeJSON } from './js/mealPlanner.js';

const prompt = construirPrompt(estado.respuestas);           // describe el esquema JSON exacto
const data = await fetch('https://tu-proxy/api/plan', {      // nunca expongas la API key en el front
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ prompt })
}).then(r => r.json());
estado.plan = planDesdeJSON(data, estado.respuestas);         // valida y normaliza al mismo esquema
```

`planDesdeJSON()` acepta el mismo JSON que devuelve `generatePlan()` (`{ menu: [{ dia, comidas: { desayuno, almuerzo, cena } }] }` con recetas completas), así la UI, la lista de compras y "Cambiar esta comida" siguen funcionando sin cambios. Para el swap, pedile al LLM una receta del mismo `tipo` que respete las restricciones del plan.

## Roadmap (ideas para la v4)

**Ya en la v3:** objetivo calórico configurable con balanceo del menú y aviso cuando no se alcanza; tabla nutricional re-hecha contra USDA con fuente por alimento; etiquetas de enfoque verificables; alertas de rótulo en procesados; scripts de auditoría (`verify`, `audit:usda`).

**En la v2:** heladera ("lo que tengo en casa") con exclusión de la lista y bonus en el menú, calorías + macros por comida/día/plan, mover una comida a otro día, PWA offline, compartir con `navigator.share`.

Pendiente:

1. **Presupuesto y precios**: estimar costo por plan (o precios de un super online) y que "Económico" filtre por costo real.
2. **Reasignar tipo de comida**: mover un almuerzo a cena (hoy se intercambia la misma comida entre días).
3. **Sobrantes reales**: aprovechar ingredientes abiertos entre días (media lata de garbanzos, medio pote de ricota) y agrupar "cocinar el domingo".
4. **Reparto de calorías por comida**: hoy el objetivo es diario; se podría fijar el % por desayuno/almuerzo/cena (p. ej. 25/40/35) y editarlo.
5. **Cantidades editables** en la lista y **sincronizar** el plan entre dispositivos (Supabase o estado en la URL).
6. **Banco ampliable**: recetas con foto, filtro por tiempo total, más recetas antiinflamatorias/vegetarianas y generación híbrida banco + LLM con caché.
