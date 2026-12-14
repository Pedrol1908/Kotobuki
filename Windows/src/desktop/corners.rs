//! A custom non-client frame cannot rely on DWM to round its corners.
//! Set the actual hit-test/paint region, including WebView2's child HWND.
use super::*;
use std::cell::Cell;
use windows::Win32::Graphics::Gdi::{
    CreateRectRgn, CreateRoundRectRgn, DeleteObject, GetWindowRgn, PtInRegion, SetWindowRgn,
    COMPLEXREGION, HRGN,
};

thread_local! {
    // SetWindowRgn can dispatch nested window-position messages.
    static LAST: Cell<Option<(i32,i32,i32)>> = const { Cell::new(None) };
}

fn diameter(dpi: u32, mini: bool) -> i32 {
    // The 2x Mac window reference has a roughly 26-point outer radius.
    let logical = if mini { 32 } else { 52 };
    ((logical * dpi + 48) / 96) as i32
}

unsafe fn shape(width: i32, height: i32, d: i32) -> HRGN {
    CreateRoundRectRgn(0, 0, width + 1, height + 1, d, d)
}

pub(super) unsafe fn update(hwnd: HWND, mini: bool) {
    if IsIconic(hwnd).as_bool() {
        return;
    }
    if IsZoomed(hwnd).as_bool() {
        if LAST.take().is_some() {
            let _ = SetWindowRgn(hwnd, None, true);
        }
        return;
    }
    let mut r = RECT::default();
    if GetClientRect(hwnd, &mut r).is_err() || r.right <= 0 || r.bottom <= 0 {
        return;
    }
    let d = diameter(GetDpiForWindow(hwnd), mini);
    let key = Some((r.right, r.bottom, d));
    if LAST.get() == key {
        return;
    }
    let region = shape(r.right, r.bottom, d);
    if region.is_invalid() {
        return;
    }
    LAST.set(key);
    // On success Windows owns the region and frees it on replacement.
    if SetWindowRgn(hwnd, Some(region), true) == 0 {
        LAST.set(None);
        let _ = DeleteObject(region.into());
    }
}

unsafe fn check(region: HRGN, width: i32, height: i32) -> bool {
    let inside = |x, y| PtInRegion(region, x, y).as_bool();
    let w = width - 1;
    let h = height - 1;
    !inside(0, 0)
        && !inside(w, 0)
        && !inside(w, h)
        && !inside(0, h)
        && inside(w / 2, 0)
        && inside(w / 2, h)
        && inside(0, h / 2)
        && inside(w, h / 2)
        && inside(w / 2, h / 2)
}

// CapturePreview sees only the web content. Query the real window separately.
pub(super) unsafe fn rounded(hwnd: HWND) -> bool {
    let region = CreateRectRgn(0, 0, 0, 0);
    if region.is_invalid() {
        return false;
    }
    let mut r = RECT::default();
    let valid = GetClientRect(hwnd, &mut r).is_ok()
        && GetWindowRgn(hwnd, region) == COMPLEXREGION
        && check(region, r.right, r.bottom);
    let _ = DeleteObject(region.into());
    valid
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frame_rounds_all_corners_without_cutting_the_edges() {
        unsafe {
            for dpi in [96, 120, 144, 192] {
                for (w, h, mini) in [(1272, 600, false), (620, 710, false), (320, 145, true)] {
                    let w = w * dpi as i32 / 96;
                    let h = h * dpi as i32 / 96;
                    let r = shape(w, h, diameter(dpi, mini));
                    let valid = check(r, w, h);
                    let _ = DeleteObject(r.into());
                    assert!(valid, "{dpi} dpi at {w}x{h}");
                }
            }
        }
    }
}
