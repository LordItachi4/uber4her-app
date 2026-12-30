#!/usr/bin/env python3
"""Cuts the 1.3 MB Material Community Icons font down to the icons the rider booking screen uses.
Run after adding a name to NAMES:  pip install fonttools && python3 scripts/build-rider-icons.py"""
import json
from fontTools import subset
NAMES = ['arrow-left', 'checkbox-blank-outline', 'checkbox-marked', 'chevron-down', 'chevron-right', 'chevron-up', 'close',
         'crosshairs-gps', 'history', 'logout', 'magnify', 'map-marker-outline', 'map-outline', 'minus', 'plus']
SRC = 'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons'
glyphs = json.load(open(f'{SRC}/glyphmaps/MaterialCommunityIcons.json'))
used = {n: glyphs[n] for n in NAMES}
opts = subset.Options(); opts.name_IDs = ['*']; opts.notdef_outline = True
font = subset.load_font(f'{SRC}/Fonts/MaterialCommunityIcons.ttf', opts)
s = subset.Subsetter(opts); s.populate(unicodes=used.values()); s.subset(font)
subset.save_font(font, 'assets/fonts/RiderIcons.ttf', opts)
json.dump(used, open('src/rider/riderIcons.json', 'w'), indent=2)
