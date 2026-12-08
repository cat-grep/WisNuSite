"""A bounded code-managed workflow. The model interprets intent, never executes tools.

The host supplies four callables: interpret(request, context), execute(operation) for the
tool interface, review_plan(review) for human plan approval (None means no approval is
available yet) and cancelled() for the user's stop request. The result is JSON-ready.
"""
from copy import deepcopy as copy

from .contracts import COMPARE, ContractError, fail, ground, plan, validate_intent
from .explain import explain, workspace_changes
from .review import create_review, valid_decision
from .values import UNDEF, at, equal, plain

WAITING = ('needs_clarification', 'ambiguous', 'unsaved_changes', 'awaiting_confirmation', 'awaiting_plan_confirmation', 'plan_rejected', 'pending', 'cancelled', 'stale_workspace')

STYLE = {'color': '#8299a9', 'opacity': 75, 'point_size': 6, 'line_width': 1}
PREPARE = ('threshold', 'buffer', 'rasterize')
# Reading changes nothing, and the Compare page's selection and view are not data, so none of these needs approval.
READ_ONLY = ('describe_layer', 'find_layers', 'compare_runs', 'compare_view')


def run_staged(request, interpret, execute, review_plan=None, cancelled=lambda: False, max_calls=50, max_polls=8):
    events, receipts = [], []
    s = {'phase': None, 'calls': 0, 'expected': UNDEF}
    intent = steps = review = job_id = run_id = run_summary = first_context = baseline = job_status = description = found = UNDEF
    runs, views, compared = [], [], UNDEF
    catalog, boundaries, status = [], {}, 'failed'
    # Prepared layers made in this turn, in order, and the plan with "@<index>" inputs replaced as they exist.
    prepared, executed = [], UNDEF

    def stage(name, detail=None):
        s['phase'] = name
        events.append({'stage': name, **copy(detail or {})})

    def check():
        if cancelled():
            fail('cancelled', 'User cancelled this turn')

    def invoke(name, target=UNDEF, args=None, cleanup=False):
        if not cleanup:
            check()
        s['calls'] += 1
        if s['calls'] > max_calls:
            fail('limit', 'Tool-call limit reached')
        op = {'name': name, **({'target': target} if target is not UNDEF else {}), 'args': {} if args is None else args, 'id': f"stage-{s['calls']}"}
        result = execute(copy(op))
        if not isinstance(result, dict):
            raise TypeError('Tool returned no result object')
        receipts.append({'operation': copy(op), 'result': copy(result)})
        if not result.get('ok'):
            fail(at(result, 'error', 'code') or 'tool_error', at(result, 'error', 'message') or 'Tool failed',
                 {'operation': name, **({'target': target, 'target_name': at(s['expected'], 'layers', target, 'name')} if target is not UNDEF else {})})
        return result

    def read():
        return invoke('get_workspace')['context']

    def guard():
        current = read()
        if not equal(current['workspace'], s['expected']):
            fail('stale_workspace', 'Workspace changed; re-ground and re-plan before further edits', {'changes': workspace_changes(s['expected'], current['workspace'])})
        return current

    def validate_workspace(wanted):
        current = read()
        if not equal(current['workspace'], wanted):
            fail('validation_failed', 'Observed workspace does not match the approved operation effects', {'mismatches': [
                {'target': c.get('target', UNDEF), 'name': c.get('name', UNDEF), 'field': c.get('field', UNDEF), 'expected': c.get('before', UNDEF), 'observed': c.get('after', UNDEF)}
                for c in workspace_changes(wanted, current['workspace'])]})
        s['expected'] = copy(current['workspace'])
        return current

    def lookup(layer_id):
        """A catalog layer with fields and lineage; None when it no longer exists."""
        try:
            return invoke('get_layer', layer_id)['layer']
        except ContractError as e:
            if e.code == 'not_found':
                return None
            raise

    def follow(job, what):
        """Poll one job of this turn to a final state; never claim completion early."""
        nonlocal job_status
        terminal = None
        for _ in range(max_polls):
            check()
            try:
                r = invoke('get_job', job)
            except ContractError as e:
                if e.code == 'transport_error':
                    continue
                raise
            job_status = at(r, 'job', 'status')
            if job_status in ('completed', 'failed', 'cancelled'):
                terminal = r['job']
                break
        if terminal is None:
            fail('pending', 'Job is still pending; do not claim completion', {'last_status': job_status or 'unknown', 'operation': what})
        if terminal['status'] != 'completed':
            fail(terminal['status'], 'Run did not complete successfully' if what == 'run_overlay' else 'Preparation did not complete',
                 {'job_status': terminal['status'], 'job_message': at(terminal, 'error', 'message') or terminal.get('message') or None, 'operation': what})
        return terminal

    def prepare(index, step):
        """One preparation job; its output must record exactly the approved step on the approved input."""
        nonlocal job_id
        nonlocal job_status
        target = executed[index]['target']
        started = invoke(step['name'], target, step['args'])
        job_id, job_status = at(started, 'job', 'job_id'), UNDEF
        if not job_id:
            fail('validation_failed', 'Preparation did not return a job ID')
        made = at(follow(job_id, step['name']), 'output', 'layer', 'layer_id')
        layer = made and lookup(made)
        last = (layer.get('lineage') or [UNDEF])[-1] if layer else UNDEF
        recorded = (last or {}).get('params') or {}
        if (not layer or at(last, 'tool') != step['name'] or at(last, 'source_layer_id') != target
                or any(not equal(recorded.get(k, UNDEF), v) for k, v in step['args'].items())
                or step['name'] == 'rasterize' and layer.get('overlay_ready') is not True):
            fail('validation_failed', 'The prepared layer does not record the approved step', {'prepared_mismatch': {
                'operation': step['name'], 'layer_id': made or None, 'expected_input': target, 'recorded_input': at(last, 'source_layer_id') or None}})
        prepared.append({'layer_id': made, 'name': layer.get('name', UNDEF), 'operation': step['name'], 'params': copy(step['args']),
                         'input': target, 'overlay_ready': bool(layer.get('overlay_ready'))})
        # Later steps read this output.
        for later in executed[index + 1:]:
            if later.get('target') == f'@{index}':
                later['target'] = made
            if at(later, 'args', 'layer_id') == f'@{index}':
                later['args']['layer_id'] = made

    try:
        stage('Understand')
        check()
        context = read()
        first_context = copy(context)
        parsed = interpret(request, copy(context))
        check()
        if isinstance(parsed, dict) and isinstance(parsed.get('clarification'), str) and parsed['clarification'].strip():
            fail('needs_clarification', parsed['clarification'], {'source': 'interpreter'})
        intent = validate_intent(parsed)
        stage('Ground')
        context = read()
        s['expected'], baseline = copy(context['workspace']), copy(context['workspace'])
        if any(a['kind'] in ('add_layer', 'prepare_layer', 'find_layers') for a in intent['actions']):
            catalog = invoke('get_catalog')['items']
        if any(a['kind'] == 'set_scope' or a['kind'] in COMPARE and 'area' in a for a in intent['actions']):
            boundaries = invoke('get_boundaries')
        if any(a['kind'] in COMPARE for a in intent['actions']):
            listed = invoke('list_runs')
            runs, context = listed['items'], {**context, 'selected_ids': listed['selected']}
        try:
            resolved = ground(intent, context, catalog, boundaries, lookup, request, runs)
        except ContractError as e:
            # A target seen at Understand but gone at Ground was removed concurrently, not misnamed.
            d = e.details
            if d and d.get('target_kind') == 'layer' and not d['matches']:
                q = d['requested'].strip().lower()
                if any(l.get('id') == d['requested'] or l['name'].lower() == q for l in first_context['workspace']['layers'].values()):
                    d['removed_since_request'] = True
            raise
        stage('Plan')
        steps = plan(resolved)
        executed = copy(steps)
        events.append({'stage': 'Plan', 'operations': copy(steps), 'intent': copy(intent)})
        # Reading a layer's record changes nothing, so it needs no approval.
        if not all(st['name'] in READ_ONLY for st in steps):
            review = create_review(request, intent, steps, s['expected'], catalog)
            events.append({'stage': 'Plan', 'review': copy(review)})
            if review_plan is None:
                fail('awaiting_plan_confirmation', 'Review the proposed changes before any writes', {'reason': 'no_approval'})
            # This callback belongs to the host/user interface, never to the model adapter.
            decision = review_plan(copy(review))
            check()
            if not valid_decision(decision, review):
                fail('awaiting_plan_confirmation', 'Approval must match this exact plan review', {'reason': 'approval_mismatch'})
            if decision['decision'] == 'reject':
                fail('plan_rejected', 'The proposed plan was rejected; no writes performed')
            events.append({'stage': 'Plan', 'decision': copy(decision)})
        guard()
        stage('Execute')
        for index, step in enumerate(steps):
            check()
            guard()
            expected = s['expected']
            if step['name'] in PREPARE:
                prepare(index, step)
                continue
            if step['name'] == 'compare_view':
                # Selecting runs, switching the view, zooming or opening the report counts only when the page confirms it.
                shown = invoke('compare_view', UNDEF, step['args'])
                if not shown.get('applied'):
                    fail('validation_failed', 'The Compare page did not confirm the change', {'operation': 'compare_view', 'view': step['contract']['view']})
                views.append({**copy(step['contract']), 'args': copy(step['args'])})
                continue
            if step['name'] == 'compare_runs':
                compared = {**copy(step['contract']), 'focus': step['args']['focus'], 'kind': step['args']['kind'],
                            **{k: v for k, v in invoke('compare_runs', UNDEF, step['args']).items() if k != 'ok'}}
                continue
            if step['name'] == 'find_layers':
                # Found at Ground from the catalog read there; nothing to execute.
                found = copy(step['contract'])
                continue
            if step['name'] == 'describe_layer':
                info = invoke('describe_layer', step['target'])['info']
                if at(info, 'layer', 'layer_id') != step['target']:
                    fail('validation_failed', 'The layer record returned is not the requested layer', {'expected_layer': step['target'], 'returned_layer': at(info, 'layer', 'layer_id') or None})
                description = {'instance_id': step['contract']['instance_id'], 'name': at(expected, 'layers', step['contract']['instance_id'], 'name'), 'info': copy(info)}
                continue
            if step['name'] == 'run_overlay':
                if expected.get('dirty'):
                    fail('unsaved_changes', 'Save the scenario before running an overlay', {'reason': 'dirty'})
                preflight = invoke('run_preflight')
                blocked, assumptions = preflight.get('blocked') or [], preflight.get('assumptions') or []
                if blocked or assumptions:
                    fail('preparation_required', 'Inputs need preparation or assumption handling; this controller only runs prepared overlays', {
                        'blocked': [{'id': i, **({'name': expected['layers'][i].get('name', UNDEF)} if expected['layers'].get(i) else {})} for i in blocked],
                        'assumptions': assumptions})
                approved = invoke('confirm', UNDEF, {'action': 'run_current_snapshot', 'question': 'Run this prepared overlay?', 'scope': copy(expected.get('scope', UNDEF)),
                                                    'inputs': [copy(l) for l in expected['layers'].values() if l.get('visible') and l.get('mode') != 'reference']})
                if approved.get('approved') is not True:
                    fail('awaiting_confirmation', 'Waiting for explicit approval; no run submitted')
                guard()
                started = invoke(step['name'], step['target'], step['args'])
                job_id = at(started, 'job', 'job_id')
                if not job_id:
                    fail('validation_failed', 'Run did not return a job ID')
                terminal = None
                for _ in range(max_polls):
                    check()
                    try:
                        r = invoke('get_job', job_id)
                    except ContractError as e:
                        if e.code == 'transport_error':
                            continue
                        raise
                    job_status = at(r, 'job', 'status')
                    if job_status in ('completed', 'failed', 'cancelled'):
                        terminal = r['job']
                        break
                if terminal is None:
                    fail('pending', 'Job is still pending; do not claim completion', {'last_status': job_status or 'unknown'})
                if terminal['status'] != 'completed':
                    fail(terminal['status'], 'Run did not complete successfully',
                         {'job_status': terminal['status'], 'job_message': at(terminal, 'error', 'message') or terminal.get('message') or None})
                run_id = at(terminal, 'output', 'run_id')
                if not run_id:
                    fail('validation_failed', 'Completed job lacks a run ID')
                guard()
                result = invoke('get_run', run_id)
                if at(result, 'run', 'run_id') != run_id:
                    fail('validation_failed', 'Result does not match completed job', {'expected_run': run_id, 'returned_run': at(result, 'run', 'run_id') or None})
                run_summary = copy(result['run'])
                if step['contract']['show_result']:
                    invoke('show_run', run_id)
                current = guard()
                if step['contract']['show_result'] and at(current, 'ui', 'shown_run') != run_id:
                    fail('validation_failed', 'Run completed but was not shown on the map', {'run_id': run_id, 'shown_run': at(current, 'ui', 'shown_run')})
            else:
                done = executed[index]
                result = invoke(done['name'], done.get('target', UNDEF), done['args'])
                wanted = copy(expected)
                if step['name'] == 'set_source':
                    wanted['layers'][done['target']]['layer_id'] = done['args']['layer_id']
                elif step['name'] == 'add_layer':
                    new = result.get('instance_id')
                    source = next((d for d in [*catalog, *prepared] if d.get('layer_id') == done['target']), None)
                    if not new or new in wanted['layers']:
                        fail('validation_failed', 'Add must create a new instance, not modify an existing one',
                             {'returned_instance': new or None, **({'existing_name': wanted['layers'][new].get('name', UNDEF)} if new and wanted['layers'].get(new) else {})})
                    # Presentation defaults are the tool's (the map palette); the requested semantics are fixed here.
                    style = {**STYLE, **{k: v for k, v in (result.get('style') or {}).items() if k in STYLE}}
                    wanted['layers'][new] = {'id': new, 'layer_id': source['layer_id'], 'name': source.get('name', UNDEF), 'visible': True, 'mode': step['args']['mode'], 'weight': 1,
                                             'invert': False, **style}
                    wanted['order'].insert(0, new)
                elif step['name'] == 'set_scope':
                    wanted['scope'] = copy(step['args'])
                else:
                    wanted['layers'][step['target']].update(step['args'], **({'color': step['args']['color'].lower()} if step['args'].get('color') else {}))
                wanted['dirty'] = True
                validate_workspace(wanted)
        stage('Validate')
        current = guard()
        if job_id and at(current, 'ui', 'active_job', 'status') != 'completed':
            fail('validation_failed', 'Job is not completed')
        stage('Explain')
        status = 'completed'
        shown = at(current, 'ui', 'shown_run') == run_id
        visibility_note = ('Hidden layers also do not participate in the next overlay. Their mode and weight remain unchanged.'
                           if any(st['name'] == 'set_enabled' and st['args'].get('visible') is False for st in steps) else UNDEF)
        told = explain(status, steps=executed, catalog=catalog, boundaries=boundaries, first_context=first_context, baseline=baseline, final=current['workspace'],
                       run_id=run_id, run_summary=run_summary, shown=shown, job_id=job_id, visibility_note=visibility_note, prepared=prepared, description=description,
                       found=found, views=views, compared=compared)
        return plain({'status': status, 'intent': intent, 'plan': steps, 'review': review, 'events': events, 'receipts': receipts, 'explanation': {
            **told, 'completed_operations': [{'name': st['name'], 'target': st.get('target', UNDEF), 'args': st['args']} for st in executed],
            **({'run_id': run_id, 'shown_on_map': shown, 'run_summary': run_summary} if run_id else {}),
            'note': 'Verified against tool receipts and workspace state.', 'visibility_note': visibility_note}})
    except Exception as error:  # noqa: BLE001 - every failure becomes an explained, evidence-based outcome
        contract = isinstance(error, ContractError)
        code = error.code if contract else 'internal_error'
        status = code if code in WAITING else 'failed'
        # A cancellation request is not a terminal cancellation receipt.
        cancellation = UNDEF
        # Only a job that has not finished can still be stopped.
        if code == 'cancelled' and job_id and job_status not in ('completed', 'failed', 'cancelled'):
            try:
                cancellation = invoke('cancel_task', job_id, {}, True)
                status = 'cancellation_requested'
                if error.details is None:
                    error.details = {}
                error.details['job_status'] = at(cancellation, 'job', 'status')
            except Exception:  # noqa: BLE001
                status = 'cancellation_unconfirmed'
        # Retained changes come from a fresh observation, never from which write receipts said ok.
        final, shown = UNDEF, False
        if baseline:
            try:
                seen = invoke('get_workspace', UNDEF, {}, True)['context']
                final = seen['workspace']
                shown = bool(run_id) and at(seen, 'ui', 'shown_run') == run_id
            except Exception:  # noqa: BLE001
                pass
        events.append({'stage': s['phase'], 'error': code})
        stage('Explain', {'outcome': status})
        message, details = (error.message, error.details) if contract else ('Controller failed', None)
        return plain({'status': status, 'intent': intent, 'plan': steps, 'review': review, 'events': events, 'receipts': receipts, 'error': {'code': code, 'message': message},
                      'explanation': explain(status, error={'code': code, 'message': message, 'details': details}, steps=executed or steps, catalog=catalog,
                                             boundaries=boundaries, first_context=first_context, baseline=baseline, final=final, run_id=run_id, run_summary=run_summary,
                                             shown=shown, job_id=job_id, cancellation=cancellation, prepared=prepared)})
