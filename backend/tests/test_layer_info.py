"""Information card content from catalog rows and import reports; no database."""
from datetime import datetime, timezone

from app import catalog

WTM = ('PROJCS["NAD83(HARN) / Wisconsin Transverse Mercator",GEOGCS["NAD83(HARN)",AUTHORITY["EPSG","4152"]],'
       'UNIT["metre",1,AUTHORITY["EPSG","9001"]],AUTHORITY["EPSG","3071"]]')


def row(layer_id, kind='dataset', lineage=None, **values):
    base = {key: None for key in catalog.PUBLIC_COLUMNS}
    base.update(layer_id=layer_id, kind=kind, name=layer_id.title(), version_id='v1', lineage=lineage or [],
                created_at=datetime(2026, 11, 3, tzinfo=timezone.utc))
    base.update(values)
    return base


def step(tool, source, version, **values):
    return {'tool': tool, 'label': tool.title(), 'params': {}, 'stats': {}, 'created_at': '2026-11-03T00:00:00+00:00',
            'source_layer_id': source, 'source_name': source.title(), 'source_version': version, **values}


def test_dataset_reports_its_own_source_and_import():
    roads = row('roads', publisher='WisDOT', source_url='Major roads - https://example.org/roads?x=1',
                vector_table='imports.roads')
    report = {'finished_at': '2026-10-01T00:00:00+00:00', 'warnings': ['Note'],
              'config': {'vector': 'W:\\Data\\Roads\\roads_EPSG3071.geojson', 'target_srid': 3071, 'resolution': 100},
              'source': {'vector': {'count': 394, 'invalid': 2, 'empty': 0, 'crs': WTM}},
              'rasterization': {'all_touched': False, 'meaning': 'Feature presence'}}
    out = catalog.describe(roads, {'roads': roads}, report)
    assert 'lineage' not in out['layer'] and out['steps'] == []
    origin = out['origin']
    assert origin['available'] and origin['publisher'] == 'WisDOT'
    assert origin['source'] == {'text': 'Major roads - https://example.org/roads?x=1', 'url': 'https://example.org/roads?x=1'}
    files = origin['import']['files']
    assert files == [{'kind': 'vector', 'file': 'roads_EPSG3071.geojson', 'features': 394, 'invalid': 2, 'empty': 0,
                      'crs': 'NAD83(HARN) / Wisconsin Transverse Mercator (EPSG:3071)'}]
    assert origin['import']['grid'] == {'srid': 3071, 'cell_size_m': 100, 'resampling': None}
    assert origin['import']['notes'] == ['Note']


def test_raster_import_reports_source_cell_size():
    report = {'config': {'raster': 'whp.tif', 'resampling': 'near', 'resolution': 100},
              'source': {'raster': {'crs': WTM, 'transform': [0, 31.88, 0, 0, 0, -31.88], 'pixel_type': 'Float32'}}}
    summary = catalog.import_summary(report)
    assert summary['files'][0]['cell_size'] == 31.88 and summary['grid']['resampling'] == 'near'
    report['source']['raster']['crs'] = 'GEOGCS["WGS 84",AUTHORITY["EPSG","4326"]]'
    assert catalog.import_summary(report)['files'][0]['cell_size'] is None  # degrees, not meters
    # A CRS that lost its code keeps its name; the unit's EPSG code is not reported as the CRS.
    report['source']['raster'].update(crs='LOCAL_CS["NAD83(HARN) / Wisconsin Transverse Mercator",'
                                          'UNIT["metre",1,AUTHORITY["EPSG","9001"]],AXIS["Easting",EAST]]', transform=[0, 1075.5])
    local = catalog.import_summary(report)['files'][0]
    assert local['crs'] == 'NAD83(HARN) / Wisconsin Transverse Mercator' and local['cell_size'] == 1075.5


def test_prepared_layer_traces_steps_to_origin():
    source = row('roads', publisher='WisDOT', source_url='https://example.org/roads', version_id='v2')
    buffer = row('x_buffer', kind='derived', version_id='x_buffer')
    lineage = [step('buffer', 'roads', 'v1', params={'distance': 5, 'unit': 'mi'}, stats={'features': 394}),
               step('rasterize', 'x_buffer', 'x_buffer')]
    grid = row('x_grid', kind='derived', lineage=lineage, publisher='old copy', source_url='https://old.example')
    out = catalog.describe(grid, {'roads': source, 'x_buffer': buffer}, None)
    assert [s['tool'] for s in out['steps']] == ['buffer', 'rasterize']
    assert out['steps'][0]['params'] == {'distance': 5, 'unit': 'mi'} and 'source_version' not in out['steps'][0]
    # Roads was re-imported (v1 -> v2) after the buffer ran; the rasterize input is unchanged.
    assert [s['source_changed'] for s in out['steps']] == [True, False]
    origin = out['origin']
    assert origin['layer_id'] == 'roads' and origin['publisher'] == 'WisDOT' and origin['version_id'] == 'v2'
    assert origin['import'] is None


def test_deleted_origin_falls_back_to_lineage_and_copy():
    lineage = [step('threshold', 'gone', 'v1')]
    layer = row('x_t', kind='derived', lineage=lineage, publisher='DNR', source_url='Not a link')
    out = catalog.describe(layer, {}, None)
    assert out['steps'][0]['source_available'] is False and out['steps'][0]['source_changed'] is False
    assert out['origin'] == {'layer_id': 'gone', 'available': False, 'name': 'Gone', 'publisher': 'DNR',
                             'source': {'text': 'Not a link', 'url': None}, 'version_id': 'v1',
                             'documentation': None, 'import': None}


def test_curated_metadata_and_note_override_import_copies():
    source = row('floods', publisher='FEMA', source_url='https://wrong.example/blm')
    lineage = [step('rasterize', 'floods', 'v1')]
    grid = row('x_grid', kind='derived', lineage=lineage, publisher='FEMA', source_url='https://wrong.example/blm')
    metadata = {'layer_id': 'floods', 'publisher': 'Federal Emergency Management Agency (FEMA)',
                'source_url': 'https://www.datalumos.org/nfhl', 'source_product': 'NFHL', 'data_year': None,
                'description': '1% annual-chance floodplain', 'preprocessing': None, 'limitations': None,
                'reference': 'FEMA NFHL technical reference'}
    note = {'note': 'Check zone AE coverage', 'updated_at': datetime(2026, 11, 4, tzinfo=timezone.utc)}
    out = catalog.describe(grid, {'floods': source}, None, metadata, note)
    origin = out['origin']
    assert origin['publisher'] == 'Federal Emergency Management Agency (FEMA)'
    assert origin['source']['url'] == 'https://www.datalumos.org/nfhl'
    assert origin['documentation'] == {'source_product': 'NFHL', 'data_year': None, 'description': '1% annual-chance floodplain',
                                       'preprocessing': None, 'limitations': None, 'reference': 'FEMA NFHL technical reference'}
    assert out['layer']['note'] == {'text': 'Check zone AE coverage', 'updated_at': '2026-11-04T00:00:00+00:00'}
    bare = catalog.describe(source, {'floods': source}, None)
    assert bare['origin']['documentation'] is None and bare['layer']['note'] is None
    assert bare['origin']['publisher'] == 'FEMA'


def test_documented_prefers_curated_values():
    base = row('floods', publisher='FEMA', source_url='old')
    assert catalog.documented({**base, 'm_publisher': None, 'm_source_url': None})['source_url'] == 'old'
    assert catalog.documented({**base, 'm_publisher': 'P', 'm_source_url': 'new'})['publisher'] == 'P'


class Recorder:
    """Stands in for a psycopg connection and records the metadata rows written."""
    def __init__(self):
        self.deleted, self.rows = False, None
    def __enter__(self):
        return self
    def __exit__(self, *exc):
        return False
    def transaction(self):
        return self
    def cursor(self):
        return self
    def execute(self, statement, *args):
        self.deleted = self.deleted or statement.startswith('DELETE FROM app.layer_metadata')
    def executemany(self, statement, rows):
        self.rows = rows


def test_load_metadata_replaces_rows_and_keeps_them_on_a_bad_file(tmp_path, monkeypatch):
    path = tmp_path / 'layer_metadata.csv'
    header = 'layer_id,dataset_name,' + ','.join(catalog.METADATA_FIELDS)
    path.write_text(header + '\nfloods,Floodplain,FEMA,NFHL,https://x.example,, Flood areas ,,,\n,blank id,,,,,,,,\n',
                    encoding='utf-8-sig')
    monkeypatch.setattr(catalog, 'METADATA_FILE', path)
    monkeypatch.setattr(catalog, '_metadata', {'loaded': None, 'lock': catalog.threading.Lock()})
    recorder = Recorder()
    monkeypatch.setattr(catalog, 'connect', lambda: recorder)
    catalog.load_metadata()
    assert recorder.deleted and recorder.rows == [('floods', 'FEMA', 'NFHL', 'https://x.example', None, 'Flood areas',
                                                   None, None, None)]
    recorder.rows = None
    catalog.load_metadata()  # unchanged file: nothing rewritten
    assert recorder.rows is None
    path.write_text('layer_id,publisher\nfloods,FEMA\n', encoding='utf-8')  # columns missing
    catalog.load_metadata()
    path.write_bytes((header + '\nfloods,Caf\xe9\n').encode('cp1252'))  # Excel's non-UTF-8 CSV
    catalog.load_metadata()
    assert recorder.rows is None
