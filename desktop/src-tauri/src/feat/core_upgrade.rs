//! clashfast distributes a matched desktop, service and core.
#[derive(Debug, serde::Serialize, specta::Type)]
pub struct CoreUpgradeReport {
    pub upgraded: bool,
}

pub async fn upgrade_core(_force: bool) -> anyhow::Result<CoreUpgradeReport> {
    anyhow::bail!("clashfast 禁止单独升级内核")
}
