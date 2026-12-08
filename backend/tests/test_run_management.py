"""Visibility tests use a fake connection: never touch deployed datasets."""
from contextlib import contextmanager
from uuid import uuid4
import json

import pytest
from fastapi import HTTPException
from app import overlay, geocoding


@pytest.mark.parametrize('hidden', [True, False])
def test_run_visibility(monkeypatch, hidden):
    run_id = uuid4()
    class Connection:
        def execute(self, statement, params):
            assert statement == 'UPDATE app.runs SET hidden = %s WHERE run_id = %s RETURNING run_id'
            assert params == (hidden, run_id)
            return self
        def fetchone(self):
            return {'run_id': run_id}
    @contextmanager
    def database(**kwargs):
        assert kwargs == {'read_only': False}
        yield Connection()
    monkeypatch.setattr(overlay, 'database', database)
    assert overlay.set_hidden(run_id, hidden) == {'run_id': str(run_id), 'hidden': hidden}


def test_search_missing_key(monkeypatch):
    monkeypatch.delenv('GEOAPIFY_API_KEY', raising=False)
    with pytest.raises(HTTPException) as error:
        geocoding.search('Madison')
    assert error.value.status_code == 503


def test_search_filter_cache_and_key_not_in_response(monkeypatch):
    monkeypatch.setenv('GEOAPIFY_API_KEY', 'test-only-key')
    monkeypatch.setattr(geocoding, '_cache', {})
    monkeypatch.setattr(geocoding, '_last', 0)
    calls = []
    from io import BytesIO
    def provider(request, timeout):
        calls.append(request)
        return BytesIO(json.dumps({'results':[
            {'formatted':'Madison, WI','state_code':'WI','lat':43.07,'lon':-89.4},
            {'formatted':'Chicago','state_code':'IL','lat':41.8,'lon':-87.6}]}).encode())
    monkeypatch.setattr(geocoding, 'urlopen', provider)
    result = geocoding.search('Madison')
    assert len(result['items']) == 1
    assert 'test-only-key' not in json.dumps(result)
    assert geocoding.search('MADISON') == result
    assert len(calls) == 1
