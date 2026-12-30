# 🍽️ Meal Planner — MVP

Web app **mobile-first** para planificar Desayuno / Almuerzo / Cena y generar automáticamente la **lista de compras consolidada**, sin backend.

- Wizard de 5 pasos con barra de progreso, botón atrás y CTA fijo abajo.
- Porciones equivalentes: adulto = 1.0 · niño 0–3 = 0.3 · 4–8 = 0.5 · 9–13 = 0.75 · 14+ = 1.0.
- Ilustración SVG dinámica: mesa ámbar con platos (adultos naranja, niños verdes más chicos) que se agregan/quitan y se redistribuyen.
- Resultado con 2 pestañas: **Menú y recetas** (por día, modal con ingredientes ya escalados + pasos + "Cambiar esta comida") y **Lista de compras** (consolidada por categoría, checkboxes persistentes, copiar para WhatsApp, nuevo plan).
- Banco de **74 recetas** (26 desayunos · 24 almuerzos · 24 cenas) en `data/recipes.json`.
- Estado guardado en `localStorage` (plan, paso del wizard, pestaña activa y ítems tachados).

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
npm test        # node scripts/test-plan.mjs → 14 tests
```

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
En ~1 minuto queda en `https://<usuario>.github.io/<repo>/`.

`package.json` y `scripts/` no molestan al sitio publicado (son sólo para tests locales).

## Estructura

```
index.html              shell (sólo #app, #modal-root, #toast)
styles.css              tema dark + todos los componentes
js/app.js               UI: wizard, resultados, modal, persistencia, copiar a WhatsApp
js/mealPlanner.js       MOTOR: porciones, filtrado, generación, swap, lista, adaptador LLM
data/recipes.json       banco de recetas (74)
scripts/test-plan.mjs   tests del motor (node)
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

## Mejoras sugeridas para la v2

1. **Despensa / "ya tengo en casa"**: marcar ingredientes que no hay que comprar y restarlos de la lista.
2. **Presupuesto y precios**: estimar costo por plan (o consumir precios de un super online) y que "Económico" filtre por costo real.
3. **Intercambio libre**: poder mover recetas entre días o reasignar un almuerzo a cena (hoy sólo rota la misma comida).
4. **Sobrantes / meal prep real**: aprovechar ingredientes abiertos (media lata de garbanzos, medio pote de ricota) entre días, y agrupar "cocinar el domingo".
5. **Banco ampliable**: filtros por tiempo total, técnicas, y recetas con foto; o generación híbrida banco + LLM (con caché) y validación de alérgenos del lado del cliente.
6. **PWA + offline**: manifest, service worker y compartir por `navigator.share` en mobile; exportar a PDF/Google Keep.
7. **Nutrición**: macros aproximados por comida y chequeo de equilibrio semanal.
8. **Accesibilidad y sincronización**: sincronizar el plan entre dispositivos (Supabase/JSON en URL) y permitir editar cantidades de la lista a mano.
