"""PNG images of layers and run results for a Web Mercator (EPSG:3857) view box.

The browser's SVG map is Mercator, so an EPSG:3857 image maps onto it linearly.
Masks use max resampling so thin lines and single cells stay visible when zoomed out.
"""
import re

import numpy as np
from fastapi import HTTPException
from osgeo import gdal, gdal_array

from . import grid
from .db import gdal_connection

MAX_SIZE = 2048
# Results: dark grey = excluded; grey hatch = insufficient data; scores follow ColorBrewer
# "Blues" (9-class sequential, colorbrewer2.org), anchored at white for score 0 and ending in
# the darkest class for the maximum score.
RESULT_COLORS = {'excluded': (82, 82, 82, 215), 'no_data_line': (115, 115, 115, 230), 'no_data_fill': (225, 225, 225, 120)}
RAMP = np.array([(255, 255, 255), (222, 235, 247), (198, 219, 239), (158, 202, 225), (107, 174, 214),
                 (66, 146, 198), (33, 113, 181), (8, 81, 156), (8, 48, 107)], np.float32)
ELIGIBLE = (66, 146, 198)  # unscored runs (Exclude only): one mid blue
POINT_OUTLINE = (89, 89, 89)  # thin dark grey ring around point symbols, drawn at the layer's opacity like the fill
HATCH_SPACING, HATCH_WIDTH = 7, 2  # px, diagonal lines on the output image
VALUE_RAMP = np.array([(250, 240, 205), (232, 173, 116), (190, 94, 74), (110, 40, 62)], np.float32)


def parse_view(bbox, width, height):
    try:
        box = [float(v) for v in bbox.split(',')]
    except ValueError:
        raise HTTPException(status_code=422, detail='bbox must be minx,miny,maxx,maxy in EPSG:3857') from None
    if len(box) != 4 or not (box[0] < box[2] and box[1] < box[3]) or any(abs(v) > 2.1e7 for v in box):
        raise HTTPException(status_code=422, detail='Invalid bbox')
    if not (1 <= width <= MAX_SIZE and 1 <= height <= MAX_SIZE):
        raise HTTPException(status_code=422, detail=f'Image size is limited to {MAX_SIZE} px')
    return box, width, height


def parse_color(color):
    if not re.fullmatch(r'#?[0-9a-fA-F]{6}', color or ''):
        raise HTTPException(status_code=422, detail='color must be #rrggbb')
    color = color.lstrip('#')
    return tuple(int(color[i:i + 2], 16) for i in (0, 2, 4))


def _target(box, width, height, band_type, nodata):
    ds = gdal.GetDriverByName('MEM').Create('', width, height, 1, band_type)
    ds.SetGeoTransform((box[0], (box[2] - box[0]) / width, 0, box[3], 0, -(box[3] - box[1]) / height))
    ds.SetProjection(grid.srs(3857).ExportToWkt())
    ds.GetRasterBand(1).SetNoDataValue(nodata)
    ds.GetRasterBand(1).Fill(nodata)
    return ds


def warp(array, nodata, box, width, height, resample):
    source = gdal_array.OpenArray(np.ascontiguousarray(array))
    source.SetGeoTransform(grid.TRANSFORM)
    source.SetProjection(grid.srs().ExportToWkt())
    source.GetRasterBand(1).SetNoDataValue(nodata)
    target = _target(box, width, height, source.GetRasterBand(1).DataType, nodata)
    gdal.Warp(target, source, resampleAlg=resample, srcNodata=nodata, dstNodata=nodata)
    return target.GetRasterBand(1).ReadAsArray()


def rasterize_view(vector_table, box, width, height):
    """Burn vector features intersecting the view straight into screen pixels."""
    target = _target(box, width, height, gdal.GDT_Byte, 0)
    vector = gdal.OpenEx(gdal_connection(), gdal.OF_VECTOR)
    envelope = f'ST_Transform(ST_MakeEnvelope({box[0]}, {box[1]}, {box[2]}, {box[3]}, 3857), 3071)'
    layer = vector.ExecuteSQL(f'SELECT geom FROM {vector_table} WHERE geom && {envelope}')
    try:
        gdal.RasterizeLayer(target, [1], layer, burn_values=[1], options=['ALL_TOUCHED=TRUE'])
    finally:
        vector.ReleaseResultSet(layer)
    return target.GetRasterBand(1).ReadAsArray()


def dilate(mask, radius):
    """Grow set pixels into disks of the given radius (no wrap-around at the image edge)."""
    if radius <= 0:
        return mask
    rows, columns = np.nonzero(mask)
    grown = mask.copy()
    height, width = mask.shape
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if dx * dx + dy * dy <= radius * radius + radius:
                r, c = rows + dy, columns + dx
                keep = (r >= 0) & (r < height) & (c >= 0) & (c < width)
                grown[r[keep], c[keep]] = True
    return grown


def point_symbols(mask, radius):
    """Disks with a 1 px ring around each point: (disk pixels, ring pixels). Where points overlap, the later
    one lies on top, so neighbours stay separate symbols instead of merging into one blob."""
    rows, columns = np.nonzero(mask)
    order = np.arange(rows.size)
    top, ring = np.full(mask.shape, -1), np.zeros(mask.shape, bool)
    height, width = mask.shape
    outer = radius + 1
    for dy in range(-outer, outer + 1):
        for dx in range(-outer, outer + 1):
            distance = dx * dx + dy * dy
            if distance > outer * outer + outer:
                continue
            r, c = rows + dy, columns + dx
            keep = (r >= 0) & (r < height) & (c >= 0) & (c < width)
            r, c, index = r[keep], c[keep], order[keep]
            above = index > top[r, c]
            top[r[above], c[above]] = index[above]
            ring[r[above], c[above]] = distance > radius * radius + radius
    return (top >= 0) & ~ring, ring


def stroke_radius(row, point_size, line_width):
    """Symbol growth in pixels: points become disks, lines get thicker; polygons stay as filled."""
    if row['geometry_type'] == 'point':
        return max(1, round(point_size / 2))
    if row['geometry_type'] == 'line':
        return (line_width - 1) // 2 + (line_width - 1) % 2
    return 0


def png(rgba):
    height, width = rgba.shape[:2]
    ds = gdal.GetDriverByName('MEM').Create('', width, height, 4, gdal.GDT_Byte)
    for index in range(4):
        ds.GetRasterBand(index + 1).WriteArray(rgba[:, :, index])
    path = f'/vsimem/render_{id(ds)}.png'
    gdal.Translate(path, ds, format='PNG')
    data = bytes(gdal.VSIGetMemFileBuffer_unsafe(path))
    gdal.Unlink(path)
    return data


def ramp(fraction, colors):
    """Piecewise-linear color ramp over [0, 1]."""
    position = np.clip(fraction, 0, 1) * (len(colors) - 1)
    lower = np.minimum(position.astype(int), len(colors) - 2)
    t = (position - lower)[..., None]
    return colors[lower] * (1 - t) + colors[lower + 1] * t


def layer_image(row, bbox, width, height, color, opacity, point_size=6, line_width=1):
    box, width, height = parse_view(bbox, width, height)
    rgb, alpha = parse_color(color), int(round(255 * max(0, min(100, opacity)) / 100))
    rgba = np.zeros((height, width, 4), np.uint8)
    pixel_m = (box[2] - box[0]) / width * 0.7  # rough Mercator scale factor at Wisconsin's latitude
    # Points are always drawn from their features, so they stay round disks of the chosen size at every zoom;
    # drawn from the 100 m grid they became squares once a cell covered more than a pixel. The largest point
    # layer has about 12,000 features, cheap to burn into a view.
    use_vector = row['vector_table'] and (not row['raster_table'] or row['geometry_type'] == 'point' or pixel_m < grid.CELL)
    if use_vector:
        shape = rasterize_view(row['vector_table'], box, width, height) == 1
    elif row['raster_semantics'] in ('mask', 'presence'):
        # Opacity follows the share of 1-cells under each pixel, with a floor so thin
        # lines and single cells stay visible instead of being averaged away.
        mask = grid.read_mask(row['raster_table'])
        share = warp(np.where(mask == grid.NODATA_MASK, np.nan, mask).astype(np.float32), float('nan'),
                     box, width, height, 'average')
        present = np.nan_to_num(share) > 0
        grow = stroke_radius(row, point_size, line_width)
        if grow:
            present = dilate(present, grow)
            share = np.where(present, np.maximum(np.nan_to_num(share), 1 if row['geometry_type'] == 'point' else 0.6), share)
        rgba[present, :3] = rgb
        rgba[present, 3] = (alpha * (0.45 + 0.55 * np.clip(np.nan_to_num(share[present]), 0, 1))).astype(np.uint8)
        return png(rgba)
    else:
        values = warp(grid.read_values(row['raster_table']).astype(np.float32), float('nan'), box, width, height, 'average')
        stats = row['stats'] or {}
        low, high = stats.get('p2', 0), stats.get('p98', 1)
        valid = np.isfinite(values)
        rgba[..., :3] = ramp((np.nan_to_num(values) - low) / ((high - low) or 1), VALUE_RAMP).astype(np.uint8)
        rgba[..., 3] = np.where(valid, alpha, 0)
        return png(rgba)
    radius = stroke_radius(row, point_size, line_width)
    if row['geometry_type'] == 'point':
        shape, ring = point_symbols(shape, radius)
        rgba[ring] = (*POINT_OUTLINE, alpha)
    else:
        shape = dilate(shape, radius)
    rgba[shape] = (*rgb, alpha)
    return png(rgba)


def result_image(row, bbox, width, height, outline=False):
    box, width, height = parse_view(bbox, width, height)
    result = warp(grid.read_values(row['result_table']).astype(np.float32), float('nan'), box, width, height, 'near')
    summary = row['summary']
    rgba = np.zeros((height, width, 4), np.uint8)
    eligible = result >= 0
    top = summary['max_possible'] or 1
    colors = ramp(np.nan_to_num(result) / top, RAMP) if summary['scored'] else np.broadcast_to(np.float32(ELIGIBLE), result.shape + (3,))
    rgba[eligible, :3] = colors[eligible].astype(np.uint8)
    rgba[eligible, 3] = 225
    rgba[result == -1] = RESULT_COLORS['excluded']
    no_data = result == -2
    hatch = (np.arange(height)[:, None] + np.arange(width)[None, :]) % HATCH_SPACING < HATCH_WIDTH
    rgba[no_data] = RESULT_COLORS['no_data_fill']
    rgba[no_data & hatch] = RESULT_COLORS['no_data_line']
    if outline:
        edges = rasterize_view('(SELECT ST_Boundary(geom) AS geom FROM admin.counties) AS c', box, width, height) == 1
        rgba[edges] = (83, 79, 117, 200)
    return png(rgba)

def comparison_image(classes, colors, bbox, width, height, outline=False):
    """The difference map: one color per comparison class (0, outside both areas, stays transparent)."""
    box, width, height = parse_view(bbox, width, height)
    view = warp(classes, 0, box, width, height, 'near')
    rgba = np.zeros((height, width, 4), np.uint8)
    for code, rgb in colors.items():
        rgba[view == code] = (*rgb, 225)
    if outline:
        edges = rasterize_view('(SELECT ST_Boundary(geom) AS geom FROM admin.counties) AS c', box, width, height) == 1
        rgba[edges] = (83, 79, 117, 200)
    return png(rgba)
