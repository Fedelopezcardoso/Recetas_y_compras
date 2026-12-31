#!/usr/bin/env python3
"""Genera las imágenes ilustrativas de assets/img/ y las convierte a webp 320x320.

    python3 scripts/generar-imagenes.py            # genera las que faltan y convierte todo
    python3 scripts/generar-imagenes.py --procesar  # solo convierte (raw/ -> webp)

Fuente: Flux vía Pollinations.ai (gratuito, límite anónimo ~1 imagen cada 45 s).
Las imágenes son ilustrativas (no corresponden a las recetas exactas de la app).
Requiere Pillow.
"""
import os, sys, json, time, urllib.parse, urllib.request, urllib.error
glob = None


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_RAW = os.path.join(ROOT, 'assets', 'img', 'raw')
os.makedirs(OUT_RAW, exist_ok=True)
STYLE = (', realistic photograph, appetizing homemade food, natural soft window light, '
         'dark charcoal slate background, shallow depth of field, 50mm lens, high detail, '
         'no text, no watermark, no people, no hands')
# orden de prioridad
IMGS = [
    ('logo', 'minimal top-down photo of a white ceramic plate with a fork and knife on a dark charcoal table, warm rim light'),
    ('atajo-receta', 'top-down photo of a colorful home-cooked plate of grilled chicken with roasted potatoes and fresh salad on a dark ceramic plate'),
    ('meal-desayuno', 'breakfast plate with fried egg, toast, avocado slices and a cup of coffee on a dark wooden table'),
    ('meal-almuerzo', 'lunch plate of breaded beef milanesa with mashed potatoes and a lemon wedge'),
    ('enfoque-economico', 'bowl of lentil stew with carrots and potatoes on a dark table'),
    ('enfoque-equilibrado', 'balanced plate with rice, grilled salmon, roasted vegetables and salad'),
    ('enfoque-proteico', 'grilled chicken breast with boiled eggs and a bowl of greek yogurt on dark slate'),
    ('enfoque-liviano', 'fresh green salad with cherry tomatoes, cucumber and a piece of grilled fish'),
    ('enfoque-rapido', 'quick chicken and vegetable wrap cut in half on a dark board'),
    ('enfoque-mealprep', 'stacked glass meal prep containers with rice, chicken and vegetables on a dark kitchen counter'),
    ('tipo-mediterranea', 'mediterranean plate with olive oil, olives, tomatoes, chickpeas and grilled fish'),
    ('tipo-casera', 'homestyle beef stew with potatoes and carrots in a rustic bowl'),
    ('tipo-argentina', 'argentine empanadas and grilled beef asado on a wooden board with chimichurri sauce'),
    ('tipo-asiatica', 'asian stir fry with rice, vegetables and soy sauce in a dark wok'),
    ('tipo-vegetariana', 'vegetarian bowl with roasted vegetables, chickpeas, avocado and quinoa'),
    ('tipo-bajocarbo', 'low carb plate with grilled chicken, cauliflower rice and green salad'),
    ('cat-verduleria', 'fresh vegetables pile with tomatoes, lettuce, carrots and onions on dark slate'),
    ('cat-carnes', 'raw beef steak and chicken breast on dark slate with rosemary sprigs'),
    ('cat-lacteos', 'milk bottle, cheese wedge, butter and eggs on dark slate'),
    ('cat-almacen', 'pantry dry goods, rice, pasta, lentils and canned tomatoes in glass jars on a dark shelf'),
    ('cat-panaderia', 'rustic sourdough bread loaf and slices on a dark table'),
    ('cat-condimentos', 'olive oil bottle, salt, pepper, paprika and oregano in small bowls on dark slate'),
]
SEEDS = {k: 1000 + i * 37 for i, (k, _) in enumerate(IMGS)}


def fetch(name, prompt):
    out = os.path.join(OUT_RAW, name + '.jpg')
    if os.path.exists(out) and os.path.getsize(out) > 5000:
        print(f'{name}: ya está', flush=True)
        return True
    url = ('https://image.pollinations.ai/prompt/' + urllib.parse.quote(prompt + STYLE) +
           f'?width=512&height=512&seed={SEEDS[name]}&nologo=true')
    for intento in range(6):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'mealplanner/1.0'})
            with urllib.request.urlopen(req, timeout=150) as r:
                data = r.read()
            if len(data) > 5000:
                open(out, 'wb').write(data)
                print(f'{name}: OK {len(data)}b', flush=True)
                return True
            print(f'{name}: respuesta corta ({len(data)}b)', flush=True)
        except urllib.error.HTTPError as e:
            body = ''
            try:
                body = e.read().decode('utf-8', 'replace')
            except Exception:
                pass
            espera = None
            try:
                espera = json.loads(body)['error'].get('retry_after')
            except Exception:
                pass
            if espera is None:
                import re
                m = re.search(r'Retry after (\d+)s', body)
                espera = int(m.group(1)) if m else 20
            print(f'{name}: HTTP {e.code} — espero {espera}s ({intento+1}/6)', flush=True)
            time.sleep(int(espera) + 2)
            continue
        except Exception as e:
            print(f'{name}: error {e} — espero 15s', flush=True)
            time.sleep(15)
            continue
        time.sleep(46)
    print(f'{name}: FALLÓ', flush=True)
    return False


def main():
    only = None
    if '--only' in sys.argv:
        only = set(sys.argv[sys.argv.index('--only') + 1].split(','))
    for name, prompt in IMGS:
        if only and name not in only:
            continue
        fetch(name, prompt)
        time.sleep(46)
    print('FIN', flush=True)




def procesar():
    import glob as _glob
    from PIL import Image
    RAW = OUT_RAW
    OUT = os.path.dirname(OUT_RAW)
    SIZE = 320
    n = 0
    for src in sorted(_glob.glob(os.path.join(RAW, '*.jpg'))):
        name = os.path.splitext(os.path.basename(src))[0]
        dst = os.path.join(OUT, name + '.webp')
        im = Image.open(src).convert('RGB')
        w, h = im.size
        alto = h - 60  # recorta la marca de agua inferior
        lado = min(w, alto)
        x0 = (w - lado) // 2
        y0 = max(0, (alto - lado) // 2)
        im = im.crop((x0, y0, x0 + lado, y0 + lado)).resize((SIZE, SIZE), Image.LANCZOS)
        im.save(dst, 'WEBP', quality=76, method=6)
        print(f'{name}: {os.path.getsize(dst)//1024} KB')
        n += 1
    print(f'{n} imágenes procesadas')


if __name__ == '__main__':
    if '--procesar' not in sys.argv:
        main()
    procesar()
