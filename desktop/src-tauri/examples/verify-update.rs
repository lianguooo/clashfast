//! Offline verification with the same library and public key as the updater.
use base64::{Engine as _, engine::general_purpose::STANDARD};
use minisign_verify::{PublicKey, Signature};
use std::{env, fs, path::Path};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))?;
    let public = config["plugins"]["updater"]["pubkey"]
        .as_str()
        .ok_or("missing public key")?;
    let key = PublicKey::decode(&String::from_utf8(STANDARD.decode(public)?)?)?;
    let version = config["version"].as_str().ok_or("missing version")?;
    let asset = env::args().nth(1).ok_or("expected asset path")?;
    let signature = fs::read_to_string(format!("{asset}.sig"))?;
    if let Some(path) = env::args().nth(2) {
        let policy: tauri_plugin_updater::Config = serde_json::from_value(config["plugins"]["updater"].clone())?;
        let release: tauri_plugin_updater::RemoteRelease = serde_json::from_slice(&fs::read(path)?)?;
        let url = format!("https://github.com/lianguooo/clashfast/releases/download/v{version}/clashfast.app.tar.gz");
        if !policy.require_signed_version
            || policy.allow_downgrades
            || release.version.to_string() != version
            || release.download_url("darwin-aarch64")?.as_str() != url
            || release.signature("darwin-aarch64")? != signature.trim()
        {
            return Err("unexpected update configuration or manifest".into());
        }
    }
    let sig = Signature::decode(&String::from_utf8(STANDARD.decode(signature.trim())?)?)?;
    let mut bytes = fs::read(Path::new(&asset))?;
    key.verify(&bytes, &sig, true)?;
    let signed = sig
        .trusted_comment()
        .split('\t')
        .find_map(|value| value.strip_prefix("version:"));
    if signed != Some(version) {
        return Err("incorrect signed version".into());
    }
    let first = bytes.first_mut().ok_or("empty asset")?;
    *first ^= 1;
    if key.verify(&bytes, &sig, true).is_ok() {
        return Err("accepted corrupt data".into());
    }
    println!("Verified {version} and rejected tampered bytes");
    Ok(())
}
