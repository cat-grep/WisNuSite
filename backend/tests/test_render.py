"""Layer images: which source draws a layer at a given zoom."""
import numpy as np
import pytest

from app import render

ROW = {'vector_table': 'imports.hospitals_vector', 'raster_table': 'imports.hospitals_raster', 'raster_semantics': 'mask',
       'stats': None}
# 256 px across 2.56 km is about 7 m per pixel: a 100 m cell covers some 14 pixels.
ZOOMED_IN, ZOOMED_OUT = '0,0,2560,2560', '0,0,2560000,2560000'


@pytest.fixture
def sources(monkeypatch):
    used = []

    def features(table, box, width, height):
        used.append('vector')
        view = np.zeros((height, width), np.uint8)
        view[height // 2, width // 2] = 1
        return view

    def grid_mask(table):
        used.append('raster')
        raise AssertionError('drawn from the grid')

    monkeypatch.setattr(render, 'rasterize_view', features)
    monkeypatch.setattr(render.grid, 'read_mask', grid_mask)
    monkeypatch.setattr(render, 'png', lambda rgba: rgba)
    return used


@pytest.mark.parametrize('bbox', [ZOOMED_IN, ZOOMED_OUT])
def test_points_are_round_symbols_from_their_features_at_every_zoom(sources, bbox):
    rgba = render.layer_image({**ROW, 'geometry_type': 'point'}, bbox, 256, 256, '#ff0000', 100, point_size=8)
    assert sources == ['vector']
    drawn = rgba[..., 3] > 0
    # A disk of radius 4 around the centre: its corners stay empty, unlike a 100 m square cell.
    assert drawn[128, 124] and drawn[124, 128] and not drawn[124, 124]


def test_polygons_zoomed_out_still_use_the_grid(sources):
    with pytest.raises(AssertionError, match='drawn from the grid'):
        render.layer_image({**ROW, 'geometry_type': 'polygon'}, ZOOMED_OUT, 256, 256, '#ff0000', 100)
