//! An independent private WebView overlays only the middle of the login sheet.
//! The player never gets access to the official page's DOM or form values.
use super::*;
use std::{cell::Cell, rc::Rc};
use url::Url;

pub(super) const UPDATE: u32 = WM_APP + 12;
pub(super) const TIMER: usize = 3;
const SMS: &str = include_str!(concat!(env!("OUT_DIR"), "/netease-sms.js"));
const FAILED: &str = "网易云暂时无法完成此方式的登录，可重试或使用网页登录。";

pub(super) struct Request {
    pub(super) id: u32,
    sms: bool,
    bounds: Option<RECT>,
}

pub(super) fn request(text: &str) -> Option<Request> {
    let (head, rest) = text.split_once(':')?;
    let id = head.parse().ok()?;
    if rest == "close" {
        return Some(Request {
            id,
            sms: false,
            bounds: None,
        });
    }
    let (method, coords) = rest.split_once(':')?;
    let sms = match method {
        "sms" => true,
        "web" => false,
        _ => return None,
    };
    let mut parts = coords.split(',');
    let mut value = || {
        parts
            .next()?
            .parse::<i32>()
            .ok()
            .filter(|n| (0..=65535).contains(n))
    };
    let r = RECT {
        left: value()?,
        top: value()?,
        right: value()?,
        bottom: value()?,
    };
    if parts.next().is_some() || r.left >= r.right || r.top >= r.bottom {
        return None;
    }
    Some(Request {
        id,
        sms,
        bounds: Some(r),
    })
}

fn official(raw: &str) -> bool {
    Url::parse(raw).is_ok_and(|u| {
        u.scheme() == "https"
            && u.host_str() == Some("music.163.com")
            && u.port().is_none()
            && u.username().is_empty()
            && u.password().is_none()
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Status {
    Connecting,
    Ready,
    Confirmed(Instant),
    Closed,
    Unavailable,
}
impl Status {
    fn signal(self, s: &str) -> Self {
        match (self, s) {
            (Self::Connecting, "ready") => Self::Ready,
            (Self::Ready, "confirmed") => Self::Confirmed(Instant::now()),
            (Self::Connecting | Self::Ready, "closed") => Self::Closed,
            (Self::Connecting | Self::Ready, "unavailable") => Self::Unavailable,
            _ => self,
        }
    }
    fn can_check(self, sms: bool) -> bool {
        matches!(self, Self::Confirmed(_)) || (!sms && self == Self::Ready)
    }
}

struct Child(HWND);
impl Drop for Child {
    fn drop(&mut self) {
        unsafe {
            if IsWindow(Some(self.0)).as_bool() {
                let _ = DestroyWindow(self.0);
            }
        }
    }
}

pub(super) struct Pane {
    id: u32,
    sms: bool,
    host: Child,
    ctrl: ICoreWebView2Controller,
    state: Rc<Cell<Status>>,
    started: Instant,
    shown: bool,
    reading: Rc<Cell<bool>>,
}

impl Drop for Pane {
    fn drop(&mut self) {
        unsafe {
            let _ = self.ctrl.Close();
        }
    }
}

impl Pane {
    unsafe fn open(
        hwnd: HWND,
        env: &ICoreWebView2Environment,
        id: u32,
        sms: bool,
        test: bool,
    ) -> Result<Self> {
        let host = Child(CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            w!("STATIC"),
            w!("网易云音乐"),
            WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            0,
            0,
            1,
            1,
            Some(hwnd),
            None,
            None,
            None,
        )?);
        let ctrl = controller(env.clone(), host.0, Some(id))?;
        let pane = Self {
            id,
            sms,
            ctrl,
            host,
            state: Rc::new(Cell::new(Status::Connecting)),
            started: Instant::now(),
            shown: false,
            reading: Rc::new(Cell::new(false)),
        };
        pane.load(test)?;
        Ok(pane)
    }

    unsafe fn load(&self, test: bool) -> Result<()> {
        let view = self.ctrl.CoreWebView2()?;
        let profile = view.cast::<ICoreWebView2_13>()?.Profile()?;
        let mut private = windows_core::BOOL::default();
        profile.IsInPrivateModeEnabled(&mut private)?;
        ensure!(private.as_bool(), "需要独立的 WebView2 隐私窗口");
        let settings = view.Settings()?;
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetIsZoomControlEnabled(false)?;
        settings.SetAreDefaultContextMenusEnabled(false)?;
        settings.SetIsWebMessageEnabled(self.sms)?;
        let mut token = 0;
        let state = self.state.clone();
        view.add_ProcessFailed(
            &ProcessFailedEventHandler::create(Box::new(move |_, _| {
                state.set(Status::Unavailable);
                Ok(())
            })),
            &mut token,
        )?;
        view.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(|_, e| {
                if let Some(args) = e {
                    args.SetHandled(true)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
        let fixture = test && self.sms;
        let state = self.state.clone();
        view.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, e| {
                if let Some(args) = e {
                    let mut p = PWSTR::null();
                    args.Uri(&mut p)?;
                    let raw = take_pwstr(p);
                    // NavigateToString may announce a data URI before the
                    // synthetic document commits with the about:blank origin.
                    if !(official(&raw)
                        || (fixture && (raw == "about:blank" || raw.starts_with("data:text/html"))))
                    {
                        args.SetCancel(true)?;
                        state.set(Status::Unavailable);
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;
        let state = self.state.clone();
        let sms = self.sms;
        view.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |_, e| {
                if let Some(args) = e {
                    let mut success = windows_core::BOOL::default();
                    args.IsSuccess(&mut success)?;
                    if !success.as_bool() {
                        state.set(Status::Unavailable);
                    } else if !sms {
                        state.set(state.get().signal("ready"));
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;
        if !sms {
            // Let users interact with the official page even if artwork or
            // other nonessential resources are delaying NavigationCompleted.
            let state = self.state.clone();
            view.cast::<ICoreWebView2_2>()?.add_DOMContentLoaded(
                &DOMContentLoadedEventHandler::create(Box::new(move |sender, _| {
                    if let Some(v) = sender {
                        let mut p = PWSTR::null();
                        v.Source(&mut p)?;
                        if official(&take_pwstr(p)) {
                            state.set(state.get().signal("ready"));
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )?;
        } else {
            let state = self.state.clone();
            // WebMessageReceived on CoreWebView2 only accepts top-level messages.
            view.add_WebMessageReceived(
                &WebMessageReceivedEventHandler::create(Box::new(move |_, e| {
                    if let Some(args) = e {
                        let mut p = PWSTR::null();
                        args.Source(&mut p)?;
                        let source = take_pwstr(p);
                        if !(official(&source) || (fixture && source == "about:blank")) {
                            return Ok(());
                        }
                        if args.TryGetWebMessageAsString(&mut p).is_ok() {
                            state.set(state.get().signal(&take_pwstr(p)));
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )?;
            view.cast::<ICoreWebView2_2>()?.add_DOMContentLoaded(
                &DOMContentLoadedEventHandler::create(Box::new(move |sender, _| {
                    if let Some(v) = sender {
                        let mut p = PWSTR::null();
                        v.Source(&mut p)?;
                        let source = take_pwstr(p);
                        if official(&source) {
                            v.ExecuteScript(
                                &HSTRING::from(SMS),
                                &ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(()))),
                            )?;
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )?;
        }
        if fixture {
            // No phone, SMS request, real login form or consent during self-test.
            let html = format!(
                r#"<!doctype html><body><script>
              const CtWebLogin = window.CtWebLogin = {{
                LoginModal(opts) {{
                  if(opts.modalType!=='captchaLogin'||!opts.parentNode||typeof opts.onSuccess!=='function') throw Error();
                  opts.parentNode.textContent='test';
                }},
                getIsVisible() {{return true}}
              }};
              ((location, fetch)=>{{ {SMS} }})({{origin:'https://music.163.com'}},
                  async ()=>({{json:async ()=>({{code:200,data:{{allow:true}}}})}}));
              </script></body>"#
            );
            view.NavigateToString(&HSTRING::from(html))?;
        } else {
            view.Navigate(if sms {
                w!("https://music.163.com/")
            } else {
                w!("https://music.163.com/#/login")
            })?;
        }
        Ok(())
    }

    unsafe fn position(&self, r: RECT) -> Result<()> {
        let w = r.right - r.left;
        let h = r.bottom - r.top;
        SetWindowPos(
            self.host.0,
            Some(HWND_TOP),
            r.left,
            r.top,
            w,
            h,
            SWP_NOACTIVATE,
        )?;
        let dpi = GetDpiForWindow(self.host.0).max(96) as f64 / 96.;
        let (min_w, min_h) = if self.sms { (540., 425.) } else { (980., 680.) };
        let zoom = (w as f64 / min_w).min(h as f64 / min_h) / dpi;
        self.ctrl.SetZoomFactor(zoom.clamp(0.25, 1.))?;
        self.ctrl.SetBounds(RECT {
            left: 0,
            top: 0,
            right: w,
            bottom: h,
        })?;
        Ok(())
    }

    unsafe fn advance(&mut self, net: &Arc<Net>) -> Result<()> {
        let state = self.state.get();
        match state {
            Status::Connecting if self.started.elapsed() >= Duration::from_secs(35) => {
                net.web_status(self.id, Some("连接网易云音乐超时，请重试。"));
                return Ok(());
            }
            Status::Confirmed(t) if t.elapsed() >= Duration::from_secs(5) => {
                net.web_status(self.id, Some("未能验证网易云账号，请重新登录。"));
                return Ok(());
            }
            Status::Closed => {
                net.web_result(self.id, None);
                return Ok(());
            }
            Status::Unavailable => {
                net.web_status(self.id, Some(FAILED));
                return Ok(());
            }
            Status::Connecting => return Ok(()),
            _ => {}
        }
        if !self.shown {
            self.ctrl.SetIsVisible(true)?;
            let _ = ShowWindow(self.host.0, SW_SHOWNOACTIVATE);
            self.shown = true;
            net.web_status(self.id, None);
        }
        if !state.can_check(self.sms) || self.reading.replace(true) {
            return Ok(());
        }
        let manager = self
            .ctrl
            .CoreWebView2()?
            .cast::<ICoreWebView2_2>()?
            .CookieManager()?;
        let id = self.id;
        let session = net.clone();
        let reading = self.reading.clone();
        manager.GetCookies(
            w!("https://music.163.com/api/w/nuser/account/get"),
            &GetCookiesCompletedHandler::create(Box::new(move |hr, cookies| {
                reading.set(false);
                if hr.is_err() || !session.web_waiting(id) {
                    return Ok(());
                }
                if let Some(list) = cookies {
                    let mut n = 0;
                    list.Count(&mut n)?;
                    let mut jar = std::collections::BTreeMap::new();
                    for i in 0..n {
                        let c = list.GetValueAtIndex(i)?;
                        let mut ptr = PWSTR::null();
                        c.Name(&mut ptr)?;
                        let name = take_pwstr(ptr);
                        c.Value(&mut ptr)?;
                        jar.insert(name, take_pwstr(ptr));
                    }
                    session.web_result(id, Some(jar));
                }
                Ok(())
            })),
        )?;
        Ok(())
    }
}

// Create the controller from the outer Win32 message pump, outside the
// WebMessageReceived callback. Re-entering WebView2 inside it can deadlock.
pub(super) unsafe fn update(
    slot: &mut Option<Pane>,
    hwnd: HWND,
    env: &ICoreWebView2Environment,
    net: &Arc<Net>,
    request: Request,
    test: bool,
) {
    let Request { id, sms, bounds } = request;
    let Some(rect) = bounds else {
        if slot.as_ref().is_some_and(|p| p.id == id) {
            *slot = None;
            let _ = KillTimer(Some(hwnd), TIMER);
        }
        return;
    };
    if !net.web_waiting(id) {
        return;
    }
    if slot.as_ref().is_none_or(|p| p.id != id) {
        *slot = None;
        let Ok(pane) = Pane::open(hwnd, env, id, sms, test) else {
            net.web_status(id, Some(FAILED));
            return;
        };
        if !net.web_waiting(id) {
            return;
        }
        *slot = Some(pane);
        SetTimer(Some(hwnd), TIMER, 400, None);
    }
    if slot.as_ref().is_some_and(|p| p.position(rect).is_err()) {
        net.web_status(id, Some(FAILED));
        *slot = None;
    }
}

pub(super) unsafe fn tick(slot: &mut Option<Pane>, hwnd: HWND, net: &Arc<Net>) {
    if let Some(pane) = slot {
        if net.web_waiting(pane.id) && pane.advance(net).is_err() {
            net.web_status(pane.id, Some(FAILED));
        }
        if net.web_waiting(pane.id) {
            return;
        }
    }
    *slot = None;
    let _ = KillTimer(Some(hwnd), TIMER);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn login_bounds_and_origin_are_limited() {
        let q = request("5:sms:10,12,565,531").unwrap();
        assert!(q.sms && q.id == 5 && q.bounds.unwrap().top == 12);
        assert!(request("5:close").unwrap().bounds.is_none());
        for bad in [
            "5:other:10,12,565,531",
            "5:sms:50,12,25,535",
            "5:web:-5,10,15,16",
            "5:web:10,12,16,18,23",
        ] {
            assert!(request(bad).is_none());
        }
        assert!(official("https://music.163.com/#/login"));
        for url in [
            "https://music.163.com.example.com",
            "http://music.163.com",
            "https://music.163.com:1234",
            "https://music.163.com@example.org",
        ] {
            assert!(!official(url));
        }
    }
    #[test]
    fn sms_waits_for_confirmation_from_the_official_dialog() {
        let initial = Status::Connecting;
        assert_eq!(initial.signal("confirmed"), initial);
        let ready = initial.signal("ready");
        assert!(ready.can_check(false) && !ready.can_check(true));
        assert!(ready.signal("confirmed").can_check(true));
        assert_eq!(ready.signal("closed").signal("confirmed"), Status::Closed);
        assert_eq!(
            ready.signal("unavailable").signal("ready"),
            Status::Unavailable
        );
        assert!(
            SMS.contains("window.chrome.webview.postMessage(state)")
                && SMS.contains("CtWebLogin.LoginModal")
        );
    }
}
