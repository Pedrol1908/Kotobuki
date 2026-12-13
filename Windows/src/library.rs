use crate::net::{self, checked, Net};
use anyhow::{bail, ensure, Context, Result};
use lofty::{
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use md5::{Digest, Md5};
use serde_json::{json, Value as V};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

pub struct Library {
    pub music: PathBuf,
    index: PathBuf,
    tracks: Mutex<HashMap<String, V>>,
    jobs: Mutex<HashMap<String, i64>>,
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
    pub fn jobs(&self) -> V {
        json!(*self.jobs.lock().unwrap())
    }
    pub fn cancel(&self, id: &str) -> Result<V> {
        self.jobs.lock().unwrap().remove(id);
        Ok(json!(true))
    }
    pub fn download(&self, net: &Net, mut t: V, quality: &str) -> Result<V> {
        let id = t["id"].as_u64().context("本音源不提供下载")?;
        let key = id.to_string();
        {
            let mut jobs = self.jobs.lock().unwrap();
            ensure!(!jobs.contains_key(&key), "已在下载");
            jobs.insert(key.clone(), 0);
        }
        let tmp = self
            .music
            .join(format!(".{id}.{}.part", rand::random::<u64>()));
        let transfer = || -> Result<V> {
            let mut p = json!({"id":id,"level":quality});
            if quality == "sky" {
                p["immerseType"] = json!("c51")
            }
            let d = checked(net.request("/api/song/enhance/download/url/v1", p, "e+")?)?;
            let src = &d["data"];
            ensure!(
                src["id"] == id && src["freeTrialInfo"].is_null(),
                "当前账号没有该曲目的完整下载权限"
            );
            let url = src["url"]
                .as_str()
                .context("无法下载，请检查音质和账号权限")?;
            let ext = match src["type"]
                .as_str()
                .unwrap_or_default()
                .to_ascii_lowercase()
                .as_str()
            {
                "flac" => "flac",
                "m4a" | "mp4" | "aac" => "m4a",
                _ => "mp3",
            };
            let title = t["name"]
                .as_str()
                .unwrap_or("Song")
                .chars()
                .filter(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(*c))
                .take(68)
                .collect::<String>();
            let file = self.music.join(format!("{} [{id}].{ext}", title.trim()));
            let r = net.audio(url, None)?;
            let len = r
                .header("content-length")
                .and_then(|s| s.parse::<u64>().ok())
                .or(src["size"].as_u64());
            let mut input = r.into_reader();
            let mut out = File::create(&tmp)?;
            let mut digest = Md5::new();
            let mut total = 0u64;
            let mut buf = [0; 65536];
            loop {
                let n = input.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n])?;
                digest.update(&buf[..n]);
                total += n as u64;
                let mut jobs = self.jobs.lock().unwrap();
                let progress = jobs.get_mut(&key).context("已取消下载")?;
                if let Some(size) = len.filter(|&v| v > 0) {
                    *progress = (100 * total / size) as i64;
                }
            }
            ensure!(total > 0 && len.is_none_or(|v| total == v), "下载长度不符");
            if let Some(hash) = src["md5"].as_str().filter(|s| !s.is_empty()) {
                ensure!(
                    hex::encode(digest.finalize()).eq_ignore_ascii_case(hash),
                    "文件校验失败"
                );
            }
            out.sync_all()?;
            drop(out);
            let mut db = self.tracks.lock().unwrap();
            ensure!(
                !file.exists()
                    || db
                        .get(&key)
                        .is_some_and(|x| x["download"] == true && x["file"] == json!(file)),
                "目标文件已存在"
            );
            fs::rename(&tmp, &file)?;
            t["file"] = json!(file);
            t["download"] = json!(true);
            t["level"] = src["level"].clone();
            t["local"] = json!(false);
            let old = db.insert(key.clone(), t);
            net::save(&self.index, &serde_json::to_vec(&*db)?)?;
            if let Some(old) = old.filter(|x| x["download"] == true) {
                if let Some(prev) = old["file"]
                    .as_str()
                    .map(PathBuf::from)
                    .filter(|p| *p != file && p.parent() == Some(&self.music) && audio(p))
                {
                    let _ = fs::remove_file(prev);
                }
            }
            Ok(json!(true))
        };
        let result = transfer();
        self.jobs.lock().unwrap().remove(&key);
        let _ = fs::remove_file(tmp);
        result
    }
    pub fn upload(&self, net: &Net, key: &str) -> Result<V> {
        let file = self.file(key)?;
        let t = self.tracks.lock().unwrap()[key].clone();
        let mut src = File::open(&file)?;
        let size = src.metadata()?.len();
        let mut hash = Md5::new();
        std::io::copy(&mut src, &mut hash)?;
        let digest = hex::encode(hash.finalize());
        let check=checked(net.request("/api/cloud/upload/check",json!({"bitrate":"999000","ext":"","length":size,"md5":digest,"songId":"0","version":1}),"e")?)?;
        let mut p = json!({"bucket":"","ext":file.extension().unwrap().to_string_lossy(),"filename":file.file_stem().unwrap().to_string_lossy(),"local":false,"nos_product":3,"type":"audio","md5":digest});
        let meta = checked(net.request("/api/nos/token/alloc", p.clone(), "e")?)?;
        if check["needUpload"] == true {
            let bucket = "jd-musicrep-privatecloud-audio-public";
            p["bucket"] = json!(bucket);
            let auth = checked(net.request("/api/nos/token/alloc", p, "w+")?)?;
            let host = net::json_body(
                net.http
                    .get("https://wanproxy.127.net/lbs")
                    .query("version", "1.0")
                    .query("bucketname", bucket)
                    .call()?,
            )?;
            let mut dest = net::trusted(
                &host["upload"][0]
                    .as_str()
                    .context("没有上传服务器")?
                    .replacen("http://", "https://", 1),
                &["127.net", "126.net", "163.com", "netease.com"],
            )?;
            dest.path_segments_mut()
                .unwrap()
                .pop_if_empty()
                .push(bucket)
                .push(
                    auth["result"]["objectKey"]
                        .as_str()
                        .context("上传路径为空")?,
                );
            let r = net
                .http
                .post(dest.as_str())
                .query("offset", "0")
                .query("complete", "true")
                .query("version", "1.0")
                .set(
                    "x-nos-token",
                    auth["result"]["token"].as_str().context("未获得上传权限")?,
                )
                .set("Content-MD5", &digest)
                .set("Content-Type", "audio/mpeg")
                .set("Content-Length", &size.to_string())
                .send(File::open(&file)?)?;
            if r.status() / 100 != 2 {
                bail!("云盘传输失败")
            }
        }
        let track=checked(net.request("/api/upload/cloud/info/v2",json!({"md5":digest,"songid":check["songId"],"filename":file.file_name().unwrap().to_string_lossy(),"song":t["name"],"album":t["al"]["name"].as_str().unwrap_or(""),"artist":t["ar"][0]["name"].as_str().unwrap_or(""),"bitrate":"999000","resourceId":meta["result"]["resourceId"]}),"e")?)?;
        checked(net.request("/api/cloud/pub/v2", json!({"songid":track["songId"]}), "e")?)
    }
}
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() < 64 && id.bytes().all(|c| c.is_ascii_alphanumeric())
}
