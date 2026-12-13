//! Desktop QQMusicModifiedDES + QQMusicLyricDecoder for the compressed
//! lyric format. This nonstandard transform is used only for QRC payloads.
use flate2::read::ZlibDecoder;
use std::{io::Read, sync::LazyLock};

include!(concat!(env!("OUT_DIR"), "/qrc_tables.rs"));
fn permute(v: u64, width: u8, table: &[u8]) -> u64 {
    table
        .iter()
        .fold(0, |out, &i| (out << 1) | ((v >> (width - i)) & 1))
}
fn reversed(v: u64) -> u64 {
    v.swap_bytes().rotate_left(32)
}
fn schedule(key: &[u8; 8], decrypt: bool) -> [u64; 16] {
    let pc = permute(reversed(u64::from_be_bytes(*key)), 64, &PC1);
    let mut c = pc >> 28;
    let mut d = pc & 0xfffffff;
    let mut keys = ROTATIONS.map(|n| {
        let rotate = |v: u64| ((v << n) | (v >> (28 - n))) & 0xfffffff;
        c = rotate(c);
        d = rotate(d);
        // The desktop client offsets the D half of PC-2 by 27.
        PC2.iter().enumerate().fold(0, |v, (i, &k)| {
            let bit = if i < 24 {
                c >> (28 - k)
            } else if k <= 55 {
                d >> (55 - k)
            } else {
                0
            };
            v << 1 | (bit & 1)
        })
    });
    if decrypt {
        keys.reverse();
    }
    keys
}
static KEYS: LazyLock<[[u64; 16]; 3]> = LazyLock::new(|| {
    [
        schedule(b"!@#)(NHL", true),
        schedule(b"123ZXC!@", false),
        schedule(b"!@#)(*$%", true),
    ]
});
fn crypt(input: u64, keys: &[u64; 16]) -> u64 {
    let start = permute(reversed(input), 64, &IP);
    let (mut l, mut r) = (start >> 32, start & 0xffffffff);
    for key in keys {
        let expanded = permute(r, 32, &EXPANSION) ^ key;
        let mut s = 0u64;
        for j in 0..8 {
            let n = ((expanded >> (42 - 6 * j)) & 63) as usize;
            let row = ((n & 32) >> 4) | (n & 1);
            s = s << 4 | S_BOXES[j * 64 + row * 16 + ((n >> 1) & 15)] as u64;
        }
        (l, r) = (r, l ^ permute(s, 32, &P));
    }
    reversed(permute(r << 32 | l, 64, &FP))
}
pub(super) fn decode(data: &str) -> Option<String> {
    if data.is_empty() || data.len() > 2_097_152 || !data.len().is_multiple_of(16) {
        return None;
    }
    let mut bytes = hex::decode(data).ok()?;
    for block in bytes.as_chunks_mut::<8>().0 {
        let mut word = u64::from_be_bytes(*block);
        for keys in KEYS.iter() {
            word = crypt(word, keys);
        }
        block.copy_from_slice(&word.to_be_bytes());
    }
    let mut text = String::new();
    ZlibDecoder::new(&bytes[..])
        .take(4_194_305)
        .read_to_string(&mut text)
        .ok()?;
    if text.len() > 4_194_304 {
        return None;
    }
    if text.starts_with('[') {
        return Some(text);
    }
    let (_, after) = text.split_once("<Lyric_1 ")?;
    let (_, after) = after.split_once("LyricContent=\"")?;
    let (s, _) = after.split_once('"')?;
    Some(
        s.replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&#10;", "\n")
            .replace("&#13;", "\r")
            .replace("&amp;", "&"),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::ZlibEncoder, Compression};
    use std::io::Write;
    #[test]
    fn round_trip_lyric_container() {
        let mut stream = ZlibEncoder::new(Vec::new(), Compression::default());
        stream
            .write_all(
                "<Lyric_1 LyricType=\"1\" LyricContent=\"[0,500]光(0,500)&#10;A&amp;B\" />"
                    .as_bytes(),
            )
            .unwrap();
        let mut bytes = stream.finish().unwrap();
        bytes.resize(bytes.len().next_multiple_of(8), 0);
        for block in bytes.as_chunks_mut::<8>().0 {
            let mut word = u64::from_be_bytes(*block);
            for mut key in KEYS.iter().rev().copied() {
                key.reverse();
                word = crypt(word, &key);
            }
            block.copy_from_slice(&word.to_be_bytes());
        }
        assert_eq!(
            decode(&hex::encode(bytes)).as_deref(),
            Some("[0,500]光(0,500)\nA&B")
        );
        for s in ["", "bad", "0000000000000000", "not-a-hex-string"] {
            assert!(decode(s).is_none());
        }
    }
}
