"""Buffer SQL: lines go through a thin polygon first, because GEOS line buffers can leave false holes."""
from contextlib import contextmanager

from app import tools


def test_lines_are_buffered_through_a_thin_polygon(monkeypatch):
    captured = {}

    @contextmanager
    def connect():
        yield None

    def create_vector(select, layer_id, output, geometry_type):
        captured['sql'], captured['params'] = select[0].as_string(None), select[1]
        output['feature_count'] = 1

    monkeypatch.setattr(tools, 'connect', connect)
    monkeypatch.setattr(tools.catalog, 'fields', lambda source, connection: [{'name': 'fullname'}])
    monkeypatch.setattr(tools, '_create_vector', create_vector)
    output = {'stats': {}}
    params = tools.PARAMS['buffer'].model_validate({'distance': 1, 'unit': 'mi'})

    class Context:
        def progress(self, *args):
            pass

    tools._buffer(Context(), {'vector_table': 'imports.roads_vector'}, params, 'x_test', output)
    sql = ' '.join(captured['sql'].split())
    # Seen on 2026-12-01: an 8 km road buffered by 1 mi missed a point 915 m away; buffering a 0.5 m polygon did not.
    assert 'WHEN ST_Dimension(geom) = 1 AND %s > 1 THEN ST_Buffer(ST_Buffer(geom, 0.5), %s - 0.5)' in sql
    assert 'ELSE ST_Buffer(geom, %s) END' in sql
    assert captured['params'] == [1609.344] * 3 and output['stats']['distance_m'] == 1609.344
