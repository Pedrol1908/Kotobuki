"""Regenerate Rust test vectors on a development machine with NumPy.

Usage: python tests/beatnet_reference.py /path/to/coremltools-9.0.whl
Only the public protobuf definitions are needed. No native Core ML runtime.
"""
from pathlib import Path
import os
import sys
import tempfile
import zipfile

os.environ['OPENBLAS_NUM_THREADS'] = '1'
import numpy as np

base = Path(__file__).resolve().parents[2] / 'MeloXDesktop/Resources/Models/BeatNet/BeatNetBDA.mlpackage/Data/com.apple.CoreML'
with tempfile.TemporaryDirectory() as directory, zipfile.ZipFile(sys.argv[1]) as package:
    for name in package.namelist():
        if name.startswith('coremltools/proto/') and name.endswith('.py'):
            package.extract(name, directory)
    sys.path.insert(0, directory)
    from coremltools.proto import Model_pb2
    spec = Model_pb2.Model.FromString((base / 'model.mlmodel').read_bytes())

ops = next(iter(spec.mlProgram.functions['main'].block_specializations.values())).operations
weights = (base / 'weights/weight.bin').read_bytes()
tensors = {}
for op in ops:
    if op.type != 'const':
        continue
    value = op.attributes['val']
    output = op.outputs[0]
    shape = [d.constant.size for d in output.type.tensorType.dimensions]
    if value.HasField('blobFileValue'):
        offset = value.blobFileValue.offset
        start = int.from_bytes(weights[offset+16:offset+24], 'little')
        data = weights[start:start+2*np.prod(shape)]
    else:
        data = value.immediateValue.tensor.bytes.values
    if data:
        tensors[output.name] = np.frombuffer(data, '<f2').reshape(shape).astype('f')


def features(samples):
    samples = np.pad(samples, (705, 705600 - len(samples) + 705))
    windows = np.lib.stride_tricks.sliding_window_view(samples, 1411)[::441][:1600]
    mags = abs(np.fft.rfft(windows * np.hanning(1412)[:-1], 2048))
    freq = 440 * 2 ** (np.arange(-100, 140) / 24)
    bins = np.unique(np.clip(np.rint(freq[(freq >= 30) & (freq <= 17000)] * 1410 / 22050), 1, 704))
    triangles = np.rint(bins * 2048 / 1410)
    filters = []
    for a, b, c in zip(triangles, triangles[1:], triangles[2:]):
        f = np.interp(np.arange(1025), [a, b, c], [0., 1., 0.])
        filters.append(f / f.sum())
    y = np.log10(1 + mags @ np.array(filters).T)
    return np.c_[y, np.maximum(0, np.diff(y, axis=0, prepend=0))]


def predict(x):
    x = x.astype('e').astype('f')
    for op in ops:
        def get(k):
            return tensors[op.inputs[k].arguments[0].name]
        if op.type == 'conv':
            w = np.lib.stride_tricks.sliding_window_view(x, 10, axis=-1)
            x = (w @ get('weight')[:, 0].T + get('bias')).transpose(0, 2, 1)
        elif op.type == 'relu':
            x = np.maximum(0, x)
        elif op.type == 'max_pool':
            x = x[:, :, :-1].reshape(1600, 262, 2).max(2)
        elif op.type == 'linear':
            x = x @ get('weight').T + get('bias')
        elif op.type == 'lstm':
            h, c = get('initial_h')[0], get('initial_c')[0]
            recurrent = get('weight_hh')
            result = []
            for z in x @ get('weight_ih').T + get('bias'):
                gates = z + recurrent @ h
                i, f, o = np.split(1 / (1 + np.exp(-gates[:450])), 3)
                c = c * f + i * np.tanh(gates[450:])
                h = np.tanh(c) * o
                result.append(h)
            x = np.array(result)
        elif op.type == 'softmax':
            y = np.exp(x - x.max(1, keepdims=True))
            return (y / y.sum(1, keepdims=True))[:, :2]
    raise AssertionError('missing softmax')


# Integer sample locations and amplitudes also used in Rust. 120 BPM.
def clicks():
    i = np.arange(705600)
    p = i % 11025
    return np.where(p < 1800, np.where((p // 55) % 2, 1., -1.) * (1800-p) / 1800, 0.).astype('f')


if __name__ == '__main__':
    for name, samples in [('silence', np.zeros(705600)), ('clicks', clicks())]:
        x = features(samples)
        y = predict(x)
        print(name, 'mean/max', x.mean(), x.max(), 'beat/downbeat sums', y.sum(0))
        for i in (0, 5, 24, 51, 99, 200, 400, 799, 1000, 1599):
            print(f'({i}, {y[i,0]:.9g}, {y[i,1]:.9g}),')
