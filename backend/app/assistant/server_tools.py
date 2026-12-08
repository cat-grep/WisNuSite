"""The controller's tool interface on real data: the tab's workspace draft, the catalog, PostGIS boundaries and overlay jobs.

Every write is a compare-and-swap on the draft revision observed by the controller's last
read, so a browser edit that lands in between is never overwritten. Three things belong to
the browser and arrive through host callbacks: the Run confirmation (`confirm_run`), whether
a run is actually shown on the map (`display`, which reports the acknowledgement), and the
Compare page's selection, view and report preview (`compare_view`, acknowledged the same way).
Comparisons are read from backend/app/comparison.py, the source of the Compare page's numbers.
Overlays reuse overlay.start, the same path as the Run button.
"""
import time
import uuid

from fastapi import HTTPException
from pydantic import ValidationError

from .. import catalog, comparison, jobs, overlay, scenarios, tools, workspaces
from ..db import database
from ..scenarios import LayerSpec, Scope, ScenarioSpec

# Same palette and defaults as a layer added by hand (frontend/app/core.js layerColor() and instance()).
PALETTE = ['#E69F00', '#009E73', '#D55E00', '#CC79A7', '#0072B2']
WATER_COLOR, WATER_LAYERS = '#56B4E9', {'Open Water'}


def layer_color(name, index):
    return WATER_COLOR if name in WATER_LAYERS else PALETTE[index % len(PALETTE)]


ARGUMENTS = {'get_workspace': (), 'get_catalog': (), 'get_boundaries': (), 'add_layer': ('mode',), 'set_enabled': ('visible',),
             'set_style': ('color', 'opacity', 'point_size', 'line_width'), 'set_mode': ('mode',), 'set_weight': ('weight',), 'set_invert': ('invert',),
             'set_scope': ('kind', 'ids'), 'run_preflight': (), 'confirm': None, 'run_overlay': ('version',), 'get_job': (), 'get_run': (),
             'show_run': (), 'cancel_task': (), 'get_layer': (), 'threshold': ('input', 'logic', 'rules'), 'buffer': ('distance', 'unit'),
             'rasterize': ('all_touched',), 'set_source': ('layer_id',), 'describe_layer': (), 'list_runs': (),
             'compare_runs': ('a', 'b', 'focus', 'kind', 'geoid'), 'compare_view': ('runs', 'mode', 'focus', 'report')}
RUN_LIMIT = 30  # newest visible runs the interpreter sees on the Compare page
PREPARE = ('threshold', 'buffer', 'rasterize')
FIELD_LIMIT = 50  # per layer, to bound the interpreter request
SETTERS = {'set_enabled': 'visible', 'set_mode': 'mode', 'set_weight': 'weight', 'set_invert': 'invert'}
TERMINAL = ('completed', 'failed', 'cancelled')
MUNICIPALITY_KIND = {'city': 'City', 'town': 'Town', 'village': 'Village'}


class Fault(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def municipality_entries(rows):
    """Boundary names people use: "Town of Lincoln"; repeated names also carry their county."""
    counts = {}
    for r in rows:
        key = (r['name'], r['kind'])
        counts[key] = counts.get(key, 0) + 1
    entries = []
    for r in rows:
        short = f"{MUNICIPALITY_KIND.get(r['kind'], r['kind'].title())} of {r['name']}"
        name = f"{short}, {r['county'].replace('_', ' ')} County" if counts[(r['name'], r['kind'])] > 1 else short
        entries.append({'id': r['geoid'], 'name': name, 'aliases': [a for a in (short, r['name']) if a != name]})
    return entries


class DatabaseStore:
    """Thin adapters over the services the HTTP API uses."""

    read_workspace = staticmethod(workspaces.get)
    saved_version = staticmethod(scenarios.get)
    catalog = staticmethod(catalog.list_layers)
    job = staticmethod(jobs.get)
    cancel = staticmethod(jobs.cancel)
    start_overlay = staticmethod(overlay.start)
    list_runs = staticmethod(overlay.list_runs)
    compare = staticmethod(comparison.compare)
    compare_areas = staticmethod(comparison.areas)
    compare_explain = staticmethod(comparison.explain_area)

    @staticmethod
    def write_workspace(workspace_id, body):
        return workspaces.update(workspace_id, workspaces.WorkspaceUpdate.model_validate(body))

    @staticmethod
    def layer(layer_id):
        return catalog.public(catalog.get_row(layer_id))

    @staticmethod
    def run(run_id):
        return overlay.public(overlay.get_row(run_id))

    @staticmethod
    def detail(layer_id):
        return catalog.detail(layer_id)

    @staticmethod
    def info(layer_id):
        return catalog.info(layer_id)

    @staticmethod
    def start_tool(tool, source_id, params, key):
        # The output gets the name the interface would propose.
        return tools.submit(tool, source_id, None, params, key)

    @staticmethod
    def boundaries():
        with database() as connection:
            counties = connection.execute("SELECT geoid, name FROM admin.counties WHERE statefp = '55' ORDER BY name").fetchall()
            has_places = connection.execute("SELECT to_regclass('admin.municipalities') IS NOT NULL AS ok").fetchone()['ok']
            places = connection.execute('SELECT geoid, name, kind, county FROM admin.municipalities ORDER BY name, kind, county').fetchall() if has_places else []
        return {'counties': [{'id': c['geoid'], 'name': f"{c['name']} County", 'aliases': [c['name']]} for c in counties],
                'municipalities': municipality_entries(places)}


class ServerTools:
    def __init__(self, workspace_id, turn_id, store=None, confirm_run=lambda args: False, display=lambda run_id: False,
                 cancelled=lambda: False, poll_wait_s=20.0, poll_interval_s=0.5, clock=time.monotonic, sleep=time.sleep,
                 page='map', selected=(), compare_view=lambda args: None):
        self.workspace_id, self.turn_id, self.store = workspace_id, turn_id, store or DatabaseStore()
        self.confirm_run, self.display, self.cancelled = confirm_run, display, cancelled
        # The page the request was typed on, and the runs compared there (A first).
        self.page, self.selected, self.compare_view = page, [str(r) for r in selected], compare_view
        self.poll_wait_s, self.poll_interval_s, self.clock, self.sleep = poll_wait_s, poll_interval_s, clock, sleep
        self.row = self.job_id = self.shown_run = None
        self.job_ids, self.job_kind, self.fields, self.names = set(), None, {}, None

    def execute(self, op):
        name, target, args = op.get('name'), op.get('target'), op.get('args') or {}
        try:
            if name not in ARGUMENTS:
                raise Fault('forbidden_operation', 'Operation is not exposed')
            allowed = ARGUMENTS[name]
            if not isinstance(args, dict) or allowed is not None and any(k not in allowed for k in args):
                raise Fault('invalid_argument', 'Unknown argument')
            return {'ok': True, **getattr(self, '_' + name)(target, args)}
        except Fault as error:
            return {'ok': False, 'error': {'code': error.code, 'message': str(error)}}
        except HTTPException as error:
            detail = error.detail.get('message', '') if isinstance(error.detail, dict) else str(error.detail)
            code = {404: 'not_found', 409: 'conflict', 422: 'invalid_argument'}.get(error.status_code, 'tool_error')
            return {'ok': False, 'error': {'code': code, 'message': detail}}
        except ValidationError as error:
            return {'ok': False, 'error': {'code': 'invalid_argument', 'message': error.errors()[0]['msg']}}

    # Workspace ---------------------------------------------------------------

    def _observe(self):
        row = self.store.read_workspace(self.workspace_id)
        spec = ScenarioSpec.model_validate(row['spec'])
        dirty = True
        if row['scenario_id']:
            saved = self.store.saved_version(row['scenario_id'], row['base_version'])
            dirty = row['name'] != saved['name'] or spec.model_dump() != ScenarioSpec.model_validate(saved['spec']).model_dump()
        self.row = {**row, 'spec': spec.model_dump()}
        layers = self.row['spec']['layers']
        return {'scenario_id': row['scenario_id'], 'saved_version': row['base_version'], 'name': row['name'], 'dirty': dirty,
                'scope': self.row['spec']['scope'], 'layers': {l['id']: l for l in layers}, 'order': [l['id'] for l in layers]}

    def _write(self, change):
        """Apply change(spec) to the draft as last observed; a newer revision means someone else wrote first."""
        if self.row is None:
            self._observe()
        spec = {**self.row['spec'], 'layers': [dict(l) for l in self.row['spec']['layers']]}
        result = change(spec)
        spec = ScenarioSpec.model_validate(spec).model_dump()
        body = {'name': self.row['name'], 'spec': spec, 'scenario_id': self.row['scenario_id'], 'base_version': self.row['base_version'],
                'revision': self.row['revision']}
        try:
            meta = self.store.write_workspace(self.workspace_id, body)
        except HTTPException as error:
            if error.status_code == 409:
                raise Fault('stale_workspace', 'The map changed before this edit could be saved') from None
            raise
        self.row = {**self.row, 'spec': spec, 'revision': meta['revision']}
        return result

    def _layer(self, spec, target):
        found = next((l for l in spec['layers'] if l['id'] == target), None)
        if not found:
            raise Fault('not_found', 'Unknown workspace instance')
        return found

    def _layer_fields(self, workspace):
        """Attribute fields of the map's feature layers, as the attribute table shows them, so a request can name one."""
        out = {}
        for layer_id in dict.fromkeys(l['layer_id'] for l in workspace['layers'].values()):
            if layer_id not in self.fields:
                try:
                    layer = self.store.detail(layer_id)
                except HTTPException:
                    layer = {}
                self.fields[layer_id] = dict(list({f['name']: f['type'] for f in layer.get('fields') or []
                                                   if f['type'] in ('number', 'text')}.items())[:FIELD_LIMIT]) if layer.get('has_vector') else {}
            if self.fields[layer_id]:
                out[layer_id] = self.fields[layer_id]
        return out

    def _get_workspace(self, target, args):
        job = self.store.job(self.job_id) if self.job_id else None
        workspace = self._observe()
        context = {'workspace': workspace, 'ui': {'shown_run': self.shown_run, 'active_job': job}, 'layer_fields': self._layer_fields(workspace),
                   'catalog_names': self._catalog_names(), 'page': self.page}
        if self.page == 'compare':
            runs = self._runs()
            number = {r['run_id']: r['run_number'] for r in runs}
            context['runs'] = [{'number': r['run_number'], 'name': r['name'], 'scenario_version': r['scenario_version'],
                                'created': r['created_at'][:10], 'area': r['area'], 'inputs': r['inputs']} for r in runs[:RUN_LIMIT]]
            context['selected'] = [number[r] for r in self.selected if r in number]
        return {'context': context}

    def _runs(self):
        """Visible stored runs, newest first, as the Run history lists them."""
        out = []
        for r in self.store.list_runs():
            scope = r['spec'].get('scope') or {}
            out.append({'run_id': r['run_id'], 'run_number': r['run_number'], 'name': r['name'], 'scenario_version': r['scenario_version'],
                        'created_at': r['created_at'], 'area': 'Wisconsin' if scope.get('kind') == 'state' else f"{scope.get('kind')} {', '.join(scope.get('ids') or [])}",
                        'inputs': len(r['inputs'])})
        return out

    def _list_runs(self, target, args):
        return {'items': self._runs(), 'selected': list(self.selected)}

    def _compare_runs(self, target, args):
        """A comparison of runs a and b, plus its area table or one area's attribution when asked."""
        a, b = args['a'], args['b']
        out = {'comparison': self.store.compare(uuid.UUID(a), uuid.UUID(b))}
        if args.get('focus') == 'areas':
            out['areas'] = self.store.compare_areas(uuid.UUID(a), uuid.UUID(b), args.get('kind') or 'county')
        if args.get('focus') == 'why' and args.get('geoid'):
            out['area'] = self.store.compare_explain(uuid.UUID(a), uuid.UUID(b), args.get('kind') or 'county', args['geoid'])
        return out

    def _compare_view(self, target, args):
        """Selection, view, zoom or report preview on the Compare page; counts only when the browser acknowledges it."""
        ack = self.compare_view(args) or {}
        applied = ack.get('applied') is True and (not args.get('runs') or ack.get('runs') == args['runs'])             and (not args.get('mode') or ack.get('mode') == args['mode'])
        if applied and args.get('runs'):
            self.selected = list(args['runs'])
        return {'applied': applied, 'runs': ack.get('runs'), 'mode': ack.get('mode')}

    def _catalog_names(self):
        """Every catalog layer's name, so a request can name one that is not on the map; grounding matches it to an ID."""
        if self.names is None:
            items = self.store.catalog()
            self.names = {'imported': [x['name'] for x in items if x.get('kind', 'dataset') == 'dataset'],
                          'prepared': list(dict.fromkeys(x['name'] for x in items if x.get('kind', 'dataset') != 'dataset'))}
        return self.names

    def _get_catalog(self, target, args):
        return {'items': self.store.catalog()}

    def _get_boundaries(self, target, args):
        return self.store.boundaries()

    def _get_layer(self, target, args):
        layer = self.store.detail(target)
        return {'layer': {**layer, 'fields': {f['name']: f['type'] for f in layer.get('fields') or []} if layer.get('has_vector') else {}}}

    def _describe_layer(self, target, args):
        return {'info': self.store.info(target)}

    def _add_layer(self, target, args):
        source = self.store.layer(target)
        mode = args.get('mode', 'reference')

        def change(spec):
            layer = LayerSpec(id=str(uuid.uuid4()), layer_id=source['layer_id'], name=source['name'], mode=mode,
                              color=layer_color(source['name'], len(spec['layers']))).model_dump()
            spec['layers'].insert(0, layer)  # new layers go on top, as in the layer list
            return layer

        layer = self._write(change)
        return {'instance_id': layer['id'], 'style': {k: layer[k] for k in ('color', 'opacity', 'point_size', 'line_width')}}

    def _set_style(self, target, args):
        if not args:
            raise Fault('invalid_argument', 'Style fields required')

        def change(spec):
            layer = self._layer(spec, target)
            layer.update(args, **({'color': args['color'].lower()} if isinstance(args.get('color'), str) else {}))

        self._write(change)
        return {'changed': True}

    def _set_field(self, target, field, value):
        self._write(lambda spec: self._layer(spec, target).update({field: value}))
        return {'changed': True}

    def _set_enabled(self, target, args):
        return self._set_field(target, 'visible', args.get('visible'))

    def _set_mode(self, target, args):
        return self._set_field(target, 'mode', args.get('mode'))

    def _set_weight(self, target, args):
        return self._set_field(target, 'weight', args.get('weight'))

    def _set_invert(self, target, args):
        return self._set_field(target, 'invert', args.get('invert'))

    def _set_source(self, target, args):
        """Point a map layer at another catalog layer (a version prepared again); every other setting stays."""
        layer_id = args.get('layer_id')
        self.store.layer(layer_id)  # must exist
        self._write(lambda spec: self._layer(spec, target).update(layer_id=layer_id))
        return {'changed': True}

    # Preparation ---------------------------------------------------------------

    def _prepare(self, tool, target, args):
        job = self.store.start_tool(tool, target, dict(args), f'assistant-{self.turn_id}-{tool}-{len(self.job_ids)}')
        self.job_id, self.job_kind = job['job_id'], 'prepare'
        self.job_ids.add(job['job_id'])
        return {'job': job}

    def _threshold(self, target, args):
        return self._prepare('threshold', target, args)

    def _buffer(self, target, args):
        return self._prepare('buffer', target, args)

    def _rasterize(self, target, args):
        return self._prepare('rasterize', target, args)

    def _set_scope(self, target, args):
        scope = Scope.model_validate(args).model_dump()
        self._write(lambda spec: spec.update(scope=scope))
        return {'scope': scope}

    # Overlay -----------------------------------------------------------------

    def _run_preflight(self, target, args):
        workspace = self._observe()
        inputs = [l for l in workspace['layers'].values() if l['visible'] and l['mode'] != 'reference']
        if not inputs:
            raise Fault('no_inputs', 'Include at least one Exclude or Add layer before running an overlay')
        blocked = [l['id'] for l in inputs if not self.store.layer(l['layer_id']).get('overlay_ready')]
        return {'blocked': blocked, 'assumptions': []}

    def _confirm(self, target, args):
        return {'approved': self.confirm_run(args) is True}

    def _run_overlay(self, target, args):
        workspace = self._observe()
        if workspace['dirty']:
            raise Fault('unsaved_changes', 'Save the scenario before running an overlay')
        if target != workspace['scenario_id'] or args.get('version') != workspace['saved_version']:
            raise Fault('stale_version', 'Requested scenario/version is not the current snapshot')
        job = self.store.start_overlay(target, args['version'], f'assistant-{self.turn_id}-run')
        self.job_id, self.job_kind = job['job_id'], 'overlay'
        self.job_ids.add(job['job_id'])
        return {'job': job}

    def _own_job(self, target):
        if target not in self.job_ids:
            raise Fault('not_found', 'No such job in this turn')

    def _get_job(self, target, args):
        """Waits up to poll_wait_s for a final status, returning early on the user's cancel request."""
        self._own_job(target)
        deadline = self.clock() + self.poll_wait_s
        while True:
            job = self.store.job(target)
            if job['status'] in TERMINAL or self.clock() >= deadline or self.cancelled():
                return {'job': job}
            self.sleep(self.poll_interval_s)

    def _cancel_task(self, target, args):
        self._own_job(target)
        return {'job': self.store.cancel(target)}

    def _get_run(self, target, args):
        return {'run': {**self.store.run(target), 'provenance': 'project_database'}}

    def _show_run(self, target, args):
        self.store.run(target)
        if self.display(target) is not True:
            raise Fault('display_unacknowledged', 'The map did not confirm showing this run')
        self.shown_run = target
        return {'shown': target}
