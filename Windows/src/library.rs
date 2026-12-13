mod cloud;
mod collection;
mod decode;
mod transfers;
use crate::net;
use anyhow::{ensure, Context, Result};
use lofty::{
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use md5::{Digest, Md5};
use serde_json::{json, Value as V};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{atomic::AtomicBool, Mutex},
};

pub struct Library {
    pub music: PathBuf,
    index: PathBuf,
    tracks: Mutex<HashMap<String, V>>,
    jobs: Mutex<HashMap<String, transfers::Progress>>,
    scanning: Mutex<()>,
    cancelled: AtomicBool,
    decoded: decode::Cache,
}
fn audio(file: &Path) -> bool {
    matches!(
        file.extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "mp3"
            | "flac"
            | "wav"
            | "m4a"
            | "aac"
            | "ogg"
            | "opus"
            | "webm"
            | "mp4"
            | "alac"
            | "aif"
            | "aiff"
            | "ape"
            | "wv"
    )
}
fn local_id(path: &Path) -> String {
    format!("l{:x}", Md5::digest(path.to_string_lossy().as_bytes()))
}
fn info(path: &Path, dir: &Path) -> Result<V> {
    let id = local_id(path);
    let mut track = json!({"id":id,"file":path,"local":true,"name":path.file_stem().context("文件名无效")?.to_string_lossy(),"ar":[],"al":{}});
    track["directoryId"] = json!(local_id(path.parent().context("无效目录")?));
    track["format"] = json!(path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_uppercase());
    if matches!(track["format"].as_str(), Some("M4A" | "MP4" | "ALAC")) {
        use lofty::mp4::{Mp4Codec, Mp4File};
        if let Ok(mp4) = Mp4File::read_from(&mut fs::File::open(path)?, Default::default()) {
            match mp4.properties().codec() {
                Mp4Codec::ALAC => track["format"] = json!("ALAC"),
                Mp4Codec::AAC => track["format"] = json!("AAC"),
                _ => {}
            }
        }
    }
    if let Ok(tagged) = Probe::open(path)?.guess_file_type()?.read() {
        track["dt"] = json!(tagged.properties().duration().as_millis());
        track["bitrate"] = json!(tagged.properties().audio_bitrate());
        track["sampleRate"] = json!(tagged.properties().sample_rate());
        track["bitDepth"] = json!(tagged.properties().bit_depth());
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            track["albumArtist"] = json!(tag.get_string(&ItemKey::AlbumArtist));
            track["genre"] = json!(tag.genre());
            track["year"] = json!(tag.year());
            track["track"] = json!(tag.track());
            track["disc"] = json!(tag.disk());
            if let Some(name) = tag.title() {
                track["name"] = json!(name)
            }
            if let Some(artist) = tag.artist() {
                track["ar"] = json!([{"name":artist}])
            }
            if let Some(album) = tag.album() {
                track["al"]["name"] = json!(album)
            }
            if let Some(pic) = tag
                .pictures()
                .iter()
                .find(|p| p.pic_type() == lofty::picture::PictureType::CoverFront)
                .or_else(|| tag.pictures().first())
            {
                let bytes = pic.data();
                if bytes.len() < 12_000_000
                    && (bytes.starts_with(b"\x89PNG")
                        || bytes.starts_with(&[255, 216, 255])
                        || bytes.starts_with(b"RIFF"))
                {
                    net::save(&dir.join(format!("{id}.img")), bytes)?;
                    track["al"]["picUrl"] = json!(format!("cover/{id}"));
                }
            }
            if let Some(lrc) = tag.get_string(&ItemKey::Lyrics) {
                track["lyrics"] = json!(lrc)
            }
        }
    }
    if track["al"]["picUrl"].is_null() {
        if let Some(bytes) = collection::side_art(path) {
            net::save(&dir.join(format!("{id}.img")), &bytes)?;
            track["al"]["picUrl"] = json!(format!("cover/{id}"));
        }
    }
    for ext in collection::SIDECARS {
        if let Ok(lyrics) = collection::read_lyrics(&path.with_extension(ext)) {
            track["lyrics"] = json!(lyrics);
            break;
        }
    }
    Ok(track)
}
impl Library {
    pub fn new(dir: &Path, music: PathBuf) -> Result<Self> {
        fs::create_dir_all(&music)?;
        let index = dir.join("library.json");
        let tracks = if index.exists() {
            serde_json::from_slice(&fs::read(&index)?)?
        } else {
            HashMap::new()
        };
        Ok(Self {
            music,
            index,
            tracks: Mutex::new(tracks),
            jobs: Mutex::default(),
            scanning: Mutex::new(()),
            cancelled: AtomicBool::new(false),
            decoded: decode::Cache::default(),
        })
    }
    pub fn list(&self) -> V {
        let db = self.tracks.lock().unwrap();
        let mut list: Vec<_> = db
            .values()
            .filter(|v| v.is_object() && v["removed"] != true)
            .cloned()
            .collect();
        for track in &mut list {
            track.as_object_mut().unwrap().remove("file");
            track.as_object_mut().unwrap().remove("stamp");
            if let Some(lyrics) = track.as_object_mut().unwrap().remove("overrideLyrics") {
                track["lyrics"] = lyrics;
            }
        }
        json!(list)
    }
    pub fn file(&self, key: &str) -> Result<PathBuf> {
        let db = self.tracks.lock().unwrap();
        let p = db
            .get(key)
            .filter(|s| s["removed"] != true)
            .and_then(|s| s["file"].as_str())
            .context("找不到歌曲，请重新导入")?;
        let path = PathBuf::from(p);
        ensure!(audio(&path) && path.is_file(), "本地文件已移动或删除");
        Ok(path)
    }
    pub fn remove(&self, id: &str) -> Result<V> {
        let mut db = self.tracks.lock().unwrap();
        if let Some(v) = db.get(id) {
            if v["download"] == true {
                let p = PathBuf::from(v["file"].as_str().context("路径无效")?);
                ensure!(p.parent() == Some(&self.music) && audio(&p), "无效下载路径");
                if p.exists() {
                    fs::remove_file(p)?;
                }
            } else if v["local"] == true {
                drop(db);
                return self.set_removed(&[id], true);
            } else {
                anyhow::bail!("无效歌曲")
            }
            db.remove(id);
            net::save(&self.index, &serde_json::to_vec(&*db)?)?;
        }
        Ok(json!(true))
    }
}
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() < 64 && id.bytes().all(|c| c.is_ascii_alphanumeric())
}
