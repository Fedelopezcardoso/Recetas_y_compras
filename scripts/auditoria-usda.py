#!/usr/bin/env python3
"""
Re-auditoría de data/nutricion.json contra USDA FoodData Central.

Uso:
    python3 scripts/auditoria-usda.py            # descarga los CSV (una vez) y compara
    python3 scripts/auditoria-usda.py --cache DIR

Qué verifica:
  - que cada alimento con `usda.fdc_id` exista en el dataset y que kcal/proteína/carbos/grasas
    coincidan con los valores USDA para 100 g (tolerancia 0,6 kcal y 0,1 g)
  - que los pesos por unidad y por cucharada (gUnidad / gCda) coincidan con food_portion.csv
    cuando no están marcados como estimados
  - lista los alimentos `estimado` (sin equivalente USDA) y las porciones estimadas

Sale con código 1 si encuentra diferencias.
"""
import csv
import io
import json
import os
import sys
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JSON_PATH = os.path.join(ROOT, 'data', 'nutricion.json')
DATASETS = {
    'sr': 'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip',
    'foundation': 'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_csv_2025-04-24.zip',
}
NUTRIENTS = {'kcal': [1008, 2047, 2048], 'prot': [1003], 'carb': [1005], 'gras': [1004]}
WANT = {n for ids in NUTRIENTS.values() for n in ids}


def cache_dir():
    args = sys.argv[1:]
    if '--cache' in args:
        return args[args.index('--cache') + 1]
    return os.path.join(os.path.expanduser('~'), '.cache', 'mealplanner-usda')


def fetch(dest, name, url):
    path = os.path.join(dest, name + '.zip')
    if not os.path.exists(path):
        print(f'descargando {name} …', flush=True)
        urllib.request.urlretrieve(url, path)
    return path


def load(dest):
    foods, nutr, portions = {}, {}, {}
    for name, url in DATASETS.items():
        zpath = fetch(dest, name, url)
        with zipfile.ZipFile(zpath) as z:
            members = {os.path.basename(m): m for m in z.namelist()}
            with z.open(members['food.csv']) as fh:
                for r in csv.DictReader(io.TextIOWrapper(fh, 'utf-8')):
                    foods[r['fdc_id']] = r['description']
            with z.open(members['food_nutrient.csv']) as fh:
                for r in csv.DictReader(io.TextIOWrapper(fh, 'utf-8')):
                    nid = int(r['nutrient_id'])
                    if nid in WANT:
                        try:
                            nutr.setdefault(r['fdc_id'], {})[nid] = float(r['amount'])
                        except ValueError:
                            pass
            if 'food_portion.csv' in members:
                with z.open(members['food_portion.csv']) as fh:
                    for r in csv.DictReader(io.TextIOWrapper(fh, 'utf-8')):
                        try:
                            gw = float(r['gram_weight'])
                        except ValueError:
                            continue
                        portions.setdefault(r['fdc_id'], []).append(
                            ((r.get('modifier') or r.get('portion_description') or '').strip(), gw))
    return foods, nutr, portions


def main():
    dest = cache_dir()
    os.makedirs(dest, exist_ok=True)
    data = json.load(open(JSON_PATH, encoding='utf-8'))
    foods, nutr, portions = load(dest)

    errores, avisos, ok = [], [], 0
    estimados, porc_est = [], []
    for nombre, d in data['alimentos'].items():
        u = d.get('usda')
        if not u:
            estimados.append((nombre, d.get('estimado', '')))
            continue
        fid = str(u['fdc_id'])
        if fid not in foods:
            errores.append(f'{nombre}: fdc_id {fid} no está en los datasets descargados')
            continue
        if foods[fid] != u['desc']:
            avisos.append(f'{nombre}: descripción USDA cambió\n    tabla: {u["desc"]}\n    USDA : {foods[fid]}')
        n = nutr.get(fid, {})
        vals = {
            'kcal': next((n[i] for i in NUTRIENTS['kcal'] if i in n), None),
            'prot': n.get(1003), 'carb': n.get(1005), 'gras': n.get(1004),
        }
        for k, tol in (('kcal', 0.6), ('prot', 0.1), ('carb', 0.1), ('gras', 0.1)):
            v = vals[k]
            if v is None:
                errores.append(f'{nombre}: USDA no informa {k}')
                continue
            # USDA a veces informa valores negativos por artefacto de cálculo (p.ej. carbohidratos)
            v = max(v, 0.0)
            if abs(d[k] - v) > tol:
                errores.append(f'{nombre}: {k} tabla={d[k]} USDA={round(v, 2)}')
        # porciones
        ps = portions.get(fid, [])
        if d.get('porcion_estimada'):
            porc_est.append((nombre, d.get('gUnidad') or d.get('gCda'), d['porcion_estimada']))
        else:
            if 'gUnidad' in d and not any(abs(g - d['gUnidad']) < 0.01 for _, g in ps):
                errores.append(f'{nombre}: gUnidad={d["gUnidad"]} no aparece en food_portion.csv ({ps[:4]})')
            if 'gCda' in d and not any(abs(g - d['gCda']) < 0.01 for m, g in ps if m.lower() in ('tbsp', 'tablespoon')):
                errores.append(f'{nombre}: gCda={d["gCda"]} no aparece como tablespoon en food_portion.csv ({ps[:4]})')
        ok += 1

    print(f'alimentos en la tabla: {len(data["alimentos"])}')
    print(f'  con ficha USDA verificada: {ok}')
    print(f'  estimados (sin equivalente USDA): {len(estimados)}')
    for nombre, motivo in estimados:
        print(f'    - {nombre}: {motivo}')
    print(f'  con porción estimada: {len(porc_est)}')
    for nombre, g, motivo in porc_est:
        print(f'    - {nombre}: {g} g — {motivo}')
    if avisos:
        print('\nAVISOS:')
        for a in avisos:
            print('  ' + a)
    if errores:
        print(f'\nDIFERENCIAS ({len(errores)}):')
        for e in errores:
            print('  ✗ ' + e)
        return 1
    print('\n✓ Todos los valores con ficha USDA coinciden con los datasets descargados.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
