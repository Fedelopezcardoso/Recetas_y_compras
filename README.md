# 🍽️ Meal Planner — MVP

Web app **mobile-first** para planificar Desayuno / Almuerzo / Cena y generar automáticamente la **lista de compras consolidada**, sin backend.

- Wizard de 5 pasos con barra de progreso, botón atrás y CTA fijo abajo.
- Porciones equivalentes: adulto = 1.0 · niño 0–3 = 0.3 · 4–8 = 0.5 · 9–13 = 0.75 · 14+ = 1.0.
- Ilustración SVG dinámica: mesa ámbar con platos (adultos naranja, niños verdes más chicos) que se agregan/quitan y se redistribuyen.
- **Calorías y macros** por comida, por día y promedio del plan (tabla propia de 85 alimentos en `data/nutricion.json`).
- **"Lo que tengo en la heladera"**: se marca en el paso 5 o desde la lista de compras; esos ítems no se compran, se muestran aparte y el generador prioriza recetas que los usen.
- Resultado con 2 pestañas: **Menú y recetas** (por día, modal con ingredientes ya escalados + nutrición + pasos + "Cambiar esta comida" + mover a otro día) y **Lista de compras** (consolidada por categoría, checkboxes persistentes, copiar para WhatsApp, compartir, nuevo plan).
- Banco de **74 recetas** (26 desayunos · 24 almuerzos · 24 cenas) en `data/recipes.json`.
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

Tests del motor (Node 18+):

```bash
npm test        # node scripts/test-plan.mjs → 21 tests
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

`package.json` y `scripts/` no molestan al sitio publicado (son sólo para tests locales).

## Estructura

```
index.html                shell (sólo #app, #modal-root, #toast) + manifest + íconos
styles.css                tema dark + todos los componentes
js/app.js                 UI: wizard, resultados, modal, persistencia, heladera, copiar/compartir
js/mealPlanner.js         MOTOR: porciones, filtrado, generación, swap, lista, nutrición, adaptador LLM
data/recipes.json         banco de recetas (74)
data/nutricion.json       tabla de 85 alimentos (kcal, proteína, carbos, grasas por 100 g + g/unidad y g/cda)
manifest.webmanifest      PWA
sw.js                     service worker (cache-first + revalidación)
icons/                    íconos 192 / 512 / maskable / apple-touch
scripts/test-plan.mjs     tests del motor (node)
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

`data/nutricion.json` tiene, por cada alimento, valores por 100 g (o 100 ml): `kcal`, `prot`, `carb`, `gras`, más `gUnidad` (cuántos gramos pesa una unidad: huevo 55 g, banana 120 g, tomate 150 g…) y `gCda` (gramos por cucharada: aceite 14 g, miel 21 g…). Al arrancar, `enriquecerRecetas(recetas, nutricion)` calcula `receta.nutricion` **por porción**, que viaja con el plan (también se hidrata en planes viejos guardados en `localStorage`). Si el archivo falta o no se puede leer, la app funciona igual sin calorías. Para agregar un alimento nuevo alcanza con sumarlo a la tabla; los tests avisan si alguna receta usa un ingrediente sin datos.

### "Lo que tengo en la heladera"

Se guarda como lista de nombres de ingredientes (`respuestas.heladera` / `plan.heladera`). Efecto doble: `buildShoppingList()` excluye esos ítems (y `resumenHeladera()` los devuelve con su cantidad para mostrarlos aparte) y el generador les da un bonus en el scoring a las recetas que los usan. Se puede marcar desde el paso 5 (buscador + chips por categoría) o desde la lista con el botón 🧊 de cada ítem; el "Nuevo plan" conserva la heladera.

### Prioridades del generador

1. **Restricciones y evitados**: duro, nunca se relajan (se filtran antes de elegir).
2. **Estilo de cocina** (`tipos`): se agotan todas las recetas del estilo elegido antes de soltarlo. La mediterránea viene preseleccionada y tiene bonus extra en el scoring.
3. **Enfoque** (`tags` / ≤30 min si es "Rápido").
4. **Variedad**: no repite receta en el mismo día ni en la misma comida en los últimos 2 días; evita repetir en todo el plan mientras haya opciones.

`swapMeal()` (botón "Cambiar esta comida") repite la misma lógica con lo que ya está en el plan, respetando restricciones y evitando la receta actual.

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

## Roadmap (ideas para la v3)

**Ya en la v2:** heladera ("lo que tengo en casa") con exclusión de la lista y bonus en el menú, calorías + macros por comida/día/plan, mover una comida a otro día, PWA offline, compartir con `navigator.share`.

Pendiente:

1. **Presupuesto y precios**: estimar costo por plan (o precios de un super online) y que "Económico" filtre por costo real.
2. **Reasignar tipo de comida**: mover un almuerzo a cena (hoy se intercambia la misma comida entre días).
3. **Sobrantes reales**: aprovechar ingredientes abiertos entre días (media lata de garbanzos, medio pote de ricota) y agrupar "cocinar el domingo".
4. **Objetivo calórico**: pedir kcal diarias objetivo y que el generador apunte a ese rango (la tabla nutricional ya está).
5. **Cantidades editables** en la lista y **sincronizar** el plan entre dispositivos (Supabase o estado en la URL).
6. **Banco ampliable**: recetas con foto, filtro por tiempo total y generación híbrida banco + LLM con caché.
