"""Generate bundled Mobile data with the NeoWave Studio 1.5.5 workbook importer."""
import argparse
from dataclasses import asdict
import json
from pathlib import Path
import sys
from zipfile import ZipFile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--studio', type=Path, required=True, help='Directory with excel_import.py')
parser.add_argument('--reference', type=Path, required=True, help='NeoWave Mobile 1.2 APK')
parser.add_argument('kechad', type=Path)
parser.add_argument('kagol', type=Path)
parser.add_argument('mellat', type=Path)
args = parser.parse_args()
sys.path.insert(0, str(args.studio))
from excel_import import load_analysis_workbook

with ZipFile(args.reference) as apk:
    legacy = apk.read('assets/data.js').decode().strip()
legacy = json.loads(legacy.removeprefix('const workbook = ').removesuffix(';'))['symbols'][0]

def is_same_sheet(chart, frame):
    formulas = [formula for series in chart['series'] for formula in series if formula and '!' in formula]
    return all(formula.split('!', 1)[0].strip("'").casefold() == frame.casefold() for formula in formulas)

symbols = []
for code, name, path in [
    ('kechad', 'کچاد', args.kechad), ('kagol', 'کگل', args.kagol), ('vebmallat', 'وبملت', args.mellat)
]:
    frames, reports, metadata = load_analysis_workbook(path)
    catalog = {}
    for frame, points in frames.items():
        charts = {
            key: chart for key, chart in metadata[frame]['charts'].items()
            if chart['preview'] and is_same_sheet(chart, frame)
        }
        if not (points or charts):
            continue
        primary = max(charts, key=lambda key: len(charts[key]['drawings']), default=None)
        cash = [asdict(point) for point in points]
        excel = {**metadata[frame], 'charts': charts}
        if (code, frame) == ('kechad', '1M'):
            # Preserve legacy point indices and drawing order for on-device migration.
            if [(p['row'], p['price']) for p in cash] != [(p['row'], p['price']) for p in legacy['cash']]:
                raise ValueError('The workbook no longer matches the legacy count indices')
            cash = legacy['cash']
            primary = 'chart5'
            excel['charts'][primary] = legacy['excel']['charts'][primary]
        catalog[frame] = {'cash': cash, 'excel': excel, 'chart': primary, 'sourceReport': reports[frame]}
    symbols.append({'id': code, 'name': name, 'file': path.name, 'frames': catalog})

out = Path(__file__).resolve().parents[1] / 'app/assets/data.js'
out.write_text('const catalog = '+json.dumps(symbols, ensure_ascii=False, separators=(',', ':'))+';\n', encoding='utf-8')
for symbol in symbols:
    print(symbol['name'], [(f, len(v['cash']), v['chart']) for f,v in symbol['frames'].items()])
