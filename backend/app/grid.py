"""The shared EPSG:3071, 100 m analysis grid and raster I/O against PostGIS.

Every analysis raster must match WI_AP1000_20mi_EPSG3071.tif exactly: same origin,
resolution and size. Masks are normalized in memory to uint8 0/1 with 255 = NoData;
value rasters to float32/float64 with NaN = NoData.
"""
import threading
from collections import OrderedDict

import numpy as np
from osgeo import gdal, gdal_array, ogr, osr

from .db import connect, gdal_connection

gdal.UseExceptions()
ogr.UseExceptions()
# Imported raster tables have no raster_columns constraints; GDAL only warns about speed.
gdal.SetErrorHandler('CPLQuietErrorHandler')
gdal.SetConfigOption('CPL_LOG', '/dev/null')

SRID = 3071
CELL = 100.0
WIDTH, HEIGHT = 6235, 6358
TRANSFORM = (236805.83550683403, CELL, 0.0, 806700.9195982488, 0.0, -CELL)
NODATA_MASK = 255
TILE = 256


def srs(epsg=SRID):
    reference = osr.SpatialReference()
    reference.ImportFromEPSG(epsg)
    reference.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return reference


class GridError(ValueError):
    """A raster is not aligned with the shared grid or has unexpected values."""


def split_table(qualified):
    schema, _, table = qualified.partition('.')
    return schema, table


def open_raster(qualified):
    schema, table = split_table(qualified)
    ds = gdal.Open(gdal_connection(schema, table, raster=True))
    if (ds.RasterXSize, ds.RasterYSize) != (WIDTH, HEIGHT) or any(
            abs(a - b) > 1e-6 for a, b in zip(ds.GetGeoTransform(), TRANSFORM)):
        raise GridError(f'{qualified} is not aligned with the EPSG:3071 100 m reference grid')
    return ds


class ArrayCache:
    """Small LRU of full-grid arrays keyed by immutable table names."""

    def __init__(self, limit_bytes=3 * 1024 ** 3):
        self.items, self.size, self.limit, self.lock = OrderedDict(), 0, limit_bytes, threading.Lock()

    def get(self, key, load):
        with self.lock:
            if key in self.items:
                self.items.move_to_end(key)
                return self.items[key]
        value = load()
        with self.lock:
            if key not in self.items:
                self.items[key] = value
                self.size += value.nbytes
                while self.size > self.limit and len(self.items) > 1:
                    _, old = self.items.popitem(last=False)
                    self.size -= old.nbytes
            return self.items[key]


CACHE = ArrayCache()


def _read_band(qualified, band=1):
    ds = open_raster(qualified)
    source = ds.GetRasterBand(band)
    return source.ReadAsArray(), source.GetNoDataValue()


def invalid_cells(array, nodata):
    invalid = np.zeros(array.shape, bool) if array.dtype.kind != 'f' else ~np.isfinite(array)
    if nodata is not None and not (isinstance(nodata, float) and np.isnan(nodata)):
        invalid |= array == np.array(nodata).astype(array.dtype)
    return invalid


def read_mask(qualified):
    """0/1 mask with 255 NoData; any other valid value is a contract violation."""
    def load():
        array, nodata = _read_band(qualified)
        invalid = invalid_cells(array, nodata)
        valid = array[~invalid]
        if valid.size and not np.isin(np.unique(valid), (0, 1)).all():
            raise GridError(f'{qualified} contains values other than 0/1 and cannot be used as a mask')
        mask = np.where(invalid, NODATA_MASK, array).astype(np.uint8)
        mask.setflags(write=False)
        return mask
    return CACHE.get(('mask', qualified), load)


def read_values(qualified):
    def load():
        array, nodata = _read_band(qualified)
        values = array.astype(np.float64 if array.dtype == np.float64 else np.float32)
        values[invalid_cells(array, nodata)] = np.nan
        values.setflags(write=False)
        return values
    return CACHE.get(('values', qualified), load)


def classify_raster(qualified):
    """'mask' (0/1), 'presence' (only 1, absence as NoData) or 'values'; plus display statistics."""
    array, nodata = _read_band(qualified)
    valid = array[~invalid_cells(array, nodata)]
    if not valid.size or np.isin(np.unique(valid), (0, 1)).all():
        ones = int((valid == 1).sum())
        # Only 1s: absence was stored as NoData, so this is presence, not a 0/1 mask.
        return 'presence' if valid.size and ones == valid.size else 'mask', {'ones': ones, 'valid': int(valid.size)}
    return 'values', value_stats(valid.astype(np.float64))


def value_stats(valid):
    if not valid.size:
        return {'valid': 0}
    low, high = np.percentile(valid, [2, 98])
    return {'valid': int(valid.size), 'min': float(valid.min()), 'max': float(valid.max()),
            'p2': float(low), 'p98': float(high), 'mean': float(valid.mean())}


def mem_dataset(bands, nodata=None):
    """Wrap full-grid numpy arrays as an in-memory GDAL dataset on the reference grid."""
    first = bands[0]
    ds = gdal.GetDriverByName('MEM').Create('', WIDTH, HEIGHT, len(bands),
                                            gdal_array.NumericTypeCodeToGDALTypeCode(first.dtype))
    ds.SetGeoTransform(TRANSFORM)
    ds.SetProjection(srs().ExportToWkt())
    for index, array in enumerate(bands, 1):
        band = ds.GetRasterBand(index)
        if nodata is not None:
            band.SetNoDataValue(nodata[index - 1] if isinstance(nodata, (list, tuple)) else nodata)
        band.WriteArray(array)
    return ds


def write_raster(schema, table, bands, nodata=None, cancelled=lambda: False):
    """Store full-grid bands as 256x256 in-db PostGIS raster tiles in a new table."""
    ds = mem_dataset(bands, nodata)
    qualified = f'{schema}.{table}'
    with connect() as connection:
        connection.execute("SET postgis.gdal_enabled_drivers = 'GTiff'")
        with connection.transaction():
            connection.execute(f'CREATE TABLE {schema}."{table}" (rid bigserial PRIMARY KEY, rast raster NOT NULL)')
            with connection.cursor() as cursor:
                for y in range(0, HEIGHT, TILE):
                    if cancelled():
                        raise InterruptedError
                    rows = []
                    for x in range(0, WIDTH, TILE):
                        path = f'/vsimem/{table}_{x}_{y}.tif'
                        gdal.Translate(path, ds, format='GTiff', srcWin=[x, y, min(TILE, WIDTH - x), min(TILE, HEIGHT - y)],
                                       creationOptions=['COMPRESS=DEFLATE'])
                        rows.append((bytes(gdal.VSIGetMemFileBuffer_unsafe(path)),))
                        gdal.Unlink(path)
                    cursor.executemany(f'INSERT INTO {schema}."{table}" (rast) VALUES (ST_FromGDALRaster(%s, {SRID}))', rows)
            connection.execute(f'CREATE INDEX ON {schema}."{table}" USING gist (ST_ConvexHull(rast))')
    return qualified


def rasterize_sql(sql, all_touched=False):
    """Burn features from a PostGIS query onto the grid: 1 = feature, 0 = background."""
    ds = mem_dataset([np.zeros((HEIGHT, WIDTH), np.uint8)])
    vector = gdal.OpenEx(gdal_connection(), gdal.OF_VECTOR)
    options = ['ALL_TOUCHED=TRUE'] if all_touched else []
    layer = vector.ExecuteSQL(sql)
    try:
        gdal.RasterizeLayer(ds, [1], layer, burn_values=[1], options=options)
    finally:
        vector.ReleaseResultSet(layer)
    return ds.GetRasterBand(1).ReadAsArray()


SCOPE_SQL = {'state': "SELECT geom FROM admin.states WHERE statefp IN ({})",
             'county': 'SELECT geom FROM admin.counties WHERE geoid IN ({})',
             'municipality': 'SELECT geom FROM admin.municipalities WHERE geoid IN ({})'}


def scope_mask(scope):
    """Analysis area: cells whose centers fall inside the chosen state, counties or municipalities."""
    ids = tuple(sorted(scope.ids))
    if not all(i.isdigit() for i in ids):  # validated upstream; keeps the inlined SQL literal-safe
        raise GridError('Invalid analysis area IDs')

    def load():
        sql = SCOPE_SQL[scope.kind].format(', '.join(f"'{i}'" for i in ids))
        mask = rasterize_sql(sql).astype(bool)
        if not mask.any():
            raise GridError('The analysis area contains no 100 m cell centers')
        mask.setflags(write=False)
        return mask
    return CACHE.get(('scope', scope.kind, ids), load)


def mask_bounds_3857(mask):
    """Web Mercator bounds of the cells set in a full-grid mask, for fitting map views."""
    rows, columns = np.flatnonzero(mask.any(axis=1)), np.flatnonzero(mask.any(axis=0))
    if not rows.size:
        return None
    x0, x1 = TRANSFORM[0] + columns[0] * CELL, TRANSFORM[0] + (columns[-1] + 1) * CELL
    y1, y0 = TRANSFORM[3] - rows[0] * CELL, TRANSFORM[3] - (rows[-1] + 1) * CELL
    transform = osr.CoordinateTransformation(srs(), srs(3857))
    corners = [transform.TransformPoint(x, y)[:2] for x in (x0, x1) for y in (y0, y1)]
    return [min(c[0] for c in corners), min(c[1] for c in corners), max(c[0] for c in corners), max(c[1] for c in corners)]


def cell_index(lon, lat):
    """Row/column of the grid cell containing a WGS84 point, or None outside the grid."""
    transform = osr.CoordinateTransformation(srs(4326), srs())
    x, y, _ = transform.TransformPoint(lon, lat)
    column, row = int((x - TRANSFORM[0]) // CELL), int((TRANSFORM[3] - y) // CELL)
    return (row, column) if 0 <= row < HEIGHT and 0 <= column < WIDTH else None
