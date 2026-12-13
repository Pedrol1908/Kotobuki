//! Direct transport corresponding to MeloXDesktop/Core/Networking/NeteaseDirectClient.swift.
use aes::{
    cipher::{block_padding::Pkcs7, BlockEncrypt, BlockEncryptMut, KeyInit, KeyIvInit},
    Aes128,
};
use anyhow::{anyhow, bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use md5::{Digest, Md5};
use num_bigint::BigUint;
use rand::{distributions::Alphanumeric, Rng};
use serde_json::{json, Value as V};
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use url::Url;
use windows::{
    core::PCWSTR,
    Win32::{
        Foundation::{LocalFree, HLOCAL},
        Security::Cryptography::*,
    },
};

const SITE: &str = "https://music.163.com";
const WEB_UA:&str="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const PUBLIC_KEY:&str="MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB";
pub const API: &str = include_str!(concat!(env!("OUT_DIR"), "/api.txt"));
type Jar = BTreeMap<String, String>;

fn secret(data: &[u8], protect: bool) -> Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len().try_into()?,
        pbData: data.as_ptr().cast_mut(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe {
        if protect {
            CryptProtectData(
                &input,
                PCWSTR::null(),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )?
        } else {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )?
        }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(out.pbData.cast())));
        Ok(bytes)
    }
}
pub fn save(path: &Path, bytes: &[u8]) -> Result<()> {
    let stage = path.with_extension(format!("{}.tmp", rand::random::<u64>()));
    if let Err(err) = fs::write(&stage, bytes).and_then(|()| fs::rename(&stage, path)) {
        let _ = fs::remove_file(&stage);
        return Err(err.into());
    }
    Ok(())
}
fn cookie(jar: &Jar) -> String {
    jar.iter()
        .filter(|(_, v)| !v.contains(['\n', '\r', ';']))
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ")
}
fn receive(jar: &mut Jar, r: &ureq::Response) {
    for c in r.all("set-cookie") {
        if let Some((name, val)) = c.split(';').next().unwrap_or_default().split_once('=') {
            if !name.is_empty() && !val.is_empty() {
                jar.insert(name.trim().to_string(), val.to_string());
            }
        }
    }
}
fn now() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}
fn random(n: usize) -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(n)
        .map(char::from)
        .collect()
}
fn eapi(path: &str, data: &V) -> String {
    let md = hex::encode(Md5::digest(format!("nobody{path}use{data}md5forencrypt")));
    let mut buf = format!("{path}-36cd479b6b5-{data}-36cd479b6b5-{md}").into_bytes();
    let padding = 16 - buf.len() % 16;
    buf.resize(buf.len() + padding, padding as u8);
    let cipher = Aes128::new(b"e82ckenh8dichen8".into());
    for block in buf.as_chunks_mut::<16>().0 {
        cipher.encrypt_block(block.into())
    }
    hex::encode_upper(buf)
}
fn weapi(data: &V, key: &str) -> Result<(String, String)> {
    fn pass(data: &str, key: &[u8]) -> Result<String> {
        let aes = cbc::Encryptor::<Aes128>::new_from_slices(key, b"0102030405060708")
            .map_err(|_| anyhow!("加密参数无效"))?;
        Ok(B64.encode(aes.encrypt_padded_vec_mut::<Pkcs7>(data.as_bytes())))
    }
    let modulus = BigUint::from_bytes_be(&B64.decode(PUBLIC_KEY)?[29..157]);
    let k = BigUint::from_bytes_le(key.as_bytes()).modpow(&65537u32.into(), &modulus);
    let first = pass(&data.to_string(), b"0CoJUm6Qyw8W8jud")?;
    Ok((pass(&first, key.as_bytes())?, format!("{k:0256x}")))
}
// A numeric room ID can exceed JavaScript's integer precision. Keep it
// lossless when passing API responses through the WebView JSON bridge.
fn preserve_room_id(mut v: V) -> V {
    if let Some(id) = v.pointer_mut("/data/roomInfo/roomId") {
        if id.is_number() {
            *id = V::String(id.to_string());
        }
    }
    v
}

pub fn allowed(path: &str) -> bool {
    if path == "/api/artist/list" {
        return true;
    }
    API.lines().filter(|s| s.len() > 5).any(|s| {
        s == path
            || ((s.ends_with('/') || s.ends_with('_'))
                && path
                    .strip_prefix(s)
                    .is_some_and(|id| !id.is_empty() && id.bytes().all(|c| c.is_ascii_digit())))
    })
}
pub fn trusted(url: &str, domains: &[&str]) -> Result<Url> {
    let u = Url::parse(url)?;
    let domain = u.domain().unwrap_or_default();
    ensure!(
        u.scheme() == "https"
            && u.port().is_none()
            && u.username().is_empty()
            && u.password().is_none()
            && domains
                .iter()
                .any(|d| domain == *d || domain.ends_with(&format!(".{d}"))),
        "非受信任的媒体地址"
    );
    Ok(u)
}
pub fn media_url(url: &str) -> Result<String> {
    let url = url.replacen("http://", "https://", 1);
    trusted(
        &url,
        &[
            "music.126.net",
            "music.163.com",
            "music.127.net",
            "music.netease.com",
            "music.qq.com",
            "qqmusic.qq.com",
            "itunes.apple.com",
            "mzstatic.com",
        ],
    )?;
    Ok(url)
}
pub struct Net {
    pub http: ureq::Agent,
    auth: Mutex<Jar>,
    pending: Mutex<(String, Jar)>,
    file: PathBuf,
    device: String,
}
pub fn checked(d: V) -> Result<V> {
    match d["code"].as_i64().unwrap_or(200) {
        200 | 201 => Ok(d),
        301 | 302 | 401 => bail!("请先登录网易云音乐"),
        code => bail!(
            "{} ({code})",
            d["msg"]
                .as_str()
                .or(d["message"].as_str())
                .unwrap_or("服务暂不可用")
        ),
    }
}
pub fn json_body(r: ureq::Response) -> Result<V> {
    let mut buf = Vec::new();
    r.into_reader()
        .take(24 * 1024 * 1024)
        .read_to_end(&mut buf)?;
    ensure!(!buf.is_empty(), "音乐服务返回空响应");
    serde_json::from_slice(&buf).context("音乐服务没有返回有效数据")
}
impl Net {
    pub fn new(dir: &Path) -> Result<Self> {
        let file = dir.join("account.dpapi");
        let jar = fs::read(&file)
            .ok()
            .and_then(|d| secret(&d, false).ok())
            .and_then(|d| serde_json::from_slice(&d).ok())
            .unwrap_or_default();
        let tls = native_tls::TlsConnector::builder().build()?;
        let http = ureq::AgentBuilder::new()
            .tls_connector(Arc::new(tls))
            .timeout_connect(Duration::from_secs(8))
            .timeout_read(Duration::from_secs(25))
            .timeout_write(Duration::from_secs(45))
            .redirects(0)
            .user_agent(WEB_UA)
            .build();
        Ok(Self {
            http,
            auth: Mutex::new(jar),
            pending: Mutex::default(),
            file,
            device: hex::encode_upper(rand::random::<[u8; 26]>()),
        })
    }
    pub fn logged_in(&self) -> bool {
        self.auth.lock().unwrap().contains_key("MUSIC_U")
    }
    pub fn logout(&self) -> Result<V> {
        if self.file.exists() {
            fs::remove_file(&self.file)?
        }
        self.auth.lock().unwrap().clear();
        *self.pending.lock().unwrap() = Default::default();
        Ok(json!(true))
    }
    pub fn login(&self, jar: Jar) -> Result<V> {
        ensure!(
            jar.get("MUSIC_U").is_some_and(|s| !s.is_empty()),
            "未取得网易云登录状态"
        );
        let r = self
            .http
            .get(&format!("{SITE}/api/w/nuser/account/get"))
            .set("Referer", SITE)
            .set("x-os", "web")
            .set("Cookie", &cookie(&jar))
            .call()?;
        let d = checked(json_body(r)?)?;
        ensure!(d["account"]["id"].as_u64().unwrap_or(0) > 0, "账号验证失败");
        save(&self.file, &secret(&serde_json::to_vec(&jar)?, true)?)?;
        *self.auth.lock().unwrap() = jar;
        Ok(d["profile"].clone())
    }
    pub fn qr(&self, key: &str) -> Result<V> {
        let mut pending = self.pending.lock().unwrap();
        let (route, form) = if key.is_empty() {
            *pending = Default::default();
            ("unikey", vec![("type", "3")])
        } else {
            ensure!(pending.0 == key, "请刷新二维码");
            ("client/login", vec![("type", "3"), ("key", key)])
        };
        let r = self
            .http
            .post(&format!("{SITE}/api/login/qrcode/{route}"))
            .set("Referer", &format!("{SITE}/"))
            .set("x-os", "web")
            .set("Cookie", &cookie(&pending.1))
            .send_form(&form)?;
        receive(&mut pending.1, &r);
        let d = json_body(r)?;
        if key.is_empty() {
            let k = d["unikey"]
                .as_str()
                .or(d["data"]["unikey"].as_str())
                .context("无法生成二维码，请使用官方网页登录")?;
            pending.0 = k.into();
            let url = Url::parse_with_params(&format!("{SITE}/login"), &[("codekey", k)])?;
            let svg = qrcode::QrCode::new(url.as_str())?
                .render::<qrcode::render::svg::Color>()
                .build();
            return Ok(
                json!({"key":k,"img":format!("data:image/svg+xml;base64,{}",B64.encode(svg))}),
            );
        }
        if d["code"] == 803 {
            self.login(pending.1.clone())?;
            *pending = Default::default()
        }
        Ok(json!({"code":d["code"]}))
    }
    pub fn request(&self, path: &str, body: V, mode: &str) -> Result<V> {
        ensure!(allowed(path) && body.is_object(), "未知接口");
        let web = mode.starts_with('w');
        let first = self.send(path, body.clone(), web, mode == "log");
        let response = match first {
            Err(e) if mode == "w-empty" && e.to_string() == "音乐服务返回空响应" => {
                self.send(path, body, false, false)
            }
            Err(_) if mode.ends_with('+') => self.send(path, body, !web, false),
            other => other,
        }?;
        Ok(if path.starts_with("/api/listen/together/") {
            preserve_room_id(response)
        } else {
            response
        })
    }
    fn send(&self, path: &str, mut data: V, web: bool, log: bool) -> Result<V> {
        let mut jar = self.auth.lock().unwrap().clone();
        let csrf = jar.get("__csrf").cloned().unwrap_or_default();
        let time = now();
        let response = if web {
            data["csrf_token"] = json!(csrf);
            let (params, enc) = weapi(&data, &random(16))?;
            let uid = hex::encode(rand::random::<[u8; 32]>());
            for (name, value) in [
                ("os", "pc"),
                ("appver", "3.1.17.204416"),
                ("deviceId", &self.device),
                ("__remember_me", "true"),
                ("ntes_kaola_ad", "1"),
                ("WEVNSM", "1.0.0"),
                ("_ntes_nuid", &uid),
                ("_ntes_nnid", &format!("{uid},{time}")),
                (
                    "WNMCID",
                    &format!("{}.{time}.01.0", random(6).to_lowercase()),
                ),
                (
                    "osver",
                    "Microsoft-Windows-10-Professional-build-19045-64bit",
                ),
                ("channel", "netease"),
            ] {
                jar.entry(name.into()).or_insert_with(|| value.into());
            }
            jar.insert("NMTID".into(), hex::encode(rand::random::<[u8; 16]>()));
            self.http
                .post(&format!("{SITE}{}", path.replacen("/api/", "/weapi/", 1)))
                .set("Referer", SITE)
                .set("Cookie", &cookie(&jar))
                .send_form(&[("params", &params), ("encSecKey", &enc)])?
        } else {
            let mut header = json!({"os":"ios","appver":"9.0.90","osver":"18.0","channel":"distribution",
                "requestId":format!("{time}_{:04}",rand::thread_rng().gen_range(0..10000)),"__csrf":csrf,"buildver":(time/1000).to_string()});
            if let Some(token) = jar.get("MUSIC_U") {
                header["MUSIC_U"] = json!(token);
                header["deviceId"] = json!(self.device);
                header["versioncode"] = json!("140");
                header["resolution"] = json!("1920x1080");
            }
            if log {
                header["os"] = json!("osx")
            }
            if matches!(
                path,
                "/api/playlist/subscribe" | "/api/playlist/unsubscribe"
            ) {
                let swift =
                    include_str!("../../MeloXDesktop/Core/Networking/NeteaseDirectClient.swift");
                if let Some(c) = swift
                    .split("static let checkToken = \"")
                    .nth(1)
                    .and_then(|x| x.split('"').next())
                {
                    header["X-antiCheatToken"] = json!(c);
                    if path.ends_with("/subscribe") {
                        data["checkToken"] = json!(c)
                    }
                }
            }
            data["header"] = header;
            data["e_r"] = json!(false);
            let domain = if log { "clientlog" } else { "interface" };
            let params = eapi(path, &data);
            self.http
                .post(&format!(
                    "https://{domain}.music.163.com{}",
                    path.replacen("/api/", "/eapi/", 1)
                ))
                .set("Referer", SITE)
                .set("Cookie", &cookie(&jar))
                .set(
                    "User-Agent",
                    "NeteaseMusic 9.0.90/5038 (iPhone; iOS 16.2; zh_CN)",
                )
                .send_form(&[("params", &params)])?
        };
        json_body(response)
    }
    pub fn audio(&self, url: &str, range: Option<&str>) -> Result<ureq::Response> {
        let mut url = media_url(url)?;
        for _ in 0..5 {
            let mut req = self.http.get(&url);
            if url.contains("music.126.net") {
                req = req.set("Referer", SITE)
            }
            if let Some(r) = range {
                req = req.set("Range", r)
            }
            let res = req
                .call()
                .map_err(|_| anyhow!("音频地址已过期或当前地区不可播放"))?;
            if !(300..400).contains(&res.status()) {
                return Ok(res);
            }
            let dest = Url::parse(&url)?.join(res.header("location").context("跳转地址无效")?)?;
            url = media_url(dest.as_str())?;
        }
        bail!("跳转次数过多")
    }
    pub fn external(&self, p: &V) -> Result<V> {
        let raw = p["url"].as_str().context("缺少音源地址")?;
        let url = trusted(
            raw,
            &[
                "itunes.apple.com",
                "qq.com",
                "gtimg.com",
                "gtimg.cn",
                "cdn-go.cn",
                "qpic.cn",
                "idqqimg.cn",
            ],
        )?;
        let req = if p["method"] == "POST" {
            self.http.post(url.as_str())
        } else {
            self.http.get(url.as_str())
        };
        let mut req = req;
        if let Some(headers) = p["headers"].as_object() {
            for (k, v) in headers {
                if matches!(
                    k.to_ascii_lowercase().as_str(),
                    "referer" | "origin" | "content-type" | "accept" | "user-agent" | "cookie"
                ) {
                    req = req.set(k, v.as_str().unwrap_or(""));
                }
            }
        }
        let r = if p["method"] == "POST" {
            let body = p["body"].as_str().unwrap_or_default();
            if p["bodyEncoding"] == "base64" {
                req.send_bytes(&B64.decode(body)?)?
            } else {
                req.send_string(body)?
            }
        } else {
            req.call()?
        };
        let mut result = json!({"status":r.status(),"headers":{},"body":""});
        let mut buffer = Vec::new();
        r.into_reader().take(8388609).read_to_end(&mut buffer)?;
        ensure!(buffer.len() <= 8388608, "音源响应过大");
        if p["responseEncoding"] == "base64" {
            result["bodyBase64"] = json!(B64.encode(buffer))
        } else {
            result["body"] = json!(String::from_utf8_lossy(&buffer))
        }
        Ok(result)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_service_destinations() {
        assert!(allowed("/api/search/get"));
        assert!(allowed("/api/v1/album/42"));
        assert!(!allowed("/api/v1/album/../123"));
        assert!(!allowed("/api/admin"));
        assert!(media_url("http://m7.music.126.net/x").is_ok());
        for bad in [
            "https://evilmusic.126.net/",
            "http://localhost:80",
            "https://music.126.net@127.0.0.1/",
            "file:///C:/",
        ] {
            assert!(media_url(bad).is_err())
        }
    }
    #[test]
    fn listen_together_routes_and_room_id() {
        for route in [
            "room/create",
            "room/check",
            "status/get",
            "play/invitation/accept",
            "end/v2",
            "heartbeat",
            "sync/playlist/get",
            "play/command/report",
            "sync/list/command/report",
        ] {
            assert!(allowed(&format!("/api/listen/together/{route}")), "{route}");
        }
        let payload = json!({"code":200,"data":{"roomInfo":{"roomId":987654321987654321u64}}});
        let result = preserve_room_id(payload);
        assert_eq!(result["data"]["roomInfo"]["roomId"], "987654321987654321");
    }
    #[test]
    fn storage_is_user_bound() {
        let a = secret(b"test", true).unwrap();
        assert_ne!(a, b"test");
        assert_eq!(secret(&a, false).unwrap(), b"test");
    }
    #[test]
    fn crypto_lengths() {
        let (p, k) = weapi(&json!({}), "0123456789abcdef").unwrap();
        assert_eq!(k.len(), 256);
        assert_eq!(p.len(), 44);
        assert_eq!(eapi("/api/test", &json!({})).len() % 32, 0);
    }
}
