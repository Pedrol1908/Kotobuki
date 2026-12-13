//! Local imports use the same index as downloads. Folder grants and removal
//! markers stay in the private index and never enter a playback snapshot.
use super::*;
use std::{
    collections::HashSet,
    io::Read,
    os::windows::fs::MetadataExt,
    sync::atomic::Ordering,
    time::{SystemTime, UNIX_EPOCH},
};
const ROOTS: &str = "@folders";
pub(super) const SIDECARS: [&str; 4] = ["ttml", "yrc", "lrc", "txt"];

pub(super) fn read_lyrics(path: &Path) -> Result<String> {
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    ensure!(SIDECARS.contains(&ext.as_str()), "不支持此歌词格式");
    ensure!(path.is_file() && !path.is_symlink(), "找不到歌词文件");
    let mut data = Vec::new();
    fs::File::open(path)?
        .take(2_097_153)
        .read_to_end(&mut data)?;
    ensure!(data.len() <= 2_097_152, "歌词文件超过 2 MB");
    let text = if data.starts_with(&[255, 254]) || data.starts_with(&[254, 255]) {
        ensure!(data.len().is_multiple_of(2), "歌词编码错误");
        let decode = if data[0] == 255 {
            u16::from_le_bytes
        } else {
            u16::from_be_bytes
        };
        String::from_utf16(
            &data[2..]
                .as_chunks::<2>()
                .0
                .iter()
                .copied()
                .map(decode)
                .collect::<Vec<_>>(),
        )?
    } else {
        String::from_utf8(data)?
            .trim_start_matches('\u{feff}')
            .to_owned()
    };
    ensure!(!text.trim().is_empty(), "歌词文件为空");
    Ok(text)
}

fn artworks(path: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    ["jpg", "jpeg", "png"]
        .into_iter()
        .map(|ext| path.with_extension(ext))
        .chain(
            [
                "cover.jpg",
                "cover.jpeg",
                "cover.png",
                "folder.jpg",
                "folder.png",
                "front.png",
                "front.jpg",
            ]
            .into_iter()
            .map(|name| path.with_file_name(name)),
        )
}
pub(super) fn side_art(path: &Path) -> Option<Vec<u8>> {
    artworks(path).find_map(|file| {
        let m = file.symlink_metadata().ok()?;
        if !m.is_file() || m.file_attributes() & 0x400 != 0 || m.len() > 12_000_000 {
            return None;
        }
        let bytes = fs::read(file).ok()?;
        (bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.starts_with(&[255, 216, 255]))
            .then_some(bytes)
    })
}
fn stamp(path: &Path) -> V {
    let mut paths = vec![path.to_owned()];
    paths.extend(SIDECARS.map(|ext| path.with_extension(ext)));
    paths.extend(artworks(path));
    json!(paths
        .iter()
        .map(|file| fs::metadata(file)
            .ok()
            .map(|m| [m.last_write_time(), m.len()]))
        .collect::<Vec<_>>())
}
fn now() -> V {
    json!(SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis())
}
fn folders(db: &HashMap<String, V>) -> Vec<PathBuf> {
    db.get(ROOTS)
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default()
}

impl Library {
    pub fn scan(&self, paths: Vec<PathBuf>) -> Result<V> {
        if paths.is_empty() {
            return Ok(V::Null);
        }
        self.import(paths, false)
    }
    pub fn refresh(&self) -> Result<V> {
        let db = self.tracks.lock().unwrap();
        let mut paths = folders(&db);
        paths.extend(
            db.values()
                .filter(|v| v["local"] == true && v["removed"] != true)
                .filter_map(|v| v["file"].as_str())
                .map(PathBuf::from),
        );
        drop(db);
        self.import(paths, true)
    }
    pub fn cancel_scan(&self) -> V {
        self.cancelled.store(true, Ordering::Release);
        V::Null
    }
    fn import(&self, mut pending: Vec<PathBuf>, refresh: bool) -> Result<V> {
        let _scan = self
            .scanning
            .try_lock()
            .map_err(|_| anyhow::anyhow!("正在扫描音乐文件夹"))?;
        self.cancelled.store(false, Ordering::Release);
        let explicit: HashSet<_> = pending
            .iter()
            .filter(|p| p.is_file() && !refresh)
            .cloned()
            .collect();
        let mut roots = folders(&self.tracks.lock().unwrap());
        if !refresh {
            for path in pending.iter().filter(|p| p.is_dir()) {
                if !roots.contains(path) {
                    roots.push(path.clone());
                }
            }
        }
        let mut visited = HashSet::new();
        let mut changed = Vec::new();
        let mut missing = Vec::new();
        let mut issues = Vec::new();
        let mut scanned = 0;
        while let Some(path) = pending.pop() {
            if self.cancelled.load(Ordering::Acquire) {
                return Ok(json!({"cancelled":true}));
            }
            if !visited.insert(path.clone()) {
                continue;
            }
            let description = || {
                path.file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned()
            };
            let Ok(metadata) = path.symlink_metadata() else {
                if audio(&path) {
                    missing.push(local_id(&path));
                }
                issues.push(description());
                continue;
            };
            // Do not follow Windows junctions or symbolic links back into another tree.
            if metadata.file_attributes() & 0x400 != 0 {
                continue;
            }
            if metadata.is_dir() {
                match fs::read_dir(&path) {
                    Ok(files) => pending.extend(files.flatten().map(|f| f.path())),
                    Err(_) => issues.push(description()),
                }
                continue;
            }
            if !metadata.is_file() || !audio(&path) {
                continue;
            }
            let id = local_id(&path);
            let current = stamp(&path);
            {
                let db = self.tracks.lock().unwrap();
                if let Some(old) = db.get(&id) {
                    if old["removed"] == true && !explicit.contains(&path) {
                        continue;
                    }
                    if old["removed"] != true && old["missing"] != true && old["stamp"] == current {
                        scanned += 1;
                        continue;
                    }
                }
            }
            match info(&path, self.index.parent().unwrap()) {
                Ok(mut t) => {
                    t["stamp"] = current;
                    changed.push((id, t, explicit.contains(&path)));
                    scanned += 1;
                }
                Err(_) => issues.push(description()),
            }
        }
        if self.cancelled.load(Ordering::Acquire) {
            return Ok(json!({"cancelled":true}));
        }
        let mut db = self.tracks.lock().unwrap();
        let mut updated = db.clone();
        if !roots.is_empty() {
            updated.insert(ROOTS.into(), json!(roots));
        }
        for id in &missing {
            if let Some(t) = updated.get_mut(id) {
                t["missing"] = json!(true);
            }
        }
        let count = changed.len();
        for (id, mut t, reimport) in changed {
            t["dateAdded"] = now();
            if let Some(old) = db.get(&id) {
                if old["removed"] == true && !reimport {
                    continue;
                }
                for key in ["dateAdded", "overrideLyrics"] {
                    if !old[key].is_null() {
                        t[key] = old[key].clone();
                    }
                }
            }
            updated.insert(id, t);
        }
        if updated != *db {
            net::save(&self.index, &serde_json::to_vec(&updated)?)?;
            *db = updated;
        }
        Ok(json!({"scanned":scanned,"updated":count,"issues":issues,"folders":roots.len()}))
    }
    pub fn removed(&self) -> V {
        let db = self.tracks.lock().unwrap();
        json!(db
            .values()
            .filter(|t| t["removed"] == true)
            .map(|t| json!({"id":t["id"],"name":t["name"],"ar":t["ar"]}))
            .collect::<Vec<_>>())
    }
    pub fn set_removed(&self, ids: &[&str], removed: bool) -> Result<V> {
        let mut db = self.tracks.lock().unwrap();
        let mut updated = db.clone();
        for id in ids {
            let t = updated
                .get_mut(*id)
                .filter(|t| t["local"] == true)
                .context("找不到本地歌曲")?;
            t["removed"] = json!(removed);
        }
        net::save(&self.index, &serde_json::to_vec(&updated)?)?;
        *db = updated;
        Ok(json!(true))
    }
    pub fn attach_lyrics(&self, id: &str, file: Option<&PathBuf>) -> Result<V> {
        let Some(file) = file else { return Ok(V::Null) };
        let lyrics = read_lyrics(file)?;
        let mut db = self.tracks.lock().unwrap();
        let mut updated = db.clone();
        let track = updated
            .get_mut(id)
            .filter(|v| v["local"] == true)
            .context("非本地歌曲")?;
        track["overrideLyrics"] = json!(lyrics);
        net::save(&self.index, &serde_json::to_vec(&updated)?)?;
        *db = updated;
        Ok(json!(true))
    }
    pub fn collection(&self, value: Option<&V>) -> Result<V> {
        let path = self.index.with_file_name("collection.json");
        if let Some(v) = value {
            ensure!(v.is_object() && v["lists"].is_array(), "歌单数据格式无效");
            net::save(&path, &serde_json::to_vec(v)?)?;
            return Ok(json!(true));
        }
        Ok(if path.exists() {
            serde_json::from_slice(&fs::read(path)?)?
        } else {
            V::Null
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_library_refresh_hide_restore_and_lyrics() -> Result<()> {
        let dir = std::env::temp_dir().join(format!("kotobuki-import-{}", rand::random::<u64>()));
        let folder = dir.join("album");
        fs::create_dir_all(&folder)?;
        let lib = Library::new(&dir, dir.join("music"))?;
        let file = folder.join("demo.wav");
        fs::write(&file, b"RIFF")?;
        fs::write(file.with_extension("lrc"), b"[00:00]one")?;
        assert_eq!(lib.scan(vec![folder.clone(), file.clone()])?["scanned"], 1);
        let id = local_id(&file);
        let t = &lib.list()[0];
        assert!(t["file"].is_null() && t["format"] == "WAV" && t["dateAdded"].is_number());
        assert_eq!(lib.refresh()?["updated"], 0);
        fs::write(folder.join("cover.jpg"), [255, 216, 255, 0])?;
        fs::write(file.with_extension("png"), b"\x89PNG\r\n\x1a\n")?;
        assert_eq!(lib.refresh()?["updated"], 1);
        assert_eq!(lib.list()[0]["al"]["picUrl"], format!("cover/{id}"));
        assert!(fs::read(dir.join(format!("{id}.img")))?.starts_with(b"\x89PNG"));
        fs::write(file.with_extension("lrc"), b"[00:00]changed")?;
        assert_eq!(lib.refresh()?["updated"], 1);
        assert_eq!(lib.list()[0]["lyrics"], "[00:00]changed");
        let side = folder.join("manual.txt");
        fs::write(&side, [0xff, 0xfe, 0x4e, 0x6b])?;
        lib.attach_lyrics(&id, Some(&side))?;
        assert!(lib.attach_lyrics(&id, Some(&file)).is_err());
        lib.remove(&id)?;
        assert!(lib.file(&id).is_err() && file.exists());
        fs::write(folder.join("added.mp3"), b"ID3")?;
        assert_eq!(lib.refresh()?["updated"], 1);
        assert_eq!(lib.list().as_array().unwrap().len(), 1);
        assert_eq!(lib.removed()[0]["id"], id);
        lib.set_removed(&[&id], false)?;
        let reopened = Library::new(&dir, dir.join("music"))?;
        assert!(reopened
            .list()
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["lyrics"] == "歎"));
        fs::remove_file(&file)?;
        assert_eq!(reopened.refresh()?["issues"].as_array().unwrap().len(), 1);
        assert!(reopened
            .list()
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["missing"] == true));
        fs::remove_dir_all(dir)?;
        Ok(())
    }
}
