"""Build the optional, standalone, non-commercial TextPV viewer from MeloX.
PV Tool — Copyright (c) 2026 DanteAlighieri13210914. See the bundled license.
No Swift code is evaluated. The grammar accepts just the literal catalog.
"""
from pathlib import Path
import hashlib
import html
import json
import re
import sys

here = Path(__file__).resolve().parent
root = here.parents[1]
catalog = root / 'MeloX/Features/Player/TextPV/Templates'
resources = root / 'MeloX/Resources'
read = lambda path: path.read_text(encoding='utf-8-sig')

strings = dict(re.findall(r'^"([^"]+)" = ("(?:\\.|[^"\\])*");',
                          read(root/'MeloXLocalization/zh-Hans.lproj/Localizable.strings'), re.M))
token = re.compile(r'\s+|//[^\n]*|"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?|\.?\w+(?:\.\w+)?|[][():,]')


class Literal:
    def __init__(self, source):
        self.source = source
        self.index = 0
        self.next()

    def next(self, expected=None):
        old = getattr(self, 'value', None)
        if expected is not None and old != expected:
            raise ValueError(f'Expected {expected}, got {old} at {self.index}')
        while True:
            m = token.match(self.source, self.index)
            if not m:
                self.value = None
                break
            self.index = m.end()
            self.value = m[0]
            if not self.value.isspace() and not self.value.startswith('//'):
                break
        return old

    def parse(self):
        v = self.next()
        if v == '[':
            return self.container(']')
        if v in ('TextPVTemplate', 'TextPVPalette', 'TextPVPostFX', 'TextPVFeatures'):
            self.next('(')
            return self.container(')')
        if v in ('L10n.string', '.string', 'pixelWindow'):
            self.next('(')
            arg = self.parse()
            self.next(')')
            if v == 'pixelWindow':
                return dict(kind=v, layer='decoration', config=arg)
            return json.loads(strings[arg]) if v == 'L10n.string' else arg
        if v == 'TextPVEffect':
            self.next('(')
            kind = self.parse()
            self.next(',')
            self.next('layer')
            self.next(':')
            layer = self.parse()
            config = {}
            if self.value == ',':
                self.next(',')
                config = self.parse()
            self.next(')')
            return dict(kind=kind, layer=layer, config=config)
        if v.startswith('.'):
            return v[1:]
        if self.value == ':' and re.fullmatch(r'\w+', v):
            return v
        return json.loads(v)

    def container(self, end):
        items, fields = [], {}
        while self.value != end:
            key = self.parse()
            if self.value == ':':
                self.next(':')
                fields[key] = self.parse()
            else:
                items.append(key)
            if self.value != end:
                self.next(',')
        self.next(end)
        if fields and items:
            raise ValueError('Unexpected mixed collection')
        return fields or items


def templates():
    settings = read(root/'MeloX/Core/Settings/Lyrics/TextPVPreferences.swift')
    names = dict(re.findall(r'case \.(\w+): L10n.string\("(ui.settings.text_pv.style.\w+)"\)', settings))
    speeds = {}
    for styles, speed in re.findall(r'case ([.\w, ]+): ([\d.]+)', settings.split('var referenceAnimationSpeed')[1].split('var minimumRenderInterval')[0]):
        for style in re.findall(r'\.(\w+)', styles):
            speeds[style] = float(speed)
    results = []
    for family in ('Foundation','Dramatic','Playful'):
        source = read(catalog / f'TextPVTemplateCatalog{family}.swift')
        for start in re.finditer(r'TextPVTemplate\(', source):
            t = Literal(source[start.start():]).parse()
            style = t['style']
            t['speed'] = speeds.get(style, 2)
            t['title'] = json.loads(strings[names[style]])
            t['detail'] = json.loads(strings[names[style]+'.detail'])
            t['fps'] = 30 if style in ('rainCity','hystericNight','calmVillain','crimeScene','haruhikage') else 60
            results.append(t)
    assert [t['style'] for t in results] == list(names) and len(results) == 18
    effects = [effect for t in results for effect in t['effects']]
    kinds = {effect['kind'] for effect in effects}
    branches = re.findall(r"case '(\w+)':", read(here/'painter.js'))
    if len(effects) != 119 or len(kinds) != 59 or set(branches) != kinds:
        raise ValueError(f'Unexpected catalog or missing drawing code: {kinds ^ set(branches)}')
    if any(e['layer'] not in ('background', 'decoration', 'text', 'overlay') for e in effects):
        raise ValueError('Unrecognized drawing layer')
    return results


def build():
    data = json.dumps(templates(), ensure_ascii=False, separators=(',', ':')).replace('</',r'<\/')
    legal = '\n\n'.join(read(resources / f'PVTool-{name}') for name in ['NOTICE.txt','LICENSE.txt','COMMERCIAL.md'])
    viewer = read(here/'viewer.html').replace('<!--LICENSE-->',html.escape(legal))
    viewer = viewer.replace('/*CATALOG*/', data).replace('/*PAINTER*/',read(here/'painter.js'))
    output = here.parent/'target/dist/Kotobuki-TextPV.html'
    output.parent.mkdir(exist_ok=True, parents=True)
    output.write_bytes(viewer.encode('utf-8'))
    checksum = hashlib.sha256(output.read_bytes()).hexdigest()
    stamp = here/'viewer.sha256'
    if '--update' in sys.argv:
        stamp.write_bytes((checksum+'\n').encode())
    elif checksum != read(stamp).strip():
        raise ValueError('Viewer differs from pinned version. Review changes and run build.py --update.')
    print(output.name, checksum)


if __name__ == '__main__':
    build()
