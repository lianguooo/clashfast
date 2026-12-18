mod policy;

use super::{Config, runtime::IRuntime};
use crate::{
    core::{CoreManager, handle::Handle},
    utils::dirs,
};
use anyhow::{Context as _, Result, bail, ensure};
use policy::{Catalog, compile, digest};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, io::ErrorKind, path::PathBuf};
use tokio::{fs, io::AsyncWriteExt as _};

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Policy {
    serial: u64,
    settings: Settings,
    hashes: BTreeMap<String, String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    #[serde(default)]
    warm: Vec<String>,
    system_port: u16,
    entries: Vec<Entry>,
    apps: Vec<AppRule>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            warm: vec![],
            system_port: 19640,
            entries: vec![],
            apps: vec![],
        }
    }
}

#[derive(Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Entry {
    name: String,
    port: u16,
    smart_port: Option<u16>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AppRule {
    path: String,
    target: String,
    enabled: bool,
}

#[derive(Deserialize)]
struct Save {
    profile: String,
    revision: String,
    settings: Settings,
}

#[derive(Serialize)]
struct View<'a> {
    profile: &'a str,
    revision: String,
    settings: &'a Settings,
    #[serde(flatten)]
    catalog: &'a Catalog,
}

fn revision(policy: &Policy, catalog: &Catalog) -> Result<String> {
    Ok(digest(serde_json::to_vec(&(policy, &catalog.hashes))?))
}

fn response(profile: &str, policy: &Policy, catalog: &Catalog) -> Result<String> {
    Ok(serde_json::to_string(&View {
        profile,
        revision: revision(policy, catalog)?,
        settings: &policy.settings,
        catalog,
    })?)
}

fn path(profile: &str) -> Result<PathBuf> {
    Ok(dirs::app_home_dir()?
        .join("wayline-v1")
        .join(format!("{}.json", digest(profile))))
}

async fn read(profile: &str) -> Result<Policy> {
    match fs::read(path(profile)?).await {
        Ok(data) => serde_json::from_slice(&data)
            .map(Policy::ignore_legacy_warm)
            .context("增强设置文件格式无效，请检查备份"),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(Policy::default()),
        Err(err) => Err(err).context("无法读取增强设置"),
    }
}

async fn persist(profile: &str, policy: &Policy) -> Result<()> {
    let path = path(profile)?;
    fs::create_dir_all(path.parent().context("配置目录不可用")?).await?;
    let temporary = path.with_extension(format!("{:032x}.tmp", getrandom::u64()?));
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temporary)
        .await?;
    let result: Result<()> = async {
        file.write_all(&serde_json::to_vec_pretty(policy)?).await?;
        file.sync_all().await?;
        drop(file);
        fs::rename(&temporary, &path).await?;
        Ok(())
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_file(temporary).await;
    }
    result
}

pub(crate) use policy::sanitize;

pub(crate) async fn check_chain(before: &IRuntime, after: &IRuntime) -> Result<()> {
    let profiles = Config::profiles().await.data_arc();
    if let (Some(profile), Some(before), Some(after)) = (
        profiles.current.as_deref(),
        before.config.as_ref(),
        after.config.as_ref(),
    ) {
        let policy = read(profile).await?;
        if !policy.hashes.is_empty() {
            policy::check_chain(&policy, before, after)?;
        }
    }
    Ok(())
}

pub(crate) async fn apply(profile: Option<&str>, runtime: &mut IRuntime) -> Result<()> {
    let Some(uid) = profile else { return Ok(()) };
    let policy = read(uid).await?;
    if policy.serial == 0 {
        return Ok(());
    }
    let config = runtime.config.as_mut().context("当前配置不可用")?;
    let catalog = Catalog::new(config)?;
    compile(config, &policy, &catalog)
}

struct Snapshot {
    profile: String,
    runtime: IRuntime,
    policy: Policy,
    catalog: Catalog,
}

async fn snapshot() -> Result<Snapshot> {
    let profiles = Config::profiles().await.data_arc();
    let profile = profiles
        .current
        .as_deref()
        .filter(|s| !s.is_empty())
        .context("请先选择订阅或本地配置")?
        .to_owned();
    let runtime = Config::render_profile(&profiles)
        .await
        .context("当前配置读取失败，请检查订阅或增强脚本")?;
    let catalog = Catalog::new(runtime.config.as_ref().context("当前配置不可用")?)?;
    let policy = read(&profile).await?;
    Ok(Snapshot {
        profile,
        runtime,
        policy,
        catalog,
    })
}

pub(crate) async fn load() -> Result<String> {
    let _write = Config::lock_config_write().await;
    let state = snapshot().await?;
    response(&state.profile, &state.policy, &state.catalog)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LiveCatalog {
    version: u8,
    ready: bool,
    system_port: Option<u16>,
    entries: Vec<Entry>,
}

impl LiveCatalog {
    fn matches(&self, expected: &Settings) -> bool {
        if expected.entries.is_empty() {
            return self.version == 2 && !self.ready && self.system_port.is_none() && self.entries.is_empty();
        }
        self.version == 2
            && self.ready
            && self.system_port == Some(expected.system_port)
            && self.entries.len() == expected.entries.len()
            && expected.entries.iter().all(|entry| self.entries.contains(entry))
    }
}

async fn verify(settings: &Settings) -> Result<()> {
    let request = Handle::mihomo()
        .load_ctx()
        .build_request(reqwest::Method::GET, "/wayline/entriesV2")?;
    let actual = request.send().await?.error_for_status()?.json::<LiveCatalog>().await?;
    ensure!(
        actual.matches(settings),
        "浏览器入口未通过内核校验，请检查端口占用、节点与地区数据库"
    );
    Ok(())
}

pub(crate) async fn save(input: &str) -> Result<String> {
    ensure!(input.len() <= 2 * 1024 * 1024, "设置内容过长");
    let request: Save = serde_json::from_str(input).context("输入格式或端口范围无效")?;
    let write = Config::try_lock_config_write().context("正在修改其他设置，请稍后重试")?;
    let manager = CoreManager::global();
    let guard = manager
        .claim_config_update(&write)
        .context("内核正在更新配置，请稍后重试")?;
    let Snapshot {
        profile,
        mut runtime,
        policy,
        catalog,
    } = snapshot().await?;
    ensure!(
        profile == request.profile && revision(&policy, &catalog)? == request.revision,
        "当前订阅或设置已变化，请重新加载后再保存"
    );
    let next = catalog.bind(request.settings, &policy)?;
    compile(runtime.config.as_mut().context("当前配置不可用")?, &next, &catalog)?;
    let reply = response(&profile, &next, &catalog)?;
    let original = Config::runtime().await.data_arc();
    ensure!(original.config.is_some(), "内核尚未就绪，请稍后再试");
    let outcome: Result<()> = async {
        manager
            .apply_wayline_runtime(&guard, runtime)
            .await
            .context("内核未能加载增强设置，请检查配置")?;
        if !next.settings.entries.is_empty() || !policy.settings.entries.is_empty() {
            verify(&next.settings)
                .await
                .context("浏览器入口未就绪，请检查端口占用、节点与地区数据库")?;
        }
        ensure!(
            Config::profiles().await.data_arc().current.as_deref() == Some(profile.as_str()),
            "订阅已切换，请重新加载"
        );
        ensure!(
            revision(&read(&profile).await?, &catalog)? == request.revision,
            "增强设置已更改，请重新加载"
        );
        persist(&profile, &next).await.context("无法写入增强设置")?;
        Ok(())
    }
    .await;
    if let Err(error) = outcome {
        let restored = manager.apply_wayline_runtime(&guard, (**original).clone()).await;
        Handle::refresh_clash();
        if restored.is_err() || (!policy.settings.entries.is_empty() && verify(&policy.settings).await.is_err()) {
            bail!("{error}。回滚未获确认，请检查内核运行状态");
        }
        bail!("{error}。已重新加载原配置");
    }
    Handle::refresh_clash();
    Ok(reply)
}
