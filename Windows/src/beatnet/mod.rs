//! One 32-second segment per request. The player merges segments at 50 Hz,
//! matching AutoMixAudioAnalyzer, without sending audio to a remote service.
mod features;
mod model;
use anyhow::{ensure, Result};
use serde_json::{json, Value};
use std::sync::Mutex;
const FRAMES: usize = 1600;
pub const MAX_BYTES: usize = 22050 * 32 * 4;
static ANALYSIS: Mutex<()> = Mutex::new(());

fn correlation(x: &[f32], lag: usize) -> f32 {
    let (mut dot, mut a, mut b) = (0.0, 0.0, 0.0);
    for (&u, &v) in x[lag..].iter().zip(x) {
        dot += u * v;
        a += u * u;
        b += v * v;
    }
    dot / (a * b).sqrt().max(f32::MIN_POSITIVE)
}
fn strongest(indices: impl Iterator<Item = usize>, score: impl Fn(usize) -> f32) -> (usize, f32) {
    indices.fold((0, f32::NEG_INFINITY), |best, i| {
        let s = score(i);
        if s > best.1 {
            (i, s)
        } else {
            best
        }
    })
}

struct Grid {
    lag: usize,
    beats: Vec<usize>,
    downbeats: Vec<usize>,
    confidence: f32,
}
fn decode(beat: &[f32], down: &[f32]) -> Grid {
    let (mut lag, best) = strongest(12..=55, |k| correlation(beat, k));
    if 3000 > 180 * lag && correlation(beat, lag * 2) >= best * 0.86 {
        lag *= 2;
    } else if 3000 < 75 * lag && correlation(beat, lag / 2) >= best * 0.9 {
        lag /= 2;
    }
    let (phase, _) = strongest(0..lag, |k| beat[k..].iter().step_by(lag).sum());
    let beats: Vec<_> = (phase..beat.len())
        .step_by(lag)
        .map(|i| strongest(i.saturating_sub(2)..(i + 3).min(beat.len()), |k| beat[k]).0)
        .collect();
    let (phase, _) = strongest(0..4, |k| {
        beats.iter().skip(k).step_by(4).map(|&i| down[i]).sum()
    });
    let downbeats: Vec<_> = beats.iter().copied().skip(phase).step_by(4).collect();
    let mean = |v: &[f32], indices: &[usize]| {
        indices.iter().map(|&i| v[i]).sum::<f32>() / indices.len().max(1) as f32
    };
    let background = beat.iter().sum::<f32>() / beat.len() as f32;
    let contrast = ((mean(beat, &beats) - background) / (1.0 - background).max(0.01)).max(0.0);
    let confidence =
        (contrast * 0.5 + best.max(0.0) * 0.35 + mean(down, &downbeats) * 0.15).clamp(0.0, 1.0);
    Grid {
        lag,
        beats,
        downbeats,
        confidence,
    }
}

pub fn analyze(data: &[u8]) -> Result<Value> {
    ensure!(
        (4..=MAX_BYTES).contains(&data.len()) && data.len().is_multiple_of(4),
        "invalid segment length"
    );
    let pcm: Vec<_> = data
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    ensure!(
        pcm.iter().all(|x| x.is_finite() && x.abs() <= 16.0),
        "invalid PCM"
    );
    let _lock = ANALYSIS.lock().unwrap_or_else(|p| p.into_inner());
    let features = features::extract(&pcm);
    let (beat, down) = model::predict(&features.values);
    let grid = decode(&beat, &down);
    let mut maximum = 0.0f32;
    let mut nonzero = 0;
    let mut sum = 0.0f64;
    for &v in features.values.iter().flatten() {
        maximum = maximum.max(v);
        nonzero += usize::from(v > 1e-6);
        sum += f64::from(v);
    }
    let seconds = |frames: Vec<usize>| frames.iter().map(|&i| i as f64 / 50.0).collect::<Vec<_>>();
    let count = FRAMES * 272;
    ensure!(
        grid.confidence.is_finite() && beat.iter().chain(&down).all(|x| x.is_finite()),
        "invalid BeatNet activations"
    );
    Ok(json!({
        "bpm":3000.0/grid.lag as f64,"confidence":grid.confidence,
        "beats":seconds(grid.beats),"downbeats":seconds(grid.downbeats),
        "energy":features.energy,"db":features.db,"low":features.ratios[0],"mid":features.ratios[1],"high":features.ratios[2],
        "novelty":features.novelty,"beat":beat,"down":down,
        "stats":{"max":maximum,"mean":sum/count as f64,"nonzero":nonzero,"count":count,
            "zero":!beat.iter().chain(&down).any(|&x|x>0.0)}
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_segments() {
        for data in [
            &[][..],
            &[0; 5],
            &f32::NAN.to_le_bytes(),
            &f32::INFINITY.to_le_bytes(),
            &17.0f32.to_le_bytes(),
            &vec![0; MAX_BYTES + 4],
        ] {
            assert!(analyze(data).is_err());
        }
    }
    #[test]
    fn temporal_decoder() {
        let mut beats = vec![0.0; FRAMES];
        let mut down = beats.clone();
        for i in (5..FRAMES).step_by(25) {
            beats[i] = 1.0;
        }
        for i in (30..FRAMES).step_by(100) {
            down[i] = 1.0;
        }
        let grid = decode(&beats, &down);
        assert_eq!(grid.lag, 25);
        assert_eq!(&grid.beats[..3], &[5, 30, 55]);
        assert_eq!(&grid.downbeats[..2], &[30, 130]);
        assert!(grid.confidence > 0.99);
    }
    // Independent vectors from tests/beatnet_reference.py.
    #[test]
    fn reference_silence() {
        let features = features::extract(&[0.0; 100]);
        assert!(features.db.iter().all(|&v| v == -120.0));
        let (b, d) = model::predict(&features.values);
        for (i, u, v) in [
            (0, 0.1938502, 0.22190998),
            (5, 0.05696364, 0.05888654),
            (1599, 0.00704832, 0.01794183),
        ] {
            assert!((b[i] - u).abs() < 1e-5 && (d[i] - v).abs() < 1e-5);
        }
        assert!(decode(&b, &d).confidence < 0.42);
    }
    #[test]
    fn reference_clicks() {
        let pcm: Vec<_> = (0..705600)
            .map(|i| {
                let p = i % 11025;
                if p < 1800 {
                    (1800 - p) as f32 / if p / 55 % 2 == 1 { 1800.0 } else { -1800.0 }
                } else {
                    0.0
                }
            })
            .collect();
        let features = features::extract(&pcm);
        let (b, d) = model::predict(&features.values);
        let grid = decode(&b, &d);
        eprintln!(
            "beat {}, downbeat {}, lag {}, confidence {}",
            b.iter().sum::<f32>(),
            d.iter().sum::<f32>(),
            grid.lag,
            grid.confidence
        );
        for (i, u, v) in [
            (0, 0.07184259, 0.913797),
            (5, 0.00665064, 0.0015967),
            (24, 0.1993342, 0.7922491),
            (51, 0.00144146, 0.00006346),
            (99, 0.14167143, 0.8220407),
            (200, 0.27350503, 0.5482086),
            (400, 0.29212454, 0.53338957),
            (799, 0.2303788, 0.7187374),
            (1000, 0.2969871, 0.52824867),
            (1599, 0.00955959, 0.00037882),
        ] {
            assert!(
                (b[i] - u).abs() < 0.002 && (d[i] - v).abs() < 0.002,
                "frame {i}: {} {}",
                b[i],
                d[i]
            );
        }
        assert_eq!(grid.lag, 25);
        assert!(grid.confidence >= 0.42);
        assert!(
            (b.iter().sum::<f32>() - 34.24223).abs() < 0.05
                && (d.iter().sum::<f32>() - 79.42371).abs() < 0.05
        );
    }
}
