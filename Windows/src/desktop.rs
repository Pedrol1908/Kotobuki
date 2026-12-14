mod corners;
mod floating;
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
        Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        },
        Media::Audio::{Endpoints::IAudioEndpointVolume, *},
        System::{Com::*, LibraryLoader::*, Power::*},
        UI::{HiDpi::*, Input::KeyboardAndMouse::ReleaseCapture, Shell::*, WindowsAndMessaging::*},
    },
};

// Each window has its own GUI thread. Login keeps the native title bar.
thread_local! {static CUSTOM_FRAME: std::cell::Cell<bool> = const { std::cell::Cell::new(false) }}
thread_local! {static MINI_ACTIVE:std::cell::Cell<bool>=const{std::cell::Cell::new(false)}}
thread_local! {static CONTROLLER:RefCell<Option<ICoreWebView2Controller>>=const{RefCell::new(None)}}
thread_local! {static CLOSING:std::cell::Cell<u8>=const{std::cell::Cell::new(0)}}
// One timer per window. Retarget from the current bounds on a rapid M/M
// toggle. Sleeping inside WebMessageReceived would block the WebView pump.
struct MiniTransition {
    from: RECT,
    to: RECT,
    started: Instant,
    seconds: f64,
    restore: Option<WINDOWPLACEMENT>,
}
thread_local! {static MINI:RefCell<Option<MiniTransition>>=const{RefCell::new(None)}}
fn intermediate_bounds(from: RECT, to: RECT, progress: f64) -> RECT {
    let t = progress.clamp(0., 1.);
    let eased = t * t * (3. - 2. * t);
    let mix = |x: i32, y: i32| (x as f64 + (y as f64 - x as f64) * eased).round() as i32;
    RECT {
        left: mix(from.left, to.left),
        top: mix(from.top, to.top),
        right: mix(from.right, to.right),
        bottom: mix(from.bottom, to.bottom),
    }
}
unsafe fn advance_mini(hwnd: HWND) {
    let frame = MINI.with_borrow(|slot| {
        let anim = slot.as_ref()?;
        let t = if anim.seconds == 0. {
            1.
        } else {
            anim.started.elapsed().as_secs_f64() / anim.seconds
        };
        Some((
            intermediate_bounds(anim.from, anim.to, t),
            t >= 1.,
            anim.restore,
        ))
    });
    if let Some((r, done, restore)) = frame {
        let _ = SetWindowPos(
            hwnd,
            None,
            r.left,
            r.top,
            r.right - r.left,
            r.bottom - r.top,
            SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOCOPYBITS,
        );
        if done {
            MINI.set(None);
            let _ = KillTimer(Some(hwnd), 9);
            if let Some(placement) = restore {
                let _ = SetWindowPlacement(hwnd, &placement);
            }
            CONTROLLER.with_borrow(|cell| {
                if let Some(v) = cell.as_ref().and_then(|c| c.CoreWebView2().ok()) {
                    let _ = v.PostWebMessageAsString(w!("mini-settled"));
                }
            });
        }
    }
}

// DesktopMainWindowConfiguration expands to the right, then shifts left
// only if the inspector would otherwise land outside the monitor work area.
fn inspector_frame(rect: RECT, work: RECT, panel: i32) -> RECT {
    let width = rect.right - rect.left;
    let expanded = (width + panel).min(width.max(work.right - work.left));
    let left = rect.left.min(work.right - expanded).max(work.left);
    RECT {
        left,
        right: left + expanded,
        ..rect
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inspector_stays_inside_monitor() {
        let work = RECT {
            left: -1800,
            right: 0,
            top: 0,
            bottom: 900,
        };
        let old = RECT {
            left: -1050,
            right: -70,
            top: 100,
            bottom: 692,
        };
        assert_eq!(
            inspector_frame(old, work, 258),
            RECT {
                left: -1238,
                right: 0,
                ..old
            }
        );
        assert_eq!(inspector_frame(work, work, 258), work);
        let left = RECT {
            left: -1800,
            right: -820,
            ..old
        };
        assert_eq!(
            inspector_frame(left, work, 258),
            RECT {
                right: -562,
                ..left
            }
        );
    }

    #[test]
    fn mini_window_restores_exact_bounds() {
        let big = RECT {
            left: -1440,
            top: 15,
            right: -200,
            bottom: 843,
        };
        let small = RECT {
            right: -955,
            bottom: 153,
            ..big
        };
        assert_eq!(intermediate_bounds(big, small, 0.), big);
        let mid = intermediate_bounds(big, small, 0.5);
        assert!(mid.right > small.right && mid.bottom < big.bottom);
        assert_eq!(intermediate_bounds(mid, big, 1.2), big);
        assert_eq!(intermediate_bounds(big, small, 1.), small);
    }
}
unsafe fn resize(hwnd: HWND) {
    if CUSTOM_FRAME.get() && !floating::active() {
        corners::update(hwnd, MINI_ACTIVE.get());
    }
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
    if floating::active() {
        if let Some(result) = floating::handle(hwnd, msg, w) {
            return result;
        }
    }
    match msg {
        WM_GETMINMAXINFO
            if CUSTOM_FRAME.get() && !MINI_ACTIVE.get() && MINI.with_borrow(Option::is_none) =>
        {
            // Keep manual resizes usable on desktops smaller than the Mac baseline.
            let dpi = GetDpiForWindow(hwnd) as f64 / 96.;
            let limits = &mut *(l.0 as *mut MINMAXINFO);
            let (min_w, min_h) = if floating::active() {
                floating::minimum()
            } else {
                (380, 540)
            };
            limits.ptMinTrackSize = POINT {
                x: (min_w as f64 * dpi).round() as i32,
                y: (min_h as f64 * dpi).round() as i32,
            };
            LRESULT(0)
        }
        WM_NCCALCSIZE if CUSTOM_FRAME.get() => {
            if IsZoomed(hwnd).as_bool() && l.0 != 0 {
                let mut info = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };
                if GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut info)
                    .as_bool()
                {
                    // The first member of NCCALCSIZE_PARAMS is the proposed RECT.
                    *(l.0 as *mut RECT) = info.rcWork;
                }
            }
            LRESULT(0)
        }
        WM_SIZE => {
            if CLOSING.get() == 1 {
                CONTROLLER.with_borrow(|c| {
                    if let Some(ctrl) = c {
                        let _ = ctrl.SetIsVisible(w.0 != SIZE_MINIMIZED as usize);
                    }
                });
            }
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
            resize(hwnd);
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
        WM_TIMER if w.0 == 9 => {
            advance_mini(hwnd);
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
unsafe fn controller(
    env: ICoreWebView2Environment,
    hwnd: HWND,
    login_id: Option<u32>,
) -> Result<ICoreWebView2Controller> {
    let (tx, rx) = mpsc::channel();
    // A cancelled window can still be closing while a new one opens.
    // Keep their private profiles separate from each other and from the player.
    let private = if let Some(id) = login_id {
        let factory = env.cast::<ICoreWebView2Environment10>()?;
        let options = factory.CreateCoreWebView2ControllerOptions()?;
        options.SetProfileName(&HSTRING::from(format!("Login-{id}")))?;
        options.SetIsInPrivateModeEnabled(true)?;
        Some((factory, options))
    } else {
        None
    };
    CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| {
            if let Some((factory, options)) = private {
                factory.CreateCoreWebView2ControllerWithOptions(hwnd, &options, &handler)
            } else {
                env.CreateCoreWebView2Controller(hwnd, &handler)
            }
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
    open_picker(folder, false)
}
pub fn pick_lyrics() -> Result<Vec<PathBuf>> {
    open_picker(false, true)
}
fn open_picker(folder: bool, lyrics: bool) -> Result<Vec<PathBuf>> {
    unsafe {
        let dlg: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        dlg.SetOptions(
            FOS_FORCEFILESYSTEM
                | if lyrics {
                    FILEOPENDIALOGOPTIONS(0)
                } else {
                    FOS_ALLOWMULTISELECT
                }
                | FOS_FILEMUSTEXIST
                | FOS_NOCHANGEDIR
                | if folder {
                    FOS_PICKFOLDERS
                } else {
                    FILEOPENDIALOGOPTIONS(0)
                },
        )?;
        dlg.SetTitle(if lyrics {
            w!("导入歌词（LRC、YRC、TTML、TXT）")
        } else if folder {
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
pub fn low_power() -> bool {
    let mut status = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut status).is_ok() && status.SystemStatusFlag == 1 }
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
    Login(u32),
    Lyrics,
    TestLyrics,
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
        CUSTOM_FRAME.set(!matches!(kind, Kind::Login(_)));
        let lyric = matches!(kind, Kind::Lyrics | Kind::TestLyrics);
        let _panel = if lyric {
            let Some(panel) = floating::Panel::acquire() else {
                return Ok(());
            };
            Some(panel)
        } else {
            None
        };
        let scale = GetDpiForSystem() as f32 / 96.;
        let (sw, sh) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
        let (width, height) = if lyric {
            (420., 96.)
        } else if matches!(kind, Kind::Login(_)) {
            (960., 700.)
        } else {
            (1272., 600.)
        };
        let (width, height) = ((width * scale) as i32, (height * scale) as i32);
        let (width, height) = if kind == Kind::Test {
            ((980. * scale).round() as i32, (592. * scale).round() as i32)
        } else {
            (width.min(sw - 40), height.min(sh - 90))
        };
        let hwnd = CreateWindowExW(
            if lyric {
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE
            } else {
                WINDOW_EX_STYLE::default()
            },
            class,
            match kind {
                Kind::Login(_) => w!("网易云音乐 · 官方登录"),
                Kind::Lyrics | Kind::TestLyrics => w!("Kotobuki · 悬浮歌词"),
                _ => w!("Kotobuki  ·  MeloX"),
            },
            if lyric {
                WS_POPUP | WS_THICKFRAME
            } else {
                WS_OVERLAPPEDWINDOW
            },
            (sw - width) / 2,
            (sh - height) / 2 - if lyric { 0 } else { 15 },
            width,
            height,
            None,
            None,
            Some(instance),
            None,
        )?;
        let env = environment(&dir)?;
        let login_id = match kind {
            Kind::Login(id) => Some(id),
            _ => None,
        };
        if kind == Kind::Test {
            let probe = controller(env.clone(), hwnd, Some(0))?;
            let profile = probe
                .CoreWebView2()?
                .cast::<ICoreWebView2_13>()?
                .Profile()?;
            let mut private = windows_core::BOOL::default();
            profile.IsInPrivateModeEnabled(&mut private)?;
            probe.Close()?;
            ensure!(private.as_bool(), "官方登录窗口未启用隐私模式");
        }
        let ctrl = controller(env, hwnd, login_id)?;
        if lyric {
            floating::setup(hwnd, &ctrl, &dir, kind == Kind::TestLyrics)?;
        }
        CONTROLLER.with(|c| *c.borrow_mut() = Some(ctrl.clone()));
        resize(hwnd);
        ctrl.SetIsVisible(true)?;
        let view = ctrl.CoreWebView2()?;
        let settings = view.Settings()?;
        if lyric {
            settings.SetIsZoomControlEnabled(false)?;
        }
        if CUSTOM_FRAME.get() {
            if let Ok(extended) = settings.cast::<ICoreWebView2Settings9>() {
                let _ = extended.SetIsNonClientRegionSupportEnabled(true);
            }
        }
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetAreDefaultContextMenusEnabled(false)?;
        let mut token = 0;
        let mut login = None;
        if kind == Kind::Main {
            CLOSING.set(1);
        }
        if let Kind::Login(attempt) = kind {
            ensure!(net.web_waiting(attempt), "登录已取消");
            settings.SetIsWebMessageEnabled(false)?;
            let manager = view.cast::<ICoreWebView2_2>()?.CookieManager()?;
            login = Some((attempt, manager));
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
            let mut maximized = None;
            let mut inspector_adjustment: Option<(i32, i32)> = None;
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
                        "minimize" | "zoom" if kind == Kind::Main => {
                            let op = if cmd == "minimize" {
                                SW_MINIMIZE
                            } else if IsZoomed(hwnd).as_bool() {
                                SW_RESTORE
                            } else {
                                SW_MAXIMIZE
                            };
                            let _ = ShowWindow(hwnd, op);
                        }
                        "move-window" | "edge-n" | "edge-s" | "edge-e" | "edge-w" | "edge-nw"
                        | "edge-ne" | "edge-sw" | "edge-se"
                            if kind == Kind::Main || (lyric && !floating::locked()) =>
                        {
                            let hit = match cmd.as_str() {
                                "edge-n" => HTTOP,
                                "edge-s" => HTBOTTOM,
                                "edge-e" => HTRIGHT,
                                "edge-w" => HTLEFT,
                                "edge-nw" => HTTOPLEFT,
                                "edge-ne" => HTTOPRIGHT,
                                "edge-sw" => HTBOTTOMLEFT,
                                "edge-se" => HTBOTTOMRIGHT,
                                _ => HTCAPTION,
                            };
                            if hit == HTCAPTION || (!mini && !IsZoomed(hwnd).as_bool()) {
                                let mut pt = POINT::default();
                                GetCursorPos(&mut pt)?;
                                let _ = ReleaseCapture();
                                let xy =
                                    ((pt.x as u16 as u32) | ((pt.y as u16 as u32) << 16)) as isize;
                                PostMessageW(
                                    Some(hwnd),
                                    WM_NCLBUTTONDOWN,
                                    WPARAM(hit as usize),
                                    LPARAM(xy),
                                )?;
                            }
                        }
                        "inspector-open" | "inspector-close"
                            if matches!(kind, Kind::Main | Kind::Test) && !mini =>
                        {
                            let show = cmd == "inspector-open";
                            if !IsZoomed(hwnd).as_bool()
                                && !IsIconic(hwnd).as_bool()
                                && show != inspector_adjustment.is_some()
                            {
                                let mut r = RECT::default();
                                GetWindowRect(hwnd, &mut r)?;
                                let dpi = GetDpiForWindow(hwnd) as f64 / 96.;
                                let mut info = MONITORINFO {
                                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                                    ..Default::default()
                                };
                                if !GetMonitorInfoW(
                                    MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST),
                                    &mut info,
                                )
                                .as_bool()
                                {
                                    return Ok(());
                                }
                                let work = info.rcWork;
                                let width = r.right - r.left;
                                let (left, w, adjustment) = if let Some((dx, dw)) =
                                    inspector_adjustment
                                {
                                    let min_width =
                                        ((980. * dpi).round() as i32).min(work.right - work.left);
                                    let w = (width - dw).max(min_width.min(width));
                                    ((r.left - dx).min(work.right - w).max(work.left), w, None)
                                } else {
                                    let expanded =
                                        inspector_frame(r, work, (258. * dpi).round() as i32);
                                    let w = expanded.right - expanded.left;
                                    (expanded.left, w, Some((expanded.left - r.left, w - width)))
                                };
                                SetWindowPos(
                                    hwnd,
                                    None,
                                    left,
                                    r.top,
                                    w,
                                    r.bottom - r.top,
                                    SWP_NOZORDER | SWP_NOACTIVATE,
                                )?;
                                inspector_adjustment = adjustment;
                            } else if !show {
                                inspector_adjustment = None;
                            }
                        }
                        "size-ref" | "size-tall" | "size-wide" | "size-main" | "size-narrow"
                        | "size-short" | "size-large"
                            if kind == Kind::Test =>
                        {
                            let (w, h) = match cmd.as_str() {
                                "size-short" => (980., 540.),
                                "size-large" => (1440., 900.),
                                "size-tall" => (980., 678.),
                                "size-wide" => (1238., 678.),
                                "size-main" => (1272., 600.),
                                "size-narrow" => (620., 710.),
                                _ => (980., 592.),
                            };
                            SetWindowPos(
                                hwnd,
                                None,
                                0,
                                0,
                                (w * scale).round() as i32,
                                (h * scale).round() as i32,
                                SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
                            )?;
                        }
                        "home" | "player" | "results" | "library" | "queue" | "playlist"
                        | "floating" | "floating-controls" | "lyric-options" | "artists-local"
                        | "equalizer" | "queue-history" | "local-table" | "smart-list"
                        | "playback" | "sleep-timer" | "flowing-light" | "melisma" | "duet"
                        | "inspector" | "account" | "narrow" | "wide" | "miniature"
                        | "playing-home" | "onboarding" | "settings" | "light" | "large-player"
                        | "beatnet" | "podcasts" | "episode" | "discovery" | "mini-art"
                        | "mini-queue" | "mini-lyrics" | "pv-blue" | "pv-pixel" | "pv-crayon"
                        | "eva" | "excerpt" | "downloads" | "messages" | "contacts"
                        | "together" | "room" | "eva-latin" | "skyline"
                            if matches!(kind, Kind::Test | Kind::TestLyrics) =>
                        {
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
                        "show-main" if kind == Kind::Main => {
                            if IsIconic(hwnd).as_bool() {
                                let _ = ShowWindow(hwnd, SW_RESTORE);
                            }
                            let _ = SetForegroundWindow(hwnd);
                        }
                        "lock" | "unlock" if lyric => floating::configure(hwnd, &cmd),
                        "panel-ready" if kind == Kind::Lyrics => {
                            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                        }
                        text if lyric && text.starts_with("height:") => {
                            floating::configure(hwnd, text)
                        }
                        "probe-corners" if kind == Kind::Test => {
                            if let Some(sender) = sender {
                                let result = if corners::rounded(hwnd) {
                                    "corners:rounded"
                                } else {
                                    "corners:flat"
                                };
                                sender.PostWebMessageAsString(&HSTRING::from(result))?;
                            }
                        }
                        "probe-lock" if kind == Kind::TestLyrics => {
                            if let Some(sender) = sender {
                                let status = format!("locked:{}", floating::locked());
                                sender.PostWebMessageAsString(&HSTRING::from(status))?;
                            }
                        }
                        text if text.starts_with("login:") && kind == Kind::Main => {
                            let Ok(id) = text[6..].parse::<u32>() else {
                                return Ok(());
                            };
                            if !net2.web_waiting(id) {
                                return Ok(());
                            }
                            let n = net2.clone();
                            let path = folder.clone();
                            std::thread::spawn(move || {
                                let _ = run(path, String::new(), n.clone(), Kind::Login(id));
                                n.web_result(id, None);
                            });
                        }
                        "lyrics" | "lyrics-restore"
                            if kind == Kind::Main || (kind == Kind::Test && cmd == "lyrics") =>
                        {
                            if cmd == "lyrics-restore" && !floating::restore_visible(&folder) {
                                return Ok(());
                            }
                            let which = if kind == Kind::Test {
                                Kind::TestLyrics
                            } else {
                                Kind::Lyrics
                            };
                            let n = net2.clone();
                            let path = folder.clone();
                            let origin = base.clone();
                            std::thread::spawn(move || {
                                if let Err(e) = run(path, origin, n, which) {
                                    if which == Kind::TestLyrics {
                                        eprintln!("{e:#}");
                                    } else {
                                        show_error(&format!("{e:#}"))
                                    }
                                }
                            });
                        }
                        "mini"
                        | "mini-instant"
                        | "mini-large"
                        | "mini-large-instant"
                        | "compact"
                        | "compact-instant"
                        | "compact-large"
                        | "compact-large-instant"
                        | "compact-panel"
                        | "compact-panel-instant"
                        | "compact-large-panel"
                        | "compact-large-panel-instant"
                            if matches!(kind, Kind::Main | Kind::Test) =>
                        {
                            let updating = cmd.starts_with("compact");
                            if updating && !mini {
                                return Ok(());
                            }
                            let mut from = RECT::default();
                            GetWindowRect(hwnd, &mut from)?;
                            let enter = updating || !mini;
                            if enter && !updating && MINI.with_borrow(Option::is_none) {
                                normal = from;
                                maximized = None;
                                if IsZoomed(hwnd).as_bool() {
                                    let mut placement = WINDOWPLACEMENT {
                                        length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
                                        ..Default::default()
                                    };
                                    GetWindowPlacement(hwnd, &mut placement)?;
                                    maximized = Some(placement);
                                    let _ = ShowWindow(hwnd, SW_RESTORE);
                                }
                            }
                            let dpi = GetDpiForWindow(hwnd) as f64 / 96.;
                            MINI_ACTIVE.set(enter);
                            let to = if enter {
                                let base = if updating { from } else { normal };
                                let mut info = MONITORINFO {
                                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                                    ..Default::default()
                                };
                                let width = (320. * dpi).round() as i32;
                                let bar = if cmd.contains("large") { 320. } else { 145. };
                                let panel = if cmd.contains("panel") { 600. } else { 0. };
                                let mut height = ((bar + panel) * dpi).round() as i32;
                                let (mut left, mut top) = (base.left, base.top);
                                if GetMonitorInfoW(
                                    MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST),
                                    &mut info,
                                )
                                .as_bool()
                                {
                                    let work = info.rcWork;
                                    height = height.min(work.bottom - work.top);
                                    left = left.min(work.right - width).max(work.left);
                                    top = top.min(work.bottom - height).max(work.top);
                                }
                                RECT {
                                    left,
                                    top,
                                    right: left + width,
                                    bottom: top + height,
                                }
                            } else {
                                normal
                            };
                            SetWindowPos(
                                hwnd,
                                Some(if enter { HWND_TOPMOST } else { HWND_NOTOPMOST }),
                                0,
                                0,
                                0,
                                0,
                                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                            )?;
                            let animate = !cmd.ends_with("-instant")
                                && SetTimer(Some(hwnd), 9, 15, None) != 0;
                            MINI.set(Some(MiniTransition {
                                from,
                                to,
                                started: Instant::now(),
                                seconds: if !animate {
                                    0.
                                } else if enter && !cmd.contains("large") {
                                    0.32
                                } else {
                                    0.36
                                },
                                restore: if enter { None } else { maximized },
                            }));
                            if let Some(v) = sender {
                                let _ = v.PostWebMessageAsString(if updating {
                                    w!("mini-adjust")
                                } else if enter {
                                    w!("mini-enter")
                                } else {
                                    w!("mini-exit")
                                });
                            }
                            mini = enter;
                            advance_mini(hwnd);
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
                Kind::Lyrics => "floating.html",
                Kind::TestLyrics => "floating.html?test",
                _ => "",
            };
            view.Navigate(&HSTRING::from(format!("{url}{suffix}")))?;
        }
        if matches!(kind, Kind::Main | Kind::Login(_)) {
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
                if let Some((id, manager)) = &login {
                    if let Ok(jar) = rx.try_recv() {
                        net.web_result(*id, Some(jar));
                    }
                    if !net.web_waiting(*id) {
                        let _ = DestroyWindow(hwnd);
                        continue;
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
                if kind == Kind::Test && start.elapsed() > Duration::from_secs(225) {
                    let _ = DestroyWindow(hwnd);
                }
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        SetThreadExecutionState(ES_CONTINUOUS);
        CONTROLLER.with(|c| *c.borrow_mut() = None);
        ctrl.Close()?;
        Ok(())
    }
}
