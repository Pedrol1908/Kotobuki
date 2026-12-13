use crate::net::{self, Net};
use anyhow::{ensure, Context, Result};
use std::{
    cell::RefCell,
    ffi::c_void,
    fs,
    path::{Path, PathBuf},
    sync::{mpsc, Arc},
    time::{Duration, Instant},
};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    core::{s, w, Interface, HRESULT, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::*,
        Media::Audio::{Endpoints::IAudioEndpointVolume, *},
        System::{Com::*, LibraryLoader::*, Power::*},
        UI::{HiDpi::*, Shell::*, WindowsAndMessaging::*},
    },
};

thread_local! {static CONTROLLER:RefCell<Option<ICoreWebView2Controller>>=const{RefCell::new(None)}}
thread_local! {static CLOSING:std::cell::Cell<u8>=const{std::cell::Cell::new(0)}}
unsafe fn resize(hwnd: HWND) {
    CONTROLLER.with(|cell| {
        if let Some(ctrl) = cell.borrow().as_ref() {
            let mut rect = RECT::default();
            if GetClientRect(hwnd, &mut rect).is_ok() {
                let _ = ctrl.SetBounds(rect);
            }
        }
    })
}
unsafe extern "system" fn procedure(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match msg {
        WM_SIZE => {
            resize(hwnd);
            LRESULT(0)
        }
        WM_DPICHANGED => {
            let b = &*(l.0 as *const RECT);
            let _ = SetWindowPos(
                hwnd,
                None,
                b.left,
                b.top,
                b.right - b.left,
                b.bottom - b.top,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
            LRESULT(0)
        }
        WM_CLOSE if CLOSING.get() == 1 => {
            CLOSING.set(2);
            SetTimer(Some(hwnd), 8, 2400, None);
            CONTROLLER.with(|c| {
                if let Some(ctrl) = c.borrow().as_ref() {
                    if let Ok(v) = ctrl.CoreWebView2() {
                        let _ = v.PostWebMessageAsString(w!("shutdown"));
                    }
                }
            });
            LRESULT(0)
        }
        WM_TIMER if w.0 == 8 && CLOSING.get() == 2 => {
            let _ = DestroyWindow(hwnd);
            LRESULT(0)
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, msg, w, l),
    }
}
type MakeEnvironment =
    unsafe extern "system" fn(PCWSTR, PCWSTR, *mut c_void, *mut c_void) -> HRESULT;
unsafe fn environment(dir: &Path) -> Result<ICoreWebView2Environment> {
    // GNU normally expects a DLL beside the app. Use only the packaged Microsoft loader.
    let dll = dir.join("WebView2Loader-0.38.2.dll");
    let bytes = include_bytes!(concat!(env!("OUT_DIR"), "/loader.dll"));
    if fs::read(&dll).as_deref().ok() != Some(bytes.as_slice()) {
        net::save(&dll, bytes)?
    }
    let module = LoadLibraryExW(
        &HSTRING::from(dll.as_os_str()),
        None,
        LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
    )?;
    let make: MakeEnvironment = std::mem::transmute(
        GetProcAddress(module, s!("CreateCoreWebView2EnvironmentWithOptions"))
            .context("加载 WebView2 失败")?,
    );
    let data = HSTRING::from(dir.join("WebView").as_os_str());
    let (tx, rx) = mpsc::channel();
    CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| {
            make(
                PCWSTR::null(),
                PCWSTR(data.as_ptr()),
                std::ptr::null_mut(),
                handler.as_raw(),
            )
            .ok()
            .map_err(Into::into)
        }),
        Box::new(move |hr, env| {
            hr?;
            let _ = tx.send(env);
            Ok(())
        }),
    )?;
    rx.recv()?
        .context("需要安装 Microsoft Edge WebView2 运行时")
}
unsafe fn controller(env: ICoreWebView2Environment, hwnd: HWND) -> Result<ICoreWebView2Controller> {
    let (tx, rx) = mpsc::channel();
    CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| {
            env.CreateCoreWebView2Controller(hwnd, &handler)
                .map_err(Into::into)
        }),
        Box::new(move |hr, ctrl| {
            hr?;
            let _ = tx.send(ctrl);
            Ok(())
        }),
    )?;
    rx.recv()?.context("无法创建播放器窗口")
}
pub fn pick(folder: bool) -> Result<Vec<PathBuf>> {
    unsafe {
        let dlg: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        dlg.SetOptions(
            FOS_FORCEFILESYSTEM
                | FOS_ALLOWMULTISELECT
                | FOS_FILEMUSTEXIST
                | FOS_NOCHANGEDIR
                | if folder {
                    FOS_PICKFOLDERS
                } else {
                    FILEOPENDIALOGOPTIONS(0)
                },
        )?;
        dlg.SetTitle(if folder {
            w!("选择本地音乐文件夹")
        } else {
            w!("选择本地音乐，可多选")
        })?;
        if let Err(e) = dlg.Show(None) {
            if e.code() == HRESULT::from_win32(ERROR_CANCELLED.0) {
                return Ok(vec![]);
            }
            return Err(e.into());
        }
        let results = dlg.GetResults()?;
        let mut files = vec![];
        for i in 0..results.GetCount()? {
            files.push(PathBuf::from(take_pwstr(
                results.GetItemAt(i)?.GetDisplayName(SIGDN_FILESYSPATH)?,
            )));
        }
        Ok(files)
    }
}
pub fn volume(value: Option<f64>) -> Result<f32> {
    unsafe {
        let mm: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let volume: IAudioEndpointVolume = mm
            .GetDefaultAudioEndpoint(eRender, eMultimedia)?
            .Activate(CLSCTX_ALL, None)?;
        if let Some(v) = value {
            volume.SetMasterVolumeLevelScalar(v.clamp(0., 1.) as f32, std::ptr::null())?
        }
        Ok(volume.GetMasterVolumeLevelScalar()?)
    }
}
pub fn open(target: &str) -> Result<()> {
    unsafe {
        ensure!(
            ShellExecuteW(
                None,
                w!("open"),
                &HSTRING::from(target),
                None,
                None,
                SW_SHOWNORMAL
            )
            .0 as isize
                > 32,
            "无法打开"
        );
    }
    Ok(())
}
#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Main,
    Login,
    Lyrics,
    Test,
}
pub fn show_error(msg: &str) {
    unsafe {
        MessageBoxW(
            None,
            &HSTRING::from(msg),
            w!("Kotobuki · MeloX"),
            MB_OK | MB_ICONERROR,
        );
    }
}
pub fn run(dir: PathBuf, url: String, net: Arc<Net>, kind: Kind) -> Result<()> {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let class = w!("Kotobuki.MeloX.Window");
        let instance = HINSTANCE(GetModuleHandleW(None)?.0);
        let wc = WNDCLASSW {
            lpszClassName: class,
            hInstance: instance,
            lpfnWndProc: Some(procedure),
            hIcon: LoadIconW(Some(instance), PCWSTR(std::ptr::without_provenance(1)))
                .unwrap_or_default(),
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            ..Default::default()
        };
        RegisterClassW(&wc);
        let lyric = kind == Kind::Lyrics;
        let scale = GetDpiForSystem() as f32 / 96.;
        let (sw, sh) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
        let (width, height) = if lyric {
            (670., 168.)
        } else if kind == Kind::Login {
            (960., 700.)
        } else {
            (1240., 828.)
        };
        let (width, height) = ((width * scale) as i32, (height * scale) as i32);
        let (width, height) = (width.min(sw - 40), height.min(sh - 90));
        let hwnd = CreateWindowExW(
            if lyric {
                WS_EX_TOPMOST
            } else {
                WINDOW_EX_STYLE::default()
            },
            class,
            match kind {
                Kind::Login => w!("网易云音乐 · 官方登录"),
                Kind::Lyrics => w!("Kotobuki · 桌面歌词"),
                _ => w!("Kotobuki  ·  MeloX"),
            },
            WS_OVERLAPPEDWINDOW,
            (sw - width) / 2,
            if lyric {
                sh - height - 110
            } else {
                (sh - height) / 2 - 15
            },
            width,
            height,
            None,
            None,
            Some(instance),
            None,
        )?;
        let ctrl = controller(environment(&dir)?, hwnd)?;
        CONTROLLER.with(|c| *c.borrow_mut() = Some(ctrl.clone()));
        resize(hwnd);
        ctrl.SetIsVisible(true)?;
        let view = ctrl.CoreWebView2()?;
        let settings = view.Settings()?;
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetAreDefaultContextMenusEnabled(false)?;
        let mut token = 0;
        let mut login = None;
        if kind == Kind::Main {
            CLOSING.set(1);
        }
        if kind == Kind::Login {
            settings.SetIsWebMessageEnabled(false)?;
            let manager = view.cast::<ICoreWebView2_2>()?.CookieManager()?;
            manager.DeleteAllCookies()?;
            login = Some(manager);
            view.Navigate(w!("https://music.163.com/#/login"))?;
            SetTimer(Some(hwnd), 3, 1100, None);
        } else {
            let base = url.clone();
            view.add_NavigationStarting(
                &NavigationStartingEventHandler::create(Box::new(move |_, arg| {
                    if let Some(arg) = arg {
                        let mut u = PWSTR::null();
                        arg.Uri(&mut u)?;
                        if !take_pwstr(u).starts_with(&base) {
                            arg.SetCancel(true)?
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )?;
            let base = url.clone();
            let net2 = net.clone();
            let folder = dir.clone();
            let mut normal = RECT::default();
            let mut mini = false;
            view.add_WebMessageReceived(
                &WebMessageReceivedEventHandler::create(Box::new(move |sender, arg| {
                    let Some(a) = arg else { return Ok(()) };
                    let mut p = PWSTR::null();
                    a.Source(&mut p)?;
                    if !take_pwstr(p).starts_with(&base) {
                        return Ok(());
                    }
                    a.TryGetWebMessageAsString(&mut p)?;
                    let cmd = take_pwstr(p);
                    match cmd.as_str() {
                        "home" | "player" | "results" | "library" if kind == Kind::Test => {
                            if let Some(sender) = sender {
                                let stream = SHCreateStreamOnFileEx(
                                    &HSTRING::from(folder.join(format!("{cmd}.png")).as_os_str()),
                                    0x1011,
                                    0,
                                    true,
                                    None,
                                )?;
                                sender.CapturePreview(
                                    COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                                    &stream,
                                    &CapturePreviewCompletedHandler::create(Box::new(|hr| hr)),
                                )?;
                            }
                        }
                        "login" | "lyrics" if kind == Kind::Main => {
                            let which = if cmd == "login" {
                                Kind::Login
                            } else {
                                Kind::Lyrics
                            };
                            let n = net2.clone();
                            let path = folder.clone();
                            let origin = base.clone();
                            std::thread::spawn(move || {
                                if let Err(e) = run(path, origin, n, which) {
                                    show_error(&format!("{e:#}"))
                                }
                            });
                        }
                        "mini" => {
                            if mini {
                                let _ = SetWindowPos(
                                    hwnd,
                                    Some(HWND_NOTOPMOST),
                                    normal.left,
                                    normal.top,
                                    normal.right - normal.left,
                                    normal.bottom - normal.top,
                                    SWP_SHOWWINDOW,
                                );
                            } else {
                                GetWindowRect(hwnd, &mut normal)?;
                                let _ = SetWindowPos(
                                    hwnd,
                                    Some(HWND_TOPMOST),
                                    normal.left,
                                    normal.top,
                                    (485. * scale) as i32,
                                    (138. * scale) as i32,
                                    SWP_SHOWWINDOW,
                                );
                            }
                            mini = !mini;
                        }
                        "exit" if CLOSING.get() == 2 => {
                            let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
                        }
                        text if text.starts_with("title:") && kind == Kind::Main => {
                            let title = text[6..]
                                .chars()
                                .filter(|c| !c.is_control())
                                .take(130)
                                .collect::<String>();
                            let _ = SetWindowTextW(
                                hwnd,
                                &HSTRING::from(format!("Kotobuki  ·  {title}")),
                            );
                        }
                        "awake" => {
                            SetThreadExecutionState(ES_CONTINUOUS | ES_DISPLAY_REQUIRED);
                        }
                        "sleep" => {
                            SetThreadExecutionState(ES_CONTINUOUS);
                        }
                        "close" => {
                            let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
                        }
                        _ => {}
                    }
                    Ok(())
                })),
                &mut token,
            )?;
            let suffix = match kind {
                Kind::Test => "?test",
                Kind::Lyrics => "?overlay",
                _ => "",
            };
            view.Navigate(&HSTRING::from(format!("{url}{suffix}")))?;
        }
        if kind != Kind::Test {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }
        let start = Instant::now();
        if kind == Kind::Test {
            SetTimer(Some(hwnd), 4, 1000, None);
        }
        let mut msg = MSG::default();
        let (tx, rx) = mpsc::channel();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            if msg.message == WM_TIMER && msg.hwnd == hwnd {
                if let Some(manager) = &login {
                    if let Ok(jar) = rx.try_recv() {
                        if net.login(jar).is_ok() {
                            let _ = DestroyWindow(hwnd);
                            continue;
                        }
                    }
                    let sender = tx.clone();
                    manager.GetCookies(
                        w!("https://music.163.com/api/w/nuser/account/get"),
                        &GetCookiesCompletedHandler::create(Box::new(move |hr, cookies| {
                            hr?;
                            if let Some(list) = cookies {
                                let mut n = 0;
                                list.Count(&mut n)?;
                                let mut jar = std::collections::BTreeMap::new();
                                for i in 0..n {
                                    let c = list.GetValueAtIndex(i)?;
                                    let mut ptr = PWSTR::null();
                                    c.Name(&mut ptr)?;
                                    let key = take_pwstr(ptr);
                                    c.Value(&mut ptr)?;
                                    jar.insert(key, take_pwstr(ptr));
                                }
                                if jar.contains_key("MUSIC_U") {
                                    let _ = sender.send(jar);
                                }
                            }
                            Ok(())
                        })),
                    )?;
                }
                if kind == Kind::Test && start.elapsed() > Duration::from_secs(100) {
                    let _ = DestroyWindow(hwnd);
                }
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if let Some(m) = login {
            let _ = m.DeleteAllCookies();
        }
        SetThreadExecutionState(ES_CONTINUOUS);
        CONTROLLER.with(|c| *c.borrow_mut() = None);
        ctrl.Close()?;
        Ok(())
    }
}
