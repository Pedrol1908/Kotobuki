"""Rebuild the redistributable 1 s, 16 kHz mono fixtures (FFmpeg 9.1)."""
import hashlib
from pathlib import Path
import struct
import subprocess
import zlib

root = Path(__file__).parent
for ext, codec in [('aiff', 'pcm_s16be'), ('m4a', 'alac'), ('wv', 'wavpack'), ('flac', 'flac')]:
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                    'sine=frequency=400:sample_rate=16000:duration=1',
                    '-c:a', codec, '-map_metadata', '-1', '-bitexact', '-y',
                    root / ('tone.' + ext)], check=True)

# One Monkey's Audio 3.99 special frame. The first two words carry the
# shifted checksum of the PCM and the mono silence flag respectively.
frame = struct.pack('<II8x', (zlib.crc32(bytes(32000)) >> 1) | 0x80000000, 1)
header = struct.pack('<HHIIIHHI', 2000, 32, 73728, 16000, 1, 16, 1, 16000)
table = struct.pack('<I', 80)
digest = hashlib.md5(frame + header + table).digest()
descriptor = struct.pack('<4sHH7I16s', b'MAC ', 3990, 0, 52, 24, 4, 0, len(frame), 0, 0, digest)
(root / 'silence.ape').write_bytes(descriptor + header + table + frame)
