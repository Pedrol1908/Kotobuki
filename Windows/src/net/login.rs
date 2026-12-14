//! One isolated login attempt, following MeloXShared/Account/NeteaseLoginSession.swift.
//! Poll, verify and commit are separate so closing a sheet during a request
//! cannot replace the active account. No login key or cookie goes over RPC.
use super::*;
use cookie_store::CookieStore;

const ACCOUNT: &str = "/api/w/nuser/account/get";
const START: &str = "/api/login/qrcode/unikey";
const POLL: &str = "/api/login/qrcode/client/login";
const CANCELLED: &str = "本次登录已取消";

pub(super) struct Attempt {
    id: u32,
    stage: Stage,
}
enum Stage {
    New,
    Scanning { key: String, cookies: CookieStore },
    Web,
    WebReady,
    WebError(&'static str),
    Confirmed(Jar),
    Verified(Jar, V),
    Busy,
    Closed,
}

pub(super) fn has_session(jar: &Jar) -> bool {
    jar.get("MUSIC_U")
        .is_some_and(|s| !s.trim().is_empty() && !s.contains(['\n', '\r', ';']))
}

fn number(v: &V) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}

fn code(data: &V) -> Result<u64> {
    let n = number(&data["code"]).context("网易云返回的状态无效")?;
    Ok(if n == 200 {
        number(&data["data"]["code"]).unwrap_or(n)
    } else {
        n
    })
}

fn profile(data: &V) -> Result<V> {
    let status = code(data)?;
    ensure!(status == 200, "网易云未通过账号验证（{status}）");
    let data = if data["account"].is_object() {
        data
    } else {
        &data["data"]
    };
    let id = number(&data["account"]["id"])
        .filter(|n| *n > 0)
        .context("网易云暂未返回有效账号")?;
    let mut p = data["profile"].clone();
    if !p.is_object() {
        p = json!({});
    }
    if let Some(uid) = number(&p["userId"]) {
        ensure!(uid == id, "网易云返回的账号不一致");
    }
    p["userId"] = json!(id);
    if p["nickname"].as_str().is_none_or(str::is_empty) {
        p["nickname"] = json!("网易云音乐用户");
    }
    Ok(p)
}

fn applicable(cookies: &CookieStore, path: &str) -> Result<Jar> {
    let url = Url::parse(&format!("{SITE}{path}"))?;
    Ok(cookies
        .get_request_values(&url)
        .filter(|(_, value)| !value.is_empty())
        .map(|(k, v)| (k.to_owned(), v.to_owned()))
        .collect())
}

fn receive(cookies: &mut CookieStore, path: &str, response: ureq::Response) -> Result<V> {
    ensure!(
        (200..300).contains(&response.status()),
        "登录服务响应异常（HTTP {}）",
        response.status()
    );
    let url = Url::parse(&format!("{SITE}{path}"))?;
    for header in response.all("Set-Cookie") {
        let _ = cookies.parse(header, &url);
    }
    json_body(response).map_err(|_| anyhow!("网易云登录响应不完整"))
}

impl Stage {
    // This is an application status, not a transport error or proof of login.
    // Invalidate the key and the attempt's cookies before reporting it to the UI.
    fn reauthorize(&mut self) -> V {
        *self = Self::Closed;
        json!({"state":"reauthorize","code":8821})
    }

    fn verify(&mut self, check: impl FnOnce(&Jar) -> Result<V>) -> Result<V> {
        let Stage::Confirmed(jar) = self else {
            bail!(CANCELLED)
        };
        let p = check(jar)?;
        *self = Stage::Verified(std::mem::take(jar), p);
        Ok(json!({"state":"verified"}))
    }

    fn start(&mut self, response: ureq::Response) -> Result<V> {
        let mut cookies = CookieStore::default();
        let data = receive(&mut cookies, START, response)?;
        let status = code(&data)?;
        if status == 8821 {
            return Ok(self.reauthorize());
        }
        ensure!(status == 200, "二维码生成失败（{status}）");
        let key = data["unikey"]
            .as_str()
            .or(data["data"]["unikey"].as_str())
            .filter(|s| !s.is_empty())
            .context("网易云未返回二维码")?;
        let url = Url::parse_with_params(&format!("{SITE}/login"), &[("codekey", key)])?;
        let svg = qrcode::QrCode::new(url.as_str())?
            .render::<qrcode::render::svg::Color>()
            .build();
        *self = Self::Scanning {
            key: key.into(),
            cookies,
        };
        Ok(json!({"state":"waiting","img":format!("data:image/svg+xml;base64,{}",B64.encode(svg))}))
    }

    fn poll(&mut self, response: ureq::Response) -> Result<V> {
        let Self::Scanning { cookies, .. } = self else {
            bail!(CANCELLED)
        };
        let data = receive(cookies, POLL, response)?;
        match code(&data)? {
            8821 => Ok(self.reauthorize()),
            800 => {
                *self = Self::Closed;
                Ok(json!({"state":"expired"}))
            }
            801 => Ok(json!({"state":"waiting"})),
            802 => Ok(json!({"state":"scanned"})),
            803 => {
                let jar = applicable(cookies, ACCOUNT)?;
                ensure!(has_session(&jar), "已确认，但电脑尚未收到登录会话（803）");
                *self = Self::Confirmed(jar);
                Ok(json!({"state":"confirmed"}))
            }
            n => bail!("网易云未完成扫码授权（{n}）"),
        }
    }
}

impl Net {
    fn login_request(
        &self,
        path: &str,
        jar: &Jar,
        form: &[(&str, &str)],
    ) -> Result<ureq::Response> {
        let url = format!("{SITE}{path}");
        let mut request = self
            .http
            .request(if form.is_empty() { "GET" } else { "POST" }, &url)
            .timeout(Duration::from_secs(15))
            .set("Referer", &format!("{SITE}/"))
            .set("x-os", "web")
            .set("Cache-Control", "no-store")
            .set("Content-Type", "application/x-www-form-urlencoded");
        if !jar.is_empty() {
            request = request.set("Cookie", &cookie(jar));
        }
        let response = if form.is_empty() {
            request.call()
        } else {
            request.send_form(form)
        };
        response.map_err(|e| match e {
            ureq::Error::Status(n, _) => anyhow!("网易云登录请求失败（HTTP {n}）"),
            _ => anyhow!("无法连接网易云登录服务，请检查网络"),
        })
    }

    fn verify(&self, jar: &Jar) -> Result<V> {
        ensure!(has_session(jar), "未取得网易云登录状态");
        let r = self.login_request(ACCOUNT, jar, &[])?;
        let data = receive(&mut CookieStore::default(), ACCOUNT, r)?;
        // Some accounts return no profile on the web endpoint. The older
        // account endpoint must see this attempt's cookies, never self.auth.
        let first = profile(&data);
        if code(&data)? != 200
            || (first.is_ok()
                && (data["profile"].is_object() || data["data"]["profile"].is_object()))
        {
            return first;
        }
        if let Ok(legacy) = self.send_as(
            "/api/nuser/account/get",
            json!({}),
            false,
            false,
            jar.clone(),
        ) {
            if let Ok(second) = profile(&legacy) {
                if first
                    .as_ref()
                    .is_ok_and(|p| p["userId"] != second["userId"])
                {
                    bail!("网易云返回的账号不一致");
                }
                return Ok(second);
            }
        }
        first
    }

    pub fn restore_account(&self) -> Result<V> {
        let jar = self.auth.lock().unwrap().clone();
        let p = self.verify(&jar)?;
        ensure!(*self.auth.lock().unwrap() == jar, CANCELLED);
        Ok(p)
    }

    pub fn begin_login(&self, web: bool) -> V {
        let id = rand::random::<u32>();
        *self.pending.lock().unwrap() = Some(Attempt {
            id,
            stage: if web { Stage::Web } else { Stage::New },
        });
        json!(id)
    }

    pub fn cancel_login(&self, id: u32) {
        let mut slot = self.pending.lock().unwrap();
        if slot.as_ref().is_some_and(|a| a.id == id) {
            *slot = None;
        }
    }

    pub fn web_waiting(&self, id: u32) -> bool {
        self.pending
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|a| a.id == id && matches!(a.stage, Stage::Web | Stage::WebReady))
    }

    pub fn web_status(&self, id: u32, error: Option<&'static str>) {
        let mut slot = self.pending.lock().unwrap();
        if let Some(a) = slot
            .as_mut()
            .filter(|a| a.id == id && matches!(a.stage, Stage::Web | Stage::WebReady))
        {
            a.stage = error.map_or(Stage::WebReady, Stage::WebError);
        }
    }

    pub fn web_result(&self, id: u32, jar: Option<Jar>) {
        let mut slot = self.pending.lock().unwrap();
        if let Some(attempt) = slot
            .as_mut()
            .filter(|a| a.id == id && matches!(a.stage, Stage::Web | Stage::WebReady))
        {
            attempt.stage = match jar {
                Some(jar) if has_session(&jar) => Stage::Confirmed(jar),
                Some(_) => return,
                None => Stage::Closed,
            };
        }
    }

    pub fn login_step(&self, id: u32) -> Result<V> {
        self.advance_login(id, |step| match step {
            Stage::New => {
                step.start(self.login_request(START, &Jar::default(), &[("type", "3")])?)
            }
            Stage::Scanning { key, cookies } => {
                let r = self.login_request(
                    POLL,
                    &applicable(cookies, POLL)?,
                    &[("type", "3"), ("key", key)],
                )?;
                step.poll(r)
            }
            Stage::Confirmed(_) => step.verify(|jar| self.verify(jar)),
            _ => bail!(CANCELLED),
        })
    }

    // Never hold a lock over network I/O. A replacement, logout or
    // cancellation can invalidate an in-flight request immediately.
    fn advance_login(&self, id: u32, advance: impl FnOnce(&mut Stage) -> Result<V>) -> Result<V> {
        let mut step = {
            let mut slot = self.pending.lock().unwrap();
            let attempt = slot.as_mut().filter(|a| a.id == id).context(CANCELLED)?;
            match attempt.stage {
                Stage::Busy => bail!("正在处理上一次登录请求"),
                Stage::Web => return Ok(json!({"state":"web"})),
                Stage::WebReady => return Ok(json!({"state":"web","ready":true})),
                Stage::WebError(message) => {
                    return Ok(json!({"state":"unavailable","message":message}))
                }
                Stage::Closed => return Ok(json!({"state":"closed"})),
                Stage::Verified(..) => return Ok(json!({"state":"verified"})),
                _ => std::mem::replace(&mut attempt.stage, Stage::Busy),
            }
        };
        let result = advance(&mut step);
        let mut slot = self.pending.lock().unwrap();
        let attempt = slot.as_mut().filter(|a| a.id == id).context(CANCELLED)?;
        attempt.stage = step;
        result
    }

    pub fn commit_login(&self, id: u32) -> Result<V> {
        let mut slot = self.pending.lock().unwrap();
        let attempt = slot.as_mut().filter(|a| a.id == id).context(CANCELLED)?;
        let Stage::Verified(jar, profile) = &mut attempt.stage else {
            bail!("账号尚未通过验证")
        };
        let bytes = secret(&serde_json::to_vec(&jar)?, true).context("无法加密登录会话")?;
        let mut auth = self.auth.lock().unwrap();
        save(&self.file, &bytes).context("账号已验证，但本机保存失败，请检查磁盘空间或文件权限")?;
        *auth = std::mem::take(jar);
        let result = profile.take();
        *slot = None;
        Ok(result)
    }
}

#[cfg(test)]
mod tests;
