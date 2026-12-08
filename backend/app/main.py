"""WisNuSite API: catalog, map images, preparation tools, scenarios and overlay runs.

Never expose raw registry records or credentials. Every mutation is validated here
and executed by shared services, so UI and future AI tools get identical behaviour.
"""
import logging
import threading
import uuid
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import FastAPI, Header, Query, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import catalog, comparison, exports, geocoding, grid, jobs, overlay, render, scenarios, tools, workspaces
from .assistant import interpreter, turns
from .db import database, migrate

logging.basicConfig(level=logging.INFO)
IMMUTABLE = {'Cache-Control': 'public, max-age=86400, immutable'}


@asynccontextmanager
async def lifespan(_):
    migrate()
    jobs.recover()
    # Registering datasets reads a few source rasters; keep startup responsive.
    threading.Thread(target=lambda: (catalog.sync(), catalog.load_metadata()), name='catalog-sync', daemon=True).start()
    yield


app = FastAPI(title="WisNuSite API", version="0.2.0", lifespan=lifespan)


@app.get("/health")
def health():
    with database() as connection:
        connection.execute("SELECT 1").fetchone()
    return {"status": "ok", "database": "connected"}


@app.get("/api/layers")
def layers(limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)):
    # Preserve versions explicitly; do not choose an arbitrary 'latest' scenario input.
    with database() as connection:
        count = connection.execute("SELECT count(*) AS total FROM imports.dataset_registry").fetchone()["total"]
        rows = connection.execute("""
            SELECT dataset_id, fingerprint AS version_id, created_at,
                   record->'database'->>'vector_table' IS NOT NULL AS has_vector,
                   record->'database'->>'raster_table' IS NOT NULL AS has_raster,
                   COALESCE((record->'database'->>'vector_table') IS NULL OR
                            to_regclass(record->'database'->>'vector_table') IS NOT NULL, false)
                   AND COALESCE((record->'database'->>'raster_table') IS NULL OR
                                to_regclass(record->'database'->>'raster_table') IS NOT NULL, false)
                   AND (record->'database'->>'vector_table' IS NOT NULL OR
                        record->'database'->>'raster_table' IS NOT NULL)
                       AS available
            FROM imports.dataset_registry
            ORDER BY dataset_id, created_at, fingerprint LIMIT %s OFFSET %s
        """, (limit, offset)).fetchall()
    return {"total": count, "limit": limit, "offset": offset, "items": rows}


@app.get('/api/boundaries')
def boundaries():
    """RFC 7946 GeoJSON for the reference canvas, not analysis geometries.

    Display copies are simplified in meters, then transformed to WGS84. The
    original EPSG:3071 geometries remain in PostGIS for subsequent spatial use.
    """
    with database() as connection:
        # Neighbouring countries are optional context: clipped near the states, simplified harder.
        has_countries = connection.execute("SELECT to_regclass('admin.countries') IS NOT NULL AS ok").fetchone()['ok']
        countries = '''
                UNION ALL
                SELECT c.geoid, c.name, NULL, 'country', ST_Multi(ST_CollectionExtract(ST_Intersection(c.geom, e.box), 3))
                FROM admin.countries c, extent e
                WHERE c.geoid <> 'USA' AND c.geom && e.box''' if has_countries else ''
        rows = connection.execute(f'''
            WITH extent AS (
                SELECT ST_SetSRID(ST_Expand(ST_Extent(geom), 400000)::geometry, 3071) AS box FROM admin.states
                WHERE geom IS NOT NULL AND statefp NOT IN ('02','15','60','66','69','72','78')
            ), features AS (
                SELECT s.geoid, s.name, s.statefp, 'state' AS kind, s.geom
                FROM admin.states s
                WHERE s.geom IS NOT NULL AND s.statefp NOT IN ('02','15','60','66','69','72','78')
                UNION ALL
                SELECT geoid, name, statefp, 'county', geom FROM admin.counties{countries}
            )
            SELECT geoid, name, statefp, kind,
                   ST_AsGeoJSON(ST_Transform(ST_SimplifyPreserveTopology(geom, CASE WHEN kind = 'country' THEN 500 ELSE 75 END), 4326), 6)::json AS geometry
            FROM features WHERE NOT ST_IsEmpty(geom) ORDER BY kind, geoid
        ''').fetchall()
        versions = connection.execute('''
            SELECT dataset_id, fingerprint AS version_id, created_at,
                   record->>'source_file' AS source_file
            FROM imports.dataset_registry
            WHERE dataset_id IN ('admin_states', 'admin_counties', 'admin_countries')
              AND EXISTS (
                  SELECT 1 FROM pg_rewrite rw JOIN pg_depend dep ON dep.objid = rw.oid
                  WHERE rw.ev_class IN (to_regclass('admin.states'), to_regclass('admin.counties'), to_regclass('admin.countries'))
                    AND dep.refobjid = to_regclass(record->'database'->>'vector_table')
              )
            ORDER BY created_at DESC
        ''').fetchall()
    return {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'id': row['kind'] + '-' + row['geoid'],
         'properties': {key: row[key] for key in ('geoid', 'name', 'statefp', 'kind')},
         'geometry': row['geometry']} for row in rows],
        'metadata': {'storage_srid': 3071, 'display_srid': 4326,
                     'simplification_m': {'state': 75, 'county': 75, 'country': 500}, 'versions': versions}}



@app.get('/api/boundaries/municipalities')
def municipalities():
    """Cities, towns and villages for the reference map and analysis-area selection."""
    with database() as connection:
        if not connection.execute("SELECT to_regclass('admin.municipalities') IS NOT NULL AS ok").fetchone()['ok']:
            return {'type': 'FeatureCollection', 'features': []}
        rows = connection.execute("""
            SELECT geoid, name, kind, county_geoid, county,
                   ST_AsGeoJSON(ST_Transform(ST_SimplifyPreserveTopology(geom, 60), 4326), 5)::json AS geometry
            FROM admin.municipalities ORDER BY county, name, kind""").fetchall()
    return {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'id': 'municipality-' + r['geoid'],
         'properties': {'geoid': r['geoid'], 'name': r['name'], 'kind': 'municipality', 'type': r['kind'],
                        'county_geoid': r['county_geoid'], 'county': r['county']},
         'geometry': r['geometry']} for r in rows]}

# Catalog -------------------------------------------------------------------

@app.get('/api/catalog')
def list_catalog(q: Annotated[str | None, Query(max_length=100)] = None, kind: str | None = None):
    return {'items': catalog.list_layers(q, kind)}


@app.get('/api/catalog/{layer_id}')
def get_layer(layer_id: str):
    return catalog.detail(layer_id)


@app.get('/api/catalog/{layer_id}/info')
def layer_info(layer_id: str):
    """Where a layer's data came from and how it was prepared, for the Information card."""
    return catalog.info(layer_id)


class NoteRequest(BaseModel):
    note: Annotated[str, Field(max_length=4000)]


@app.put('/api/catalog/{layer_id}/note')
def layer_note(layer_id: str, body: NoteRequest):
    """Save the user's note on a catalog layer; a blank note removes it."""
    return catalog.set_note(layer_id, body.note)


@app.delete('/api/catalog/{layer_id}')
def delete_layer(layer_id: str):
    return catalog.delete_derived(layer_id)


@app.get('/api/catalog/{layer_id}/features')
def layer_features(layer_id: str, limit: int = Query(100, ge=1, le=1000), offset: int = Query(0, ge=0)):
    return catalog.features(layer_id, limit, offset)


@app.get('/api/catalog/{layer_id}/identify')
def identify(layer_id: str, lon: float = Query(ge=-180, le=180), lat: float = Query(ge=-90, le=90),
             tolerance: float = Query(250, gt=0, le=20000)):
    return catalog.identify(layer_id, lon, lat, tolerance)


@app.get('/api/catalog/{layer_id}/extent')
def layer_extent(layer_id: str):
    return catalog.extent(layer_id)


@app.get('/api/cell')
def cell(lon: float = Query(ge=-180, le=180), lat: float = Query(ge=-90, le=90),
         layers: Annotated[str, Query(max_length=4000)] = ''):
    """Which of the given layers occupy the 100 m cell under a clicked point."""
    ids = [i for i in layers.split(',') if i][:60]
    return catalog.cell_contents(ids, lon, lat)


@app.get('/api/catalog/{layer_id}/render.png')
def layer_image(layer_id: str, bbox: str, width: int, height: int, color: str = '#5b4bb7',
                opacity: int = Query(75, ge=0, le=100), size: int = Query(6, ge=2, le=24),
                line: int = Query(1, ge=1, le=12)):
    row = catalog.get_row(layer_id)
    return Response(render.layer_image(row, bbox, width, height, color, opacity, size, line),
                    media_type='image/png', headers=IMMUTABLE)


# Preparation tools and jobs ------------------------------------------------

class ToolRequest(BaseModel):
    source_layer_id: Annotated[str, Field(min_length=1, max_length=64)]
    name: tools.Name
    params: dict = {}


@app.post('/api/tools/{tool}', status_code=202)
def run_tool(tool: str, body: ToolRequest, idempotency_key: Annotated[str | None, Header(max_length=100)] = None):
    return tools.submit(tool, body.source_layer_id, body.name, body.params, idempotency_key)


@app.get('/api/jobs/{job_id}')
def get_job(job_id: uuid.UUID):
    return jobs.get(job_id)


@app.post('/api/jobs/{job_id}/cancel')
def cancel_job(job_id: uuid.UUID):
    return jobs.cancel(job_id)


# Scenarios -----------------------------------------------------------------

@app.get('/api/scenarios')
def list_scenarios():
    return {'items': scenarios.list_all()}


@app.post('/api/scenarios', status_code=201)
def create_scenario(body: scenarios.ScenarioCreate):
    return scenarios.create(body)


@app.get('/api/scenarios/{scenario_id}')
def get_scenario(scenario_id: uuid.UUID, version: int | None = Query(None, ge=1)):
    return scenarios.get(scenario_id, version)


@app.put('/api/scenarios/{scenario_id}')
def save_scenario(scenario_id: uuid.UUID, body: scenarios.ScenarioSave):
    return scenarios.save(scenario_id, body)


@app.delete('/api/scenarios/{scenario_id}')
def delete_scenario(scenario_id: uuid.UUID):
    return scenarios.delete(scenario_id)


# Assistant -----------------------------------------------------------------

@app.get('/api/assistant/status')
def assistant_status():
    """Whether the assistant is configured; manual features never depend on it."""
    try:
        return turns.status()
    except interpreter.AssistantError as error:
        return {'enabled': False, 'error': str(error)}


class HistoryMessage(BaseModel):
    role: Literal['user', 'assistant']
    text: Annotated[str, Field(min_length=1, max_length=4000)]


class TurnStart(BaseModel):
    workspace_id: uuid.UUID
    request: Annotated[str, Field(min_length=1, max_length=4000)]
    history: Annotated[list[HistoryMessage], Field(max_length=8)] = []
    # The page the request was typed on, and on the Compare page the runs compared there (A first).
    page: Literal['map', 'compare'] = 'map'
    compare: Annotated[list[uuid.UUID], Field(max_length=2)] = []


class ReviewAnswer(BaseModel):
    review_id: Annotated[str, Field(max_length=100)]
    digest: Annotated[str, Field(max_length=100)]
    decision: Literal['approve', 'reject']


class RunConfirmation(BaseModel):
    approved: bool


class DisplayAcknowledgement(BaseModel):
    run_id: Annotated[str, Field(max_length=100)]
    shown: bool


class CompareViewAcknowledgement(BaseModel):
    applied: bool
    runs: Annotated[list[str], Field(max_length=2)] = []
    mode: Literal['side', 'swipe', 'difference'] | None = None


@app.post('/api/assistant/turns', status_code=202)
def start_turn(body: TurnStart):
    """One request about the tab's workspace draft; poll the turn and answer what it waits for."""
    workspaces.get(body.workspace_id)
    return turns.start(body.workspace_id, body.request, [m.model_dump() for m in body.history],
                       tool_options={'page': body.page, 'selected': [str(r) for r in body.compare]})


@app.get('/api/assistant/turns/{turn_id}')
def get_turn(turn_id: uuid.UUID):
    return turns.get(turn_id).public()


@app.post('/api/assistant/turns/{turn_id}/review')
def review_turn(turn_id: uuid.UUID, body: ReviewAnswer):
    return turns.respond(turn_id, 'review', body.model_dump())


@app.post('/api/assistant/turns/{turn_id}/confirm')
def confirm_turn(turn_id: uuid.UUID, body: RunConfirmation):
    return turns.respond(turn_id, 'run_confirmation', body.model_dump())


@app.post('/api/assistant/turns/{turn_id}/display')
def display_turn(turn_id: uuid.UUID, body: DisplayAcknowledgement):
    return turns.respond(turn_id, 'display', body.model_dump())


@app.post('/api/assistant/turns/{turn_id}/compare_view')
def compare_view_turn(turn_id: uuid.UUID, body: CompareViewAcknowledgement):
    return turns.respond(turn_id, 'compare_view', body.model_dump())


@app.post('/api/assistant/turns/{turn_id}/cancel')
def cancel_turn(turn_id: uuid.UUID):
    return turns.cancel(turn_id)


# Workspace drafts ----------------------------------------------------------

@app.post('/api/workspaces', status_code=201)
def create_workspace(body: workspaces.WorkspaceWrite):
    return workspaces.create(body)


@app.get('/api/workspaces/{workspace_id}')
def get_workspace(workspace_id: uuid.UUID):
    return workspaces.get(workspace_id)


@app.put('/api/workspaces/{workspace_id}')
def update_workspace(workspace_id: uuid.UUID, body: workspaces.WorkspaceUpdate):
    return workspaces.update(workspace_id, body)


# Overlay runs --------------------------------------------------------------

class RunRequest(BaseModel):
    scenario_id: uuid.UUID
    version: Annotated[int, Field(ge=1)]


@app.post('/api/runs', status_code=202)
def start_run(body: RunRequest, idempotency_key: Annotated[str | None, Header(max_length=100)] = None):
    return overlay.start(body.scenario_id, body.version, idempotency_key)


@app.get('/api/runs')
def list_runs(hidden: bool = False, q: str = Query('', max_length=200)):
    return {'items': overlay.list_runs(hidden, q.strip())}


@app.get('/api/search')
def search_places(q: str = Query(min_length=3, max_length=200)):
    return geocoding.search(q)


@app.get('/api/runs/{run_id}')
def get_run(run_id: uuid.UUID):
    return overlay.public(overlay.get_row(run_id))


class RunVisibility(BaseModel):
    hidden: bool


@app.patch('/api/runs/{run_id}/visibility')
def set_run_visibility(run_id: uuid.UUID, body: RunVisibility):
    return overlay.set_hidden(run_id, body.hidden)


@app.delete('/api/runs/{run_id}')
def delete_run(run_id: uuid.UUID):
    return overlay.delete(run_id)


@app.get('/api/runs/{run_id}/render.png')
def run_image(run_id: uuid.UUID, bbox: str, width: int, height: int, outline: bool = False):
    row = overlay.get_row(run_id)
    return Response(render.result_image(row, bbox, width, height, outline), media_type='image/png', headers=IMMUTABLE)


def attachment(name):
    return {'Content-Disposition': f'attachment; filename="{name}"', **IMMUTABLE}


@app.get('/api/runs/{run_id}/export.tif')
def export_raster(run_id: uuid.UUID):
    data, name = exports.geotiff(run_id)
    return Response(data, media_type='image/tiff', headers=attachment(f'{name}-result.tif'))


@app.get('/api/runs/{run_id}/summary.csv')
def export_summary(run_id: uuid.UUID):
    text, name = exports.summary_csv(run_id)
    return Response(text, media_type='text/csv; charset=utf-8', headers=attachment(f'{name}-summary.csv'))


AreaKind = Literal['county', 'municipality']


@app.get('/api/runs/{run_id}/areas')
def run_areas(run_id: uuid.UUID, kind: AreaKind = 'county'):
    return exports.areas(run_id, kind)


@app.get('/api/runs/{run_id}/areas.csv')
def export_areas(run_id: uuid.UUID, kind: AreaKind = 'county'):
    name = exports.label(overlay.get_row(run_id))
    return Response(exports.areas_csv(run_id, kind), media_type='text/csv; charset=utf-8',
                    headers=attachment(f'{name}-by-{kind}.csv'))


@app.get('/api/runs/{run_id}/cell')
def explain_cell(run_id: uuid.UUID, lon: float = Query(ge=-180, le=180), lat: float = Query(ge=-90, le=90)):
    return overlay.explain(run_id, lon, lat)


# Comparisons: run a is the baseline, run b the alternative; every number is B minus A.
@app.get('/api/comparisons')
def compare_runs(a: uuid.UUID, b: uuid.UUID):
    return comparison.compare(a, b)


@app.get('/api/comparisons/areas')
def compare_areas(a: uuid.UUID, b: uuid.UUID, kind: AreaKind = 'county'):
    return comparison.areas(a, b, kind)


@app.get('/api/comparisons/explain')
def compare_explain(a: uuid.UUID, b: uuid.UUID, geoid: str, kind: AreaKind = 'county'):
    return comparison.explain_area(a, b, kind, geoid)


@app.get('/api/comparisons/render.png')
def compare_image(a: uuid.UUID, b: uuid.UUID, bbox: str, width: int, height: int, outline: bool = False):
    row_a, row_b = comparison.rows(a, b)
    _, _, classes = comparison.arrays(row_a, row_b)
    colors = {code: rgb for code, _, _, _, rgb in comparison.CLASSES}
    return Response(render.comparison_image(classes, colors, bbox, width, height, outline), media_type='image/png', headers=IMMUTABLE)


@app.get('/api/comparisons/areas.csv')
def compare_areas_csv(a: uuid.UUID, b: uuid.UUID, kind: AreaKind = 'county'):
    name = comparison.label(*comparison.rows(a, b))
    return Response(comparison.areas_csv(a, b, kind), media_type='text/csv; charset=utf-8', headers=attachment(f'{name}-by-{kind}.csv'))


@app.get('/api/comparisons/summary.csv')
def compare_summary_csv(a: uuid.UUID, b: uuid.UUID):
    text, name = comparison.summary_csv(a, b)
    return Response(text, media_type='text/csv; charset=utf-8', headers=attachment(f'{name}-summary.csv'))


@app.get('/api/comparisons/difference.tif')
def compare_geotiff(a: uuid.UUID, b: uuid.UUID):
    data, name = comparison.geotiff(a, b)
    return Response(data, media_type='image/tiff', headers=attachment(f'{name}-difference.tif'))


@app.exception_handler(grid.GridError)
def grid_error(_, error):
    return JSONResponse(status_code=422, content={'detail': str(error)})
