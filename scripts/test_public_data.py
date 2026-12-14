"""Offline release safety checks; no live database or provider calls."""
import copy
import gzip
import json
from pathlib import Path

import pytest

import public_data as release


@pytest.fixture
def policy_path(tmp_path):
    source = Path('/policy.json')
    if not source.exists():
        source = Path(__file__).resolve().parents[1] / 'config/public_data_policy.json'
    target = tmp_path / 'policy.json'
    target.write_bytes(source.read_bytes())
    return target


def package_fixture(policy_path, tmp_path):
    policy = release.read_policy(policy_path)
    folder = tmp_path / 'package'
    folder.mkdir()
    approved = [e for e in policy['entries'] if e['status'] == 'approved']
    files = []
    for entry in approved:
        for _, _, _, name in release.descriptors(entry):
            with gzip.open(folder / name, 'wb') as stream:
                stream.write(b'')
            files.append({'name': name, 'rows': 0, 'sha256': release.digest(folder / name)})
    (folder / 'ATTRIBUTION.md').write_text('Test notices', encoding='utf-8')
    files.append({'name': 'ATTRIBUTION.md', 'sha256': release.digest(folder / 'ATTRIBUTION.md')})
    (folder / 'policy.json').write_bytes(policy_path.read_bytes())
    files.append({'name': 'policy.json', 'sha256': release.digest(folder / 'policy.json')})
    release.write_json(folder / 'manifest.json', {
        'format': 'wisnusite-public-copy-v2', 'policy_sha256': release.digest(policy_path),
        'rights_review': release.rights_review(policy), 'owner_review': policy.get('owner_review'),
        'layers': [e['layer_id'] for e in approved], 'files': files})
    checksums(folder, files)
    return folder


def checksums(folder, files):
    names = [r['name'] for r in files] + ['manifest.json']
    (folder / 'SHA256SUMS').write_text(''.join(release.digest(folder / f) + '  ' + f + '\n' for f in names))


def test_policy_accounts_for_all_sources(policy_path):
    policy = release.read_policy(policy_path)
    assert len([e for e in policy['entries'] if not e['layer_id'].startswith('admin_')]) == 55
    approved = [e for e in policy['entries'] if e['status'] == 'approved']
    assert len(approved) == 49
    assert sum(e['role'] == 'source' for e in approved) == 46
    assert all(e['layer_id'] not in {'d_heritage_sites_3cdd66', 'd_other_parks_na_0410b5'} for e in approved)
    assert all(e['layer_id'] != 'd_makeup_cooling_0d583f' for e in approved), 'Owner exclusion overrides old approval'


@pytest.mark.parametrize('mutation', ['status', 'type', 'table', 'version', 'evidence', 'column'])
def test_policy_rejects_unsafe_approval(policy_path, mutation):
    policy = json.loads(policy_path.read_text())
    entry = next(e for e in policy['entries'] if e['status'] == 'approved' and e.get('vector_table'))
    if mutation == 'evidence':
        entry = next(e for e in policy['entries'] if e['status'] == 'approved' and
                     policy['evidence'][e['evidence']].get('basis') != 'owner_review')
    if mutation == 'status':
        entry['status'] = 'probably-open'
    elif mutation == 'type':
        entry['columns'][0]['type'] = 'text); DROP SCHEMA app CASCADE; --'
    elif mutation == 'table':
        entry['vector_table'] = 'app.layer_notes'
    elif mutation == 'version':
        entry['version_id'] = 'latest'
    elif mutation == 'evidence':
        policy['evidence'][entry['evidence']]['url'] = ''
    else:
        entry['columns'].append(copy.deepcopy(entry['columns'][0]))
    release.write_json(policy_path, policy)
    with pytest.raises(ValueError):
        release.read_policy(policy_path)


def test_valid_package(policy_path, tmp_path):
    package = package_fixture(policy_path, tmp_path)
    _, manifest = release.verify_package(policy_path, package)
    assert len(manifest['layers']) == 49


def test_owner_decision_does_not_fabricate_license(policy_path):
    policy = release.read_policy(policy_path)
    owner = [e for e in policy['entries'] if e['status'] == 'approved' and e.get('approval_basis') == 'owner_review']
    assert len(owner) == 42
    assert all(policy['evidence'][e['evidence']]['license'] is None for e in owner)
    policy['owner_review']['decisions'][owner[0]['layer_id']]['decision'] = 'exclude'
    release.write_json(policy_path, policy)
    with pytest.raises(ValueError, match='explicit include'):
        release.read_policy(policy_path)


def test_dates_generic_geometry_and_quoted_field_names_are_safe():
    assert release.TYPE.fullmatch('date')
    assert release.TYPE.fullmatch('timestamp with time zone')
    assert release.TYPE.fullmatch('geometry(Geometry,3071)')
    assert release.valid_column('chemical name')
    assert not release.valid_column('secret\x00field')


@pytest.mark.parametrize('attack', ['extra', 'corrupt', 'traversal', 'missing', 'layer', 'policy', 'rights'])
def test_verify_rejects_tampering_before_database_access(policy_path, tmp_path, attack):
    package = package_fixture(policy_path, tmp_path)
    manifest = json.loads((package / 'manifest.json').read_text())
    first = package / manifest['files'][0]['name']
    if attack == 'extra':
        (package / 'private.dump').write_bytes(b'private')
    elif attack == 'corrupt':
        first.write_bytes(b'corrupt')
    elif attack == 'missing':
        first.unlink()
    elif attack == 'traversal':
        manifest['files'][0]['name'] = '../secret'
        release.write_json(package / 'manifest.json', manifest)
    elif attack == 'layer':
        manifest['layers'].append('d_heritage_sites_3cdd66')
        release.write_json(package / 'manifest.json', manifest)
    elif attack == 'rights':
        manifest['rights_review'] = {}
        release.write_json(package / 'manifest.json', manifest)
    else:
        policy_path.write_text(policy_path.read_text() + '\n')
    with pytest.raises(ValueError):
        release.verify_package(policy_path, package)


def test_occupied_database_refused():
    class Result:
        def fetchone(self):
            return {'nspname': 'app', 'relname': 'layers'}
    class Connection:
        def execute(self, _):
            return Result()
    with pytest.raises(ValueError, match='fresh isolated database'):
        release.assert_empty(Connection())
