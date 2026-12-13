"""Run from Windows/ after a locked build to refresh the bundled notices."""
import json
from pathlib import Path
import subprocess
import zipfile

meta = json.loads(subprocess.check_output([
    'cargo', 'metadata', '--format-version', '1', '--locked',
    '--filter-platform', 'x86_64-pc-windows-gnu'
]))
texts = {}
def add(label, body):
    text = '\n'.join(line.rstrip() for line in body.strip().splitlines())
    texts.setdefault(text, []).append(label)

def file_notice(label, file):
    add(label, Path(file).read_text(encoding='utf-8-sig'))

file_notice('Kotobuki for Windows · based on youshen2/MeloX (GPL-3.0)', '../LICENSE')
file_notice('Source Han Serif CN Heavy · Adobe · SIL Open Font License 1.1',
            '../MeloX/Resources/Fonts/SourceHanSerif-LICENSE.txt')
file_notice('BeatNet · original FP16 weights · Windows CPU implementation by Kotobuki with FP32 accumulation',
            '../MeloXDesktop/Resources/Models/BeatNet/BeatNet-NOTICE.md')
for path in sorted(Path('licenses/WebView2').glob('*.txt')):
    file_notice('Microsoft WebView2 SDK 1.0.3650.58 · ' + path.name, path)
for path in sorted(Path('../MeloXDesktop/Resources/AudioFingerprint').glob('*.txt')):
    file_notice('AudioFingerprint · ' + path.name, path)
with zipfile.ZipFile('../MeloXShared/MusicSources/Packages/qq-music.meisource') as qq:
    for name in ('LICENSE', 'NOTICE'):
        add('QQ Music source plugin · ' + name, qq.read(name).decode())
for p in sorted(meta['packages'], key=lambda t: t['name']):
    name = p['name']
    if name == 'kotobuki':
        continue
    label = f"{name} {p['version']} · {p['license']} · https://crates.io/crates/{name}"
    folder = Path(p['manifest_path']).parent
    files = sorted(f for f in folder.glob('LICENSE*') if f.is_file())
    if name.startswith('webview2-com'):
        files = [Path('licenses/WebView2-Rust.txt')]
    elif name in ('lofty', 'lofty_attr', 'ogg_pager'):
        files = [Path('licenses/Lofty.txt')]
    if not files:
        raise ValueError(label)
    for f in files:
        file_notice(label, f)
body = '\n\n'.join('\n'.join(names) + '\n\n' + text for text, names in texts.items())
Path('licenses/NOTICES.txt').write_text(body + '\n', encoding='utf-8', newline='\n')
