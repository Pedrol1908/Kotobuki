//! The non-commercial viewer is a separate, optional, standalone document.
//! Only a matching release file can be served inside the sandboxed frame.
use crate::net;
use anyhow::{ensure, Context, Result};
use sha2::{Digest, Sha256};
use std::{fs::File, io::Read, path::Path, sync::Arc, time::Duration};
const NAME: &str = "Kotobuki-TextPV.html";
const PIN: &str = include_str!("../TextPV/viewer.sha256");

fn verify(input: impl Read) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    input.take(1024 * 1024).read_to_end(&mut bytes)?;
    ensure!(
        hex::encode(Sha256::digest(&bytes)) == PIN.trim(),
        "文字 PV 组件与当前版本不匹配"
    );
    Ok(bytes)
}

pub fn load(dir: &Path) -> Option<Vec<u8>> {
    let exe = std::env::current_exe().ok()?;
    [exe.with_file_name(NAME), dir.join(NAME)]
        .into_iter()
        .find_map(|path| verify(File::open(path).ok()?).ok())
}

pub fn install(dir: &Path) -> Result<()> {
    let url = format!(
        "https://github.com/Pedrol1908/Kotobuki/releases/download/windows-v{}/{NAME}",
        env!("CARGO_PKG_VERSION")
    );
    // Separate agent with no player cookies. Redirects go to GitHub's asset storage.
    let client = ureq::AgentBuilder::new()
        .tls_connector(Arc::new(native_tls::TlsConnector::new()?))
        .https_only(true)
        .redirects(5)
        .timeout(Duration::from_secs(30))
        .build();
    let response = client
        .get(&url)
        .call()
        .context("文字 PV 下载失败，请从本版本的 GitHub 发布页获取组件")?;
    let bytes = verify(response.into_reader())?;
    net::save(&dir.join(NAME), &bytes)
}
#[cfg(test)]
mod tests {
    #[test]
    fn rejects_unknown_viewer() {
        assert_eq!(hex::decode(super::PIN.trim()).unwrap().len(), 32);
        assert!(super::verify(&b"<html>unknown</html>"[..]).is_err());
    }
}
