"""Two stored runs compared cell by cell (docs/COMPARE_DESIGN.md).

Both runs are on the one EPSG:3071 100 m grid, so cell (r, c) of A and of B is the same place and
nothing is resampled. Run A is the baseline and B the alternative; "change" is always B minus A.
Cells are compared only where both runs have an analysis area. Eligibility (eligible, excluded,
no data) is always comparable; scores are compared directly when both runs have the same highest
possible score, otherwise as a share of each run's highest possible score. Runs are immutable, so
a comparison never goes stale and is cached by its pair of runs.

Every number the Compare page, the comparison report and the assistant show comes from here.
"""
import csv
import io
import threading
import uuid
from collections import OrderedDict

import numpy as np
from fastapi import HTTPException
from osgeo import gdal

from . import exports, grid, overlay

# Cell classes of the difference map and the difference GeoTIFF; 0 is outside both analysis areas.
CLASSES = [
    (1, 'newly_eligible', 'Newly eligible', 'excluded or no data in A, eligible in B', (0, 114, 178)),
    (2, 'newly_excluded', 'Newly excluded', 'eligible in A, excluded in B', (213, 94, 0)),
    (3, 'higher', 'Higher score', 'eligible in both, higher in B', (158, 202, 225)),
    (4, 'lower', 'Lower score', 'eligible in both, lower in B', (253, 190, 133)),
    (5, 'same', 'Same score', 'eligible in both, same score', (229, 229, 229)),
    (6, 'excluded_both', 'Excluded in both', 'excluded in A and in B', (82, 82, 82)),
    (7, 'no_data', 'No data in A or B', 'insufficient data in at least one run, otherwise not compared', (180, 180, 180)),
    (8, 'only_a', 'Only in A', "inside A's analysis area only", (204, 121, 167)),
    (9, 'only_b', 'Only in B', "inside B's analysis area only", (240, 228, 66)),
]
CODE = {key: code for code, key, *_ in CLASSES}
STATES = ('eligible', 'excluded', 'no_data')
TOLERANCE = 1e-6


def scale(row):
    """Divisor that puts a run's scores on the comparison's footing; see score_basis."""
    return float(row['summary'].get('max_possible') or 1)


def score_basis(row_a, row_b):
    """'score' when both runs have the same highest possible score, else 'share' (score / highest possible)."""
    same = row_a['summary'].get('scored', True) and row_b['summary'].get('scored', True) and abs(scale(row_a) - scale(row_b)) < TOLERANCE
    return 'score' if same else 'share'


def classify(a, b, divisor_a=1.0, divisor_b=1.0):
    """One class code per cell from two encoded result bands (score ≥ 0, -1 excluded, -2 no data, NaN outside)."""
    inside_a, inside_b = np.isfinite(a), np.isfinite(b)
    both = inside_a & inside_b
    ea, eb = both & (a >= 0), both & (b >= 0)
    xa, xb = both & (a == overlay.EXCLUDED), both & (b == overlay.EXCLUDED)
    out = np.zeros(a.shape, np.uint8)
    out[both] = CODE['no_data']  # every shared cell not classified below involves missing data
    delta = np.where(ea & eb, np.nan_to_num(b) / divisor_b - np.nan_to_num(a) / divisor_a, 0)
    out[ea & eb] = CODE['same']
    out[ea & eb & (delta > TOLERANCE)] = CODE['higher']
    out[ea & eb & (delta < -TOLERANCE)] = CODE['lower']
    out[eb & ~ea & (xa | (both & (a == overlay.NO_DATA)))] = CODE['newly_eligible']
    out[ea & xb] = CODE['newly_excluded']
    out[xa & xb] = CODE['excluded_both']
    out[inside_a & ~inside_b] = CODE['only_a']
    out[inside_b & ~inside_a] = CODE['only_b']
    return out


def _state(result, cells):
    v = result[cells]
    return {'eligible': int((v >= 0).sum()), 'excluded': int((v == overlay.EXCLUDED).sum()), 'no_data': int((v == overlay.NO_DATA).sum())}


def statistics(a, b, classes, row_a, row_b):
    """Totals over the shared analysis area, per run and as the change, plus the class counts and transitions."""
    shared = np.isfinite(a) & np.isfinite(b)
    n = int(shared.sum())
    mi2 = exports.CELL_MI2
    runs = {}
    for side, result, row in (('a', a, row_a), ('b', b, row_b)):
        counts = _state(result, shared)
        scores = result[shared & (result >= 0)]
        runs[side] = {**counts, 'mean_score': round(float(scores.mean()), 4) if scores.size and row['summary'].get('scored', True) else None,
                      'max_score': float(scores.max()) if scores.size and row['summary'].get('scored', True) else None,
                      'max_possible': row['summary'].get('max_possible'), 'scored': bool(row['summary'].get('scored', True)),
                      'in_scope': int(np.isfinite(result).sum())}
    change = {k: runs['b'][k] - runs['a'][k] for k in STATES}
    transitions = {f'{s}_to_{t}': int((_mask(a, s) & _mask(b, t) & shared).sum()) for s in STATES for t in STATES}
    counts = {key: int((classes == code).sum()) for code, key, *_ in CLASSES}
    both_eligible = shared & (a >= 0) & (b >= 0)
    basis = score_basis(row_a, row_b)
    delta = (b[both_eligible] / scale(row_b) - a[both_eligible] / scale(row_a)) if basis == 'share' else b[both_eligible] - a[both_eligible]
    return {'shared_cells': n, 'shared_mi2': round(n * mi2, 4), 'cell_area_mi2': mi2, 'runs': runs, 'change': change,
            'percent': {side: {k: round(100 * runs[side][k] / n, 2) if n else None for k in STATES} for side in runs},
            'classes': counts, 'transitions': transitions, 'score_basis': basis,
            'score_change': {'cells': int(both_eligible.sum()), 'mean': round(float(delta.mean()), 4) if delta.size else None,
                             'higher': counts['higher'], 'lower': counts['lower'], 'same': counts['same']}}


def _mask(result, state):
    return result >= 0 if state == 'eligible' else result == (overlay.EXCLUDED if state == 'excluded' else overlay.NO_DATA)


def _describe(i):
    return 'Exclude' if i['mode'] == 'exclude' else f"Add, weight {i['weight']:g}"


def settings(row_a, row_b):
    """Analysis area, algorithm and each input matched by catalog layer: added, removed, changed or unchanged."""
    by_layer = {}
    for side, row in (('a', row_a), ('b', row_b)):
        for i in row['inputs']:
            by_layer.setdefault(i['layer_id'], {'a': [], 'b': []})[side].append(i)
    inputs = []
    for layer_id, sides in by_layer.items():
        for k in range(max(len(sides['a']), len(sides['b']))):
            ia, ib = (sides['a'][k] if k < len(sides['a']) else None), (sides['b'][k] if k < len(sides['b']) else None)
            changes = []
            if ia and ib:
                if ia['mode'] != ib['mode']:
                    changes.append('mode')
                elif ia['mode'] == 'add' and abs((ia['weight'] or 0) - (ib['weight'] or 0)) > TOLERANCE:
                    changes.append('weight')
                if bool(ia['invert']) != bool(ib['invert']):
                    changes.append('invert')
                if ia.get('version_id') != ib.get('version_id'):
                    changes.append('data')
            status = 'added' if not ia else 'removed' if not ib else 'changed' if changes else 'unchanged'
            inputs.append({'layer_id': layer_id, 'name': (ib or ia)['name'], 'status': status, 'changes': changes,
                           'a': _setting(ia), 'b': _setting(ib)})
    order = {'added': 0, 'removed': 1, 'changed': 2, 'unchanged': 3}
    inputs.sort(key=lambda x: (order[x['status']], x['name'].lower()))
    scope = {side: row['spec'].get('scope') for side, row in (('a', row_a), ('b', row_b))}
    return {'scope': {**scope, 'same': scope['a'] == scope['b']},
            'algorithm': {'a': row_a['algorithm_version'], 'b': row_b['algorithm_version'], 'same': row_a['algorithm_version'] == row_b['algorithm_version']},
            'inputs': inputs, 'changed_inputs': sum(x['status'] != 'unchanged' for x in inputs)}


def _setting(i):
    if not i:
        return None
    return {'mode': i['mode'], 'weight': i['weight'], 'invert': bool(i['invert']), 'version_id': i.get('version_id'),
            'text': _describe(i) + (', inverted' if i['invert'] else '')}


def effective(mask, spec):
    """1 where the input counts at a cell (inverted if asked), 0 where not, and NoData as -1."""
    valid = mask != grid.NODATA_MASK
    on = valid & ((mask == 0) if spec['invert'] else (mask == 1))
    return on, ~valid


def attribution(a, b, classes, row_a, row_b, masks_a, masks_b, region=None):
    """Which inputs account for the changes, from the inputs each run recorded; exact, not estimated.

    Newly excluded cells are covered by at least one Exclude input of B, newly eligible cells were
    covered by an Exclude input of A (or lacked data in A). A score is Σ weight · input, so each Add
    input's share of a score change is weight_B·input_B − weight_A·input_A; the shares add up to the
    total change over the cells eligible in both runs.
    """
    region = np.ones(a.shape, bool) if region is None else region
    status = {x['layer_id']: x for x in settings(row_a, row_b)['inputs']}
    newly_excluded, newly_eligible = region & (classes == CODE['newly_excluded']), region & (classes == CODE['newly_eligible'])
    from_no_data = newly_eligible & (a == overlay.NO_DATA)
    both = region & np.isin(classes, [CODE['higher'], CODE['lower'], CODE['same']])

    def exclusions(row, masks, cells):
        out = []
        for spec, mask in zip(row['inputs'], masks):
            if spec['mode'] != 'exclude':
                continue
            on, _ = effective(mask, spec)
            count = int((on & cells).sum())
            if count:
                out.append({'layer_id': spec['layer_id'], 'name': spec['name'], 'cells': count, 'mi2': round(count * exports.CELL_MI2, 4),
                            'status': status[spec['layer_id']]['status'], 'changes': status[spec['layer_id']]['changes']})
        return sorted(out, key=lambda x: -x['cells'])

    def missing(row, masks, cells):
        out = []
        for spec, mask in zip(row['inputs'], masks):
            _, absent = effective(mask, spec)
            count = int((absent & cells).sum())
            if count:
                out.append({'layer_id': spec['layer_id'], 'name': spec['name'], 'cells': count, 'mi2': round(count * exports.CELL_MI2, 4)})
        return sorted(out, key=lambda x: -x['cells'])

    # Score contributions per catalog layer, on the comparison's footing (raw score or share of the maximum).
    basis = score_basis(row_a, row_b)
    da, db = (scale(row_a), scale(row_b)) if basis == 'share' else (1.0, 1.0)
    contributions = {}
    for row, masks, sign, divisor in ((row_a, masks_a, -1, da), (row_b, masks_b, 1, db)):
        for spec, mask in zip(row['inputs'], masks):
            if spec['mode'] != 'add':
                continue
            on, _ = effective(mask, spec)
            total = sign * float(spec['weight']) / divisor * float((on & both).sum())
            item = contributions.setdefault(spec['layer_id'], {'layer_id': spec['layer_id'], 'name': spec['name'], 'total': 0.0,
                                                               'status': status[spec['layer_id']]['status'], 'changes': status[spec['layer_id']]['changes']})
            item['total'] += total
    cells = int(both.sum())
    scores = [{**x, 'total': round(x['total'], 4), 'mean_per_cell': round(x['total'] / cells, 4) if cells else None}
              for x in contributions.values() if abs(x['total']) > TOLERANCE]
    scores.sort(key=lambda x: -abs(x['total']))
    return {'score_basis': basis,
            'newly_excluded': {'cells': int(newly_excluded.sum()), 'by_input': exclusions(row_b, masks_b, newly_excluded)},
            'newly_eligible': {'cells': int(newly_eligible.sum()), 'from_no_data': int(from_no_data.sum()),
                               'by_input': exclusions(row_a, masks_a, newly_eligible & ~from_no_data),
                               'missing_in_a': missing(row_a, masks_a, from_no_data)},
            'score_change': {'cells': cells, 'by_input': scores}}


def by_area(a, b, classes, zone, areas, kind):
    """Per county or municipality: eligible area in A and B, the change, and cells newly eligible or excluded."""
    shared = np.isfinite(a) & np.isfinite(b)
    z = zone[shared].astype(np.int64)
    va, vb, cls = a[shared], b[shared], classes[shared]
    n = len(areas) + 1

    def count(selected):
        return np.bincount(z, weights=selected.astype(np.float64), minlength=n).astype(np.int64)
    cells = np.bincount(z, minlength=n)
    ea, eb = count(va >= 0), count(vb >= 0)
    sa = np.bincount(z, weights=np.where(va >= 0, va, 0).astype(np.float64), minlength=n)
    sb = np.bincount(z, weights=np.where(vb >= 0, vb, 0).astype(np.float64), minlength=n)
    gained, lost = count(cls == CODE['newly_eligible']), count(cls == CODE['newly_excluded'])
    names = {x['zone']: x for x in areas}
    mi2 = exports.CELL_MI2
    rows = []
    for i in np.flatnonzero(cells):
        x = names.get(int(i), {'geoid': None, 'name': exports.OUTSIDE[kind], 'county': None})
        rows.append({'geoid': x['geoid'], 'name': x['name'], **({'county': x['county']} if kind == 'municipality' else {}),
                     'cells': int(cells[i]), 'area_mi2': round(float(cells[i]) * mi2, 4),
                     'eligible_a_mi2': round(float(ea[i]) * mi2, 4), 'eligible_b_mi2': round(float(eb[i]) * mi2, 4),
                     'change_mi2': round(float(eb[i] - ea[i]) * mi2, 4),
                     'change_points': round(100 * float(eb[i] - ea[i]) / float(cells[i]), 2),
                     'newly_eligible_mi2': round(float(gained[i]) * mi2, 4), 'newly_excluded_mi2': round(float(lost[i]) * mi2, 4),
                     'mean_score_a': round(float(sa[i] / ea[i]), 4) if ea[i] else None,
                     'mean_score_b': round(float(sb[i] / eb[i]), 4) if eb[i] else None})
    rows.sort(key=lambda r: (r['geoid'] is None, r['change_mi2'], r['name']))
    return rows


# Findings ----------------------------------------------------------------------------------------

def amount(v):
    """An area in square miles as people read it: a single 100 m cell (0.004 mi²) still shows, large areas are whole."""
    a = abs(v)
    return '0' if a == 0 else f'{a:,.3f}' if a < 1 else f'{a:,.2f}' if a < 10 else f'{a:,.0f}'


def area_text(cells):
    return amount(cells * exports.CELL_MI2) + ' mi²'


def signed_value(v):
    return ('+' if v > 0 else '−' if v < 0 else '±') + amount(v)


def signed(cells):
    return signed_value(cells * exports.CELL_MI2) + ' mi²'


def minus(text):
    return text.replace('-', '−')


WHY = {'added': 'added in B', 'removed': 'not in B', 'unchanged': 'in both runs'}
CHANGE_WORDS = {'mode': 'mode changed', 'weight': 'weight changed', 'invert': 'inverted', 'data': 'newer data'}


def why(item):
    return WHY.get(item['status']) or ', '.join(CHANGE_WORDS[c] for c in item['changes'])


def findings(data, county_rows):
    """Short sentences from the numbers alone, in the same words on the Compare page, in the report and in chat."""
    s, at, st = data['statistics'], data['attribution'], data['settings']
    out = []
    changed = [x for x in st['inputs'] if x['status'] != 'unchanged']
    if changed or not st['scope']['same']:
        parts = [f"{x['name']} ({why(x)})" for x in changed[:4]] + ([f'{len(changed) - 4} more'] if len(changed) > 4 else [])
        out.append(('Settings: ' + ('the analysis areas differ; ' if not st['scope']['same'] else '')
                    + (f"{len(changed)} input{'s differ' if len(changed) != 1 else ' differs'}: " + '; '.join(parts) if changed else 'the inputs are the same') + '.'))
    else:
        out.append('Settings: both runs use the same analysis area and inputs.')
    a, b, n = s['runs']['a']['eligible'], s['runs']['b']['eligible'], s['shared_cells']
    points = 100 * (b - a) / n if n else 0
    out.append(f"Eligible area: {area_text(a)} in A and {area_text(b)} in B, {signed(b - a)} ({minus(f'{points:+.1f}')} percentage points of the compared area).")
    if at['newly_excluded']['cells']:
        top = at['newly_excluded']['by_input'][:1]
        out.append(f"Newly excluded: {area_text(at['newly_excluded']['cells'])}"
                   + (f", mostly by {top[0]['name']} ({area_text(top[0]['cells'])}, {why(top[0])})" if top else '') + '.')
    if at['newly_eligible']['cells']:
        top, gap = at['newly_eligible']['by_input'][:1], at['newly_eligible']['from_no_data']
        out.append(f"Newly eligible: {area_text(at['newly_eligible']['cells'])}"
                   + (f", mostly where A excluded by {top[0]['name']} ({area_text(top[0]['cells'])}, {why(top[0])})" if top else '')
                   + (f'; {area_text(gap)} lacked data in A' if gap else '') + '.')
    sc = s['score_change']
    # Runs without Add layers have no scores; a score sentence is only made when both runs score cells.
    if sc['cells'] and s['runs']['a']['scored'] and s['runs']['b']['scored']:
        basis = '' if s['score_basis'] == 'score' else (f" (scores compared as a share of each run's highest possible score, "
                                                         f"{s['runs']['a']['max_possible']:g} in A and {s['runs']['b']['max_possible']:g} in B)")
        top = at['score_change']['by_input'][:1]
        out.append(f"Where both runs are eligible ({area_text(sc['cells'])}), the score is higher in B on {area_text(sc['higher'])} "
                   f"and lower on {area_text(sc['lower'])}{basis}"
                   + (f"; {top[0]['name']} ({why(top[0])}) accounts for the largest part of the change" if top else '') + '.')
    listed = [r for r in county_rows if r['geoid']]
    loss, gain = min(listed, key=lambda r: r['change_mi2'], default=None), max(listed, key=lambda r: r['change_mi2'], default=None)
    parts = [f"largest loss {loss['name']} ({signed_value(loss['change_mi2'])} mi²)"] if loss and loss['change_mi2'] < 0 else []
    parts += [f"largest gain {gain['name']} ({signed_value(gain['change_mi2'])} mi²)"] if gain and gain['change_mi2'] > 0 else []
    if parts:
        out.append('By county: ' + '; '.join(parts) + '.')
    only = s['classes']['only_a'] + s['classes']['only_b']
    if only:
        out.append(f"{area_text(only)} lie inside only one run's analysis area and are not compared.")
    return out


# Loading -----------------------------------------------------------------------------------------

class _Results:
    """Small LRU of finished comparisons; a pair of immutable runs always compares the same way."""

    def __init__(self, limit=32):
        self.items, self.limit, self.lock = OrderedDict(), limit, threading.Lock()

    def get(self, key, make):
        with self.lock:
            if key in self.items:
                self.items.move_to_end(key)
                return self.items[key]
        value = make()
        with self.lock:
            self.items[key] = value
            while len(self.items) > self.limit:
                self.items.popitem(last=False)
        return value


RESULTS = _Results()


def rows(run_a, run_b):
    if str(run_a) == str(run_b):
        raise HTTPException(status_code=422, detail='Choose two different runs to compare')
    return overlay.get_row(run_a), overlay.get_row(run_b)


def arrays(row_a, row_b):
    a, b = exports.result_array(row_a), exports.result_array(row_b)

    def load():
        out = classify(a, b, *((scale(row_a), scale(row_b)) if score_basis(row_a, row_b) == 'share' else (1.0, 1.0)))
        out.setflags(write=False)
        return out
    return a, b, grid.CACHE.get(('compare', row_a['result_table'], row_b['result_table']), load)


def masks(row):
    return [grid.read_mask(i['raster_table']) for i in row['inputs']]


def _run(row):
    return {'run_id': str(row['run_id']), 'run_number': row['run_number'], 'name': row['name'],
            'scenario_id': str(row['scenario_id']), 'scenario_version': row['scenario_version'],
            'created_at': row['created_at'].isoformat(), 'algorithm_version': row['algorithm_version']}


def compare(run_a, run_b):
    """Settings difference, statistics over the shared area, class counts and attribution."""
    row_a, row_b = rows(run_a, run_b)

    def make():
        a, b, classes = arrays(row_a, row_b)
        data = {'a': _run(row_a), 'b': _run(row_b), 'settings': settings(row_a, row_b),
                'statistics': statistics(a, b, classes, row_a, row_b),
                'attribution': attribution(a, b, classes, row_a, row_b, masks(row_a), masks(row_b)),
                'classes': [{'code': code, 'key': key, 'label': label, 'meaning': meaning, 'color': '#%02x%02x%02x' % rgb}
                            for code, key, label, meaning, rgb in CLASSES]}
        return {**data, 'findings': findings(data, areas(run_a, run_b, 'county')['rows'])}
    return RESULTS.get(('compare', str(row_a['run_id']), str(row_b['run_id'])), make)


def areas(run_a, run_b, kind):
    row_a, row_b = rows(run_a, run_b)

    def make():
        a, b, classes = arrays(row_a, row_b)
        zone, listed = exports.zones(kind)
        found = by_area(a, b, classes, zone, listed, kind)
        totals = {k: round(sum(r[k] for r in found), 4) for k in ('area_mi2', 'eligible_a_mi2', 'eligible_b_mi2', 'change_mi2',
                                                                   'newly_eligible_mi2', 'newly_excluded_mi2')}
        return {'a': _run(row_a), 'b': _run(row_b), 'kind': kind, 'rows': found, 'totals': totals}
    return RESULTS.get(('areas', str(row_a['run_id']), str(row_b['run_id']), kind), make)


def explain_area(run_a, run_b, kind, geoid):
    """Attribution and the area's row within one county or municipality."""
    row_a, row_b = rows(run_a, run_b)
    zone, listed = exports.zones(kind)
    area = next((x for x in listed if x['geoid'] == geoid), None)
    if not area:
        raise HTTPException(status_code=404, detail=f'Unknown {kind}: {geoid}')
    a, b, classes = arrays(row_a, row_b)
    row = next((r for r in areas(run_a, run_b, kind)['rows'] if r['geoid'] == geoid), None)
    return {'a': _run(row_a), 'b': _run(row_b), 'kind': kind, 'area': row or {'geoid': geoid, 'name': area['name'], 'cells': 0},
            'attribution': attribution(a, b, classes, row_a, row_b, masks(row_a), masks(row_b), region=zone == area['zone'])}


# Downloads ---------------------------------------------------------------------------------------

def label(row_a, row_b):
    return f"{exports.label(row_a)}-vs-{exports.label(row_b)}"


def areas_csv(run_a, run_b, kind):
    data = areas(run_a, run_b, kind)
    header = ['geoid', 'name', *(['county'] if kind == 'municipality' else []), 'area_mi2', 'eligible_a_mi2', 'eligible_b_mi2',
              'change_mi2', 'change_points', 'newly_eligible_mi2', 'newly_excluded_mi2', 'mean_score_a', 'mean_score_b']
    return exports._csv([['' if r.get(h) is None else r[h] for h in header] for r in data['rows']], header)


def summary_csv(run_a, run_b):
    data, row_a, row_b = compare(run_a, run_b), *rows(run_a, run_b)
    s, mi2 = data['statistics'], exports.CELL_MI2
    lines = [['about', 'run_a', '', '', '', f"Run {row_a['run_number']:02d} · {row_a['name']} (scenario version {row_a['scenario_version']})"],
             ['about', 'run_b', '', '', '', f"Run {row_b['run_number']:02d} · {row_b['name']} (scenario version {row_b['scenario_version']})"],
             ['about', 'shared_area', s['shared_cells'], '', '', 'cells inside both analysis areas; only these are compared'],
             ['about', 'score_basis', '', '', '', 'raw score' if s['score_basis'] == 'score' else 'share of each run\'s highest possible score']]
    for k in STATES:
        lines.append(['cells', k, s['runs']['a'][k], s['runs']['b'][k], s['change'][k], f'{round(s["change"][k] * mi2, 4)} mi² change'])
    for code, key, name, meaning, _ in CLASSES:
        lines.append(['class', key, s['classes'][key], '', '', f'{name}: {meaning}'])
    for x in data['settings']['inputs']:
        lines.append(['input', x['name'], (x['a'] or {}).get('text', '—'), (x['b'] or {}).get('text', '—'), x['status'], ', '.join(x['changes'])])
    return exports._csv(lines, ['section', 'item', 'a', 'b', 'change', 'detail']), label(row_a, row_b)


def geotiff(run_a, run_b):
    row_a, row_b = rows(run_a, run_b)
    _, _, classes = arrays(row_a, row_b)
    inside = classes > 0
    r_idx, c_idx = np.flatnonzero(inside.any(axis=1)), np.flatnonzero(inside.any(axis=0))
    source = grid.mem_dataset([np.ascontiguousarray(classes)], nodata=0)
    band = source.GetRasterBand(1)
    band.SetDescription('comparison class')
    source.SetMetadata({'RUN_A': f"Run {row_a['run_number']:02d} · {row_a['name']}", 'RUN_B': f"Run {row_b['run_number']:02d} · {row_b['name']}",
                        'RUN_ID_A': str(row_a['run_id']), 'RUN_ID_B': str(row_b['run_id']),
                        'CLASSES': '; '.join(f'{code} {name}' for code, _, name, *_ in CLASSES) + '; 0 outside both analysis areas'})
    path = f'/vsimem/{uuid.uuid4().hex}.tif'
    try:
        gdal.Translate(path, source, format='GTiff', srcWin=[int(c_idx[0]), int(r_idx[0]), int(c_idx[-1] + 1 - c_idx[0]), int(r_idx[-1] + 1 - r_idx[0])],
                       creationOptions=['COMPRESS=DEFLATE', 'TILED=YES'])
        data = bytes(gdal.VSIGetMemFileBuffer_unsafe(path))
    finally:
        gdal.Unlink(path)
    return data, label(row_a, row_b)
