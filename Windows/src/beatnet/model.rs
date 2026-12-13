//! CPU implementation of MeloX's BeatNetBDA ML Program (Mojtaba Heydari,
//! CC BY 4.0). Keep the original FP16 parameters, accumulate in f32.
//! Offsets below are the MIL blob descriptors in the checked-in mlpackage.
use half::f16;
use std::sync::LazyLock;

const WEIGHTS: &[u8;803588] = include_bytes!("../../../MeloXDesktop/Resources/Models/BeatNet/BeatNetBDA.mlpackage/Data/com.apple.CoreML/weights/weight.bin");
const GRAPH: &[u8;10890] = include_bytes!("../../../MeloXDesktop/Resources/Models/BeatNet/BeatNetBDA.mlpackage/Data/com.apple.CoreML/model.mlmodel");
const H: usize = 150;
const G: usize = H * 4;

fn floats(bytes: &[u8]) -> Vec<f32> {
    bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| f16::from_le_bytes(*b).to_f32())
        .collect()
}
fn blob(offset: usize, n: usize) -> Vec<f32> {
    let header = &WEIGHTS[offset..offset + 64];
    assert_eq!(&header[..4], &0xdeadbeefu32.to_le_bytes());
    assert_eq!(&header[8..16], &((n * 2) as u64).to_le_bytes());
    let start = u64::from_le_bytes(header[16..24].try_into().unwrap()) as usize;
    floats(&WEIGHTS[start..start + n * 2])
}

// Store each input column contiguously so the inner loop can use SIMD
// without depending on AVX or a separate BLAS DLL.
struct Matrix<const N: usize>(Vec<[f32; N]>);
impl<const N: usize> Matrix<N> {
    fn new(offset: usize, width: usize) -> Self {
        let values = blob(offset, N * width);
        Self(
            (0..width)
                .map(|col| std::array::from_fn(|row| values[row * width + col]))
                .collect(),
        )
    }
    fn add(&self, input: &[f32], out: &mut [f32; N]) {
        debug_assert_eq!(self.0.len(), input.len());
        for (col, &x) in self.0.iter().zip(input) {
            for (y, w) in out.iter_mut().zip(col) {
                *y += x * w;
            }
        }
    }
}
struct Lstm {
    input: Matrix<G>,
    hidden: Matrix<G>,
    bias: [f32; G],
}
struct Network {
    kernel: Vec<f32>,
    bias: Vec<f32>,
    projection: Matrix<H>,
    projection_bias: [f32; H],
    initial: [f32; H],
    layers: [Lstm; 2],
    output: Matrix<3>,
    output_bias: [f32; 3],
}
static NETWORK: LazyLock<Network> = LazyLock::new(|| Network {
    kernel: blob(64, 20),
    bias: floats(&GRAPH[2278..2282]),
    projection: Matrix::new(192, 262),
    projection_bias: blob(78912, H).try_into().unwrap(),
    initial: blob(79296, H).try_into().unwrap(),
    layers: [(79680, 259776, 439872), (441152, 621248, 801344)].map(|(i, h, b)| Lstm {
        input: Matrix::new(i, H),
        hidden: Matrix::new(h, H),
        bias: blob(b, G).try_into().unwrap(),
    }),
    output: Matrix::new(802624, H),
    output_bias: floats(&GRAPH[9481..9487]).try_into().unwrap(),
});

fn sigmoid(v: f32) -> f32 {
    1.0 / (1.0 + (-v).exp())
}
struct State {
    hidden: [f32; H],
    cell: [f32; H],
}
impl Lstm {
    fn step(&self, x: &[f32; H], state: &mut State) {
        let mut gates = self.bias;
        self.input.add(x, &mut gates);
        self.hidden.add(&state.hidden, &mut gates);
        // Core ML MIL uses I,F,O,C (different from the PyTorch gate layout).
        for j in 0..H {
            state.cell[j] =
                sigmoid(gates[j + H]) * state.cell[j] + sigmoid(gates[j]) * gates[j + 3 * H].tanh();
            state.hidden[j] = sigmoid(gates[j + 2 * H]) * state.cell[j].tanh();
        }
    }
}
pub(super) fn predict(features: &[[f32; 272]]) -> (Vec<f32>, Vec<f32>) {
    let net = &*NETWORK;
    let mut states: [State; 2] = std::array::from_fn(|_| State {
        hidden: net.initial,
        cell: net.initial,
    });
    features
        .iter()
        .map(|frame| {
            let x = frame.map(|v| f16::from_f32(v).to_f32());
            let mut pooled = [0.0f32; 262];
            for c in 0..2 {
                let kernel = &net.kernel[c * 10..c * 10 + 10];
                // Valid convolution then ReLU and stride-2 max pool. Discard the odd final cell.
                for (j, out) in pooled[c * 131..(c + 1) * 131].iter_mut().enumerate() {
                    let mut a = net.bias[c];
                    let mut b = a;
                    for (k, &w) in kernel.iter().enumerate() {
                        a += x[j * 2 + k] * w;
                        b += x[j * 2 + k + 1] * w;
                    }
                    *out = a.max(b).max(0.0);
                }
            }
            let mut hidden = net.projection_bias;
            net.projection.add(&pooled, &mut hidden);
            for (layer, state) in net.layers.iter().zip(&mut states) {
                layer.step(&hidden, state);
                hidden = state.hidden;
            }
            let mut y = net.output_bias;
            net.output.add(&hidden, &mut y);
            let top = y[0].max(y[1]).max(y[2]);
            let p = y.map(|v| (v - top).exp());
            let sum = p.iter().sum::<f32>();
            (p[0] / sum, p[1] / sum)
        })
        .unzip()
}
