//! CloudUploadFile and NeteaseAPI.uploadCloudSong on the Windows filesystem.
use super::{audio, Library};
use crate::net::{self, checked, Net};
use anyhow::{ensure, Context, Result};
use md5::{Digest, Md5};
use serde_json::{json, Value as V};
use std::{fs::File, io::Seek, path::Path, time::Duration};

const BUCKET: &str = "jd-musicrep-privatecloud-audio-public";
const TOKEN: &str = "/api/nos/token/alloc";
const BITRATE: &str = "999000";

trait UploadService {
    fn call(&self, path: &str, data: V, mode: &str) -> Result<V>;
    fn send(&self, object: &str, token: &str, md5: &str, len: u64, file: File) -> Result<()>;
}

fn destination(host: &str, object: &str) -> Result<url::Url> {
    let mut dest = net::trusted(
        &host.replacen("http://", "https://", 1),
        &["127.net", "126.net", "163.com", "netease.com"],
    )?;
    ensure!(!matches!(object, "" | "." | ".."), "上传路径为空");
    dest.set_query(None);
    dest.set_fragment(None);
    dest.path_segments_mut()
        .map_err(|_| anyhow::anyhow!("无效的上传地址"))?
        .pop_if_empty()
        .push(BUCKET)
        .push(object);
    dest.query_pairs_mut()
        .append_pair("offset", "0")
        .append_pair("complete", "true")
        .append_pair("version", "1.0");
    Ok(dest)
}

impl UploadService for Net {
    fn call(&self, path: &str, data: V, mode: &str) -> Result<V> {
        self.request(path, data, mode)
    }
    fn send(&self, object: &str, token: &str, md5: &str, len: u64, file: File) -> Result<()> {
        let lbs = net::json_body(
            self.http
                .get("https://wanproxy.127.net/lbs")
                .query("version", "1.0")
                .query("bucketname", BUCKET)
                .call()?,
        )?;
        let dest = destination(lbs["upload"][0].as_str().context("没有上传服务器")?, object)?;
        let response = self
            .http
            .post(dest.as_str())
            .timeout(Duration::from_secs(200))
            .set("x-nos-token", token)
            .set("Content-MD5", md5)
            .set("Content-Type", "audio/mpeg")
            .set("Content-Length", &len.to_string())
            .send(file)?;
        ensure!(response.status() / 100 == 2, "云盘传输失败");
        Ok(())
    }
}

fn song_id(v: &V) -> Result<u64> {
    v.as_u64()
        .or_else(|| v.as_str()?.parse().ok())
        .context("没有收到有效的云盘曲目编号")
}
fn need_upload(v: &V) -> Result<bool> {
    match v {
        V::Bool(b) => Ok(*b),
        _ => match v
            .to_string()
            .trim_matches('"')
            .to_ascii_lowercase()
            .as_str()
        {
            "1" | "true" | "yes" => Ok(true),
            "0" | "false" | "no" => Ok(false),
            _ => anyhow::bail!("无法确认云端是否已有歌曲"),
        },
    }
}
fn text<'a>(v: &'a V, fallback: &'a str) -> &'a str {
    v.as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(fallback)
}

fn upload(service: &impl UploadService, path: &Path, track: &V) -> Result<V> {
    ensure!(
        audio(path) && track["local"] == true,
        "请选择已导入的本地音频"
    );
    let mut file = File::open(path)?;
    let meta = file.metadata()?;
    let size = meta.len();
    ensure!(meta.is_file() && size > 0, "无效的音频文件");
    let mut hash = Md5::new();
    ensure!(
        std::io::copy(&mut file, &mut hash)? == size,
        "音频文件已变化"
    );
    let digest = hex::encode(hash.finalize());
    let stem = path.file_stem().context("无效文件名")?.to_string_lossy();
    let normalized = stem.replace(char::is_whitespace, "").replace('.', "_");
    let ext = path
        .extension()
        .context("无效音频扩展名")?
        .to_string_lossy()
        .to_ascii_lowercase();
    let call = |route: &str, body: V, mode: &str| -> Result<V> {
        let data = checked(service.call(route, body, mode)?)?;
        ensure!(data["code"] == 200, "云盘操作未完成");
        Ok(data)
    };
    let check = call(
        "/api/cloud/upload/check",
        json!({
            "bitrate":BITRATE,"ext":"","length":size,"md5":digest,"songId":"0","version":1
        }),
        "e",
    )?;
    let should_upload = need_upload(&check["needUpload"])?;
    let id = song_id(&check["songId"])?;
    let mut data = json!({"bucket":"","ext":ext,
        "filename":if normalized.is_empty(){"music"}else{&normalized},
        "local":false,"nos_product":3,"type":"audio","md5":digest});
    let metadata = call(TOKEN, data.clone(), "e")?;
    let resource = &metadata["result"]["resourceId"];
    ensure!(
        resource.as_u64().is_some() || !text(resource, "").is_empty(),
        "没有获得云盘资源编号"
    );
    if should_upload {
        // The second token only authorizes the upload. Keep the EAPI resource
        // identifier from the first request for metadata registration.
        data["bucket"] = json!(BUCKET);
        let auth = call(TOKEN, data, "w-empty")?;
        let token = text(&auth["result"]["token"], "");
        let object = text(&auth["result"]["objectKey"], "");
        ensure!(
            !token.is_empty() && !object.is_empty(),
            "未获得云盘上传权限"
        );
        ensure!(file.metadata()?.len() == size, "音频文件已变化");
        file.rewind()?;
        service.send(object, token, &digest, size, file)?;
    }
    let result = call(
        "/api/upload/cloud/info/v2",
        json!({
           "md5":digest,"songid":id,"filename":path.file_name().context("无效文件名")?.to_string_lossy(),
           "song":text(&track["name"],&stem),"album":text(&track["al"]["name"],"未知专辑"),
           "artist":text(&track["ar"][0]["name"],"未知艺术家"),"bitrate":BITRATE,"resourceId":resource
        }),
        "e",
    )?;
    let id = song_id(&result["songId"])?;
    ensure!(id > 0, "云盘没有返回有效歌曲");
    call("/api/cloud/pub/v2", json!({"songid":id}), "e")
}

impl Library {
    pub fn upload(&self, net: &Net, key: &str) -> Result<V> {
        let file = self.file(key)?;
        let track = self
            .tracks
            .lock()
            .unwrap()
            .get(key)
            .context("歌曲已从本地移除")?
            .clone();
        upload(net, &file, &track)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, fs, io::Read};
    struct Mock {
        upload: V,
        calls: RefCell<Vec<String>>,
    }
    impl UploadService for Mock {
        fn call(&self, path: &str, body: V, mode: &str) -> Result<V> {
            self.calls.borrow_mut().push(path.to_string());
            assert!(net::allowed(path));
            match path {
                "/api/cloud/upload/check" => {
                    assert_eq!(mode, "e");
                    assert_eq!(body["md5"], "900150983cd24fb0d6963f7d28e17f72");
                    assert_eq!(body["length"], 3);
                    Ok(json!({"code":200,"songId":"381","needUpload":self.upload}))
                }
                TOKEN => {
                    assert_eq!(body["ext"], "flac");
                    assert_eq!(body["filename"], "Morning_light");
                    if body["bucket"] == BUCKET {
                        assert_eq!(mode, "w-empty");
                        Ok(
                            json!({"code":200,"result":{"token":"upload","objectKey":"abc/123","resourceId":"transfer"}}),
                        )
                    } else {
                        assert_eq!(mode, "e");
                        Ok(json!({"code":200,"result":{"resourceId":"metadata"}}))
                    }
                }
                "/api/upload/cloud/info/v2" => {
                    assert_eq!(body["resourceId"], "metadata");
                    assert_eq!(body["songid"], 381);
                    assert_eq!(body["filename"], "Morning. light.FLAC");
                    assert_eq!(body["album"], "未知专辑");
                    assert_eq!(body["artist"], "测试");
                    Ok(json!({"code":200,"songId":"743"}))
                }
                "/api/cloud/pub/v2" => {
                    assert_eq!(body["songid"], 743);
                    Ok(json!({"code":200}))
                }
                _ => panic!("unexpected {path}"),
            }
        }
        fn send(&self, key: &str, token: &str, md5: &str, len: u64, mut file: File) -> Result<()> {
            self.calls.borrow_mut().push("NOS".into());
            assert_eq!(key, "abc/123");
            assert_eq!(token, "upload");
            assert_eq!(len, 3);
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes)?;
            assert_eq!(bytes, b"abc");
            assert_eq!(hex::encode(Md5::digest(&bytes)), md5);
            Ok(())
        }
    }
    #[test]
    fn cloud_upload_and_reuse() -> Result<()> {
        let dir = std::env::temp_dir().join(format!("kotobuki-cloud-{}", rand::random::<u64>()));
        fs::create_dir(&dir)?;
        let path = dir.join("Morning. light.FLAC");
        fs::write(&path, b"abc")?;
        let t = json!({"local":true,"ar":[{"name":"测试"}]});
        for (v, send) in [
            (json!(true), true),
            (json!("1"), true),
            (json!(0), false),
            (json!("false"), false),
        ] {
            let mock = Mock {
                upload: v,
                calls: RefCell::default(),
            };
            upload(&mock, &path, &t)?;
            let calls = mock.calls.borrow();
            assert_eq!(calls.iter().any(|s| s == "NOS"), send);
            assert_eq!(calls.len(), if send { 6 } else { 4 });
        }
        let mock = Mock {
            upload: V::Null,
            calls: RefCell::default(),
        };
        assert!(upload(&mock, &path, &t).is_err());
        assert_eq!(mock.calls.borrow().len(), 1);
        fs::write(&path, [])?;
        assert!(upload(&mock, &path, &t).is_err());
        assert_eq!(mock.calls.borrow().len(), 1);
        fs::remove_file(&path)?;
        fs::remove_dir(&dir)?;
        Ok(())
    }
    #[test]
    fn cloud_object_is_one_path_segment() -> Result<()> {
        let dest = destination("http://upload.127.net/", "path/name?x#y")?;
        assert_eq!(dest.scheme(), "https");
        assert_eq!(dest.path(), format!("/{BUCKET}/path%2Fname%3Fx%23y"));
        assert_eq!(dest.query(), Some("offset=0&complete=true&version=1.0"));
        assert!(destination("https://example.com", "other").is_err());
        Ok(())
    }
}
