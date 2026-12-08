"""Finding layers the user names loosely: by their words across the catalog, with candidates when several fit."""
import pytest
from fastapi import HTTPException

from app.assistant.contracts import ContractError, resolve
from app.assistant.explain import explain
from test_assistant_tools import Store, approve, turn


def item(layer_id, name, kind='dataset'):
    return {'layer_id': layer_id, 'name': name, 'kind': kind, 'overlay_ready': True}


# Names as in the imported catalog, with prepared versions named "<dataset> · <steps>".
CATALOG = [item('d_slope', 'Slope'), item('d_power', 'Energy Generation (Power Plants)'), item('d_ethanol', 'Ethanol Plants'),
           item('d_brown', 'BrownFeild'), item('d_vacant', 'Vacant brownfields'), item('d_roads', 'Major Roads'),
           item('d_tx', 'Transmission Network Voltage'), item('d_water', 'Open Water'),
           item('x_power', 'Energy Generation (Power Plants) · Buffer 100 m', 'derived'),
           item('x_roads', 'Major Roads · Buffer 100 m', 'derived'),
           item('x_tx1', 'Transmission Network Voltage · Threshold', 'derived'), item('x_tx2', 'Transmission Network Voltage · Threshold', 'derived')]


def find(query):
    return resolve(query, CATALOG, 'layer_id', 'dataset', 'add ' + query)['layer_id']


def candidates(query):
    with pytest.raises(ContractError) as e:
        find(query)
    return e.value.details


@pytest.mark.parametrize('query,layer_id', [('slope', 'd_slope'), ('power plants', 'd_power'), ('the power plant layer', 'd_power'),
                                            ('major roads buffer', 'x_roads'), ('roads', 'd_roads'), ('transmission network voltage', 'd_tx')])
def test_one_layer_named_by_the_words_is_found(query, layer_id):
    assert find(query) == layer_id


def test_a_dataset_is_preferred_to_its_prepared_versions_only_when_no_step_is_named():
    assert find('roads') == 'd_roads' and find('roads buffer') == 'x_roads'
    assert candidates('transmission threshold')['matches'] == [{'id': 'x_tx1', 'name': 'Transmission Network Voltage · Threshold'},
                                                                {'id': 'x_tx2', 'name': 'Transmission Network Voltage · Threshold'}]


def test_several_layers_with_the_words_are_listed_for_the_user():
    # "brownfields" also finds the misspelled BrownFeild, so neither is chosen silently.
    assert [m['id'] for m in candidates('brownfields')['matches']] == ['d_brown', 'd_vacant']
    # Only the datasets are offered: the Power Plants buffer is a prepared version of one of them.
    assert [m['id'] for m in candidates('plants')['matches']] == ['d_power', 'd_ethanol']
    cooling = [item('d_flow', 'Cooling Water (400K - 5% MAF) - Flowlines'), item('d_lakes', 'Cooling Water (400K - 5% MAF) - Hydro Lakes'),
               item('x_flow', 'Cooling Water (400K - 5% MAF) - Flowlines · Buffer', 'derived'),
               item('x_lakes', 'Cooling Water (400K - 5% MAF) - Hydro Lakes · Buffer · 100 m grid', 'derived')]
    with pytest.raises(ContractError) as e:
        resolve('cooling water', cooling, 'layer_id', 'dataset', 'add cooling water')
    assert [m['id'] for m in e.value.details['matches']] == ['d_flow', 'd_lakes']


def test_without_a_full_match_the_layers_sharing_words_are_offered():
    d = candidates('transmission lines')
    assert d['matches'] == [] and d['related'] and [a['id'] for a in d['available']] == ['d_tx', 'x_tx1', 'x_tx2']
    told = explain('needs_clarification', error={'code': 'needs_clarification', 'message': 'x', 'details': d})
    assert told['summary'].startswith('No catalog dataset is named "transmission lines"; related: Transmission Network Voltage (d_tx)')
    assert told['next_steps'][0].startswith('Say which one you mean')


def test_places_still_need_an_exact_name_or_alias():
    counties = [{'id': '55025', 'name': 'Dane County', 'aliases': ['Dane']}, {'id': '55023', 'name': 'Crawford County'}]
    with pytest.raises(ContractError):
        resolve('Dane area', counties, 'id', 'county', 'Dane area')


class Catalog(Store):
    def catalog(self):
        return [*CATALOG, item('d_roads_mask', 'Road proximity mask')]

    def layer(self, layer_id):
        found = next((x for x in self.catalog() if x['layer_id'] == layer_id), None)
        if not found:
            raise HTTPException(status_code=404, detail=f'Unknown layer: {layer_id}')
        return found


def test_add_by_a_loose_name_reviews_the_layer_found_before_adding():
    store, reviewed = Catalog(), []
    result = turn(store, [{'kind': 'add_layer', 'dataset': 'power plants', 'mode': 'reference'}], lambda r: reviewed.append(r) or approve(r))
    assert result['status'] == 'completed' and store.workspace['spec']['layers'][0]['layer_id'] == 'd_power'
    assert reviewed[0]['changes'][0]['name'] == 'Energy Generation (Power Plants)'


def test_the_interpreter_sees_every_catalog_name():
    from app.assistant.controller import run_staged
    from app.assistant.server_tools import ServerTools
    seen = {}
    tools = ServerTools('ws', 'turn-1', store=Catalog(), cancelled=lambda: False, poll_wait_s=0, sleep=lambda s: None)
    run_staged('Test', lambda request, context: seen.update(context) or {'clarification': 'x'}, tools.execute, approve)
    assert 'Slope' in seen['catalog_names']['imported']
    assert seen['catalog_names']['prepared'].count('Transmission Network Voltage · Threshold') == 1, 'repeated names once'


def test_a_question_about_layers_lists_them_without_changing_anything():
    store = Catalog()
    result = turn(store, [{'kind': 'find_layers', 'query': 'slope'}], review_plan=None)
    assert result['status'] == 'completed' and store.workspace['revision'] == 1 and result.get('review') is None
    assert result['explanation']['summary'] == '1 catalog layer matches "slope": Slope (imported). None of them is on the map.'
    assert result['explanation']['next_steps'] == ['Ask to add one, for example "add Slope"']
    on_map = turn(store, [{'kind': 'find_layers', 'query': 'water'}], review_plan=None)['explanation']['summary']
    assert on_map == '1 catalog layer matches "water": Open Water (imported). On the map: Open Water.'
    everything = turn(store, [{'kind': 'find_layers'}], review_plan=None)['explanation']['summary']
    assert everything.startswith('The catalog has 13 layers, 9 imported and 4 prepared: Slope (imported)')


def test_a_question_and_a_change_are_asked_separately():
    result = turn(Catalog(), [{'kind': 'find_layers', 'query': 'slope'}, {'kind': 'add_layer', 'dataset': 'Slope', 'mode': 'reference'}])
    assert result['status'] == 'ambiguous'
