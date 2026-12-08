"""Deterministic user-facing explanations. Every name, ID and number comes from receipts or observed workspace state."""
import re

from .values import UNDEF, at, dumps, equal, join_list, number, text

FIELDS = ['visible', 'mode', 'weight', 'invert', 'color', 'opacity']
LABELS = {'visible': 'visibility', 'mode': 'mode', 'weight': 'weight', 'invert': 'inversion', 'color': 'color', 'opacity': 'opacity'}
OPS = {'add_layer': 'adding a layer', 'set_scope': 'changing the analysis area', 'set_mode': 'changing the mode', 'set_weight': 'changing the weight',
       'set_enabled': 'changing visibility', 'set_invert': 'changing inversion', 'set_style': 'changing the style',
       'run_preflight': 'checking overlay inputs', 'confirm': 'asking for Run confirmation', 'run_overlay': 'submitting the overlay run',
       'get_job': 'checking the job', 'get_run': 'retrieving the run', 'show_run': 'showing the run', 'get_workspace': 'reading the map',
       'get_catalog': 'reading the catalog', 'get_boundaries': 'reading boundaries', 'get_layer': 'reading layer details',
       'threshold': 'the threshold step', 'buffer': 'the buffer step', 'rasterize': 'converting to the 100 m grid',
       'set_source': 'switching the layer to its new version', 'describe_layer': 'reading the layer record', 'find_layers': 'searching the catalog',
       'list_runs': 'reading the stored runs', 'compare_runs': 'comparing the runs', 'compare_view': 'updating the Compare page'}
KIND = {'layer': 'layer in the current map', 'dataset': 'catalog dataset', 'county': 'county', 'municipality': 'municipality', 'state': 'state',
        'field': 'field', 'step': 'preparation step', 'run': 'stored run'}
KINDS = {'layer': 'layers in the current map', 'dataset': 'catalog datasets', 'county': 'counties', 'municipality': 'municipalities', 'state': 'states',
         'field': 'fields', 'step': 'preparation steps', 'run': 'stored runs'}
PREPARE = ('threshold', 'buffer', 'rasterize')
SYMBOLS = {'>=': '≥', '<=': '≤', '!=': '≠'}
# The model gateway failed before the request was read, so rephrasing cannot help.
GATEWAY = {'gateway_unavailable': ['Start the model gateway (docker compose --env-file .env.ai -f compose.ai.yaml -p wisnusite-ai up -d --wait), then send the request again'],
           'gateway_timeout': ['Send the request again; if it keeps timing out, check the gateway log (docker logs wisnusite-ai-litellm-1)'],
           'gateway_error': ['Check the gateway log (docker logs wisnusite-ai-litellm-1); a 401 usually means the gateway key in .env.ai changed']}
# Grounding refusals that are not about a name: what was wrong, and what the user can do.
REASONS = {'distance_limit': ['Ask again with a distance of 100 km (62 mi) or less'],
           'needs_features': ['Use the feature layer it was made from, or prepare that layer instead'],
           'nothing_to_threshold': ['Choose a layer with features or measured values'],
           'value_type': ['Use a number for a number field, or = / ≠ with text for a text field'],
           'not_prepared': ['Prepare the layer first (threshold, buffer or rasterize), or ask what the dataset is'],
           'unchanged': ['Say which setting should change'],
           'input_deleted': ['Prepare the layer again from its dataset'],
           'describe_with_changes': ['Ask about the layer first, then ask for the changes'],
           'map_on_compare': ['Open the Map tab, then ask for the change there'],
           'compare_with_changes': ['Ask about the comparison first, then for the map change on the Map tab'],
           'one_question': ['Ask one comparison question at a time'],
           'same_run': ['Name two different runs, for example "compare runs 113 and 114"'],
           'no_runs': ['Run an overlay on the Map tab first; a comparison needs two stored runs']}


def step_label(tool, params):
    """The label the preparation tools record, from the parameters alone."""
    p = params or {}
    if tool == 'threshold':
        return 'Threshold: ' + f" {p.get('logic', 'AND')} ".join(
            f"{'cell value' if r.get('field') == 'pixel_value' else text(r.get('field'))} {SYMBOLS.get(r.get('op'), r.get('op'))} {text(r.get('value'))}"
            for r in p.get('rules') or [])
    if tool == 'buffer':
        return f"Buffer: {text(p.get('distance'))} {text(p.get('unit'))}"
    if tool == 'rasterize':
        return 'Rasterize: EPSG:3071 · 100 m · ' + ('All touched' if p.get('all_touched') else 'Cell center')
    return text(tool)


def layer_story(info, name):
    """What the layer record says, in order: the steps with their settings, then the source dataset. Nothing is inferred."""
    layer, steps, origin = info.get('layer') or {}, info.get('steps') or [], info.get('origin') or {}
    title = text(name) if not layer.get('name') or name == layer['name'] else f"{text(name)} (catalog layer {text(layer['name'])})"
    parts = []
    if steps:
        listed = '; '.join(f"{i}. {text(s.get('label') or step_label(s.get('tool'), s.get('params')))} on {text(s.get('source_name') or s.get('source_layer_id'))}"
                           for i, s in enumerate(steps, 1))
        parts.append(f"{title} was prepared from {text(origin.get('name') or origin.get('layer_id'))} in {len(steps)} step{'s' if len(steps) > 1 else ''}: {listed}.")
    else:
        parts.append(f'{title} is an imported dataset, used as imported.')
    doc = origin.get('documentation') or {}
    source = ', '.join(text(x) for x in (origin.get('publisher'), doc.get('source_product'), at(origin, 'source', 'url') or at(origin, 'source', 'text')) if x)
    if source:
        parts.append(f'Source: {source}.')
    for key, label in (('data_year', 'Data year'), ('description', 'Description'), ('preprocessing', 'Before import'), ('limitations', 'Limitations')):
        if doc.get(key):
            parts.append(f"{label}: {text(doc[key]).rstrip('.')}.")
    for i, s in enumerate(steps, 1):
        if s.get('source_available') is False:
            parts.append(f'The input of step {i} has since been deleted.')
        elif s.get('source_changed'):
            parts.append(f"{text(s.get('source_name'))} was imported again after step {i}; this layer still uses the earlier data.")
    if at(layer, 'note', 'text'):
        parts.append(f"Note: {text(layer['note']['text'])}")
    return ' '.join(parts)


def fmt(field, v):
    if v is UNDEF or v is None:
        return 'unset'
    if field == 'visible':
        return 'shown' if v else 'hidden'
    if field == 'invert':
        return 'inverted' if v else 'not inverted'
    if field == 'opacity':
        return text(v) + '%'
    return text(v)


def _scope_text(s, boundaries):
    if not s:
        return 'unset'
    pool = [{'id': '55', 'name': 'Wisconsin'}, *(at(boundaries, 'counties') or []), *(at(boundaries, 'municipalities') or [])]

    def one(i):
        b = next((x for x in pool if x.get('id') == i), None)
        return f"{b['name']} ({i})" if b else text(i)

    return text(s['kind']) + ' ' + ', '.join(one(i) for i in s['ids'])


def describe(c, boundaries):
    if c['operation'] == 'set_source':
        if not c.get('layer_name'):
            return f"{text(c['name'])} switches to its newly prepared version"
        return f"{text(c['name'])} now uses {text(c['layer_name'])} ({text(c['after'])})"
    if c['operation'] == 'add_layer':
        if not c.get('applied') and c.get('target', UNDEF) == c.get('dataset_id', UNDEF):
            return f"add {text(c['name'])} as a new {text(c['mode'])} layer"
        return f"{text(c['name'])} added as a new {text(c['mode'])} layer ({text(c['target'])})"
    if c['operation'] == 'remove_layer':
        return f"{text(c['name'])} ({text(c['target'])}) removed from the map"
    if c.get('field') == 'scope':
        return f"analysis area: {_scope_text(c.get('before', UNDEF), boundaries)} → {_scope_text(c.get('after', UNDEF), boundaries)}"
    return f"{text(c.get('name', UNDEF))} {text(LABELS.get(c.get('field'), UNDEF))}: {fmt(c['field'], c.get('before', UNDEF))} → {fmt(c['field'], c.get('after', UNDEF))}"


def workspace_changes(a, b):
    """Field-level differences between two observed workspaces; layer order and the dirty flag are presentation details."""
    if not a or not b:
        return []
    out = []
    for i in dict.fromkeys([*a['layers'], *b['layers']]):
        x, y = a['layers'].get(i), b['layers'].get(i)
        if not x:
            out.append({'operation': 'add_layer', 'target': i, 'name': y.get('name', UNDEF), 'dataset_id': y.get('layer_id', UNDEF), 'mode': y.get('mode', UNDEF)})
            continue
        if not y:
            out.append({'operation': 'remove_layer', 'target': i, 'name': x.get('name', UNDEF)})
            continue
        for f in FIELDS:
            if not equal(x.get(f, UNDEF), y.get(f, UNDEF)):
                out.append({'operation': 'modify_layer', 'target': i, 'name': y.get('name', UNDEF), 'field': f, 'before': x.get(f, UNDEF), 'after': y.get(f, UNDEF)})
    if not equal(a.get('scope', UNDEF), b.get('scope', UNDEF)):
        out.append({'operation': 'set_scope', 'field': 'scope', 'before': a.get('scope', UNDEF), 'after': b.get('scope', UNDEF)})
    return out


def _step_effects(steps, baseline, final, catalog):
    """Attribute observed effects to approved steps; a success receipt alone never counts as an applied change."""
    retained, not_applied = [], []
    for s in steps or []:
        if s['name'] in ('run_overlay', 'describe_layer', 'find_layers', 'compare_runs', 'compare_view', *PREPARE):
            continue  # runs and prepared layers are outputs, not map changes
        if text(s.get('target')).startswith('@') or text(at(s, 'args', 'layer_id')).startswith('@'):
            # Its input was never prepared, so the step could not run.
            name = 'the prepared layer' if s['name'] == 'add_layer' else at(baseline, 'layers', s['target'], 'name') or s['target']
            not_applied.append({'operation': s['name'], 'target': s['target'], 'name': name, **(
                {'mode': s['args']['mode'], 'dataset_id': s['target']} if s['name'] == 'add_layer' else {'field': 'layer_id', 'before': at(baseline, 'layers', s['target'], 'layer_id'), 'after': 'a new version'})})
            continue
        if s['name'] == 'set_source':
            want, observed = s['args']['layer_id'], at(final, 'layers', s['target'], 'layer_id')
            c = {'operation': 'set_source', 'target': s['target'], 'name': at(baseline, 'layers', s['target'], 'name') or s['target'], 'field': 'layer_id',
                 'before': at(baseline, 'layers', s['target'], 'layer_id'), 'after': want,
                 'layer_name': next((d.get('name', UNDEF) for d in catalog or [] if d.get('layer_id') == want), UNDEF)}
            (retained if final and observed == want else not_applied).append(c if final and observed == want else {**c, 'observed': observed})
            continue
        if s['name'] == 'add_layer':
            name = next((d.get('name', UNDEF) for d in catalog or [] if d.get('layer_id') == s['target']), UNDEF) or s['target']
            new = final and next((i for i, l in final['layers'].items() if i not in baseline['layers'] and l.get('layer_id') == s['target']), UNDEF)
            (retained if new else not_applied).append({'operation': 'add_layer', 'target': new or s['target'], 'name': name, 'dataset_id': s['target'], 'mode': s['args']['mode'],
                                                       **({'applied': True} if new else {})})
            continue
        if s['name'] == 'set_scope':
            c = {'operation': 'set_scope', 'field': 'scope', 'before': baseline.get('scope', UNDEF), 'after': s['args']}
            if final and equal(final.get('scope', UNDEF), s['args']):
                if not equal(baseline.get('scope', UNDEF), s['args']):
                    retained.append(c)
            else:
                not_applied.append({**c, 'observed': at(final, 'scope')})
            continue
        field = next(iter(s['args']))
        want, before, observed = s['args'][field], at(baseline, 'layers', s['target'], field), at(final, 'layers', s['target'], field)
        c = {'operation': s['name'], 'target': s['target'], 'name': at(baseline, 'layers', s['target'], 'name') or s['target'], 'field': field, 'before': before, 'after': want}
        same = text(observed).lower() == text(want).lower() if field == 'color' else equal(observed, want)
        if final and same:
            if not equal(before, want):
                retained.append(c)
        else:
            not_applied.append({**c, 'observed': observed})
    return retained, not_applied


def interpret_run(run):
    c = at(run, 'summary', 'cells')
    if not c:
        return UNDEF
    if isinstance(run.get('values'), list):
        zero = sum(1 for v in run['values'] if number(v) and v == 0)
    else:
        # Stored runs keep exact score counts when there are few distinct scores, otherwise a histogram.
        exact = [b for b in at(run, 'summary', 'distribution') or [] if 'score' in b]
        zero = sum(b['cells'] for b in exact if b['score'] == 0) if exact or not at(run, 'summary', 'distribution') else UNDEF
    provenance = run.get('provenance') or 'not_labeled'
    source = (' These numbers come from a synthetic test fixture, not real data.' if provenance == 'synthetic_fixture'
              else " They were computed from the project's PostGIS datasets." if provenance == 'project_database'
              else ' The data source of this run is not labeled.' if provenance == 'not_labeled' else f' Data source: {text(provenance)}.')
    t = text
    zero_text = '' if zero is UNDEF else f"{zero} scored cell{' has' if zero == 1 else 's have'} a score of 0. "
    best = at(run, 'summary', 'max_score')
    best_text = ('No cell was scored.' if best is None else
                 f"Highest score: {t(best)} of {t(at(run, 'summary', 'max_possible'))} possible.")
    return {'cells_in_scope': c.get('in_scope', UNDEF), 'scored': c.get('eligible', UNDEF), 'excluded': c.get('excluded', UNDEF), 'no_data': c.get('no_data', UNDEF),
            'scored_zero': zero, 'max_score': at(run, 'summary', 'max_score'), 'max_possible': at(run, 'summary', 'max_possible'), 'provenance': provenance,
            'text': f"Of {t(at(c, 'in_scope'))} cells in the analysis area, {t(at(c, 'eligible'))} were scored, {t(at(c, 'excluded'))} {'was' if at(c, 'excluded') == 1 else 'were'} excluded "
                    f"and {t(at(c, 'no_data'))} had no data. No-data cells lack input data; they are not scores of 0. "
                    f"{zero_text}{best_text}" + source}


def _named(xs):
    return [f"{text(x['name'])} ({text(x.get('id', UNDEF))})" if x.get('name') else text(x.get('id', UNDEF)) for x in xs]


def _failure_text(code, message, d, ctx):
    job = text(ctx['job_id'])
    if code == 'needs_clarification':
        if d.get('source') == 'interpreter':
            return message, ['Answer the question above, or ask which layers are in the catalog']
        if d.get('reason') == 'no_pair':
            latest = join_list(text(x) for x in d.get('latest') or [])
            return ('No two runs are selected for comparison, so nothing was compared.' + (f' The latest runs are {latest}.' if latest else ''),
                    ['Name two runs, for example "compare the latest and the previous run", or select two in Run history'])
        if d.get('reason') in REASONS:
            return re.sub(r'\.?\Z', '.', message, count=1) + ' Nothing was changed.', REASONS[d['reason']]
        if not d.get('requested'):
            return re.sub(r'\.?\Z', '.', message, count=1) + ' Nothing was changed.', ['Select or save a scenario, then ask again']
        kind, requested = KIND.get(d.get('target_kind'), 'undefined'), text(d['requested'])
        if d.get('target_kind') in ('field', 'step'):
            # Fields and steps belong to one layer and their names are their IDs.
            choices = join_list(text(x['name']) for x in d.get('available') or [])
            what = f"{len(d['matches'])} {KINDS[d['target_kind']]} match" if len(d.get('matches') or []) > 1 else f'has no {kind} named "{requested}"'
            return (f"{text(d.get('layer_name') or 'The layer')} {what}, so nothing was changed.",
                    [f'Choose one of: {choices}'] if choices else ['Check the layer and ask again'])
        named = (lambda xs: [text(x['name']) for x in xs]) if d.get('target_kind') == 'run' else _named  # a run's ID means nothing to people
        if len(d.get('matches') or []) > 1:
            shown = named(d['matches'][:8])
            more = len(d['matches']) - len(shown)
            names = join_list([*shown, f'{more} more'] if more else shown)
            return (f'Several {KINDS.get(d.get("target_kind"), "targets")} match "{requested}": {names}. Nothing was changed.',
                    [f'Say which one you mean: {names}'])
        if d.get('related'):
            names = join_list(_named(d['available'][:8]))
            return (f'No {kind} is named "{requested}"; related: {names}. Nothing was changed.', [f'Say which one you mean: {names}'])
        if d.get('removed_since_request'):
            return (f'"{requested}" was in the map when you asked, but it has since been removed, so nothing was changed.',
                    [f"Add the layer back first, or choose another layer: {join_list(named(d['available'][:8]))}"])
        return (f'No {kind} named "{requested}" was found, so nothing was changed.',
                [f"Choose one of: {join_list(named(d['available'][:8]))}"] if d.get('available') else ['Check the name and ask again'])
    if code == 'awaiting_plan_confirmation':
        if d.get('reason') == 'approval_mismatch':
            return 'Nothing was changed. The approval received does not match this plan review; it may belong to an earlier request.', ['Review and approve the current plan to apply it']
        return f"Nothing has been changed yet. The plan is waiting for your review: {ctx['steps_text']}.", ['Approve or reject the proposed changes']
    if code == 'unsaved_changes':
        if d.get('reason') == 'changes_and_run':
            return ('Nothing was changed. An overlay runs the saved scenario, so map changes and a run cannot happen in one request.',
                    ['Ask for the map changes first', 'Save the scenario, then ask to run the overlay'])
        return ('The overlay has not been run because the map has unsaved changes. An overlay runs the saved scenario, so save it first.',
                ['Save the scenario (or Save as a copy), then ask again to run the overlay'])
    if code == 'plan_rejected':
        return 'You rejected the plan, so nothing was changed.', ['Ask for a different change if you still want one']
    if code == 'stale_workspace':
        others = f" ({ctx['others_text']})" if ctx['others_text'] else ''
        return f'Nothing was applied because the map changed while the plan was waiting{others}. Those edits were kept.', ['Ask again so the plan is rebuilt from the current map']
    if code == 'awaiting_confirmation':
        return 'The overlay has not been run. It needs your explicit Run confirmation first.', ['Confirm the run to start it']
    if code == 'preparation_required':
        blocked, assumptions = d.get('blocked') or [], d.get('assumptions') or []
        names, steps = join_list(text(x.get('name') or x.get('id', UNDEF)) for x in blocked), []
        if blocked:
            steps += [f'Prepare {names} (for example threshold, buffer or rasterize) and run again', f'Or set {names} to Reference so it is left out of the overlay']
        if assumptions:
            steps.append('Choose how to handle: ' + join_list(a if isinstance(a, str) else text(a.get('message') or a.get('id') or dumps(a)) for a in assumptions))
        reason = (f"{names} {'need' if len(blocked) > 1 else 'needs'} preparation before {'they' if len(blocked) > 1 else 'it'} can be combined"
                  if blocked else 'an input needs an assumption choice')
        return f'The overlay was not run: {reason}.', steps
    if code == 'validation_failed' and 'prepared_mismatch' in d:
        m = d['prepared_mismatch']
        return (f"{text(OPS[m['operation']]).capitalize()} reported success, but the layer it made ({text(m.get('layer_id') or 'none')}) does not record the approved settings, "
                'so it was not used.', ['Check the layer in Prepared layers, delete it if it is wrong, and ask again'])
    if code == 'validation_failed' and 'returned_layer' in d:
        return 'The layer record returned was not the one asked about, so it is not shown.', ['Ask again']
    if code == 'validation_failed':
        if 'returned_instance' in d:
            r = d['returned_instance']
            got = f"the existing layer {text(d.get('existing_name') or '')} ({text(r)})".replace('  ', ' ', 1) if r else 'no layer ID'
            return f"{text(ctx['dataset_name'] or 'The layer')} was not added. The tool reported success but returned {got} instead of a new one.", ['Try adding the layer again', 'If this repeats, report it as a tool error']
        if isinstance(d.get('mismatches'), list):  # an empty list is still a mismatch report
            what = join_list(f"{text(m.get('name', UNDEF))} {text(LABELS.get(m.get('field')) or m.get('field', UNDEF))} is still {fmt(m.get('field', UNDEF), m.get('observed', UNDEF))}" for m in d['mismatches'])
            return f'The change was not confirmed: the tool reported success, but {what}.', ['Try again, or make the change manually in the layer list']
        if 'shown_run' in d:
            run = text(d.get('run_id', UNDEF))
            return f'Overlay run {run} completed and its result is saved, but it could not be shown on the map.', [f'Open {run} from the results list to display it']
        if 'returned_run' in d:
            expected = text(d.get('expected_run', UNDEF))
            return f"The result returned ({text(d['returned_run'] or 'none')}) does not match the completed job's run ({expected}), so it was not shown.", [f'Open {expected} from the results list and check it']
        return f'The result could not be verified: {message}.', ['Check the map and try again']
    if code in ('failed', 'pending') and d.get('operation') in PREPARE:
        what = text(OPS[d['operation']]).capitalize()
        if code == 'pending':
            return f"{what} (job {job}) is still {text(d.get('last_status') or 'in progress')}; its layer does not exist yet.", [f'Check job {job} again later']
        reason = f" Reason reported: {text(d['job_message'])}." if d.get('job_message') else ' The job did not report a reason.'
        return f'{what} (job {job}) failed and produced no layer.{reason}', ['Fix the cause and ask again']
    if code == 'ambiguous' and d.get('reason') in REASONS:
        return re.sub(r'\.?\Z', '.', message, count=1) + ' Nothing was changed.', REASONS[d['reason']]
    if code == 'failed' and ctx['job_id']:
        reason = f" Reason reported: {text(d['job_message'])}." if d.get('job_message') else ' The job did not report a reason.'
        return f'The overlay run (job {job}) failed and produced no result; nothing new is shown on the map.{reason}', [f'Check the details of job {job} for the error', 'Run the overlay again after fixing the cause']
    if code == 'pending':
        return f"The overlay run (job {job}) is still {text(d.get('last_status') or 'in progress')}; no result is shown yet.", [f'Check job {job} again later']
    if code == 'cancelled':
        if ctx['status'] == 'cancellation_requested':
            return (f"Cancellation was requested for job {job}, but the job has not confirmed that it stopped (current status: {text(d.get('job_status') or 'unknown')}). It may still finish.",
                    [f'Check job {job} before starting another run'])
        if ctx['status'] == 'cancellation_unconfirmed':
            return f'The cancellation request for job {job} could not be sent; the job may still be running.', [f'Check job {job} and cancel it again if needed']
        return 'You cancelled the request.', ['Ask again when you are ready']
    if d.get('operation'):
        target = f" for {text(d.get('target_name') or d['target'])}" if d.get('target') else ''
        return f"Stopped because {text(OPS.get(d['operation']) or d['operation'])}{target} failed: {message}.", ['Retry the change that was not applied']
    if code in GATEWAY:
        return f'The request stopped: {message}.', GATEWAY[code]
    return f'The request stopped: {message}.', ['Rephrase the request or try again']


def _key(c):
    return text(c.get('target', UNDEF)) + ':' + text(c.get('field') or '')


def found_text(found):
    """What a catalog search found, each layer marked imported or prepared, and which of them are on the map."""
    layers, query = found['layers'], found.get('query')
    shown = [f"{text(x['name'])} ({'prepared' if x['prepared'] else 'imported'}{', ' + text(x['layer_id']) if x['prepared'] else ''})" for x in layers[:60]]
    listed = join_list([*shown, f'{len(layers) - len(shown)} more'] if len(layers) > len(shown) else shown)
    if not query:
        imported = sum(not x['prepared'] for x in layers)
        return f'The catalog has {len(layers)} layers, {imported} imported and {len(layers) - imported} prepared: {listed}.'
    if not layers:
        return f'No catalog layer matches "{text(query)}".'
    head = (f'No catalog layer is named "{text(query)}"; related: ' if found['related'] else
            f'{len(layers)} catalog layer{"s match" if len(layers) > 1 else " matches"} "{text(query)}": ')
    on_map = found.get('on_map') or []
    return head + listed + '. ' + (f'On the map: {join_list(text(n) for n in on_map)}.' if on_map else 'None of them is on the map.')


CELL_MI2 = 100 * 100 / 2_589_988.110336  # one 100 m cell in square miles, as backend/app/exports.py


def amount(v):
    """The same rounding as backend/app/comparison.py amount: a single cell (0.004 mi²) still shows."""
    a = abs(v)
    return '0' if a == 0 else f'{a:,.3f}' if a < 1 else f'{a:,.2f}' if a < 10 else f'{a:,.0f}'


def mi2(cells):
    return amount(cells * CELL_MI2) + ' mi²'


def signed_mi2(value):
    return ('+' if value > 0 else '−' if value < 0 else '±') + amount(value) + ' mi²'


CHANGE_WORDS = {'added': 'added in B', 'removed': 'not in B', 'unchanged': 'in both runs'}
SETTING_WORDS = {'mode': 'mode changed', 'weight': 'weight changed', 'invert': 'inverted', 'data': 'newer data'}
VIEW_NAMES = {'side': 'Side by side', 'swipe': 'Swipe', 'difference': 'Difference'}


def _why(item):
    return CHANGE_WORDS.get(item['status']) or ', '.join(SETTING_WORDS[c] for c in item['changes'])


def attribution_text(at):
    """The "why" sentences of a comparison, or of one area of it; every number from the comparison engine."""
    parts = []
    if at['newly_excluded']['cells']:
        top = at['newly_excluded']['by_input'][:2]
        parts.append(f"Newly excluded: {mi2(at['newly_excluded']['cells'])}"
                     + (', by ' + join_list(f"{text(x['name'])} ({mi2(x['cells'])}, {_why(x)})" for x in top) if top else '') + '.')
    if at['newly_eligible']['cells']:
        top, gap = at['newly_eligible']['by_input'][:2], at['newly_eligible']['from_no_data']
        parts.append(f"Newly eligible: {mi2(at['newly_eligible']['cells'])}"
                     + (', where A excluded by ' + join_list(f"{text(x['name'])} ({mi2(x['cells'])}, {_why(x)})" for x in top) if top else '')
                     + (f'; {mi2(gap)} lacked data in A' if gap else '') + '.')
    scores = at['score_change']['by_input'][:2]
    if scores:
        basis = '' if at['score_basis'] == 'score' else " (as a share of each run's highest possible score)"
        parts.append(f"Score change where both are eligible ({mi2(at['score_change']['cells'])}), mean per cell{basis}: "
                     + '; '.join(f"{text(x['name'])} {x['mean_per_cell']:+g} ({_why(x)})" for x in scores) + '.')
    return parts or ['No cell changed between eligible, excluded and no data, and no score changed.']


def comparison_text(c):
    """The answer to a comparison question, from the engine's output for the selected pair."""
    data, (a, b) = c['comparison'], c['labels']
    head = f'A is {text(a)} and B is {text(b)}.'
    if c['focus'] == 'overview':
        return ' '.join([head, *data['findings']])
    if c['focus'] == 'settings':
        changed = [x for x in data['settings']['inputs'] if x['status'] != 'unchanged']
        scope = '' if data['settings']['scope']['same'] else ' The analysis areas differ; only cells inside both are compared.'
        listed = '; '.join(f"{text(x['name'])}: {text((x['a'] or {}).get('text', 'not used'))} → {text((x['b'] or {}).get('text', 'not used'))}" for x in changed)
        return f"{head} {len(changed)} input{'s' if len(changed) != 1 else ''} differ{'s' if len(changed) == 1 else ''}" + (f': {listed}.' if changed else '.') + scope
    if c['focus'] == 'areas':
        rows, kinds = [r for r in c['areas']['rows'] if r['geoid']], {'county': 'county', 'municipality': 'municipality'}
        losses = c['order'] == 'losses'
        picked = sorted([r for r in rows if (r['change_mi2'] < 0 if losses else r['change_mi2'] > 0)], key=lambda r: r['change_mi2'] if losses else -r['change_mi2'])[:5]
        what = f"Largest {'losses' if losses else 'gains'} of eligible area by {kinds[c['kind']]}, B compared with A"
        if not picked:
            return f"{head} No {kinds[c['kind']]} {'lost' if losses else 'gained'} eligible area."
        return f"{head} {what}: " + '; '.join(f"{text(r['name'])} {signed_mi2(r['change_mi2'])} ({r['change_points']:+g} percentage points)" for r in picked) + '.'
    if c.get('area'):
        row = c['area']['area']
        change = (f"eligible area {amount(row['eligible_a_mi2'])} mi² in A and {amount(row['eligible_b_mi2'])} mi² in B ({signed_mi2(row['change_mi2'])})"
                  if row.get('cells') else 'no cells inside both analysis areas')
        return ' '.join([head, f"In {text(c['area_name'])}: {change}.", *(attribution_text(c['area']['attribution']) if row.get('cells') else [])])
    return ' '.join([head, *attribution_text(data['attribution'])])


def view_text(v):
    a, b = v['labels']
    if v['view'] == 'select':
        return f'Selected A = {text(a)} and B = {text(b)} on the Compare page.'
    if v['view'] == 'report':
        return f'Opened the comparison report preview of {text(a)} and {text(b)}; print it or save it as a PDF from there.'
    parts = ([f"Switched to the {VIEW_NAMES[v['args']['mode']]} view"] if v['args'].get('mode') else []) + \
        ([f"zoomed both maps to {text(v['area_name'])}"] if v.get('area_name') else [])
    joined = '; '.join(parts)
    return joined[:1].upper() + joined[1:] + '.' if parts else ''


def _prepared_text(prepared):
    return '; '.join(f"{text(p['name'])} ({text(p['layer_id'])}): {step_label(p['operation'], p['params'])}" for p in prepared)


def explain(status, steps=UNDEF, catalog=UNDEF, boundaries=UNDEF, first_context=UNDEF, baseline=UNDEF, final=UNDEF, run_id=UNDEF,
            run_summary=UNDEF, shown=False, job_id=UNDEF, cancellation=UNDEF, visibility_note=UNDEF, error=None, prepared=(), description=UNDEF, found=UNDEF,
            views=(), compared=UNDEF):
    """prepared lists the layers this turn made (they stay in the catalog whatever happens next); description is a read layer record;
    found is a catalog search; views are Compare page changes the browser confirmed; compared is a comparison answer."""
    prepared = list(prepared or [])
    catalog = [*(catalog or []), *prepared]
    known = bool(final) or not baseline
    retained, not_applied = _step_effects(steps, baseline, final, catalog) if baseline else ([], [])
    mine = {_key(c) for c in retained}
    others = [c for c in workspace_changes(at(first_context, 'workspace'), final or baseline)
              if _key(c) not in mine and not (c['operation'] == 'add_layer' and text(c['target']) + ':' in mine)]
    outputs = [*({'layer_id': p['layer_id'], 'name': p['name'], 'operation': p['operation'], 'in_prepared_layers': True} for p in prepared),
               *([{'run_id': run_id, 'shown_on_map': bool(shown)}] if run_id else [])]
    base = {'status': status, 'completed': status == 'completed', 'changes_retained': retained if known else None, 'changes_not_applied': not_applied,
            'other_changes_observed': others, 'outputs_retained': outputs,
            'partial_changes_retained': UNDEF if status == 'completed' else (len(retained) > 0 if known else None),
            'job_id': job_id, 'cancellation_requested': bool(cancellation)}
    if status == 'completed':
        interpretation, parts = interpret_run(run_summary), []
        if description:
            parts.append(layer_story(description['info'], description['name']))
        if found:
            parts.append(found_text(found))
        parts.extend(t for t in (view_text(v) for v in views or ()) if t)
        if compared:
            parts.append(comparison_text(compared))
        if prepared:
            parts.append(f"Prepared from {text(at(steps, 0, 'contract', 'source_name') or prepared[0]['input'])}: {_prepared_text(prepared)}.")
        if retained:
            parts.append('Done: ' + '; '.join(describe(c, boundaries) for c in retained) + '.')
        if run_id:
            parts.append(f"Overlay run {text(run_id)} completed{' and is shown on the map' if shown else ''}.")
        if interpretation:
            parts.append(interpretation['text'])
        if visibility_note:
            parts.append(visibility_note)
        hint = [f'Ask to add one, for example "add {text(found["layers"][0]["name"])}"'] if found and found['layers'] else (
            ['Ask which layers are in the catalog, or use Add to browse it'] if found else [])
        if compared or views:
            hint = ['Ask why an area changed, for example "why did Dane County change?", or "which counties lost the most?"'] if compared and compared['focus'] != 'why' \
                else [] if compared else ['Ask how the two runs differ']
        return {**base, 'summary': ' '.join(parts), 'next_steps': hint, **({'interpretation': interpretation} if interpretation else {})}
    d = error.get('details') or {}
    add_step = next((s for s in steps or [] if s['name'] == 'add_layer'), UNDEF)
    dataset_name = add_step and next((x.get('name', UNDEF) for x in catalog or [] if x.get('layer_id') == add_step['target']), UNDEF)
    planned = join_list([*(describe(c, boundaries) for c in not_applied), *('run the overlay' for s in steps or [] if s['name'] == 'run_overlay')])
    summary, next_steps = _failure_text(error['code'], error['message'], d, {
        'job_id': job_id, 'status': status, 'dataset_name': dataset_name, 'steps_text': planned,
        'others_text': '; '.join(describe(c, boundaries) for c in others)})
    quiet = error['code'] in ('unsaved_changes', 'awaiting_plan_confirmation', 'plan_rejected', 'stale_workspace', 'needs_clarification', 'ambiguous') or status == 'awaiting_plan_confirmation'
    if not known:
        summary += ' The current map state could not be confirmed after the error.'
    elif retained:
        summary += f" Still in effect: {'; '.join(describe(c, boundaries) for c in retained)}. Nothing was rolled back."
        next_steps = [*next_steps, 'Undo the applied change manually if you want the original state']
    if known and not quiet and not_applied and not isinstance(d.get('mismatches'), list) and 'returned_instance' not in d:
        summary += f" Not applied: {'; '.join(describe(c, boundaries) for c in not_applied)}."
    if known and not quiet and not retained and any(s['name'] != 'run_overlay' for s in steps or []):
        summary += ' The map is unchanged.'
    if run_id and not shown and 'shown_run' not in d:
        summary += f' Run {text(run_id)} was stored but is not shown.'
    if prepared:
        summary += f' Already prepared and kept in Prepared layers: {_prepared_text(prepared)}.'
        next_steps = [*next_steps, 'Add a prepared layer from Prepared layers, or delete it there if you do not need it']
    return {**base, 'summary': summary, 'cause': {'code': error['code'], 'message': error['message'], **d}, 'next_steps': next_steps,
            **({'interpretation': interpret_run(run_summary)} if run_summary else {})}
