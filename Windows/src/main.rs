#![windows_subsystem = "windows"]
mod beatnet;
mod desktop;
mod library;
mod lyric_sources;
mod net;
mod pv;
mod server;
mod sources;
use anyhow::{Context, Result};
use desktop::Kind;
use std::{env, fs, path::PathBuf, sync::Arc};
fn start(test: bool) -> Result<()> {
    let dir = if test {
        env::temp_dir().join("Kotobuki-Smoke")
    } else {
        PathBuf::from(env::var_os("LOCALAPPDATA").context("找不到本地应用目录")?).join("Kotobuki")
    };
    fs::create_dir_all(&dir)?;
    let music = if test {
        dir.join("Music")
    } else {
        PathBuf::from(env::var_os("USERPROFILE").context("缺少用户目录")?).join("Music/Kotobuki")
    };
    let net = Arc::new(net::Net::new(&dir)?);
    let library = library::Library::new(&dir, music)?;
    if test {
        let _ = fs::remove_file(dir.join("results.json"));
        let _ = fs::remove_file(dir.join("player.json"));
        let _ = fs::remove_file(dir.join("collection.json"));
        let mut wav = b"RIFF".to_vec();
        wav.extend(64036u32.to_le_bytes());
        wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
        wav.extend(8000u32.to_le_bytes());
        wav.extend(16000u32.to_le_bytes());
        wav.extend(b"\x02\0\x10\0data");
        wav.extend(64000u32.to_le_bytes());
        for i in 0..32000 {
            wav.extend(((i as f32 * 0.3455752).sin().mul_add(500., 0.) as i16).to_le_bytes())
        }
        sources::fixture(&dir, &wav)?;
        let file = dir.join("自检.wav");
        fs::write(&file, &wav)?;
        let _ = fs::remove_file(dir.join("error.txt"));
        fs::write(
            file.with_extension("lrc"),
            "[00:00.00]开始\n[00:01.50]切换\n[00:03.00]结束",
        )?;
        // Two complete model windows to exercise merging, handoff and downbeats.
        let mut clicks = wav[..44].to_vec();
        let count = 22050u32 * 64;
        for (offset, value) in [
            (4, count * 2 + 36),
            (24, 22050),
            (28, 44100),
            (40, count * 2),
        ] {
            clicks[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
        }
        for i in 0..count {
            let p = (i % 11025) as i32;
            let v = (1800 - p).max(0) * 32767 / (if p / 55 % 2 == 1 { 1800 } else { -1800 });
            clicks.extend((v as i16).to_le_bytes());
        }
        let test_track = dir.join("BeatNet-120.wav");
        fs::write(&test_track, clicks)?;
        let mut fixtures = vec![file, test_track];
        for (suffix, data) in [
            (
                "aiff",
                include_bytes!("../tests/media/tone.aiff").as_slice(),
            ),
            ("m4a", include_bytes!("../tests/media/tone.m4a").as_slice()),
            ("wv", include_bytes!("../tests/media/tone.wv").as_slice()),
            (
                "ape",
                include_bytes!("../tests/media/silence.ape").as_slice(),
            ),
            (
                "flac",
                include_bytes!("../tests/media/tone.flac").as_slice(),
            ),
        ] {
            let path = dir.join(format!("Codec-{suffix}.{suffix}"));
            fs::write(&path, data)?;
            fixtures.push(path);
        }
        library.scan(fixtures)?;
    }
    let app = Arc::new(server::App {
        dir: dir.clone(),
        net: net.clone(),
        library,
        test,
    });
    let url = server::start(app)?;
    desktop::run(
        dir.clone(),
        url,
        net,
        if test { Kind::Test } else { Kind::Main },
    )?;
    if test {
        let result: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.join("results.json"))?)?;
        anyhow::ensure!(result["passed"] == true, "自检未通过");
    }
    Ok(())
}
fn main() {
    let test = env::args().any(|a| a == "--self-test");
    if test {
        let mut flags = String::from("--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding");
        if env::args().any(|a| a == "--reduce-motion") {
            flags.push_str(" --force-prefers-reduced-motion");
        }
        if env::args().any(|a| a == "--disable-webgl") {
            flags.push_str(" --disable-webgl");
        }
        env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", flags);
    }
    if let Err(e) = start(test) {
        if test {
            let _ = fs::write(
                env::temp_dir().join("Kotobuki-Smoke/error.txt"),
                format!("{e:#}"),
            );
        } else {
            desktop::show_error(&format!("无法启动 Kotobuki\n{e:#}"))
        }
        std::process::exit(1)
    }
}
