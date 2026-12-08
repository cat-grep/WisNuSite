"""Default names of prepared layers carry their setting, so several thresholds of one layer differ."""
from app import tools


def name(tool, params):
    return tools.default_name(tool, 'Transmission Network Voltage', tools.PARAMS[tool].model_validate(params))


def test_default_names_carry_the_setting():
    assert name('threshold', {'logic': 'AND', 'rules': [{'field': 'voltage', 'op': '>', 'value': 115}]}) == 'Transmission Network Voltage · voltage > 115'
    assert name('threshold', {'logic': 'OR', 'rules': [{'field': 'voltage', 'op': '>=', 'value': 345}, {'field': 'current', 'op': '=', 'value': 'DC'}]}) \
        == 'Transmission Network Voltage · voltage ≥ 345 OR current = DC'
    assert name('threshold', {'input': 'raster', 'rules': [{'field': 'pixel_value', 'op': '<=', 'value': 12.5}]}) == 'Transmission Network Voltage · value ≤ 12.5'
    assert name('buffer', {'distance': 2, 'unit': 'km'}) == 'Transmission Network Voltage · Buffer 2 km'
    assert name('rasterize', {}) == 'Transmission Network Voltage · 100 m grid'
    assert len(tools.default_name('threshold', 'x' * 200, tools.PARAMS['threshold'].model_validate(
        {'rules': [{'field': 'voltage', 'op': '>', 'value': 1}]}))) == 120
