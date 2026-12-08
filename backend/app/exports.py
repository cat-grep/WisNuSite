"""Run outputs: the result raster as a GeoTIFF, a summary CSV, and the result by county or municipality.

Everything is read from the stored run (its result raster and summary), so an export always matches
what the run showed. The result codes stay as stored: score ≥ 0 eligible, -1 excluded, -2 insufficient
data, NoData outside the analysis area; neither exclusion nor missing data is written as 0.
"""
import csv
import io
import uuid

import numpy as np
from osgeo import gdal

from . import grid, overlay
from .db import connect

AREAS = {
    'county': ("SELECT row_number() OVER (ORDER BY geoid)::int AS zone, geoid, name || ' County' AS name, NULL::text AS county, geom "
               "FROM admin.counties WHERE statefp = '55' ORDER BY geoid"),
    # Boundary slivers overlap by about 0.03% of the area; such a cell is counted once, in the later GEOID.
    'municipality': ("SELECT row_number() OVER (ORDER BY geoid)::int AS zone, geoid, initcap(kind) || ' of ' || name AS name, "
                     "replace(county, '_', ' ') AS county, geom FROM admin.municipalities ORDER BY geoid"),
}
OUTSIDE = {'county': 'Not in a Wisconsin county', 'municipality': 'Not in a listed municipality'}
# Areas are reported in square miles for US readers: one 100 m cell is 0.003861 mi².
SQ_M_PER_SQ_MI = 2_589_988.110336
CELL_MI2 = grid.CELL * grid.CELL / SQ_M_PER_SQ_MI


def zones(kind):
    """Area number of every grid cell (0 = none), by cell center like the analysis area, and the areas in order."""
    with connect() as connection:
        areas = [dict(r) for r in connection.execute(f'SELECT zone, geoid, name, county FROM ({AREAS[kind]}) a').fetchall()]

    def load():
        ds = grid.mem_dataset([np.zeros((grid.HEIGHT, grid.WIDTH), np.int32)])
        vector = gdal.OpenEx(grid.gdal_connection(), gdal.OF_VECTOR)
        layer = vector.ExecuteSQL(AREAS[kind])
        try:
            gdal.RasterizeLayer(ds, [1], layer, options=['ATTRIBUTE=zone'])
        finally:
            vector.ReleaseResultSet(layer)
        array = ds.GetRasterBand(1).ReadAsArray()
        array.setflags(write=False)
        return array
    return grid.CACHE.get(('zones', kind), load), areas


def result_array(row):
    return grid.read_values(row['result_table'])


def by_area(result, zone, areas, kind, scored=True):
    """Counts per area for the cells of one result. Only areas with cells in the analysis area are listed."""
    inside = np.isfinite(result)
    z, r = zone[inside].astype(np.int64), result[inside]
    n = len(areas) + 1

    def count(selected):
        return np.bincount(z, weights=selected.astype(np.float64), minlength=n).astype(np.int64)
    cells, eligible = np.bincount(z, minlength=n), count(r >= 0)
    excluded, no_data = count(r == overlay.EXCLUDED), count(r == overlay.NO_DATA)
    total = np.bincount(z, weights=np.where(r >= 0, r, 0).astype(np.float64), minlength=n)
    best = np.full(n, -np.inf)
    np.maximum.at(best, z, np.where(r >= 0, r, -np.inf))
    names = {a['zone']: a for a in areas}
    rows = []
    for i in np.flatnonzero(cells):
        a = names.get(int(i), {'geoid': None, 'name': OUTSIDE[kind], 'county': None})
        rows.append({'geoid': a['geoid'], 'name': a['name'], **({'county': a['county']} if kind == 'municipality' else {}),
                     'cells': int(cells[i]), 'eligible': int(eligible[i]), 'excluded': int(excluded[i]), 'no_data': int(no_data[i]),
                     'area_mi2': round(float(cells[i]) * CELL_MI2, 4), 'eligible_mi2': round(float(eligible[i]) * CELL_MI2, 4),
                     'eligible_percent': round(100 * float(eligible[i]) / float(cells[i]), 2),
                     'mean_score': round(float(total[i] / eligible[i]), 4) if scored and eligible[i] else None,
                     'max_score': float(best[i]) if scored and eligible[i] else None})
    # Areas first by name; cells outside every listed area last, so the totals still add up.
    rows.sort(key=lambda x: (x['geoid'] is None, x['name']))
    return rows


def areas(run_id, kind):
    row = overlay.get_row(run_id)
    zone, listed = zones(kind)
    rows = by_area(result_array(row), zone, listed, kind, row['summary'].get('scored', True))
    totals = {k: sum(x[k] for x in rows) for k in ('cells', 'eligible', 'excluded', 'no_data')}
    return {'run_id': str(run_id), 'run_number': row['run_number'], 'kind': kind, 'rows': rows, 'totals': totals,
            'cell_area_mi2': CELL_MI2, 'scored': bool(row['summary'].get('scored', True))}


def _csv(rows, header):
    out = io.StringIO()
    writer = csv.writer(out, lineterminator='\r\n')
    writer.writerow(header)
    writer.writerows(rows)
    return '﻿' + out.getvalue()  # Excel opens UTF-8 with a byte order mark correctly


def areas_csv(run_id, kind):
    data = areas(run_id, kind)
    header = ['geoid', 'name', *(['county'] if kind == 'municipality' else []), 'cells', 'eligible', 'excluded', 'no_data',
              'area_mi2', 'eligible_mi2', 'eligible_percent', 'mean_score', 'max_score']
    return _csv([['' if r.get(h) is None else r[h] for h in header] for r in data['rows']], header)


def label(row):
    return f"run-{row['run_number']:02d}"


def summary_csv(run_id):
    """The run as stored: what it was, its cell counts and areas, its score distribution and its inputs."""
    row = overlay.get_row(run_id)
    s, cells = row['summary'], row['summary']['cells']
    area = CELL_MI2
    scope = row['spec'].get('scope') or {}

    def share(n):
        return round(100 * n / cells['in_scope'], 2) if cells['in_scope'] else ''
    lines = [
        ['about', 'run', '', '', '', f"Run {row['run_number']:02d} · {row['name']}"],
        ['about', 'run_id', '', '', '', str(row['run_id'])],
        ['about', 'scenario', '', '', '', f"{row['scenario_id']} version {row['scenario_version']}"],
        ['about', 'created_at', '', '', '', row['created_at'].isoformat()],
        ['about', 'analysis_area', '', '', '', f"{scope.get('kind', '')} {' '.join(scope.get('ids') or [])}".strip()],
        ['about', 'grid', '', '', '', 'EPSG:3071, 100 m cells; a cell counts when its center is inside the analysis area'],
        ['about', 'algorithm', '', '', '', row['algorithm_version']],
        ['about', 'raster_codes', '', '', '', 'score >= 0 eligible; -1 excluded; -2 insufficient data; NoData outside the analysis area'],
    ]
    for key in ('in_scope', 'eligible', 'excluded', 'no_data'):
        lines.append(['cells', key, cells[key], round(cells[key] * area, 4), share(cells[key]), ''])
    for d in s.get('distribution') or []:
        item = f"{d['score']:g}" if 'score' in d else f"{d['from']:g} to {d['to']:g}"
        lines.append(['score', item, d['cells'], round(d['cells'] * area, 4), share(d['cells']), 'eligible cells with this score'])
    by_id = {i['id']: i for i in row['inputs']}
    for i in s.get('inputs') or []:
        spec = by_id.get(i['id'], {})
        how = ('Exclude' if spec.get('mode') == 'exclude' else f"Add, weight {spec.get('weight'):g}") + (', inverted' if spec.get('invert') else '')
        lines.append(['input', i['name'], i['effective_ones'], round(i['effective_ones'] * area, 4), share(i['effective_ones']),
                      f"{how}; {i['nodata']} cells without data; layer {spec.get('layer_id', '')}"])
    return _csv(lines, ['section', 'item', 'cells', 'area_mi2', 'percent_of_analysis_area', 'detail']), label(row)


def geotiff(run_id):
    """The stored result band, cropped to the analysis area, with the run recorded in the file's metadata."""
    row = overlay.get_row(run_id)
    result = result_array(row)
    inside = np.isfinite(result)
    rows, columns = np.flatnonzero(inside.any(axis=1)), np.flatnonzero(inside.any(axis=0))
    r0, r1, c0, c1 = rows[0], rows[-1] + 1, columns[0], columns[-1] + 1
    source = grid.mem_dataset([np.ascontiguousarray(result)], nodata=float('nan'))
    band = source.GetRasterBand(1)
    band.SetDescription('score (-1 excluded, -2 insufficient data)')
    source.SetMetadata({'RUN_ID': str(row['run_id']), 'RUN': f"Run {row['run_number']:02d} · {row['name']}",
                        'SCENARIO': f"{row['scenario_id']} version {row['scenario_version']}", 'ALGORITHM': row['algorithm_version'],
                        'CREATED_AT': row['created_at'].isoformat(),
                        'ENCODING': 'score >= 0 eligible; -1 excluded; -2 insufficient data; NoData outside the analysis area'})
    path = f'/vsimem/{uuid.uuid4().hex}.tif'
    try:
        gdal.Translate(path, source, format='GTiff', srcWin=[int(c0), int(r0), int(c1 - c0), int(r1 - r0)],
                       creationOptions=['COMPRESS=DEFLATE', 'PREDICTOR=3', 'TILED=YES'])
        data = bytes(gdal.VSIGetMemFileBuffer_unsafe(path))
    finally:
        gdal.Unlink(path)
    return data, label(row)
