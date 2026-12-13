//! BeatNetFeatureExtractor.swift, with an unscaled forward FFT. Accelerate's
//! packed real transform uses a factor of two which MeloX cancels afterwards.
use super::FRAMES;
use rustfft::{num_complex::Complex32, FftPlanner};
const FFT: usize = 2048;
const WINDOW: usize = 1411;
const BANDS: usize = 136;

struct Filter {
    bins: Vec<(usize, f32)>,
    group: usize,
}
fn filters() -> Vec<Filter> {
    // Preserve the original 1410-point grid *before* mapping into 2048 bins.
    let spacing = 22050.0 / 1410.0;
    let mut bins: Vec<_> = (-94..127)
        .map(|i| 440.0 * 2.0f64.powf(i as f64 / 24.0))
        .filter(|f| (30.0..=17000.0).contains(f))
        .map(|f| ((f / spacing).round() as usize).clamp(1, 704))
        .collect();
    bins.dedup();
    assert_eq!(bins.len(), BANDS + 2);
    let map = |b: usize| (b as f64 * FFT as f64 / 1410.0).round() as usize;
    bins.windows(3)
        .map(|w| {
            let (l, c, r) = (map(w[0]), map(w[1]), map(w[2]));
            let mut weights: Vec<_> = (l + 1..r.min(FFT / 2))
                .map(|i| {
                    let weight = if i < c {
                        (i - l) as f32 / (c - l) as f32
                    } else {
                        (r - i) as f32 / (r - c) as f32
                    };
                    (i, weight)
                })
                .collect();
            let sum = weights.iter().map(|b| b.1).sum::<f32>();
            for (_, v) in &mut weights {
                *v /= sum;
            }
            let freq = w[1] as f64 * spacing;
            Filter {
                bins: weights,
                group: if freq < 250.0 {
                    0
                } else if freq < 4000.0 {
                    1
                } else {
                    2
                },
            }
        })
        .collect()
}
pub(super) struct Features {
    pub values: Vec<[f32; 272]>,
    pub energy: Vec<f32>,
    pub db: Vec<f32>,
    pub ratios: [Vec<f32>; 3],
    pub novelty: Vec<f32>,
}
fn normalize(x: &mut [f32]) {
    let mut sorted = x.to_vec();
    sorted.sort_unstable_by(f32::total_cmp);
    let peak = sorted[x.len() - 1];
    if peak > 0.0 {
        let reference = sorted[(x.len() - 1) * 9 / 10].max(peak * 0.25);
        for v in x {
            *v = (*v / reference).clamp(0.0, 1.0);
        }
    }
}
fn novelty(mut flux: Vec<f32>, energy: &[f32]) -> Vec<f32> {
    normalize(&mut flux);
    let mut prefix = vec![0.0; FRAMES + 1];
    for (i, v) in energy.iter().enumerate() {
        prefix[i + 1] = prefix[i] + v;
    }
    let smooth = |i: usize| {
        let (a, b) = (i.saturating_sub(10), (i + 11).min(FRAMES));
        (prefix[b] - prefix[a]) / (b - a) as f32
    };
    for (i, v) in flux.iter_mut().enumerate() {
        *v = *v * 0.72 + (smooth(i) - smooth(i.saturating_sub(25))).abs() * 0.28;
    }
    normalize(&mut flux);
    flux
}
pub(super) fn extract(pcm: &[f32]) -> Features {
    let fft = FftPlanner::new().plan_fft_forward(FFT);
    let mut scratch = vec![Complex32::default(); fft.get_inplace_scratch_len()];
    let filters = filters();
    let mut counts = [0.0f32; 3];
    for f in &filters {
        counts[f.group] += 1.0;
    }
    let window: [f32; WINDOW] = std::array::from_fn(|i| {
        (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / WINDOW as f64).cos()) as f32
    });
    let mut previous = [0.0; BANDS];
    let mut frame = vec![Complex32::default(); FFT];
    let mut magnitudes = [0.0; FFT / 2];
    let mut values = vec![[0.0; 272]; FRAMES];
    let mut energy = vec![0.0f32; FRAMES];
    let mut db = energy.clone();
    let mut ratios = std::array::from_fn(|_| energy.clone());
    let mut flux = energy.clone();
    for (i, features) in values.iter_mut().enumerate() {
        let mut sum = 0.0;
        frame.fill(Complex32::default());
        for (j, &w) in window.iter().enumerate() {
            let sample = pcm
                .get((i * 441 + j).wrapping_sub(WINDOW / 2))
                .copied()
                .unwrap_or_default();
            frame[j].re = w * sample;
            sum += sample * sample;
        }
        energy[i] = (sum / WINDOW as f32).sqrt();
        db[i] = (20.0 * energy[i].max(1e-6).log10()).max(-120.0);
        fft.process_with_scratch(&mut frame, &mut scratch);
        for (v, c) in magnitudes.iter_mut().zip(&frame) {
            *v = c.norm_sqr().sqrt();
        }
        let mut group = [0.0; 3];
        for (k, f) in filters.iter().enumerate() {
            let m = f.bins.iter().map(|&(j, w)| magnitudes[j] * w).sum::<f32>();
            let y = (m + 1.0).log10();
            let delta = (y - previous[k]).max(0.0);
            features[k] = y;
            features[k + BANDS] = delta;
            previous[k] = y;
            group[f.group] += y;
            if i > 0 {
                flux[i] += delta;
            }
        }
        for (g, n) in group.iter_mut().zip(counts) {
            *g /= n.max(1.0);
        }
        let total = group.iter().sum::<f32>().max(f32::MIN_POSITIVE);
        for (band, v) in ratios.iter_mut().zip(group) {
            band[i] = v / total;
        }
    }
    normalize(&mut energy);
    Features {
        values,
        novelty: novelty(flux, &energy),
        energy,
        db,
        ratios,
    }
}
