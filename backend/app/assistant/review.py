"""Plan reviews: approval is bound to one exact plan by review_id plus a digest of its full payload."""
import hashlib
import uuid
from copy import deepcopy

from .explain import PREPARE, step_label
from .values import UNDEF, stable


def _change(s, workspace, catalog):
    if s['name'] in PREPARE:
        # The first step reads a named layer; later steps read the output of the step before them.
        first = not s['target'].startswith('@')
        name = next((d.get('name', UNDEF) for d in catalog if d.get('layer_id') == s['target']), UNDEF) if first else UNDEF
        return {'operation': s['name'], 'input': s['target'] if first else 'previous step', 'input_name': name or s['contract'].get('source_name', UNDEF) if first else UNDEF,
                'params': s['args'], 'label': step_label(s['name'], s['args']), 'automatic': s['contract']['automatic'], 'creates_new_layer': True}
    if s['name'] == 'add_layer' and s['target'].startswith('@'):
        return {'operation': s['name'], 'dataset_id': 'prepared', 'name': 'the prepared layer', 'creates_new_instance': True,
                'after': {'mode': s['args']['mode'], 'visible': True}, 'preserves_existing_instances': True}
    if s['name'] == 'set_source':
        layer = workspace['layers'][s['target']]
        return {'operation': s['name'], 'instance_id': s['target'], 'name': layer.get('name', UNDEF), 'before': {'layer_id': layer.get('layer_id', UNDEF)},
                'after': {'layer_id': 'the layer prepared again'}, 'keeps_settings': True, 'creates_new_instance': False}
    if s['name'] == 'add_layer':
        name = next((d.get('name', UNDEF) for d in catalog if d.get('layer_id') == s['target']), UNDEF)
        return {'operation': s['name'], 'dataset_id': s['target'], 'name': name, 'creates_new_instance': True,
                'after': {'mode': s['args']['mode'], 'visible': True}, 'preserves_existing_instances': True}
    if s['name'] == 'set_scope':
        return {'operation': s['name'], 'before': workspace.get('scope', UNDEF), 'after': s['args']}
    if s['name'] == 'run_overlay':
        return {'operation': s['name'], 'scenario_id': s['target'], 'version': s['args']['version'],
                'show_result': s['contract']['show_result'], 'requires_run_confirmation': True}
    layer = workspace['layers'][s['target']]
    return {'operation': s['name'], 'instance_id': s['target'], 'name': layer.get('name', UNDEF),
            'before': {k: layer.get(k, UNDEF) for k in s['args']}, 'after': s['args'], 'creates_new_instance': False}


def create_review(request, intent, steps, workspace, catalog):
    changes = [_change(s, workspace, catalog) for s in steps]
    payload = {'request': request, 'intent': intent, 'operations': steps, 'workspace': workspace, 'changes': changes}
    return {'review_id': str(uuid.uuid4()), 'digest': hashlib.sha256(stable(payload).encode('utf-8')).hexdigest(),
            'request': request, 'changes': deepcopy(changes), 'intent': deepcopy(intent)}


def valid_decision(decision, review):
    return (isinstance(decision, dict) and decision.get('review_id') == review['review_id'] and decision.get('digest') == review['digest']
            and decision.get('decision') in ('approve', 'reject'))
