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


def test_points_have_a_thin_outline_and_stay_separate_where_they_overlap():
    view = np.zeros((40, 40), np.uint8)
    view[20, 14] = view[20, 20] = 1
    disk, ring = render.point_symbols(view, 4)
    assert disk[20, 14] and disk[20, 20] and not (disk & ring).any()
    assert ring[20, 25] and not ring[20, 26] and not disk[20, 26]  # one pixel wide, outside the disk
    assert ring[20, 10:20].sum() == 1 and ring[20, 15]  # only the later outline crosses the earlier disk


def test_point_outlines_share_the_fill_opacity_and_are_cut_at_the_image_edge(sources):
    rgba = render.layer_image({**ROW, 'geometry_type': 'point'}, ZOOMED_IN, 256, 256, '#ff0000', 40, point_size=8)
    assert tuple(rgba[128, 128]) == (255, 0, 0, 102) and tuple(rgba[128, 133]) == (*render.POINT_OUTLINE, 102)
    corner = np.zeros((10, 10), np.uint8)
    corner[0, 0] = 1
    disk, ring = render.point_symbols(corner, 4)
    assert ring[0, 5] and not disk[9].any() and not ring[9].any()


def test_polygons_zoomed_out_still_use_the_grid(sources):
    with pytest.raises(AssertionError, match='drawn from the grid'):
        render.layer_image({**ROW, 'geometry_type': 'polygon'}, ZOOMED_OUT, 256, 256, '#ff0000', 100)
