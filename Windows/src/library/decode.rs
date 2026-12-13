//! WebView2 has no reliable native support for these local lossless formats.
//! Keep at most two seekable WAV files for the playing and preloaded decks.
//! Windows removes the temporary files on the last close, even after a crash.
use super::*;
use std::{
    collections::VecDeque,
    fs::{File, OpenOptions},
    io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write},
    os::windows::fs::OpenOptionsExt,
    time::SystemTime,
};
use symphonia::core::{
    formats::{probe::Hint, TrackType},
    io::MediaSourceStream,
};
use windows::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_TEMPORARY, FILE_FLAG_DELETE_ON_CLOSE};

const MAX: u64 = 1536 * 1024 * 1024;
struct Entry {
    key: (PathBuf, SystemTime, u64),
    name: PathBuf,
    _handle: File,
}
#[derive(Default)]
pub(super) struct Cache(Mutex<VecDeque<Entry>>);

#[derive(PartialEq, Eq, Copy, Clone)]
struct Format {
    rate: u32,
    channels: u16,
    bits: u16,
    float: bool,
}
impl Format {
    fn header(self, size: u64) -> Result<Vec<u8>> {
        let Self {
            rate,
            channels,
            bits,
            float,
        } = self;
        ensure!(
            (1..=8).contains(&channels)
                && (1000..=768000).contains(&rate)
                && matches!(bits, 8 | 16 | 24 | 32)
                && (!float || bits == 32),
            "不支持该音频参数"
        );
        let align = channels * (bits / 8);
        ensure!(
            size > 0 && size <= MAX && size.is_multiple_of(align as u64),
            "音频数据长度无效或超出 1.5 GiB 限制"
        );
        let mut h = b"RIFF".to_vec();
        h.extend((size as u32 + 36).to_le_bytes());
        h.extend(b"WAVEfmt \x10\0\0\0");
        h.extend((if float { 3u16 } else { 1u16 }).to_le_bytes());
        h.extend(channels.to_le_bytes());
        h.extend(rate.to_le_bytes());
        h.extend((rate * align as u32).to_le_bytes());
        h.extend(align.to_le_bytes());
        h.extend(bits.to_le_bytes());
        h.extend(b"data");
        h.extend((size as u32).to_le_bytes());
        Ok(h)
    }
}
struct Output {
    file: BufWriter<File>,
    format: Option<Format>,
    size: u64,
}
impl Output {
    fn block(&mut self, fmt: Format, data: &[u8]) -> Result<()> {
        ensure!(*self.format.get_or_insert(fmt) == fmt, "音频参数中途变化");
        self.size += data.len() as u64;
        ensure!(self.size <= MAX, "解码后超过 1.5 GiB");
        self.file.write_all(data)?;
        Ok(())
    }
    fn finish(mut self) -> Result<File> {
        let header = self.format.context("没有可解码的音轨")?.header(self.size)?;
        self.file.seek(SeekFrom::Start(0))?;
        self.file.write_all(&header)?;
        self.file.flush()?;
        Ok(self.file.into_inner()?)
    }
}
fn apple(file: File, out: &mut Output) -> Result<()> {
    let stream = MediaSourceStream::new(Box::new(file), Default::default());
    let mut reader = symphonia::default::get_probe().probe(
        &Hint::new(),
        stream,
        Default::default(),
        Default::default(),
    )?;
    let track = reader
        .default_track(TrackType::Audio)
        .context("找不到音频轨道")?;
    let id = track.id;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|c| c.audio())
        .context("缺少音频参数")?;
    let mut decoder =
        symphonia::default::get_codecs().make_audio_decoder(params, &Default::default())?;
    let mut samples = Vec::<f32>::new();
    let mut bytes = Vec::new();
    while let Some(packet) = reader.next_packet()? {
        if packet.track_id != id {
            continue;
        }
        let audio = decoder.decode(&packet)?;
        let spec = audio.spec();
        let fmt = Format {
            rate: spec.rate(),
            channels: spec.channels().count() as u16,
            bits: 32,
            float: true,
        };
        samples.resize(audio.samples_interleaved(), 0.);
        audio.copy_to_slice_interleaved(&mut samples);
        bytes.clear();
        bytes.extend(samples.iter().flat_map(|v| v.to_le_bytes()));
        out.block(fmt, &bytes)?;
    }
    Ok(())
}
fn wv(file: File, out: &mut Output) -> Result<()> {
    let mut input = BufReader::new(file);
    let mut block = vec![0; 32];
    loop {
        if input.read(&mut block[..1])? == 0 {
            break;
        }
        input.read_exact(&mut block[1..32])?;
        if block.starts_with(b"APETAGEX") || block.starts_with(b"TAG") {
            break;
        }
        let h = wavicle::BlockHeader::parse(&block[..32])?;
        let size = u32::from_le_bytes(block[4..8].try_into()?) as usize + 8;
        ensure!(
            (32..=32 * 1024 * 1024).contains(&size) && h.block_samples <= 4_194_304,
            "无效 WavPack 块"
        );
        block.resize(size, 0);
        input.read_exact(&mut block[32..])?;
        if h.block_samples == 0 {
            continue;
        }
        let decoded = wavicle::decode_stream(&block)?;
        let fmt = Format {
            rate: decoded.sample_rate,
            channels: decoded.channels as u16,
            bits: decoded.bits_per_sample as u16,
            float: decoded.is_float,
        };
        let width = fmt.bits as usize / 8;
        ensure!((2..=4).contains(&width), "无效 WavPack 位深");
        let mut bytes = Vec::with_capacity(width * decoded.samples.len());
        for value in decoded.samples {
            bytes.extend_from_slice(&value.to_le_bytes()[..width]);
        }
        out.block(fmt, &bytes)?;
    }
    Ok(())
}
fn ape(file: File, out: &mut Output) -> Result<()> {
    let mut reader = ape_decoder::ApeDecoder::new(BufReader::new(file))?;
    let info = reader.info();
    let fmt = Format {
        rate: info.sample_rate,
        channels: info.channels,
        bits: info.bits_per_sample,
        float: info.is_floating_point,
    };
    let expected = info.total_samples.saturating_mul(info.block_align as u64);
    fmt.header(expected)?;
    ensure!(info.blocks_per_frame <= 4_194_304, "无效 APE 帧长");
    let big = info.is_big_endian;
    let signed = info.is_signed_8bit;
    for i in 0..reader.total_frames() {
        let mut pcm = reader.decode_frame(i)?;
        if big {
            for v in pcm.chunks_exact_mut(fmt.bits as usize / 8) {
                v.reverse();
            }
        }
        if signed && fmt.bits == 8 {
            for b in &mut pcm {
                *b ^= 128;
            }
        }
        out.block(fmt, &pcm)?;
    }
    ensure!(out.size == expected, "APE 数据不完整");
    Ok(())
}

impl Library {
    pub fn playback_file(&self, id: &str) -> Result<(File, PathBuf)> {
        let original = self.file(id)?;
        let format = self
            .tracks
            .lock()
            .unwrap()
            .get(id)
            .and_then(|v| v["format"].as_str())
            .unwrap_or_default()
            .to_owned();
        if !matches!(format.as_str(), "AIFF" | "AIF" | "ALAC" | "APE" | "WV") {
            return Ok((File::open(&original)?, original));
        }
        let m = original.metadata()?;
        let key = (original, m.modified()?, m.len());
        let mut cache = self.decoded.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(index) = cache.iter().position(|v| v.key == key) {
            let entry = cache.remove(index).unwrap();
            let file = File::open(&entry.name)?;
            let name = entry.name.clone();
            cache.push_front(entry);
            return Ok((file, name));
        }
        let file = File::open(&key.0)?;
        let name = self
            .index
            .with_file_name(format!("decoded-{:032x}.wav", rand::random::<u128>()));
        let temp = OpenOptions::new()
            .write(true)
            .read(true)
            .create_new(true)
            .custom_flags(FILE_FLAG_DELETE_ON_CLOSE.0 | FILE_ATTRIBUTE_TEMPORARY.0)
            .open(&name)?;
        let mut out = Output {
            file: BufWriter::new(temp),
            format: None,
            size: 0,
        };
        out.file.write_all(&[0; 44])?;
        match format.as_str() {
            "WV" => wv(file, &mut out)?,
            "APE" => ape(file, &mut out)?,
            _ => apple(file, &mut out)?,
        }
        let handle = out.finish()?;
        let file = File::open(&name)?;
        cache.truncate(1);
        cache.push_front(Entry {
            key,
            name: name.clone(),
            _handle: handle,
        });
        Ok((file, name))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_codecs_are_seekable_and_temporary() -> Result<()> {
        let root = std::env::temp_dir().join(format!("kotobuki-codec-{}", rand::random::<u64>()));
        let lib = Library::new(&root, root.join("audio"))?;
        let silence = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/media/silence.ape");
        lib.scan(vec![silence.clone()])?;
        let (mut ape, _) = lib.playback_file(&local_id(&silence))?;
        ape.seek(SeekFrom::Start(44))?;
        let mut zeros = vec![];
        ape.read_to_end(&mut zeros)?;
        assert_eq!(zeros.len(), 32000);
        assert!(zeros.iter().all(|v| *v == 0));
        drop(ape);
        for (ext, format) in [("aiff", "AIFF"), ("m4a", "ALAC"), ("wv", "WV")] {
            let original =
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("tests/media/tone.{ext}"));
            lib.scan(vec![original.clone()])?;
            let id = local_id(&original);
            assert_eq!(lib.tracks.lock().unwrap()[&id]["format"], format);
            let (mut a, first) = lib.playback_file(&id)?;
            let (mut b, second) = lib.playback_file(&id)?;
            assert_eq!(first, second);
            let mut h = [0; 44];
            a.read_exact(&mut h)?;
            assert_eq!(&h[..4], b"RIFF");
            assert_eq!(u32::from_le_bytes(h[24..28].try_into()?), 16000);
            let depth = h[34] as usize;
            assert_eq!(a.metadata()?.len() as usize, 44 + 16000 * depth / 8);
            b.seek(SeekFrom::Start(44 + (depth as u64 / 8) * 10))?;
            let mut buf = vec![0; depth / 8];
            b.read_exact(&mut buf)?;
            let value = if depth == 32 {
                f32::from_le_bytes(buf.as_slice().try_into()?)
            } else {
                i16::from_le_bytes(buf.as_slice().try_into()?) as f32 / 32768.
            };
            assert!((value - 0.125).abs() < 0.001, "{format} {value}");
            assert_eq!(a.stream_position()?, 44);
        }
        drop(lib);
        assert!(!fs::read_dir(&root)?
            .flatten()
            .any(|e| e.file_name().to_string_lossy().starts_with("decoded-")));
        fs::remove_dir_all(root)?;
        Ok(())
    }
}
