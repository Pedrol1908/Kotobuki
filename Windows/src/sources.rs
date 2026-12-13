//! Read-only .meisource package host. Never extract archive paths to disk.
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value as V};
use std::{
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
};
use url::Url;

const LIMIT: u64 = 16 * 1024 * 1024;
fn read(zip: &mut zip::ZipArchive<Cursor<Vec<u8>>>, name: &str) -> Result<Vec<u8>> {
    let file = zip.by_name(name)?;
    ensure!(file.is_file() && file.size() <= LIMIT, "音源文件过大");
    let mut data = vec![];
    file.take(LIMIT + 1).read_to_end(&mut data)?;
    ensure!(data.len() <= LIMIT as usize, "音源文件过大");
    Ok(data)
}
fn entry(dir: &Path, key: &str) -> Result<PathBuf> {
    ensure!(
        key.len() == 33 && key.starts_with('x') && key[1..].bytes().all(|b| b.is_ascii_hexdigit()),
        "无效音源标识"
    );
    Ok(dir.join("sources").join(format!("{key}.meisource")))
}
pub struct Package {
    pub manifest: V,
    archive: zip::ZipArchive<Cursor<Vec<u8>>>,
}
impl Package {
    pub fn open(dir: &Path, key: &str) -> Result<Self> {
        Self::load(&entry(dir, key)?)
    }
    fn load(file: &Path) -> Result<Self> {
        ensure!(
            file.extension().is_some_and(|x| x == "meisource") && file.metadata()?.len() <= LIMIT,
            "请选择 16 MB 以内的 .meisource 音源包"
        );
        let mut archive = zip::ZipArchive::new(Cursor::new(fs::read(file)?))?;
        let m: V = serde_json::from_slice(&read(&mut archive, "manifest.json")?)?;
        let caps = m["capabilities"].as_array().context("未声明音源能力")?;
        ensure!(
            m["entry"] == "index.js"
                && matches!(m["apiVersion"].as_u64(), Some(1 | 2))
                && m["name"].is_string()
                && m["id"].as_str().is_some_and(|x| !x.is_empty())
                && caps.contains(&json!("catalog.search"))
                && caps.contains(&json!("playback.resolve")),
            "不支持的音源格式"
        );
        Ok(Self {
            manifest: m,
            archive,
        })
    }
    pub fn worker(&mut self) -> Result<String> {
        let src = String::from_utf8(read(&mut self.archive, "index.js")?)?;
        Ok(format!("{src}\n{}", include_str!("../ui/worker.js")))
    }
    pub fn asset(&mut self, name: &str) -> Result<Vec<u8>> {
        ensure!(
            !name.is_empty() && !name.starts_with('.') && !name.contains(['/', '\\']),
            "不支持该资源路径"
        );
        read(&mut self.archive, &format!("assets/{name}"))
    }
    pub fn allow(&self, raw: &str) -> Result<()> {
        let url = Url::parse(raw)?;
        let host = url.domain().context("无效域名")?;
        let domains = self.manifest["permissions"]["network"]
            .as_array()
            .context("音源不允许联网")?;
        ensure!(
            url.scheme() == "https"
                && domains.iter().filter_map(V::as_str).any(|s| {
                    let name = s.to_ascii_lowercase();
                    if let Some(suffix) = name.strip_prefix("*.") {
                        host.ends_with(&format!(".{suffix}"))
                    } else {
                        host == name
                    }
                }),
            "该地址不在音源网络权限内"
        );
        Ok(())
    }
}
pub fn install(dir: &Path, file: &Path) -> Result<V> {
    let mut pkg = Package::load(file)?;
    pkg.worker()?;
    let id = format!("x{}", hex::encode(rand::random::<[u8; 16]>()));
    fs::create_dir_all(dir.join("sources"))?;
    let raw = pkg.archive.into_inner().into_inner();
    crate::net::save(&entry(dir, &id)?, &raw)?;
    Ok(json!({"key":id,"manifest":pkg.manifest}))
}
pub fn list(dir: &Path) -> Vec<V> {
    fs::read_dir(dir.join("sources"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|f| {
            let path = f.path();
            let key = path.file_stem()?.to_str()?;
            let pkg = Package::open(dir, key).ok()?;
            Some(json!({"key":key,"manifest":pkg.manifest}))
        })
        .collect()
}
pub fn remove(dir: &Path, key: &str) -> Result<V> {
    fs::remove_file(entry(dir, key)?)?;
    Ok(json!(true))
}
/// Offline test source with the same API as a third-party package.
pub fn fixture(dir: &Path, wav: &[u8]) -> Result<()> {
    use std::io::Write;
    let key = "x00000000000000000000000000000000";
    fs::create_dir_all(dir.join("sources"))?;
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opt = zip::write::FileOptions::default();
    zip.start_file("manifest.json", opt)?;
    zip.write_all(br#"{"id":"test","name":"Self-test","apiVersion":1,"entry":"index.js","capabilities":["catalog.search","playback.resolve"],"permissions":{"network":[]}}"#)?;
    zip.start_file("index.js", opt)?;
    zip.write_all(br#"self.sourcePlugin={"catalog.search"(){return {items:[{trackId:"tone",title:"Tone",artists:["Test"]}]}},"playback.resolve"(){return {uri:"asset://tone.wav"}}};"#)?;
    zip.start_file("assets/tone.wav", opt)?;
    zip.write_all(wav)?;
    crate::net::save(&entry(dir, key)?, &zip.finish()?.into_inner())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn builtin_packages() {
        for key in ["qq-music", "itunes-previews"] {
            let mut p = Package::load(&PathBuf::from(format!(
                "../MeloXShared/MusicSources/Packages/{key}.meisource"
            )))
            .unwrap();
            assert!(p.worker().unwrap().contains("sourcePlugin"));
            assert!(p.allow("https://127.0.0.1").is_err());
            assert!(p.asset("../index.js").is_err());
            if key == "qq-music" {
                assert!(p.allow("https://u.y.qq.com/api").is_ok())
            }
        }
        assert!(entry(Path::new("."), "../invalid").is_err());
    }
}
