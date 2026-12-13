mod cloud;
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
    sync::Mutex,
};

pub struct Library {
    pub music: PathBuf,
    index: PathBuf,
    tracks: Mutex<HashMap<String, V>>,
    jobs: Mutex<HashMap<String, transfers::Progress>>,
}
fn audio(file: &Path) -> bool {
    matches!(
        file.extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str(),
        "mp3" | "flac" | "wav" | "m4a" | "aac" | "ogg" | "opus" | "webm" | "mp4"
    )
}
fn walk(dir: &Path, list: &mut Vec<PathBuf>) {
    if dir.is_symlink() {
        return;
    }
    if dir.is_dir() {
        if let Ok(files) = fs::read_dir(dir) {
            for f in files.flatten() {
                walk(&f.path(), list)
            }
        }
    } else if audio(dir) && dir.is_file() {
        list.push(dir.to_owned())
    }
}
fn info(path: &Path, dir: &Path) -> Result<V> {
    let id = format!("l{:x}", Md5::digest(path.to_string_lossy().as_bytes()));
    let mut track = json!({"id":id,"file":path,"local":true,"name":path.file_stem().context("文件名无效")?.to_string_lossy(),"ar":[],"al":{}});
    if let Ok(tagged) = Probe::open(path)?.guess_file_type()?.read() {
        track["dt"] = json!(tagged.properties().duration().as_millis());
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            if let Some(name) = tag.title() {
                track["name"] = json!(name)
            }
            if let Some(artist) = tag.artist() {
                track["ar"] = json!([{"name":artist}])
            }
            if let Some(album) = tag.album() {
                track["al"]["name"] = json!(album)
            }
            if let Some(pic) = tag.pictures().first() {
                let bytes = pic.data();
                if bytes.len() < 12_000_000
                    && (bytes.starts_with(b"\x89PNG")
                        || bytes.starts_with(&[255, 216, 255])
                        || bytes.starts_with(b"RIFF"))
                {
                    fs::write(dir.join(format!("{id}.img")), bytes)?;
                    track["al"]["picUrl"] = json!(format!("cover/{id}"));
                }
            }
            if let Some(lrc) = tag.get_string(&ItemKey::Lyrics) {
                track["lyrics"] = json!(lrc)
            }
        }
    }
    if let Ok(lyrics) = fs::read_to_string(path.with_extension("lrc")) {
        track["lyrics"] = json!(lyrics)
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
        })
    }
    pub fn scan(&self, paths: Vec<PathBuf>) -> Result<V> {
        let mut files = vec![];
        for p in paths {
            walk(&p, &mut files)
        }
        let mut result = vec![];
        for p in files {
            if let Ok(track) = info(&p, self.index.parent().unwrap()) {
                result.push(track)
            }
        }
        let mut db = self.tracks.lock().unwrap();
        for t in &result {
            db.insert(t["id"].as_str().unwrap().into(), t.clone());
        }
        net::save(&self.index, &serde_json::to_vec(&*db)?)?;
        Ok(json!(result.len()))
    }
    pub fn list(&self) -> V {
        let db = self.tracks.lock().unwrap();
        let mut list: Vec<_> = db.values().cloned().collect();
        for track in &mut list {
            track.as_object_mut().unwrap().remove("file");
        }
        json!(list)
    }
    pub fn file(&self, key: &str) -> Result<PathBuf> {
        let db = self.tracks.lock().unwrap();
        let p = db
            .get(key)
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
            } else if valid_id(id) {
                let _ = fs::remove_file(self.index.with_file_name(format!("{id}.img")));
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
