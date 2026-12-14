use crate::{
    desktop,
    library::{valid_id, Library},
    net::{self, Net},
    sources,
};
use anyhow::{anyhow, bail, ensure, Context, Result};
use serde_json::{json, Value as V};
use std::{
    fs,
    io::{Cursor, Read, Seek, SeekFrom},
    path::PathBuf,
    sync::Arc,
    thread,
};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};

pub struct App {
    pub dir: PathBuf,
    pub net: Arc<Net>,
    pub library: Library,
    pub test: bool,
}
type Reply = Response<Box<dyn Read + Send>>;
fn hdr(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).unwrap()
}
fn bytes(data: impl Into<Vec<u8>>, mime: &str) -> Reply {
    Response::from_data(data)
        .with_header(hdr("Content-Type", mime))
        .boxed()
}
fn arg<'a>(params: &'a V, name: &str) -> &'a str {
    params[name].as_str().unwrap_or_default()
}
fn range_header(s: &str, size: u64) -> Result<(u64, u64)> {
    let (a, b) = s
        .strip_prefix("bytes=")
        .and_then(|x| x.split_once('-'))
        .context("range")?;
    ensure!(size > 0, "range");
    let (a, b) = if a.is_empty() {
        (size.saturating_sub(b.parse()?), size - 1)
    } else {
        (
            a.parse()?,
            if b.is_empty() {
                size - 1
            } else {
                b.parse::<u64>()?.min(size - 1)
            },
        )
    };
    ensure!(a <= b, "range");
    Ok((a, b))
}
impl App {
    fn rpc(&self, p: V) -> Result<V> {
        let key = arg(&p, "id");
        let net = &self.net;
        let state = self.dir.join("player.json");
        let attempt = || {
            p["attempt"]
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .context("登录窗口已关闭")
        };
        match arg(&p, "op") {
            "init" => Ok(
                json!({"state":fs::read(state).ok().and_then(|b|serde_json::from_slice::<V>(&b).ok()),
                "tracks":self.library.list(),"sources":sources::list(&self.dir),"logged":net.logged_in(),"version":env!("CARGO_PKG_VERSION"),"textPV":crate::pv::load(&self.dir).is_some(),"lowPower":desktop::low_power()}),
            ),
            "save" => {
                net::save(&state, &serde_json::to_vec(&p["state"])?)?;
                Ok(json!(true))
            }
            "api" => net.request(arg(&p, "path"), p["data"].clone(), arg(&p, "mode")),
            "lyricsSource" => crate::lyric_sources::fetch(net, &p),
            "installSource" => {
                let files = desktop::pick(false)?;
                if let Some(file) = files.first() {
                    sources::install(&self.dir, file)
                } else {
                    Ok(V::Null)
                }
            }
            "removeSource" => sources::remove(&self.dir, key),
            "provider" => {
                if key.starts_with('x') {
                    sources::Package::open(&self.dir, key)?.allow(arg(&p["request"], "url"))?
                }
                net.external(&p["request"])
            }
            "beginLogin" => Ok(net.begin_login(p["web"] == true)),
            "loginStep" => net.login_step(attempt()?),
            "commitLogin" => net.commit_login(attempt()?),
            "cancelLogin" => {
                net.cancel_login(attempt()?);
                Ok(V::Null)
            }
            "restoreAccount" => net.restore_account(),
            "logout" => net.logout(),
            "match" => {
                ensure!(arg(&p, "fp").len() < 60000, "无效的音频指纹");
                let r = net
                    .http
                    .get("https://interface.music.163.com/api/music/audio/match")
                    .query("sessionId", "0123456789abcdef")
                    .query("algorithmCode", "shazam_v2")
                    .query("duration", arg(&p, "duration"))
                    .query("rawdata", arg(&p, "fp"))
                    .query("times", "1")
                    .query("decrypt", "1")
                    .call()?;
                net::checked(net::json_body(r)?)
            }
            "list" => Ok(self.library.list()),
            "scan" => self.library.scan(desktop::pick(p["folder"] == true)?),
            "refreshLocal" => self.library.refresh(),
            "cancelScan" => Ok(self.library.cancel_scan()),
            "removedLocal" => Ok(self.library.removed()),
            "revealLocal" if !self.test => {
                let path = self.library.file(key)?;
                desktop::open(&path.parent().context("找不到文件夹")?.to_string_lossy())?;
                Ok(V::Null)
            }
            "setRemoved" => {
                let ids = p["ids"]
                    .as_array()
                    .context("请选择歌曲")?
                    .iter()
                    .filter_map(V::as_str)
                    .collect::<Vec<_>>();
                self.library.set_removed(&ids, p["removed"] == true)
            }
            "importLyrics" => self
                .library
                .attach_lyrics(key, desktop::pick_lyrics()?.first()),
            "localCollection" => self.library.collection(p.get("value")),
            "remove" => self.library.remove(key),
            "prepareDownload" => self.library.prepare_download(key),
            "download" if self.test => self.library.sample_download(
                p["track"].clone(),
                arg(&p, "level"),
                arg(&p, "request"),
                &self.dir.join("自检.wav"),
            ),
            "download" => self.library.download(
                net,
                p["track"].clone(),
                arg(&p, "level"),
                arg(&p, "request"),
            ),
            "repairDownloads" => self.library.repair_downloads(),
            "upload" if !self.test => self.library.upload(net, key),
            "jobs" => Ok(self.library.jobs()),
            "cancel" => Ok(json!(self.library.cancel(key, arg(&p, "request")))),
            "lowPower" => Ok(json!(desktop::low_power())),
            "volume" if self.test && p["value"].is_number() => bail!("自检禁止修改系统音量"),
            "volume" => Ok(json!(desktop::volume(p["value"].as_f64())?)),
            "open" => {
                let dest = match key {
                    "folder" => self.library.music.to_string_lossy().into_owned(),
                    "upstream" => "https://github.com/youshen2/MeloX".into(),
                    "releases" => "https://github.com/Pedrol1908/Kotobuki/releases".into(),
                    "source" => "https://github.com/Pedrol1908/Kotobuki".into(),
                    "terms" => "https://st.music.163.com/official-terms/service".into(),
                    "privacy" => "https://st.music.163.com/official-terms/privacy".into(),
                    "children" => "https://st.music.163.com/official-terms/children".into(),
                    "sound" if !self.test => "ms-settings:sound".into(),
                    _ => bail!("未知地址"),
                };
                desktop::open(&dest)?;
                Ok(json!(true))
            }
            "installPV" if !self.test => {
                crate::pv::install(&self.dir)?;
                Ok(json!(true))
            }
            "updates" => {
                let list = net::json_body(
                    net.http
                        .get(
                            "https://api.github.com/repos/Pedrol1908/Kotobuki/releases?per_page=20",
                        )
                        .call()?,
                )?;
                let d = list.as_array().and_then(|rows| {
                    rows.iter().find(|d| {
                        d["tag_name"]
                            .as_str()
                            .is_some_and(|tag| tag.starts_with("windows-v"))
                            && d["draft"] != true
                            && d["assets"].as_array().is_some_and(|a| {
                                a.iter().any(|v| v["name"] == "Kotobuki-Windows-x64.exe")
                            })
                    })
                });
                let Some(d) = d else { return Ok(json!({})) };
                Ok(json!({"tag":d["tag_name"],"notes":d["body"]}))
            }
            "loginTestOnly" if self.test => {
                Ok(json!(std::env::args().any(|arg| arg == "--login-only")))
            }
            "test" if self.test => {
                net::save(
                    &self.dir.join("results.json"),
                    &serde_json::to_vec_pretty(&p["report"])?,
                )?;
                Ok(V::Null)
            }
            _ => bail!("未知操作"),
        }
    }
    fn media(&self, route: &str, range: Option<&str>) -> Result<Reply> {
        let mut headers = vec![hdr("Accept-Ranges", "bytes")];
        if let Some(id) = route.strip_prefix("file/") {
            let (mut f, path) = self.library.playback_file(id)?;
            let size = f.metadata()?.len();
            let mime = match path
                .extension()
                .unwrap()
                .to_string_lossy()
                .to_lowercase()
                .as_str()
            {
                "flac" => "audio/flac",
                "mp4" | "m4a" | "alac" => "audio/mp4",
                "aiff" | "aif" => "audio/aiff",
                "wv" => "audio/x-wavpack",
                "ape" => "audio/ape",
                "aac" => "audio/aac",
                "ogg" | "opus" => "audio/ogg",
                "wav" => "audio/wav",
                "webm" => "audio/webm",
                _ => "audio/mpeg",
            };
            headers.push(hdr("Content-Type", mime));
            let (status, len) = if let Some(r) = range {
                let Ok((start, end)) = range_header(r, size) else {
                    return Ok(Response::empty(416)
                        .with_header(hdr("Content-Range", &format!("bytes */{size}")))
                        .boxed());
                };
                f.seek(SeekFrom::Start(start))?;
                headers.push(hdr("Content-Range", &format!("bytes {start}-{end}/{size}")));
                (206, end - start + 1)
            } else {
                (200, size)
            };
            return Ok(Response::new(
                StatusCode(status),
                headers,
                f.take(len),
                Some(len as usize),
                None,
            )
            .boxed());
        }
        let params = route.split_once('?').context("url")?.1;
        let url = url::form_urlencoded::parse(params.as_bytes())
            .find(|(k, _)| k == "url")
            .context("url")?
            .1;
        let r = self.net.audio(&url, range)?;
        let status = r.status();
        let len = r.header("Content-Length").and_then(|x| x.parse().ok());
        for name in ["Content-Type", "Content-Range"] {
            if let Some(v) = r.header(name) {
                if let Ok(h) = Header::from_bytes(name.as_bytes(), v.as_bytes()) {
                    headers.push(h)
                }
            }
        }
        Ok(Response::new(StatusCode(status), headers, r.into_reader(), len, None).boxed())
    }
    fn route(&self, req: &mut Request, base: &str, host: &str) -> Result<Reply> {
        ensure!(
            req.headers()
                .iter()
                .any(|h| h.field.equiv("Host") && h.value.as_str() == host),
            "host"
        );
        let route = req.url().strip_prefix(base).context("session")?.to_string();
        if req.method() == &Method::Post && matches!(route.as_str(), "rpc" | "beatnet") {
            ensure!(
                req.headers()
                    .iter()
                    .any(|h| h.field.equiv("X-Kotobuki") && h.value.as_str() == "1"),
                "origin"
            );
            if route == "beatnet" {
                let len = req.body_length().context("missing PCM size")?;
                ensure!(
                    (4..=crate::beatnet::MAX_BYTES).contains(&len) && len.is_multiple_of(4),
                    "PCM length"
                );
                let mut buffer = vec![0; len];
                req.as_reader().read_exact(&mut buffer)?;
                let result = crate::beatnet::analyze(&buffer)?;
                return Ok(bytes(serde_json::to_vec(&result)?, "application/json"));
            }
            let res = serde_json::from_reader(req.as_reader().take(32 * 1024 * 1024))
                .map_err(Into::into)
                .and_then(|v| self.rpc(v));
            let body = match res {
                Ok(v) => json!({"ok":v}),
                Err(e) => json!({"error":format!("{e}")}),
            };
            return Ok(bytes(
                serde_json::to_vec(&body)?,
                "application/json; charset=utf-8",
            ));
        }
        ensure!(matches!(req.method(), Method::Get | Method::Head), "method");
        let path = route.split('?').next().unwrap_or_default();
        let js = "text/javascript; charset=utf-8";
        let reply = match path {
            "" => bytes(
                include_bytes!("../ui/index.html"),
                "text/html; charset=utf-8",
            ),
            "style.css" => bytes(include_bytes!("../ui/style.css"), "text/css"),
            "floating.html" => bytes(
                include_bytes!("../ui/floating.html"),
                "text/html; charset=utf-8",
            ),
            "floating.css" => bytes(include_bytes!("../ui/floating.css"), "text/css"),
            "floating.js" => bytes(include_bytes!("../ui/floating.js"), js),
            "curves.js" => bytes(include_bytes!(concat!(env!("OUT_DIR"),"/curves.js")),js),
            "equalizer.js" => bytes(include_bytes!("../ui/equalizer.js"),js),
            "playback-controls.js" => bytes(include_bytes!("../ui/playback-controls.js"),js),
            "lyric-extras.js" => bytes(include_bytes!("../ui/lyric-extras.js"), js),
            "lyric-sources.js" => bytes(include_bytes!("../ui/lyric-sources.js"), js),
            "floating-probe.js" if self.test => bytes(include_bytes!("../tests/floating.js"), js),
            "app.js" => bytes(include_bytes!("../ui/app.js"), js),
            "notices.txt" => bytes(
                include_bytes!("../licenses/NOTICES.txt"),
                "text/plain; charset=utf-8",
            ),
            "recognition-worklet.js" => bytes(include_bytes!("../ui/recognition-worklet.js"), js),
            "lyric-share.js" => bytes(include_bytes!("../ui/lyric-share.js"), js),
            "downloads.js" => bytes(include_bytes!("../ui/downloads.js"), js),
            "eva.js" => bytes(include_bytes!("../ui/eva.js"), js),
            "lyric-stage.js" => bytes(include_bytes!("../ui/lyric-stage.js"), js),
            "source-han-serif.otf" => bytes(
                &include_bytes!("../../MeloX/Resources/Fonts/SourceHanSerifCN-Heavy.otf")[..],
                "font/otf",
            ),
            "pv-host.js" => bytes(include_bytes!("../ui/pv-host.js"), js),
            "pv-viewer" => {
                ensure!(
                    req.headers().iter().any(|h| h.field.equiv("Sec-Fetch-Dest") && h.value.as_str() == "iframe"),
                    "frame only"
                );
                bytes(crate::pv::load(&self.dir).context("missing viewer")?, "text/html; charset=utf-8")
            }
            "motion.js" => bytes(include_bytes!("../ui/motion.js"), js),
            "backdrop.js" => bytes(include_bytes!("../ui/backdrop.js"), js),
            "meshes.bin" => bytes(
                include_bytes!("../../MeloXDesktop/Features/Player/Background/AppleMusicBackdrop/DesktopAppleMusicPinchMeshes.bin"),
                "application/octet-stream",
            ),
            "mix-plan.js" => bytes(include_bytes!("../ui/mix-plan.js"), js),
            "beatnet.js" => bytes(include_bytes!("../ui/beatnet.js"), js),
            "automix.js" => bytes(include_bytes!("../ui/automix.js"), js),
            "player.js" => bytes(include_bytes!("../ui/player.js"), js),
            "catalog.js" => bytes(include_bytes!("../ui/catalog.js"), js),
            "collection.js" => bytes(include_bytes!("../ui/collection.js"), js),
            "collection.css" => bytes(include_bytes!("../ui/collection.css"), "text/css"),
            "synced.js" => bytes(include_bytes!("../ui/synced.js"), js),
            "together.js" => bytes(include_bytes!("../ui/together.js"), js),
            "messages.js" => bytes(include_bytes!("../ui/messages.js"), js),
            "login.js" => bytes(include_bytes!("../ui/login.js"), js),
            "social.js" => bytes(include_bytes!("../ui/social.js"), js),
            "launch.js" => bytes(include_bytes!("../ui/launch.js"), js),
            "song.js" => bytes(include_bytes!("../ui/song.js"), js),
            "test.js" if self.test => bytes(include_bytes!("../tests/smoke.js"), js),
            "logo.png" => bytes(
                include_bytes!(
                    "../../MeloXDesktop/Assets.xcassets/AppIcon.appiconset/AppIcon-256.png"
                ),
                "image/png",
            ),
            "fingerprint.js" => bytes(
                include_bytes!(concat!(env!("OUT_DIR"), "/fingerprint.js")),
                js,
            ),
            "wasm.js" => bytes(
                include_bytes!("../../MeloXDesktop/Resources/AudioFingerprint/afp.wasm.js"),
                js,
            ),
            "qq.js" => bytes(include_bytes!(concat!(env!("OUT_DIR"), "/qq-music.js")), js),
            "itunes.js" => bytes(
                include_bytes!(concat!(env!("OUT_DIR"), "/itunes-previews.js")),
                js,
            ),
            f if f.starts_with("custom/") => {
                ensure!(
                    req.headers()
                        .iter()
                        .any(|h| h.field.equiv("Sec-Fetch-Dest") && h.value.as_str() == "worker"),
                    "worker only"
                );
                bytes(sources::Package::open(&self.dir, &f[7..])?.worker()?, js)
            }
            f if f.starts_with("asset/") => {
                let (id, name) = f[6..].split_once('/').context("asset")?;
                let mime = if name.ends_with(".wav") {
                    "audio/wav"
                } else if name.ends_with(".flac") {
                    "audio/flac"
                } else {
                    "audio/mpeg"
                };
                bytes(sources::Package::open(&self.dir, id)?.asset(name)?, mime)
            }
            "stream" => {
                return self.media(
                    &route,
                    req.headers()
                        .iter()
                        .find(|h| h.field.equiv("Range"))
                        .map(|h| h.value.as_str()),
                )
            }
            f if f.starts_with("file/") => {
                return self.media(
                    f,
                    req.headers()
                        .iter()
                        .find(|h| h.field.equiv("Range"))
                        .map(|h| h.value.as_str()),
                )
            }
            f if f.starts_with("cover/") && valid_id(&f[6..]) => {
                let img = fs::read(self.dir.join(format!("{}.img", &f[6..])))?;
                let mime = if img.starts_with(b"\x89PNG") {
                    "image/png"
                } else if img.starts_with(b"RIFF") {
                    "image/webp"
                } else {
                    "image/jpeg"
                };
                Response::new(
                    StatusCode(200),
                    vec![hdr("Content-Type", mime)],
                    Cursor::new(img.clone()),
                    Some(img.len()),
                    None,
                )
                .boxed()
            }
            _ => bail!("路径不存在"),
        };
        Ok(reply)
    }
}
pub fn start(app: Arc<App>) -> Result<String> {
    let server = Arc::new(Server::http(("127.0.0.1", 0)).map_err(|e| anyhow!("{e}"))?);
    let host = server.server_addr().to_string();
    let prefix = format!("/{}/", hex::encode(rand::random::<[u8; 24]>()));
    let address = format!("http://{host}{prefix}");
    for _ in 0..12 {
        let (app, server, prefix, host) =
            (app.clone(), server.clone(), prefix.clone(), host.clone());
        thread::spawn(move || {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            }
            for mut req in server.incoming_requests() {
                let worker = req
                    .url()
                    .strip_prefix(&prefix)
                    .is_some_and(|s| s.starts_with("custom/"));
                let policy = if req
                    .url()
                    .strip_prefix(&prefix)
                    .is_some_and(|s| s.split('?').next() == Some("pv-viewer"))
                {
                    "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'"
                } else if worker {
                    "default-src 'none'; connect-src 'none'; worker-src 'none'; script-src 'none'"
                } else {
                    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'"
                };
                let response = app
                    .route(&mut req, &prefix, &host)
                    .unwrap_or_else(|_| Response::empty(404).boxed());
                let response = response
                    .with_header(hdr("Referrer-Policy", "no-referrer"))
                    .with_header(hdr("Cache-Control", "no-store"))
                    .with_header(hdr("X-Content-Type-Options", "nosniff"))
                    .with_header(hdr("Content-Security-Policy", policy));
                let _ = req.respond(response);
            }
        });
    }
    Ok(address)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn seek() {
        assert_eq!(range_header("bytes=5-", 10).unwrap(), (5, 9));
        assert_eq!(range_header("bytes=-3", 10).unwrap(), (7, 9));
        assert_eq!(range_header("bytes=0-16", 10).unwrap(), (0, 9));
        for s in ["bytes=-0", "bytes=10-", "bytes=6-4", "bytes=1-2,4-5"] {
            assert!(range_header(s, 10).is_err())
        }
    }
}
