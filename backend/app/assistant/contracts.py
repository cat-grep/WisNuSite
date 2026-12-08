"""Intent validation, grounding and planning. A name resolves exactly, or by its words when one layer alone has them all;
otherwise the candidates go back to the user to choose. Nothing else is guessed."""
import math
import re
from copy import deepcopy
from difflib import SequenceMatcher

from .values import UNDEF, at, number


class ContractError(Exception):
    """details carries the evidence an explanation needs (requested names, candidates, blocked inputs)."""

    def __init__(self, code, message, details=None):
        super().__init__(message)
        self.code, self.message, self.details = code, message, details


def fail(code, message, details=None):
    raise ContractError(code, message, details)


def _object(value, keys, required=None):
    required = keys if required is None else required
    if not isinstance(value, dict) or any(k not in keys for k in value) or any(k not in value for k in required):
        fail('invalid_intent', 'Unexpected or missing intent fields')


def _str(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 200:
        fail('invalid_intent', 'Expected a nonempty short string')


def _enum(value, choices):
    if value not in choices or not isinstance(value, str):
        fail('invalid_intent', 'Unsupported value')


def _patch(p):
    _object(p, ['visible', 'mode', 'weight', 'invert', 'color', 'opacity'], [])
    if not p:
        fail('invalid_intent', 'A change needs at least one setting')
    for k, v in p.items():
        if k in ('visible', 'invert') and not isinstance(v, bool):
            fail('invalid_intent', 'Expected boolean')
        if k == 'mode':
            _enum(v, ['reference', 'add', 'exclude'])
        if k in ('weight', 'opacity') and (not number(v) or not math.isfinite(v) or v < 0 or v > 100):
            fail('invalid_intent', 'Expected number within 0..100')
        if k == 'color' and (not isinstance(v, str) or not re.fullmatch(r'#[a-f0-9]{6}', v, re.IGNORECASE)):
            fail('invalid_intent', 'Expected #rrggbb color')


MODES = ['reference', 'add', 'exclude']
ANSWERS = ('describe_layer', 'find_layers')
# Actions about two stored runs on the Compare page; they change no data, only that page's view.
COMPARE = ('select_runs', 'compare_runs', 'set_compare_view', 'open_comparison_report')
MAP_EDITS = ('add_layer', 'modify_layer', 'set_scope', 'run', 'prepare_layer', 'redo_step')
FOCUS = ['overview', 'settings', 'areas', 'why']
VIEWS = ['side', 'swipe', 'difference']
AREA_KINDS = ['county', 'municipality']
TOOLS = ['threshold', 'buffer', 'rasterize']
OPERATORS = ['>', '>=', '<', '<=', '=', '!=']
PARAMS = {'threshold': ['logic', 'rules'], 'buffer': ['distance', 'unit'], 'rasterize': ['all_touched']}
METERS = {'m': 1.0, 'km': 1000.0, 'mi': 1609.344}
MAX_DISTANCE_M = 100_000


def _params(tool, p, partial=False):
    """One preparation step's settings; partial allows a subset (the changes of a repeated step)."""
    _object(p, PARAMS[tool], [] if partial else PARAMS[tool])
    if 'logic' in p:
        _enum(p['logic'], ['AND', 'OR'])
    if 'rules' in p:
        if not isinstance(p['rules'], list) or not 1 <= len(p['rules']) <= 10:
            fail('invalid_intent', 'One to ten threshold conditions required')
        for r in p['rules']:
            _object(r, ['field', 'op', 'value'])
            _str(r['field'])
            _enum(r['op'], OPERATORS)
            v = r['value']
            if not (number(v) and math.isfinite(v)) and not (isinstance(v, str) and v.strip() and len(v) <= 200):
                fail('invalid_intent', 'A condition needs a number or a short text value')
    if 'distance' in p and (not number(p['distance']) or not math.isfinite(p['distance']) or p['distance'] <= 0):
        fail('invalid_intent', 'Buffer distance must be a positive number')
    if 'unit' in p:
        _enum(p['unit'], list(METERS))
    if 'distance' in p and 'unit' in p and p['distance'] * METERS[p['unit']] > MAX_DISTANCE_M:
        fail('needs_clarification', 'Buffer distances are limited to 100 km', {'reason': 'distance_limit'})
    if 'all_touched' in p and not isinstance(p['all_touched'], bool):
        fail('invalid_intent', 'Expected boolean')


def _area(a):
    if 'area_kind' in a:
        _enum(a['area_kind'], AREA_KINDS)
    if 'area' in a:
        _str(a['area'])


def validate_intent(intent):
    _object(intent, ['actions'])
    actions = intent['actions']
    if not isinstance(actions, list) or not actions or len(actions) > 12:
        fail('invalid_intent', 'One to twelve actions required')
    runs = 0
    for i, a in enumerate(actions):
        if not isinstance(a, (dict, list)):
            fail('invalid_intent', 'Action object required')
        kind = a.get('kind') if isinstance(a, dict) else UNDEF
        if kind == 'add_layer':
            _object(a, ['kind', 'dataset', 'mode'])
            _str(a['dataset'])
            _enum(a['mode'], ['reference', 'add', 'exclude'])
        elif kind == 'modify_layer':
            _object(a, ['kind', 'instance', 'changes'])
            _str(a['instance'])
            _patch(a['changes'])
        elif kind == 'set_scope':
            _object(a, ['kind', 'scope_kind', 'areas'])
            _enum(a['scope_kind'], ['state', 'county', 'municipality'])
            if not isinstance(a['areas'], list) or not a['areas']:
                fail('invalid_intent', 'Area names required')
            for area in a['areas']:
                _str(area)
        elif kind == 'run':
            _object(a, ['kind', 'show_result'])
            if not isinstance(a['show_result'], bool):
                fail('invalid_intent', 'At most one run, last in the plan')
            runs += 1
            if runs > 1 or i != len(actions) - 1:
                fail('invalid_intent', 'At most one run, last in the plan')
        elif kind == 'prepare_layer':
            _object(a, ['kind', 'source', 'steps', 'mode'])
            _str(a['source'])
            _enum(a['mode'], MODES)
            if not isinstance(a['steps'], list) or not 1 <= len(a['steps']) <= 4:
                fail('invalid_intent', 'One to four preparation steps required')
            for step in a['steps']:
                if not isinstance(step, dict) or step.get('tool') not in TOOLS:
                    fail('invalid_intent', 'Unsupported preparation step')
                _params(step['tool'], {k: v for k, v in step.items() if k != 'tool'})
        elif kind == 'redo_step':
            _object(a, ['kind', 'instance', 'step', 'changes'])
            _str(a['instance'])
            _enum(a['step'], TOOLS)
            _params(a['step'], a['changes'], partial=True)
        elif kind == 'describe_layer':
            _object(a, ['kind', 'instance'])
            _str(a['instance'])
        elif kind == 'find_layers':
            _object(a, ['kind', 'query'], ['kind'])
            if 'query' in a:
                _str(a['query'])
        elif kind == 'select_runs':
            _object(a, ['kind', 'runs'])
            if not isinstance(a['runs'], list) or len(a['runs']) != 2:
                fail('invalid_intent', 'Two runs required')
            for r in a['runs']:
                _str(r)
        elif kind == 'compare_runs':
            _object(a, ['kind', 'focus', 'area_kind', 'area', 'order'], ['kind', 'focus'])
            _enum(a['focus'], FOCUS)
            _area(a)
            if 'order' in a:
                _enum(a['order'], ['losses', 'gains'])
        elif kind == 'set_compare_view':
            _object(a, ['kind', 'mode', 'area_kind', 'area'], ['kind'])
            if 'mode' in a:
                _enum(a['mode'], VIEWS)
            _area(a)
            if 'mode' not in a and 'area' not in a:
                fail('invalid_intent', 'A view change needs a mode or an area')
        elif kind == 'open_comparison_report':
            _object(a, ['kind'])
        else:
            fail('unsupported', 'This controller supports finding, adding, changing, preparing and describing layers, scope, prepared overlays and comparing runs only')
    # A description or a search is an answer, not a change; mixing both would hide one behind the other.
    if len(actions) > 1 and any(a['kind'] in ANSWERS for a in actions):
        fail('ambiguous', 'Ask about a layer on its own, separately from changes to the map', {'reason': 'describe_with_changes'})
    # A comparison answers about stored runs; a map change in the same request would happen off that page.
    if any(a['kind'] in COMPARE for a in actions) and any(a['kind'] not in COMPARE for a in actions):
        fail('ambiguous', 'Ask about the comparison and for map changes separately', {'reason': 'compare_with_changes'})
    if sum(a['kind'] in ('compare_runs', 'open_comparison_report') for a in actions) > 1 or sum(a['kind'] == 'select_runs' for a in actions) > 1:
        fail('ambiguous', 'Ask one comparison question at a time', {'reason': 'one_question'})
    # Avoid contradictory writes and duplicate additions; ask rather than silently choose.
    seen = set()
    for a in actions:
        key = a['kind'] + ':' + (a.get('dataset') or a.get('instance') or a.get('source') or '')
        if key in seen:
            fail('ambiguous', 'Repeated actions on the same target require clarification')
        seen.add(key)
    return deepcopy(intent)


# Words that name no layer ("the roads layer"), dropped before names are compared word by word.
FILLER = {'a', 'an', 'the', 'my', 'layer', 'layers', 'dataset', 'datasets', 'data', 'map', 'of', 'and', 'in', 'on', 'for'}
# Map layers and catalog layers are found by their words too; places only by exact names and aliases.
SEARCHED = ('layer', 'dataset')


def _norm(s):
    return s.strip().lower()


def _names(x):
    return [n for n in [x.get('name'), *(x.get('aliases') or [])] if isinstance(n, str)]


def _words(s):
    """A name's words in singular form ("Plants" and "plant" agree), without filler."""
    return {w[:-1] if len(w) > 3 and w.endswith('s') and not w.endswith('ss') else w for w in re.findall(r'\w+', s.lower())} - FILLER


def _has(word, words):
    # Long words also match a near spelling, so a misspelled dataset name ("BrownFeild") is still found.
    return word in words or len(word) >= 5 and any(len(w) >= 5 and SequenceMatcher(None, word, w).ratio() >= 0.85 for w in words)


def search(query, items):
    """Items named by every word of the query, in item order, and items sharing only some of its words (suggestions)."""
    want = _words(query)
    named = [[_words(n) for n in _names(x)] for x in items]
    shared = [{w for w in want if any(_has(w, ws) for ws in n)} for n in named]
    full = [x for x, n in zip(items, named) if want and any(all(_has(w, ws) for w in want) for ws in n)]
    # A word most layers share ("buffer") says little: suggestions are ranked by their rarer words, keeping the best half.
    count = {w: sum(w in s for s in shared) for w in want}
    score = [sum(1 / count[w] for w in s) for s in shared]
    best = max((v for x, v in zip(items, score) if x not in full), default=0)
    some = [x for x, v in zip(items, score) if x not in full and v and v >= best / 2]
    return full, some


def _imported(hits):
    """The imported datasets when the others are only their prepared versions (named "<dataset> · <steps>"): a prepared
    version is meant only when the user names a step, and then the dataset itself no longer matches every word.
    With several datasets left, the user is asked to choose among the datasets alone."""
    datasets = [x for x in hits if x.get('kind') == 'dataset']
    prefixes = [_norm(d['name']) + ' · ' for d in datasets]
    if datasets and all(x in datasets or any(_norm(x['name']).startswith(p) for p in prefixes) for x in hits):
        return datasets
    return hits


def resolve(query, items, id_key, kind, request=None):
    """The one item a name or ID refers to. request is the user's text: an ID the user never wrote stands for a
    name the interpreter saw, so it is accepted only when no other item answers to the name the user used.
    A map or catalog layer without an exact name is found by its words; the plan review shows the name found."""
    norm, names = _norm, _names
    # Aliases (for example "Dane" for "Dane County") are exact alternatives, not fuzzy matching.
    hits = [x for x in items if x.get(id_key) == query or any(norm(n) == norm(query) for n in names(x))]
    related = []
    if not hits and kind in SEARCHED:
        hits, related = search(query, items)
        hits = _imported(hits)

    def pick(x):
        return {'id': x.get(id_key, UNDEF), **({'name': x['name']} if x.get('name') else {})}

    if len(hits) == 1 and request is not None and hits[0].get(id_key) == query and query.lower() not in request.lower():
        words = set(re.findall(r'\w+', request.lower()))
        # Names of the item whose words all appear in the request; none (a paraphrase) means its own name.
        said = [n for n in names(hits[0]) if set(re.findall(r'\w+', n.lower())) <= words] or names(hits[0])[:1]
        sharing = {n: [x for x in items if any(norm(m) == norm(n) for m in names(x))] for n in said}
        # One name the user used that fits only this item settles it; otherwise every item with that name is a candidate.
        if not any(len(same) == 1 for same in sharing.values()):
            query, hits = max(sharing.items(), key=lambda kv: len(kv[1]))
    if len(hits) != 1:
        # With no layer named by every word, the layers sharing some of them are offered instead of an arbitrary list.
        fail('needs_clarification',
             'Several matching targets; specify an exact ID' if hits else 'No exact matching target; specify an available name or ID',
             {'target_kind': kind, 'requested': query, 'matches': [pick(x) for x in hits], 'available': [pick(x) for x in (related or items)[:12]],
              **({'related': True} if related else {})})
    return hits[0]


def _find(query, catalog, workspace):
    """The catalog layers a question asks about: those named by the query's words, else those sharing some; all without a query."""
    found, related = list(catalog), False
    if query:
        exact = [x for x in catalog if any(_norm(n) == _norm(query) for n in _names(x))]
        full, some = search(query, catalog)
        found = exact or full
        if not found:
            found, related = some, True
    ids = {x.get('layer_id') for x in found}
    return {'query': query or UNDEF, 'related': related,
            'layers': [{'layer_id': x.get('layer_id', UNDEF), 'name': x.get('name', UNDEF), 'prepared': x.get('kind') == 'derived'} for x in found],
            'on_map': [l.get('name', UNDEF) for l in workspace['layers'].values() if l.get('layer_id') in ids]}


def _source(query, workspace, catalog, request=None):
    """A layer on the map by its name there, otherwise a catalog layer by its catalog name."""
    layers = list(workspace['layers'].values())
    q = query.strip().lower()
    if any(l.get('id') == query or str(l.get('name', '')).strip().lower() == q for l in layers):
        instance = resolve(query, layers, 'id', 'layer', request)
        return instance['layer_id'], instance['name']
    # One map layer named by the words ("the roads") is the one meant; otherwise the whole catalog is searched.
    full, _ = search(query, layers)
    if len(full) == 1:
        return full[0]['layer_id'], full[0]['name']
    found = resolve(query, catalog, 'layer_id', 'dataset', request)
    return found['layer_id'], found['name']


def _available(layer_id, layer):
    found = layer(layer_id)
    if not found:
        fail('needs_clarification', 'An input of this layer is no longer in the catalog', {'reason': 'input_deleted', 'layer_id': layer_id})
    return found


def _threshold_args(step, rep, name):
    """Typed conditions on the representation the step reads: feature fields, or the cell value of a raster."""
    rules = []
    if rep['vector']:
        for r in step['rules']:
            kind = rep['fields'].get(r['field'])
            if kind not in ('number', 'text'):
                fail('needs_clarification', 'No usable field with that name', {
                    'target_kind': 'field', 'requested': r['field'], 'matches': [], 'layer_name': name,
                    'available': [{'id': f, 'name': f} for f, t in rep['fields'].items() if t in ('number', 'text')]})
            if kind == 'number' and not number(r['value']) or kind == 'text' and (not isinstance(r['value'], str) or r['op'] not in ('=', '!=')):
                fail('needs_clarification', f"{r['field']} holds {'numbers' if kind == 'number' else 'text'}; the condition does not fit it",
                     {'reason': 'value_type', 'field': r['field'], 'field_type': kind})
            rules.append(dict(r))
        return {'input': 'vector', 'logic': step['logic'], 'rules': rules}
    if not rep['raster']:
        fail('needs_clarification', f'{name} has no features or cell values to threshold', {'reason': 'nothing_to_threshold'})
    # A raster has one value per cell, so every condition refers to it whatever the user called it.
    for r in step['rules']:
        if not number(r['value']):
            fail('needs_clarification', f'{name} holds numbers; the condition does not fit it', {'reason': 'value_type', 'field': r['field'], 'field_type': 'number'})
        rules.append({'field': 'pixel_value', 'op': r['op'], 'value': r['value']})
    return {'input': 'raster', 'logic': step['logic'], 'rules': rules}


def _chain(steps, source, name):
    """Check each step against what the previous one produces; features end with a 100 m grid automatically."""
    rep = {'vector': bool(source.get('has_vector')), 'raster': source.get('raster_semantics') in ('mask', 'values'), 'fields': source.get('fields') or {}}
    out = []
    for step in steps:
        tool = step['tool']
        if tool == 'threshold':
            args = _threshold_args(step, rep, name)
            # Matching features stay features; a raster threshold makes a 0/1 mask.
            rep = {**rep, 'raster': False} if rep['vector'] else {'vector': False, 'raster': True, 'fields': {}}
        elif not rep['vector']:
            fail('needs_clarification', f"{name} is a raster at this step; only features can be {'buffered' if tool == 'buffer' else 'rasterized'}",
                 {'reason': 'needs_features', 'tool': tool})
        elif tool == 'buffer':
            args = {'distance': step['distance'], 'unit': step['unit']}
        else:
            args = {'all_touched': step['all_touched']}
            rep = {'vector': False, 'raster': True, 'fields': {}}
        out.append({'tool': tool, 'params': args})
    if rep['vector']:
        out.append({'tool': 'rasterize', 'params': {'all_touched': False}, 'automatic': True})
    return out


def _redo(a, instance, layer):
    """The recorded step to repeat with the requested changes, and the steps after it unchanged."""
    current = _available(instance['layer_id'], layer)
    lineage = current.get('lineage') or []
    if not lineage:
        fail('needs_clarification', f"{instance['name']} is an imported dataset; it has no preparation steps to repeat", {'reason': 'not_prepared'})
    hits = [i for i, s in enumerate(lineage) if s.get('tool') == a['step']]
    steps = [{'id': str(i + 1), 'name': s.get('label') or s.get('tool')} for i, s in enumerate(lineage)]
    if len(hits) != 1:
        fail('needs_clarification', 'Several matching steps' if hits else 'No such step in this layer', {
            'target_kind': 'step', 'requested': a['step'], 'matches': [steps[i] for i in hits], 'available': steps, 'layer_name': instance['name']})
    k = hits[0]
    recorded = deepcopy(lineage[k].get('params') or {})
    params = {**recorded, **deepcopy(a['changes'])}
    if a['changes'] and all(at(recorded, key) == value for key, value in a['changes'].items()):
        fail('needs_clarification', f"The {a['step']} step of {instance['name']} already uses these settings", {'reason': 'unchanged'})
    source_id = lineage[k]['source_layer_id']
    source = _available(source_id, layer)
    if a['step'] == 'threshold':
        rep = {'vector': params.get('input', 'vector') == 'vector' and bool(source.get('has_vector')),
               'raster': params.get('input') == 'raster', 'fields': source.get('fields') or {}}
        params = _threshold_args(params, rep, source.get('name') or source_id)
    if a['step'] == 'buffer':
        _params('buffer', {'distance': params['distance'], 'unit': params['unit']})
    later = [{'tool': s['tool'], 'params': deepcopy(s.get('params') or {})} for s in lineage[k + 1:]]
    return {**a, 'instance_id': instance['id'], 'layer_id': instance['layer_id'], 'index': k, 'input_layer_id': source_id, 'source_name': source.get('name', source_id),
            'steps_resolved': [{'tool': a['step'], 'params': params}, *later]}


LATEST = {'latest', 'last', 'newest', 'most recent', 'the latest', 'the last'}
PREVIOUS = {'previous', 'the previous', 'second latest', 'second last', 'the one before'}


def run_label(r):
    return f"Run {r['run_number']:02d} · {r['name']}"


def run_items(runs):
    """Runs as resolve() items: "Run 113 · Scenario 1", answering to its number ("113", "run 113", "#113") and its name."""
    out = []
    for r in runs:
        n = r['run_number']
        out.append({'ref': r['run_id'], 'name': run_label(r), 'run': r,
                    'aliases': [r['name'], str(n), f'{n:02d}', f'run {n}', f'run {n:02d}', f'#{n}']})
    return out


def resolve_run(query, runs, request=None):
    """One stored run by number, exact name, or "latest" / "previous" (by run number, as Run history lists them)."""
    q = query.strip().lower()
    if q in LATEST | PREVIOUS:
        ordered, k = sorted(runs, key=lambda r: -r['run_number']), 0 if q in LATEST else 1
        if len(ordered) <= k:
            fail('needs_clarification', 'There are not enough stored runs to compare', {'reason': 'no_runs'})
        return ordered[k]
    return resolve(query, run_items(runs), 'ref', 'run', request)['run']


def pair_of(context, runs, chosen):
    """The runs compared: those this request selects, else those selected on the Compare page."""
    if chosen:
        return chosen
    by_id = {r['run_id']: r for r in runs}
    selected = [by_id[i] for i in context.get('selected_ids') or [] if i in by_id]
    if len(selected) != 2:
        fail('needs_clarification', 'No two runs are selected for comparison',
             {'reason': 'no_pair', 'latest': [run_label(r) for r in sorted(runs, key=lambda r: -r['run_number'])[:6]]})
    return selected


def _area_of(a, boundaries, request):
    if 'area' not in a:
        return None
    kind = a.get('area_kind', 'county')
    entries = at(boundaries, 'counties' if kind == 'county' else 'municipalities')
    if not entries:
        fail('unsupported', 'Boundary catalog unavailable')
    found = resolve(a['area'], entries, 'id', kind, request)
    return {'kind': kind, 'geoid': found['id'], 'name': found['name']}


def ground(intent, context, catalog, boundaries, layer=None, request=None, runs=None):
    """layer(layer_id) returns a catalog layer with its fields and lineage, or None; needed to prepare, repeat or describe.
    request, the user's text, keeps an interpreter-chosen ID from settling an ambiguous name (see resolve).
    runs are the visible stored runs, which the comparison actions name."""
    w = context['workspace']
    out = []
    # Map changes are made where the map is; from the Compare page they would happen out of sight.
    if context.get('page') == 'compare' and any(a['kind'] in MAP_EDITS for a in intent['actions']):
        fail('needs_clarification', 'Map changes are made on the Map tab', {'reason': 'map_on_compare'})
    chosen = []
    for a in intent['actions']:
        if a['kind'] == 'select_runs':
            chosen = [resolve_run(q, runs or [], request) for q in a['runs']]
            if chosen[0]['run_id'] == chosen[1]['run_id']:
                fail('needs_clarification', 'Choose two different runs to compare', {'reason': 'same_run'})
            out.append({**a, 'run_ids': [r['run_id'] for r in chosen], 'labels': [run_label(r) for r in chosen]})
            continue
        if a['kind'] in COMPARE:
            pair = pair_of(context, runs or [], chosen)
            out.append({**a, 'run_ids': [r['run_id'] for r in pair], 'labels': [run_label(r) for r in pair], 'area_found': _area_of(a, boundaries, request)})
            continue
        if a['kind'] in ('prepare_layer', 'redo_step', 'describe_layer') and layer is None:
            fail('unsupported', 'Layer details are unavailable')
        if a['kind'] == 'prepare_layer':
            source_id, name = _source(a['source'], w, catalog, request)
            out.append({**a, 'source_layer_id': source_id, 'source_name': name, 'steps_resolved': _chain(a['steps'], _available(source_id, layer), name)})
        elif a['kind'] in ('redo_step', 'describe_layer'):
            instance = resolve(a['instance'], list(w['layers'].values()), 'id', 'layer', request)
            out.append(_redo(a, instance, layer) if a['kind'] == 'redo_step' else {**a, 'instance_id': instance['id'], 'layer_id': instance['layer_id']})
        elif a['kind'] == 'add_layer':
            out.append({**a, 'dataset_id': resolve(a['dataset'], catalog, 'layer_id', 'dataset', request)['layer_id']})
        elif a['kind'] == 'find_layers':
            out.append({**a, 'found': _find(a.get('query'), catalog, w)})
        elif a['kind'] == 'modify_layer':
            out.append({**a, 'instance_id': resolve(a['instance'], list(w['layers'].values()), 'id', 'layer', request)['id']})
        elif a['kind'] == 'set_scope':
            # The current v1 fixture exposes counties/municipalities and Wisconsin's state scope.
            entries = [{'id': '55', 'name': 'Wisconsin'}] if a['scope_kind'] == 'state' else at(
                boundaries, 'counties' if a['scope_kind'] == 'county' else 'municipalities')
            if not entries:
                fail('unsupported', 'Boundary catalog unavailable')
            out.append({**a, 'ids': sorted({resolve(q, entries, 'id', a['scope_kind'], request)['id'] for q in a['areas']})})
        else:
            if not w.get('scenario_id'):
                fail('needs_clarification', 'Save or select a scenario before running', {'reason': 'no_scenario'})
            # Overlays run a saved scenario version; the owner decided to ask for a save, never to save implicitly.
            if w.get('dirty'):
                fail('unsaved_changes', 'Save the scenario before running an overlay', {'reason': 'dirty'})
            if len(intent['actions']) > 1:
                fail('unsaved_changes', 'Changes and an overlay run cannot share one request', {'reason': 'changes_and_run'})
            out.append({**a, 'scenario_id': w['scenario_id'], 'version': w.get('saved_version', UNDEF)})
    return out


_SETTERS = {'visible': 'set_enabled', 'mode': 'set_mode', 'weight': 'set_weight', 'invert': 'set_invert', 'color': 'set_style', 'opacity': 'set_style'}


def plan(actions):
    steps = []
    for a in actions:
        if a['kind'] == 'add_layer':
            steps.append({'name': 'add_layer', 'target': a['dataset_id'], 'args': {'mode': a['mode']}, 'contract': {'dataset_id': a['dataset_id']}})
        if a['kind'] == 'set_scope':
            steps.append({'name': 'set_scope', 'args': {'kind': a['scope_kind'], 'ids': a['ids']}})
        if a['kind'] == 'modify_layer':
            for k, v in a['changes'].items():
                steps.append({'name': _SETTERS[k], 'target': a['instance_id'], 'args': {k: v}})
        if a['kind'] in ('prepare_layer', 'redo_step'):
            # A step's input is the output of the plan step before it, written "@<index>" until it exists.
            first = a['source_layer_id'] if a['kind'] == 'prepare_layer' else a['input_layer_id']
            for i, s in enumerate(a['steps_resolved']):
                steps.append({'name': s['tool'], 'target': first if i == 0 else f'@{len(steps) - 1}', 'args': s['params'],
                              'contract': {'automatic': bool(s.get('automatic')), 'source_name': a.get('source_name', UNDEF)}})
            last = f'@{len(steps) - 1}'
            if a['kind'] == 'prepare_layer':
                steps.append({'name': 'add_layer', 'target': last, 'args': {'mode': a['mode']}, 'contract': {'prepared': True}})
            else:
                steps.append({'name': 'set_source', 'target': a['instance_id'], 'args': {'layer_id': last}, 'contract': {'replaces': a['layer_id']}})
        if a['kind'] == 'select_runs':
            steps.append({'name': 'compare_view', 'args': {'runs': a['run_ids']}, 'contract': {'labels': a['labels'], 'view': 'select'}})
        if a['kind'] == 'set_compare_view':
            area = a['area_found']
            args = {**({'mode': a['mode']} if 'mode' in a else {}), **({'focus': {'kind': area['kind'], 'geoid': area['geoid']}} if area else {})}
            steps.append({'name': 'compare_view', 'args': args, 'contract': {'labels': a['labels'], 'view': 'view', 'area_name': area['name'] if area else None}})
        if a['kind'] == 'open_comparison_report':
            steps.append({'name': 'compare_view', 'args': {'report': True}, 'contract': {'labels': a['labels'], 'view': 'report'}})
        if a['kind'] == 'compare_runs':
            area = a['area_found']
            steps.append({'name': 'compare_runs', 'args': {'a': a['run_ids'][0], 'b': a['run_ids'][1], 'focus': a['focus'],
                                                           'kind': area['kind'] if area else a.get('area_kind', 'county'), **({'geoid': area['geoid']} if area else {})},
                          'contract': {'labels': a['labels'], 'order': a.get('order', 'losses'), 'area_name': area['name'] if area else None}})
        if a['kind'] == 'find_layers':
            steps.append({'name': 'find_layers', 'args': {k: a[k] for k in ('query',) if k in a}, 'contract': a['found']})
        if a['kind'] == 'describe_layer':
            steps.append({'name': 'describe_layer', 'target': a['layer_id'], 'args': {}, 'contract': {'instance_id': a['instance_id']}})
        if a['kind'] == 'run':
            steps.append({'name': 'run_overlay', 'target': a['scenario_id'], 'args': {'version': a['version']}, 'contract': {'show_result': a['show_result']}})
    return steps
