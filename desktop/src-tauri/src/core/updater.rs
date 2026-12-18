//! Legacy update IPC is disabled. The native flow owns the update and prompts for consent.
use serde::Serialize;
#[allow(dead_code)]
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum InstallUpdateOutcome {
    Installed,
    Cancelled,
    UpdateChanged,
}

#[allow(dead_code)]
#[derive(Clone, Serialize, specta::Type)]
#[serde(tag = "event", content = "data")]
pub enum DownloadEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        chunk_length: usize,
    },
    Finished,
    Installing,
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
mod github {
    use std::time::Duration;

    use anyhow::{Context as _, Result, ensure};
    use tauri::AppHandle;
    use tauri_plugin_dialog::{DialogExt as _, MessageDialogButtons};
    use tauri_plugin_updater::UpdaterExt as _;

    use crate::core::handle::Handle;

    static UPDATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    fn approved_asset(version: &str, url: &str) -> bool {
        let mut parts = version.split('.');
        (0..3).all(|_| parts.next().is_some_and(|v| v.parse::<u32>().is_ok()))
            && parts.next().is_none()
            && url
                == format!("https://github.com/lianguooo/clashfast/releases/download/v{version}/clashfast.app.tar.gz")
    }

    async fn confirm(app: &AppHandle, version: String) -> Result<bool> {
        let app = app.clone();
        Ok(tauri::async_runtime::spawn_blocking(move || {
            app.dialog()
                .message(format!("发现 clashfast {version}。\n\n确认后将从 GitHub 下载并验证更新包。安装完成后会重启客户端，现有连接会短暂中断。"))
                .title("clashfast 软件更新")
                .buttons(MessageDialogButtons::OkCancelCustom("下载并安装".into(), "稍后".into()))
                .blocking_show()
        })
        .await?)
    }

    pub async fn check(app: AppHandle, manual: bool) -> Result<()> {
        let _guard = UPDATE.try_lock().context("clashfast 正在检查或安装更新")?;
        let updater = app.updater_builder().timeout(Duration::from_secs(20)).build()?;
        let Some(mut update) = updater.check().await.context("无法从 GitHub 检查更新，请稍后再试")? else {
            if manual {
                app.dialog().message("已是最新版本。").title("clashfast").show(|_| {});
            }
            return Ok(());
        };
        ensure!(
            approved_asset(&update.version, update.download_url.as_str()),
            "更新包来源或版本不正确"
        );
        if Handle::global().is_exiting() || !confirm(&app, update.version.clone()).await? {
            return Ok(());
        }
        if Handle::global().is_exiting() {
            return Ok(());
        }
        update.timeout = Some(Duration::from_secs(300));
        let result = async {
            let bytes = update.download(|_, _| {}, || {}).await.context("下载或签名校验失败")?;
            ensure!(!Handle::global().is_exiting(), "正在退出，已取消本次安装");
            tauri::async_runtime::spawn_blocking(move || update.install(bytes))
                .await?
                .context("无法安装更新")?;
            anyhow::Ok(())
        }
        .await;
        if let Err(error) = result {
            app.dialog()
                .message(format!("{error}。请稍后在设置中重新检查更新。"))
                .title("clashfast 更新失败")
                .show(|_| {});
            return Ok(());
        }
        crate::feat::restart_app().await;
        Ok(())
    }

    #[cfg(not(debug_assertions))]
    pub fn schedule(app: AppHandle) {
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(25)).await;
            while !Handle::global().is_exiting() {
                if let Err(error) = check(app.clone(), false).await {
                    log::warn!("clashfast update: {error}");
                }
                tokio::time::sleep(Duration::from_secs(24 * 60 * 60)).await;
            }
        });
    }

    #[cfg(test)]
    mod tests {
        use super::approved_asset;

        #[test]
        fn only_tagged_clashfast_assets_are_accepted() {
            let valid = "https://github.com/lianguooo/clashfast/releases/download/v2.7.1/clashfast.app.tar.gz";
            assert!(approved_asset("2.7.1", valid));
            assert!(!approved_asset("2.7.2", valid));
            assert!(!approved_asset("2.7.1", &valid.replace("lianguooo", "other")));
            assert!(!approved_asset("2.7.1", &valid.replace("https:", "http:")));
        }
    }
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub use github::check;
#[cfg(all(target_os = "macos", target_arch = "aarch64", not(debug_assertions)))]
pub use github::schedule;
