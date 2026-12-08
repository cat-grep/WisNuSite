"""Optional, server-side Geoapify search. Credentials never leave the server."""
import json
import os
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from fastapi import HTTPException

_lock = threading.Lock()
_last = 0.0
_cache = {}


def search(query):
    global _last
    query = query.strip()
    if len(query) < 3:
        raise HTTPException(422, 'Enter at least 3 characters.')
    key = os.environ.get('GEOAPIFY_API_KEY', '').strip()
    if not key:
        raise HTTPException(503, 'Address search is not configured. Set GEOAPIFY_API_KEY in .env and recreate the API service.')
    cache_key = query.casefold()
    with _lock:
        now = time.monotonic()
        cached = _cache.get(cache_key)
        if cached and now - cached[0] < 86400:
            return cached[1]
        if now - _last < .3:
            raise HTTPException(429, 'Please wait a moment before searching again.')
        _last = now
    params = urlencode({'text': query, 'format': 'json', 'limit': 8, 'lang': 'en',
                        'filter': 'rect:-92.9,42.4,-86.7,47.2|countrycode:us',
                        'bias': 'proximity:-89.5,44.5', 'apiKey': key})
    try:
        request = Request('https://api.geoapify.com/v1/geocode/search?' + params,
                          headers={'User-Agent': 'WisNuSite/1.0'})
        with urlopen(request, timeout=12) as response:
            payload = json.load(response)
    except HTTPError as error:
        message = 'Search quota reached. Try again later.' if error.code == 429 else 'Search provider rejected the request. Check the service configuration.'
        raise HTTPException(503, message) from None
    except (URLError, TimeoutError, ValueError):
        raise HTTPException(503, 'Search service is unavailable. Please try again.') from None
    items = [{'label': p.get('formatted') or p.get('name', query), 'lon': p['lon'], 'lat': p['lat']}
             for p in payload.get('results', []) if p.get('state_code') == 'WI'
             and isinstance(p.get('lat'), (float, int)) and isinstance(p.get('lon'), (float, int))]
    result = {'items': items}
    with _lock:
        if len(_cache) >= 500:
            _cache.pop(next(iter(_cache)))
        _cache[cache_key] = (time.monotonic(), result)
    return result
