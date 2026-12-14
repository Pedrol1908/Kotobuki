use std::{
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
};

// Reuse the pinned desktop QRC tables, including the two non-standard S-box entries.
fn qrc_tables(out: &Path) {
    let path = "../MeloXDesktop/Core/Lyrics/QQMusicModifiedDES.swift";
    println!("cargo:rerun-if-changed={path}");
    let source = fs::read_to_string(path).unwrap();
    let mut generated = String::new();
    for (name, symbol, expected) in [
        ("rotations", "ROTATIONS", 16),
        ("initialPermutation", "IP", 64),
        ("finalPermutation", "FP", 64),
        ("keyPermutation", "PC1", 56),
        ("keyCompression", "PC2", 48),
        ("expansion", "EXPANSION", 48),
        ("functionPermutation", "P", 32),
        ("sBoxes", "S_BOXES", 512),
    ] {
        let pattern = format!("private static let {name} = [");
        let section = source
            .split_once(&pattern)
            .expect("Missing upstream QRC table")
            .1;
        let mut depth = 1;
        let end = section
            .find(|c| {
                match c {
                    '[' => depth += 1,
                    ']' => depth -= 1,
                    _ => {}
                }
                depth == 0
            })
            .expect("Incomplete QRC table");
        let text = &section[..end];
        let table: Vec<u8> = text
            .split(|c: char| !c.is_ascii_digit())
            .filter(|v| !v.is_empty())
            .map(|v| v.parse().unwrap())
            .collect();
        assert_eq!(table.len(), expected, "Upstream QRC table changed: {name}");
        generated.push_str(&format!("const {symbol}:[u8;{expected}]={table:?};\n"));
    }
    fs::write(out.join("qrc_tables.rs"), generated).unwrap();
}

// Preset values are extracted from the pinned Mac preferences at build time.
// Each curve starts with a preamp in dB, followed by ten band gains.
fn equalizer(out: &Path) {
    let source = "../MeloXDesktop/Core/Settings/Playback/AudioEqualizerPreferences.swift";
    println!("cargo:rerun-if-changed={source}");
    let swift = fs::read_to_string(source).unwrap();
    let mut frequencies = Vec::new();
    let mut curves = Vec::new();
    for line in swift
        .split_once("var centerFrequency: Double")
        .unwrap()
        .1
        .lines()
        .skip(1)
        .take_while(|line| line.trim() != "}")
    {
        if let Some((_, value)) = line
            .trim()
            .strip_prefix("case .")
            .and_then(|s| s.split_once(": "))
        {
            frequencies.push(value.replace('_', "").parse::<f32>().unwrap());
        }
    }
    assert_eq!(frequencies.len(), 10, "Expected ten audio bands");
    let data = swift.split_once("fileprivate var values:").unwrap().1;
    let mut lines = data.lines().map(str::trim);
    while let Some(label) = lines.next() {
        if label == "case .custom:" {
            break;
        }
        let Some(key) = label
            .strip_prefix("case .")
            .and_then(|s| s.strip_suffix(':'))
        else {
            continue;
        };
        assert!(key.chars().all(|c| c.is_ascii_alphanumeric()));
        let values = lines.next().unwrap().replace(['(', ')', '[', ']'], "");
        let values: Vec<i8> = values
            .split(',')
            .map(|n| n.trim().parse().unwrap())
            .collect();
        assert_eq!(values.len(), 11);
        assert!(
            (-12..=6).contains(&values[0]) && values[1..].iter().all(|n| (-12..=12).contains(n))
        );
        curves.push(format!("{key}:{values:?}"));
    }
    assert_eq!(
        curves.len(),
        15,
        "Desktop equalizer preset bank has changed"
    );
    let script = format!(
        "'use strict';\nconst eqFrequencies={frequencies:?};\nconst eqCurves={{{}}};\n",
        curves.join(",\n")
    );
    fs::write(out.join("curves.js"), script).unwrap();
}
// Use the exact SMS dialog bootstrap from the desktop/iOS login view.
// Only its four status messages are routed to the private WebView2 host.
fn login_script(out: &Path) {
    let path = "../MeloXShared/Account/NeteaseWebSignIn.swift";
    println!("cargo:rerun-if-changed={path}");
    let source = fs::read_to_string(path).unwrap();
    let script = source
        .split_once("private static let smsScript = \"\"\"")
        .and_then(|(_, tail)| tail.split_once("\"\"\""))
        .expect("Missing upstream SMS integration")
        .0;
    let bridge = "window.webkit.messageHandlers.neteaseSignIn.postMessage(state)";
    assert_eq!(script.matches(bridge).count(), 1);
    assert!(script.contains("location.origin !== 'https://music.163.com'"));
    fs::write(
        out.join("netease-sms.js"),
        script.replace(bridge, "window.chrome.webview.postMessage(state)"),
    )
    .unwrap();
}
fn main() {
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let home = PathBuf::from(env::var_os("CARGO_HOME").unwrap_or_else(|| {
        PathBuf::from(env::var_os("USERPROFILE").unwrap())
            .join(".cargo")
            .into_os_string()
    }));
    let loader = env::var_os("WEBVIEW2_LOADER")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            fs::read_dir(home.join("registry/src"))
                .unwrap()
                .flatten()
                .map(|d| {
                    d.path()
                        .join("webview2-com-sys-0.38.2/x64/WebView2Loader.dll")
                })
                .find(|p| p.exists())
                .expect("Set WEBVIEW2_LOADER to the x64 Microsoft WebView2Loader.dll")
        });
    fs::copy(loader, out.join("loader.dll")).unwrap();
    println!("cargo:rerun-if-env-changed=WEBVIEW2_LOADER");
    println!("cargo:rerun-if-changed=build.rs");
    qrc_tables(&out);
    equalizer(&out);
    login_script(&out);
    // Adapt the Emscripten named-function wrapper without enabling runtime eval.
    let fp = "../MeloXDesktop/Resources/AudioFingerprint/afp.js";
    println!("cargo:rerun-if-changed={fp}");
    let mut js = fs::read_to_string(fp).unwrap();
    let start = js.find("function ht(t, e) {").unwrap();
    let end = js[start..].find("function yt(t, e)").unwrap() + start;
    js.replace_range(
        start..end,
        "function ht(t,e){return function(){return e.apply(this,arguments)}}\n",
    );
    // The bundled embind code also generates the type conversion thunk at runtime.
    let start = js.find("function le(t, e, r, n, o) {").unwrap();
    let end = js[start..].find("\n    }").unwrap() + start + 6;
    js.replace_range(
        start..end,
        r#"function le(name,types,cls,invoke,fn){
        const first=types[1]!=null && cls!=null ? 1 : 2;
        const stack=types.slice(first).some(t=>t && t.destructorFunction===undefined);
        return function(...args){
            if(args.length!==types.length-2)vt("Incorrect argument count for "+name);
            const cleanup=stack?[]:null, wire=[];
            let result;
            try{
                for(let i=first;i<types.length;i++){
                    wire.push(types[i].toWireType(cleanup,i===1?this:args[i-2]));
                }
                result=invoke(fn,...wire);
            } finally {
                if(stack)fe(cleanup);
                else wire.forEach((v,i)=>types[i+first].destructorFunction?.(v));
            }
            if(types[0].name!=="void")return types[0].fromWireType(result);
        }
    }"#,
    );
    fs::write(out.join("fingerprint.js"), js).unwrap();
    for source in ["qq-music", "itunes-previews"] {
        let path = format!("../MeloXShared/MusicSources/Packages/{source}.meisource");
        println!("cargo:rerun-if-changed={path}");
        let mut zip = zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap();
        let mut script = String::new();
        zip.by_name("index.js")
            .unwrap()
            .read_to_string(&mut script)
            .unwrap();
        fs::write(out.join(format!("{source}.js")), script).unwrap();
    }
    // Keep a list of paths used by upstream. Dynamic IDs may only be decimal.
    let mut api = Vec::new();
    for dir in [
        "../MeloXDesktop/Core/Networking",
        "../MeloXShared/Playlists",
        "../MeloXShared/Playback",
        "../MeloXShared/Lyrics",
    ] {
        println!("cargo:rerun-if-changed={dir}");
        for item in fs::read_dir(dir).unwrap().flatten() {
            if !item.path().is_file() {
                continue;
            }
            for s in fs::read_to_string(item.path())
                .unwrap()
                .split('"')
                .filter(|s| s.starts_with("/api/"))
            {
                api.push(s.split('\\').next().unwrap().to_owned());
            }
        }
    }
    api.sort();
    api.dedup();
    fs::write(out.join("api.txt"), api.join("\n")).unwrap();
    // Emit a Win32 icon group directly from the original PNG sizes.
    let mut res = Vec::new();
    resource(&mut res, 0, 0, &[]);
    let mut group = vec![0, 0, 1, 0, 5, 0];
    for (ix, size) in [16, 32, 64, 128, 256].iter().enumerate() {
        let path = format!("../MeloXDesktop/Assets.xcassets/AppIcon.appiconset/AppIcon-{size}.png");
        println!("cargo:rerun-if-changed={path}");
        let data = fs::read(path).unwrap();
        let id = ix as u16 + 1;
        resource(&mut res, 3, id, &data);
        group.extend([*size as u8, *size as u8, 0, 0, 1, 0, 32, 0]);
        group.extend((data.len() as u32).to_le_bytes());
        group.extend(id.to_le_bytes());
    }
    resource(&mut res, 14, 1, &group);
    fs::write(out.join("icon.res"), res).unwrap();
    let msvc = env::var("CARGO_CFG_TARGET_ENV").unwrap() == "msvc";
    let file = if msvc {
        Path::new("icon.res")
    } else {
        assert!(Command::new("windres")
            .current_dir(&out)
            .args(["-J", "res", "-O", "coff", "icon.res", "icon.o"])
            .status()
            .expect("MinGW windres")
            .success());
        Path::new("icon.o")
    };
    println!("cargo:rustc-link-arg={}", out.join(file).display());
}
fn resource(out: &mut Vec<u8>, kind: u16, id: u16, data: &[u8]) {
    out.extend((data.len() as u32).to_le_bytes());
    for n in [32u16, 0, 65535, kind, 65535, id, 0, 0, 0, 0, 0, 0, 0, 0] {
        out.extend(n.to_le_bytes())
    }
    out.extend(data);
    while !out.len().is_multiple_of(4) {
        out.push(0)
    }
}
