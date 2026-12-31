#!/usr/bin/env python3
"""Genera una imagen IA por receta (data/recipes.json) -> assets/img/recetas/<id>.webp

    python3 scripts/generar-imagenes-recetas.py

Usa Pollinations (Flux) anónimo: 1 imagen cada 45 s, así que 79 recetas tardan ~1 h.
Se puede cortar y volver a correr: saltea las que ya están generadas.
Requiere Pillow.
"""
import os, sys, json, time, re, hashlib, urllib.parse, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'assets', 'img', 'recetas-raw')
OUT = os.path.join(ROOT, 'assets', 'img', 'recetas')
os.makedirs(RAW, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

STYLE = (', close-up, food fills the frame, realistic food photography, homemade and appetizing, '
         'dark ceramic plate, dark slate background, natural soft window light, shallow depth of field, '
         'high detail, no text, no watermark, no people, no hands')

recetas = json.load(open(os.path.join(ROOT, 'data', 'recipes.json')))['recetas']
orden = {'desayuno': 0, 'almuerzo': 1, 'cena': 2}
recetas.sort(key=lambda r: (orden.get(r['tipo'], 9), r['id']))


def seed_for(rid):
    return int(hashlib.md5(rid.encode()).hexdigest()[:6], 16) % 99991


def fetch(r):
    rid = r['id']
    out = os.path.join(RAW, rid + '.jpg')
    if os.path.exists(out) and os.path.getsize(out) > 5000:
        return 'ok'
    prompt = f"{r['nombre']}{STYLE}"
    url = ('https://image.pollinations.ai/prompt/' + urllib.parse.quote(prompt) +
           f'?width=512&height=512&seed={seed_for(rid)}&nologo=true')
    for intento in range(5):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'mealplanner/1.0'})
            with urllib.request.urlopen(req, timeout=150) as resp:
                data = resp.read()
            if len(data) > 5000:
                open(out, 'wb').write(data)
                return f'OK {len(data)}b'
            return f'corta {len(data)}b'
        except urllib.error.HTTPError as e:
            body = ''
            try:
                body = e.read().decode('utf-8', 'replace')
            except Exception:
                pass
            m = re.search(r'Retry after (\d+)s', body)
            espera = int(m.group(1)) if m else 20
            print(f'  {rid}: HTTP {e.code} espero {espera}s', flush=True)
            time.sleep(espera + 2)
        except Exception as e:
            print(f'  {rid}: {e}', flush=True)
            time.sleep(12)
    return 'FALLÓ'


def procesar():
    from PIL import Image
    n = 0
    for f in sorted(os.listdir(RAW)):
        if not f.endswith('.jpg'):
            continue
        rid = f[:-4]
        dst = os.path.join(OUT, rid + '.webp')
        if os.path.exists(dst) and os.path.getmtime(dst) >= os.path.getmtime(os.path.join(RAW, f)):
            continue
        im = Image.open(os.path.join(RAW, f)).convert('RGB')
        w, h = im.size
        alto = h - 60  # saca la marca de agua de abajo
        lado = min(w, alto)
        x0, y0 = (w - lado) // 2, max(0, (alto - lado) // 2)
        im.crop((x0, y0, x0 + lado, y0 + lado)).resize((384, 384), Image.LANCZOS).save(dst, 'WEBP', quality=72, method=6)
        n += 1
    return n


def main():
    total = len(recetas)
    hechas = 0
    if '--procesar' in sys.argv:
        print(f'{procesar()} webp nuevos')
        return
    for i, r in enumerate(recetas, 1):
        estado = fetch(r)
        if estado.startswith('OK'):
            hechas += 1
        print(f"[{i}/{total}] {r['id']} {r['nombre']} -> {estado}", flush=True)
        if i % 5 == 0:
            procesar()
        time.sleep(46)
    print('convirtiendo…', flush=True)
    print(f'{procesar()} webp nuevos', flush=True)
    print('FIN', flush=True)


if __name__ == '__main__':
    main()
