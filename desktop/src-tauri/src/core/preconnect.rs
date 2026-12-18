use super::{CoreManager, manager::RunningMode};
use crate::{process::AsyncHandler, utils::dirs};
use std::{
    path::{Path, PathBuf},
    time::Duration,
};

pub(crate) fn socket(mode: RunningMode) -> anyhow::Result<PathBuf> {
    match mode {
        RunningMode::Sidecar => dirs::sidecar_ipc_path(),
        RunningMode::Service => dirs::ipc_path(),
        RunningMode::NotRunning => anyhow::bail!("core unavailable"),
    }
}

pub(crate) fn client(path: &Path) -> reqwest::Result<reqwest::Client> {
    let builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(2));
    #[cfg(unix)]
    let builder = builder.unix_socket(path);
    #[cfg(windows)]
    let builder = builder.windows_named_pipe(path.as_os_str());
    builder.build()
}

// A selection has already succeeded. A missed hint must never roll it back.
pub(crate) fn selected(group: &str, name: &str) {
    let manager = CoreManager::global();
    let generation = manager.current_core_readiness_generation();
    let mode = manager.get_running_mode();
    let body = serde_json::json!({"group":group, "name":name});
    AsyncHandler::spawn(move || async move {
        if generation != manager.current_core_readiness_generation()
            || !std::sync::Arc::ptr_eq(&mode, &manager.get_running_mode())
        {
            return;
        }
        let Ok(client) = socket(*mode).and_then(|path| Ok(client(&path)?)) else {
            return;
        };
        let _ = client
            .post("http://localhost/wayline/preconnectV1")
            .json(&body)
            .send()
            .await;
    });
}
