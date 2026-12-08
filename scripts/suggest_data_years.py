"""Suggest data years for config/catalog/layer_metadata.csv rows that have none.

Evidence, strongest first: a publication or time-period date in the local FGDC metadata sidecar
(<file>.xml), the ArcGIS Online item of the source URL (last update, from the public item API),
and a year in the source file name. Nothing is written to the metadata file: the suggestions go
to a review CSV, because an update date is not always the year the data describe.

    python scripts/suggest_data_years.py [--offline] [--all]
"""
import argparse
import csv
import json
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path, PureWindowsPath

ROOT = Path(__file__).resolve().parent.parent
METADATA = ROOT / 'config/catalog/layer_metadata.csv'
DICTIONARY = ROOT / 'config/DataDictionary_Import.csv'
OUTPUT = ROOT / 'data/processed/data_year_suggestions.csv'
ITEM_API = 'https://www.arcgis.com/sharing/rest/content/items/{}?f=json'
YEAR = r'(19[5-9]\d|20[0-4]\d)'
# FGDC dates that describe the data; ArcGIS's own CreaDate/ModDate record the local copy instead.
FGDC_TAGS = ('enddate', 'caldate', 'begdate', 'pubdate')


def read_csv(path):
    with path.open(encoding='utf-8-sig', newline='') as file:
        return list(csv.DictReader(file))


def from_sidecar(paths):
    for path in paths:
        sidecar = path.with_name(path.name + '.xml')
        if not sidecar.is_file():
            continue
        text = sidecar.read_text(encoding='utf-8', errors='replace')
        for tag in FGDC_TAGS:
            years = re.findall(rf'<{tag}>\s*(?:\d{{1,2}}/\d{{1,2}}/)?{YEAR}', text, re.I)
            if years:
                return max(years), f'{tag} in {sidecar.name}'
    return None


def from_arcgis(url):
    item = re.search(r'(?<![0-9a-f])([0-9a-f]{32})(?![0-9a-f])', url or '')
    if not item:
        return None
    try:
        with urllib.request.urlopen(ITEM_API.format(item[1]), timeout=20) as response:
            data = json.load(response)
    except (OSError, ValueError):
        return None
    if not data.get('modified'):  # an unknown or private item answers with an error object
        return None
    updated = datetime.fromtimestamp(data['modified'] / 1000, timezone.utc).date()
    return str(updated.year), f'ArcGIS item {item[1]} last updated {updated.isoformat()}'


def from_file_name(paths):
    for path in paths:
        years = re.findall(rf'(?<!\d){YEAR}(?!\d)', path.name)
        if years:
            return max(years), f'file name {path.name}'
    return None


def local_files(entry, index):
    paths = []
    for column in ('Vector File Path', 'Raster File Path'):
        name = PureWindowsPath(entry.get(column) or '').name
        paths += index.get(name.casefold(), []) if name else []
    return paths


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--offline', action='store_true', help='Skip the ArcGIS item API')
    parser.add_argument('--all', action='store_true', help='Also check rows that already have a year')
    args = parser.parse_args()
    dictionary = {row['Dataset Name'].strip(): row for row in read_csv(DICTIONARY)}
    index = {}
    for path in (ROOT / 'data').rglob('*'):
        if path.is_file() and 'processed' not in path.relative_to(ROOT / 'data').parts:
            index.setdefault(path.name.casefold(), []).append(path)
    out = []
    for row in read_csv(METADATA):
        if row['data_year'] and not args.all:
            continue
        paths = local_files(dictionary.get(row['dataset_name'].strip(), {}), index)
        found = from_sidecar(paths) or (None if args.offline else from_arcgis(row['source_url'])) or from_file_name(paths)
        out.append({'layer_id': row['layer_id'], 'dataset_name': row['dataset_name'], 'data_year': row['data_year'],
                    'suggested_year': found[0] if found else '', 'evidence': found[1] if found else 'none found'})
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT.open('w', encoding='utf-8-sig', newline='') as file:
        writer = csv.DictWriter(file, fieldnames=list(out[0]) if out else ['layer_id'])
        writer.writeheader()
        writer.writerows(out)
    print(f'{sum(bool(r["suggested_year"]) for r in out)} of {len(out)} rows have a suggestion: {OUTPUT}')


if __name__ == '__main__':
    main()
