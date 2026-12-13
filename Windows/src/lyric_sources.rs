//! Independent source requests never receive the NetEase account cookie.
mod qrc;
use crate::net::Net;
use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{io::Read, time::Duration};
use url::Url;

const QQ: &str = "https://u.y.qq.com/cgi-bin/musicu.fcg";
const SMARTBOX: &str = "https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg";
// The original AMLL endpoint now redirects to this address. Keep automatic
// redirects disabled for all source requests, especially user templates.
const AMLL: &str = "https://api.beta.amllhub.bikonoo.com/api/v1/lyrics/ncm-lyrics";
const KEY: &str = "music.musichallSong.PlayLyricInfo.GetPlayLyricInfo";
fn read(response: ureq::Response) -> Result<String> {
    ensure!(
        (200..300).contains(&response.status()),
        "歌词服务未返回正文"
    );
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(4_194_305)
        .read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= 4_194_304, "歌词文件超过 4 MiB");
    Ok(String::from_utf8(bytes)?)
}
fn custom_url(raw: &str) -> Result<Url> {
    ensure!(
        raw.len() <= 8192 && !raw.contains(['{', '}', '\\']) && !raw.chars().any(char::is_control),
        "歌词地址无效"
    );
    let u = Url::parse(raw)?;
    ensure!(
        u.scheme() == "https"
            && u.host().is_some()
            && u.username().is_empty()
            && u.password().is_none()
            && u.fragment().is_none(),
        "请使用不含登录信息和片段的 HTTPS 地址"
    );
    Ok(u)
}
fn qq(net: &Net, body: Value) -> Result<Value> {
    let res=net.http.post(QQ).timeout(Duration::from_secs(15))
        .set("Referer","https://y.qq.com/")
        .set("User-Agent","Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 Chrome/91.0.4472.164 Safari/537.36")
        .send_json(body)?;
    let value: Value = serde_json::from_str(&read(res)?)?;
    ensure!(value["code"] == 0, "QQ 音乐歌词服务暂不可用");
    Ok(value)
}
fn id(p: &Value) -> Result<u64> {
    p["id"].as_u64().filter(|v| *v > 0).context("歌曲编号无效")
}
fn candidate(s: &Value) -> Option<Value> {
    let title = s["title"].as_str().filter(|v| !v.is_empty())?;
    let duration = s["interval"].as_u64()?;
    let artist = s["singer"]
        .as_array()?
        .iter()
        .filter_map(|a| a["name"].as_str())
        .collect::<Vec<_>>()
        .join(",");
    Some(
        json!({"id":id(s).ok()?,"title":title,"duration":duration,"album":s["album"]["title"],"artist":artist}),
    )
}
fn detail_request(data: &Value) -> (Value, usize) {
    let mut body = json!({"comm":{"ct":11,"cv":"1003006","uin":0,"tmeAppID":"qqmusiclight"}});
    let mut count = 0;
    for mid in data
        .pointer("/data/song/itemlist")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|s| s["mid"].as_str())
        .filter(|s| s.len() == 14 && s.bytes().all(|b| b.is_ascii_alphanumeric()))
        .take(5)
    {
        body[format!("song{count}")] = json!({"module":"music.pf_song_detail_svr","method":"get_song_detail_yqq","param":{"song_mid":mid}});
        count += 1;
    }
    (body, count)
}
// Use the same public suggestions and detail endpoints as the bundled QQ
// source when desktop search has no results. A suggestion alone has no
// duration, so it cannot be accepted as a match.
fn suggestions(net: &Net, query: &str) -> Result<Vec<Value>> {
    let response = net
        .http
        .get(SMARTBOX)
        .query("format", "json")
        .query("platform", "yqq.json")
        .query("utf8", "1")
        .query("uin", "0")
        .query("key", query)
        .set("Referer", "https://y.qq.com/")
        .set("Accept", "application/json")
        .timeout(Duration::from_secs(8))
        .call()?;
    let (body, count) = detail_request(&serde_json::from_str(&read(response)?)?);
    if count == 0 {
        return Ok(vec![]);
    }
    let details = qq(net, body)?;
    Ok((0..count)
        .filter_map(|i| candidate(&details[format!("song{i}")]["data"]["track_info"]))
        .collect())
}
pub fn fetch(net: &Net, p: &Value) -> Result<Value> {
    let field = |key: &str| {
        p[key]
            .as_str()
            .unwrap_or_default()
            .chars()
            .take(512)
            .collect::<String>()
    };
    match p["source"].as_str().unwrap_or_default() {
        "amll" => {
            let url = format!("{AMLL}/{}.ttml", id(p)?);
            let source = read(
                net.http
                    .get(&url)
                    .timeout(Duration::from_secs(15))
                    .set(
                        "Accept",
                        "application/ttml+xml, application/xml;q=0.9, text/xml;q=0.8",
                    )
                    .call()?,
            )?;
            ensure!(source.contains("<tt"), "没有对应的 AMLL 歌词");
            Ok(Value::String(source))
        }
        "custom" => {
            let url = custom_url(p["url"].as_str().unwrap_or_default())?;
            // Net's HTTP agent does not follow redirects or store cookies.
            let res = net
                .http
                .get(url.as_str())
                .timeout(Duration::from_secs(12))
                .call()
                .map_err(|_| anyhow::anyhow!("自定义歌词源请求失败"))?;
            Ok(Value::String(read(res)?))
        }
        "qqSearch" => {
            let query = field("query");
            ensure!(!query.trim().is_empty(), "请提供歌曲名称");
            let data = qq(
                net,
                json!({
                    "comm":{"ct":11,"cv":"1003006","uin":0,"tmeAppID":"qqmusiclight"},
                    "req_0":{"method":"DoSearchForQQMusicDesktop","module":"music.search.SearchCgiService",
                    "param":{"num_per_page":20,"page_num":1,"query":query,"search_type":0,"grp":1}}
                }),
            )?;
            let rows = data
                .pointer("/req_0/data/body/song/list")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .take(20)
                .filter_map(candidate)
                .collect::<Vec<_>>();
            Ok(Value::Array(if rows.is_empty() {
                suggestions(net, &query)?
            } else {
                rows
            }))
        }
        "qqLyrics" => {
            let encode = |k| STANDARD.encode(field(k));
            let data = qq(
                net,
                json!({
                    "comm":{"_channelid":"","_os_version":"6.2.9200-2","authst":"","ct":11,"cv":"1003006",
                        "patch":"118","psrf_access_token_expiresAt":0,"psrf_qqaccess_token":"","psrf_qqopenid":"",
                        "psrf_qqunionid":"","tmeAppID":"qqmusiclight","tmeLoginType":0,"uin":"","wid":""},
                    (KEY):{"method":"GetPlayLyricInfo","module":"music.musichallSong.PlayLyricInfo","param":{
                        "albumName":encode("album"),"crypt":1,"ct":19,"cv":2111,"interval":p["duration"].as_u64().unwrap_or_default(),
                        "lrc_t":0,"qrc":u8::from(p["verbatim"]==true),"qrc_t":0,"roma":1,"roma_t":0,
                        "singerName":encode("artist"),"songID":id(p)?,"songName":encode("title"),"trans":1,"trans_t":0,"type":0
                    }}
                }),
            )?;
            let info = &data[KEY]["data"];
            let text = |key: &str| info[key].as_str().and_then(qrc::decode).unwrap_or_default();
            let lyric = text("lyric");
            ensure!(!lyric.is_empty(), "QQ 音乐暂未提供可用歌词");
            Ok(
                json!({"lyric":lyric,"timed":info["qrc_t"].as_i64().unwrap_or_default()!=0,"translation":text("trans"),"roma":text("roma")}),
            )
        }
        _ => bail!("未知歌词来源"),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn suggestions_require_track_details_and_valid_ids() {
        let (body, n) = detail_request(&json!({"data":{"song":{"itemlist":[
            {"mid":"001yS0N33yPm1B"}, {"mid":"invalid"}, {"mid":"0123456789abc/"}, {"id":"123"}
        ]}}}));
        assert_eq!(n, 1);
        assert_eq!(body["song0"]["param"]["song_mid"], "001yS0N33yPm1B");
        let mut track = json!({"id":1,"title":"风","singer":[{"name":"甲"},{"name":"乙"}]});
        assert!(candidate(&track).is_none());
        track["interval"] = json!(240);
        assert_eq!(candidate(&track).unwrap()["artist"], "甲,乙");
        track["id"] = json!(0);
        assert!(candidate(&track).is_none());
    }
    #[test]
    fn custom_lyrics_use_https_without_credentials() {
        assert!(custom_url("https://example.org/track/347230?name=%E6%B5%B7").is_ok());
        for v in [
            "file:///file",
            "http://example.org/1",
            "https://a:b@example.org",
            "https://example.org/#x",
            "https://example.org/{id}",
        ] {
            assert!(custom_url(v).is_err());
        }
    }
}
