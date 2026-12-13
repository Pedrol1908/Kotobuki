//! The non-activating lyrics panel has its own WebView and message pump.
use super::*;
use std::{
    cell::Cell,
    sync::atomic::{AtomicIsize, Ordering},
};
use windows::Win32::Graphics::{
    Dwm::{DwmEnableBlurBehindWindow, DWM_BB_BLURREGION, DWM_BB_ENABLE, DWM_BLURBEHIND},
    Gdi::{CreateRectRgn, DeleteObject, MonitorFromRect},
};

static PANEL: AtomicIsize = AtomicIsize::new(0);
thread_local! {
    static ACTIVE: Cell<bool> = const { Cell::new(false) };
    static LOCKED: Cell<bool> = const { Cell::new(false) };
    static HOVERED: Cell<bool> = const { Cell::new(false) };
    static MIN_HEIGHT: Cell<i32> = const { Cell::new(72) };
    static FRAME: RefCell<Option<PathBuf>> = const { RefCell::new(None) };
}

pub struct Panel;
impl Drop for Panel {
    fn drop(&mut self) {
        PANEL.store(0, Ordering::Release);
    }
}
impl Panel {
    // Reserve before creating WebView2 so two rapid menu clicks open only one panel.
    pub unsafe fn acquire() -> Option<Panel> {
        if let Err(other) = PANEL.compare_exchange(0, -1, Ordering::AcqRel, Ordering::Acquire) {
            if other != -1 {
                let _ = PostMessageW(
                    Some(HWND(other as *mut _)),
                    WM_APP + 1,
                    WPARAM(0),
                    LPARAM(0),
                );
            }
            return None;
        }
        ACTIVE.set(true);
        Some(Self)
    }
}

pub fn active() -> bool {
    ACTIVE.get()
}
pub fn locked() -> bool {
    LOCKED.get()
}
pub fn minimum() -> (i32, i32) {
    (300, MIN_HEIGHT.get())
}

fn saved_frame(path: &Path) -> Option<[i32; 5]> {
    let data = fs::read(path).ok()?;
    serde_json::from_slice(&data).ok()
}
pub fn restore_visible(dir: &Path) -> bool {
    saved_frame(&dir.join("floating-window.json")).is_some_and(|v| v[4] == 1)
}

fn constrained(r: RECT, work: RECT, min_width: i32, min_height: i32) -> RECT {
    let width = r
        .right
        .saturating_sub(r.left)
        .max(min_width)
        .min(work.right - work.left);
    let height = r
        .bottom
        .saturating_sub(r.top)
        .max(min_height)
        .min(work.bottom - work.top);
    let left = r.left.clamp(work.left, work.right - width);
    let top = r.top.clamp(work.top, work.bottom - height);
    RECT {
        left,
        top,
        right: left + width,
        bottom: top + height,
    }
}
unsafe fn dpi(hwnd: HWND) -> f64 {
    (GetDpiForWindow(hwnd) as f64 / 96.).max(1.)
}
unsafe fn save(hwnd: HWND, visible: bool) {
    let mut r = RECT::default();
    if GetWindowRect(hwnd, &mut r).is_err() {
        return;
    }
    let scale = dpi(hwnd);
    let data = [
        r.left,
        r.top,
        ((r.right - r.left) as f64 / scale).round() as i32,
        ((r.bottom - r.top) as f64 / scale).round() as i32,
        i32::from(visible),
    ];
    FRAME.with_borrow(|path| {
        if let Some(path) = path {
            if let Ok(bytes) = serde_json::to_vec(&data) {
                let _ = net::save(path, &bytes);
            }
        }
    });
}
unsafe fn fit(hwnd: HWND, restore: Option<[i32; 5]>) {
    let mut old = RECT::default();
    if GetWindowRect(hwnd, &mut old).is_err() {
        return;
    }
    let scale = dpi(hwnd);
    let px = |v: i32| (v as f64 * scale).round() as i32;
    let r = if let Some([left, top, width, height, _]) = restore {
        RECT {
            left,
            top,
            right: left.saturating_add(px(width.clamp(300, 32768))),
            bottom: top.saturating_add(px(height.clamp(72, 32768))),
        }
    } else {
        old
    };
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if GetMonitorInfoW(MonitorFromRect(&r, MONITOR_DEFAULTTONEAREST), &mut info).as_bool() {
        let (w, h) = minimum();
        let r = constrained(r, info.rcWork, px(w), px(h));
        if r != old {
            let _ = SetWindowPos(
                hwnd,
                None,
                r.left,
                r.top,
                r.right - r.left,
                r.bottom - r.top,
                SWP_NOACTIVATE | SWP_NOZORDER,
            );
        }
    }
}

pub unsafe fn setup(
    hwnd: HWND,
    ctrl: &ICoreWebView2Controller,
    dir: &Path,
    test: bool,
) -> Result<()> {
    let region = CreateRectRgn(0, 0, -1, -1);
    let alpha = DWM_BLURBEHIND {
        dwFlags: DWM_BB_ENABLE | DWM_BB_BLURREGION,
        fEnable: true.into(),
        hRgnBlur: region,
        ..Default::default()
    };
    let _ = DwmEnableBlurBehindWindow(hwnd, &alpha);
    let _ = DeleteObject(region.into());
    ctrl.cast::<ICoreWebView2Controller2>()?
        .SetDefaultBackgroundColor(COREWEBVIEW2_COLOR::default())?;
    if !test {
        let path = dir.join("floating-window.json");
        fit(hwnd, saved_frame(&path));
        FRAME.set(Some(path));
        save(hwnd, true);
        SetTimer(Some(hwnd), 10, 40, None);
    }
    PANEL.store(hwnd.0 as isize, Ordering::Release);
    Ok(())
}

fn hit(x: f64, y: f64, width: f64, height: f64) -> (bool, bool) {
    let inside = (0.0..width).contains(&x) && (0.0..height).contains(&y);
    // Six 24 pt controls, five 8 pt gaps and a 10 pt inset.
    (
        inside,
        inside && (width - 194.0..width - 10.0).contains(&x) && (10.0..34.0).contains(&y),
    )
}
unsafe fn pointer(hwnd: HWND) {
    if !IsWindowVisible(hwnd).as_bool() {
        return;
    }
    let mut pt = POINT::default();
    let mut r = RECT::default();
    if GetCursorPos(&mut pt).is_err() || GetWindowRect(hwnd, &mut r).is_err() {
        return;
    }
    let scale = dpi(hwnd);
    let (inside, controls) = hit(
        (pt.x - r.left) as f64 / scale,
        (pt.y - r.top) as f64 / scale,
        (r.right - r.left) as f64 / scale,
        (r.bottom - r.top) as f64 / scale,
    );
    if HOVERED.replace(inside) != inside {
        CONTROLLER.with_borrow(|cell| {
            if let Some(v) = cell.as_ref().and_then(|c| c.CoreWebView2().ok()) {
                let _ = v.PostWebMessageAsString(if inside { w!("enter") } else { w!("leave") });
            }
        });
    }
    let style = WINDOW_EX_STYLE(GetWindowLongW(hwnd, GWL_EXSTYLE) as u32);
    let pass = locked() && !controls;
    if pass != style.contains(WS_EX_TRANSPARENT) {
        let next = if pass {
            style | WS_EX_LAYERED | WS_EX_TRANSPARENT
        } else {
            style & !(WS_EX_LAYERED | WS_EX_TRANSPARENT)
        };
        SetWindowLongW(hwnd, GWL_EXSTYLE, next.0 as i32);
        if pass {
            let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA);
        }
    }
}
pub unsafe fn handle(hwnd: HWND, msg: u32, w: WPARAM) -> Option<LRESULT> {
    match msg {
        WM_MOUSEACTIVATE => return Some(LRESULT(MA_NOACTIVATE as isize)),
        WM_TIMER if w.0 == 10 => pointer(hwnd),
        WM_DISPLAYCHANGE | WM_EXITSIZEMOVE => {
            fit(hwnd, None);
            save(hwnd, true);
        }
        WM_CLOSE => {
            save(hwnd, false);
            return None;
        }
        m if m == WM_APP + 1 => {
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
            );
        }
        _ => return None,
    }
    Some(LRESULT(0))
}
pub unsafe fn configure(hwnd: HWND, cmd: &str) {
    if let Some(value) = cmd
        .strip_prefix("height:")
        .and_then(|v| v.parse::<i32>().ok())
    {
        let height = value.clamp(72, 1024);
        if MIN_HEIGHT.replace(height) != height {
            fit(hwnd, None);
            save(hwnd, true);
        }
    } else if matches!(cmd, "lock" | "unlock") {
        LOCKED.set(cmd == "lock");
        pointer(hwnd);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_top_edge_and_clamps_to_available_screen() {
        let work = RECT {
            left: -1280,
            top: 32,
            right: 0,
            bottom: 800,
        };
        let r = RECT {
            left: -410,
            top: 48,
            right: 10,
            bottom: 100,
        };
        assert_eq!(
            constrained(r, work, 300, 150),
            RECT {
                left: -420,
                top: 48,
                right: 0,
                bottom: 198
            }
        );
        let off = RECT {
            left: 2000,
            top: 1100,
            right: 2190,
            bottom: 1200,
        };
        assert_eq!(
            constrained(off, work, 300, 72),
            RECT {
                left: -300,
                top: 700,
                right: 0,
                bottom: 800
            }
        );
        assert_eq!(constrained(off, work, 1500, 900), work);
    }
    #[test]
    fn locked_panel_captures_only_control_rectangle() {
        assert_eq!(hit(226., 10., 420., 96.), (true, true));
        assert_eq!(hit(409., 33., 420., 96.), (true, true));
        assert_eq!(hit(280., 34., 420., 96.), (true, false));
        assert_eq!(hit(150., 20., 420., 96.), (true, false));
        assert_eq!(hit(420., 20., 420., 96.), (false, false));
    }
}
