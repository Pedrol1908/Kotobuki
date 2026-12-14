use super::*;

fn reply(data: V, cookies: &[&str]) -> ureq::Response {
    let set: String = cookies
        .iter()
        .map(|v| format!("Set-Cookie: {v}\r\n"))
        .collect();
    format!("HTTP/1.1 200 OK\r\n{set}Content-Type: application/json\r\n\r\n{data}")
        .parse()
        .unwrap()
}

fn scanning() -> Stage {
    let mut step = Stage::New;
    let qr = step
        .start(reply(
            json!({"code":200,"data":{"unikey":"fixture"}}),
            &["first=fake; Path=/; Secure"],
        ))
        .unwrap();
    assert!(qr["img"]
        .as_str()
        .unwrap()
        .starts_with("data:image/svg+xml;base64,"));
    assert!(qr.get("key").is_none());
    step
}

const TEST_COOKIE: &str = "MUSIC_U=fixture==; Domain=.music.163.com; Path=/; Secure; HttpOnly";

#[test]
fn reauthorization_discards_the_old_key_and_never_commits() {
    for body in [
        json!({"code":8821}),
        json!({"code":"8821","message":"do not relay this"}),
        json!({"code":200,"data":{"code":"8821","unikey":"stale"}}),
    ] {
        let expected = json!({"state":"reauthorize","code":8821});
        let mut start = Stage::New;
        assert_eq!(
            start.start(reply(body.clone(), &[TEST_COOKIE])).unwrap(),
            expected
        );
        assert!(matches!(start, Stage::Closed));
        let net = Net::new(&std::env::temp_dir().join(random(16))).unwrap();
        let id = net.begin_login(false).as_u64().unwrap() as u32;
        let status = net
            .advance_login(id, |step| {
                *step = scanning();
                step.poll(reply(json!({"code":802}), &[]))?;
                step.poll(reply(body, &[TEST_COOKIE]))
            })
            .unwrap();
        assert_eq!(status, expected);
        assert_eq!(net.login_step(id).unwrap()["state"], "closed");
        net.web_result(id, Some(Jar::from([("MUSIC_U".into(), "test".into())])));
        assert!(net.commit_login(id).is_err());
        assert!(!net.logged_in() && !net.file.exists());
        let web = net.begin_login(true).as_u64().unwrap() as u32;
        assert!(net.login_step(id).is_err());
        assert!(net.web_waiting(web));
        net.web_result(web, None);
        assert_eq!(net.login_step(web).unwrap()["state"], "closed");
        assert!(net.commit_login(web).is_err());
    }
}

#[test]
fn official_login_still_requires_account_verification() {
    let net = Net::new(&std::env::temp_dir().join(random(16))).unwrap();
    let id = net.begin_login(true).as_u64().unwrap() as u32;
    net.web_result(id, Some(Jar::new()));
    assert!(net.web_waiting(id));
    net.web_result(id, Some(Jar::from([("MUSIC_U".into(), "test".into())])));
    assert!(net.commit_login(id).is_err());
    assert!(net
        .advance_login(id, |step| step.verify(|_| profile(&json!({"code":8821}))))
        .is_err());
    assert!(net.commit_login(id).is_err());
    let ok = net
        .advance_login(id, |step| {
            step.verify(|_| profile(&json!({"code":200,"account":{"id":42}})))
        })
        .unwrap();
    assert_eq!(ok["state"], "verified");
    net.cancel_login(id);
    assert!(net.commit_login(id).is_err());
    assert!(!net.logged_in() && !net.file.exists());
}

#[test]
fn scan_confirm_verify_retry_and_encrypted_restore() {
    let dir = std::env::temp_dir().join(format!("Kotobuki-login-test-{}", random(16)));
    fs::create_dir(&dir).unwrap();
    let net = Net::new(&dir).unwrap();
    let id = net.begin_login(false).as_u64().unwrap() as u32;
    net.advance_login(id, |step| {
        *step = scanning();
        for (n, state) in [(801, "waiting"), (802, "scanned")] {
            assert_eq!(step.poll(reply(json!({"code":n}), &[]))?["state"], state);
        }
        let r = step.poll(reply(
            json!({"code":"803"}),
            &["__csrf=test; Path=/", TEST_COOKIE],
        ))?;
        assert_eq!(r, json!({"state":"confirmed"}));
        Ok(r)
    })
    .unwrap();
    assert!(net.commit_login(id).is_err());
    assert!(net
        .advance_login(id, |step| step
            .verify(|_| profile(&json!({"code":200,"account":null}))))
        .is_err());
    assert!(!net.logged_in() && !net.file.exists());
    net.advance_login(id, |step|step.verify(|jar|{
        assert_eq!(jar["MUSIC_U"],"fixture==");
        assert_eq!(jar["first"],"fake");
        assert_eq!(jar["__csrf"],"test");
        profile(&json!({"code":200,"account":{"id":"42"},"profile":{"userId":42,"nickname":"测试"}}))
    })).unwrap();
    assert!(!net.logged_in() && !net.file.exists());
    assert_eq!(
        net.commit_login(id).unwrap(),
        json!({"userId":42,"nickname":"测试"})
    );
    assert!(net.logged_in());
    assert!(net.commit_login(id).is_err());
    assert!(Net::new(&dir).unwrap().logged_in());
    net.logout().unwrap();
    assert!(!net.logged_in() && !net.file.exists());
    fs::remove_dir(&dir).unwrap();
}

#[test]
fn session_must_apply_to_the_verification_url() {
    for invalid in [
        "MUSIC_U=test; Domain=other.invalid; Path=/",
        "MUSIC_U=test; Path=/api/login",
        "MUSIC_U=deleted; Path=/; Max-Age=0",
        "MUSIC_U=test; Path=/; Expires=Wed, 01 Jan 2020 00:00:00 GMT",
        "MUSIC_U=; Path=/",
        "other=value; Path=/",
    ] {
        let mut step = scanning();
        assert!(step.poll(reply(json!({"code":803}), &[invalid])).is_err());
        assert!(matches!(step, Stage::Scanning { .. }));
        let r = step
            .poll(reply(
                json!({"code":200,"data":{"code":"803"}}),
                &[TEST_COOKIE],
            ))
            .unwrap();
        assert_eq!(r, json!({"state":"confirmed"}));
    }
}

#[test]
fn expired_deleted_or_rejected_never_signs_in() {
    let mut step = scanning();
    step.poll(reply(json!({"code":802}), &[TEST_COOKIE]))
        .unwrap();
    assert!(step
        .poll(reply(
            json!({"code":803}),
            &["MUSIC_U=; Path=/; Domain=.music.163.com; Max-Age=0"]
        ))
        .is_err());
    assert_eq!(
        step.poll(reply(json!({"code":800}), &[])).unwrap()["state"],
        "expired"
    );
    assert!(step
        .poll(reply(json!({"code":803}), &[TEST_COOKIE]))
        .is_err());
    for d in [
        json!({"code":301,"account":{"id":88}}),
        json!({"code":200,"profile":{"userId":88}}),
        json!({"code":200,"account":{"id":0}}),
        json!({"code":200,"account":{"id":12},"profile":{"userId":88}}),
    ] {
        assert!(profile(&d).is_err());
    }
    assert_eq!(
        profile(&json!({"code":"200","account":{"id":88}})).unwrap()["userId"],
        88
    );
}

#[test]
fn late_results_cannot_commit_or_replace_web_login() {
    let net = Net::new(&std::env::temp_dir().join(random(16))).unwrap();
    let id = net.begin_login(false).as_u64().unwrap() as u32;
    let mut other = 0;
    let late = net.advance_login(id, |step| {
        other = net.begin_login(true).as_u64().unwrap() as u32;
        *step = Stage::Verified(Jar::new(), json!({}));
        Ok(V::Null)
    });
    assert!(late.is_err() && net.commit_login(id).is_err());
    net.cancel_login(id);
    net.web_result(id, None);
    assert!(net.web_waiting(other));
    net.web_result(other, Some(Jar::from([("MUSIC_U".into(), "test".into())])));
    net.web_result(other, None);
    assert!(!net.web_waiting(other));
    assert!(net.commit_login(other).is_err());
    net.cancel_login(other);
    assert!(net.login_step(other).is_err());
    assert!(!net.logged_in());
}
