use crate::config::wayline;

#[tauri::command]
#[specta::specta]
pub async fn wayline_load() -> Result<String, String> {
    wayline::load().await.map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn wayline_save(input: String) -> Result<String, String> {
    wayline::save(&input).await.map_err(|error| error.to_string())
}

use crate::{
    core::{CoreManager, manager::RunningMode},
    utils::dirs,
};
use std::{collections::HashSet, path::Path, time::Duration};

#[derive(serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(deny_unknown_fields)]
pub struct PreconnectNodeStats {
    id: String,
    name: String,
    source: String,
    ready: u32,
    dialing: u32,
    hits: u64,
    misses: u64,
}

#[derive(serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(deny_unknown_fields)]
pub struct PreconnectStats {
    version: u8,
    capacity: u32,
    ready: u32,
    dialing: u32,
    hits: u64,
    misses: u64,
    nodes: Vec<PreconnectNodeStats>,
}

impl PreconnectStats {
    fn valid(&self) -> bool {
        const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
        if self.version != 1
            || self.capacity != 300
            || self.ready.saturating_add(self.dialing) > self.capacity
            || self.hits.saturating_add(self.misses) > MAX_SAFE_INTEGER
        {
            return false;
        }
        let mut ids = HashSet::new();
        let totals = self
            .nodes
            .iter()
            .try_fold((0u32, 0u32, 0u64, 0u64), |(ready, dialing, hits, misses), row| {
                if row.id.len() != 64
                    || !row.id.bytes().all(|c| c.is_ascii_hexdigit())
                    || !ids.insert(&row.id)
                    || row.name.is_empty()
                    || row.name.len() > 512
                    || row.source.is_empty()
                    || row.source.len() > 128
                {
                    return None;
                }
                Some((
                    ready.checked_add(row.ready)?,
                    dialing.checked_add(row.dialing)?,
                    hits.checked_add(row.hits)?,
                    misses.checked_add(row.misses)?,
                ))
            });
        totals == Some((self.ready, self.dialing, self.hits, self.misses))
    }
}

async fn read_pool_stats(path: &Path) -> anyhow::Result<PreconnectStats> {
    let builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(2));
    #[cfg(unix)]
    let builder = builder.unix_socket(path);
    #[cfg(windows)]
    let builder = builder.windows_named_pipe(path.as_os_str());
    let mut response = builder.build()?.get("http://localhost/wayline/poolV1").send().await?;
    anyhow::ensure!(response.status() == reqwest::StatusCode::OK);
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        anyhow::ensure!(data.len() + chunk.len() <= 4 * 1024 * 1024);
        data.extend_from_slice(&chunk);
    }
    let stats: PreconnectStats = serde_json::from_slice(&data)?;
    anyhow::ensure!(stats.valid());
    Ok(stats)
}

#[tauri::command]
#[specta::specta]
pub async fn clashfast_pool_stats() -> Result<PreconnectStats, String> {
    const UNAVAILABLE: &str = "连接池统计暂不可用";
    let manager = CoreManager::global();
    let generation = manager.current_core_readiness_generation();
    let mode = manager.get_running_mode();
    let path = match *mode {
        RunningMode::Sidecar => dirs::sidecar_ipc_path(),
        RunningMode::Service => dirs::ipc_path(),
        RunningMode::NotRunning => return Err(UNAVAILABLE.into()),
    }
    .map_err(|_| UNAVAILABLE)?;
    let stats = read_pool_stats(&path).await.map_err(|_| UNAVAILABLE)?;
    if generation != manager.current_core_readiness_generation()
        || !std::sync::Arc::ptr_eq(&mode, &manager.get_running_mode())
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(stats)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> serde_json::Value {
        serde_json::json!({"version":1, "capacity":300, "ready":8, "dialing":2, "hits":9, "misses":1,
            "nodes":[{"id":"a".repeat(64), "name":"测试", "source":"当前配置", "ready":8, "dialing":2, "hits":9, "misses":1}]})
    }

    #[test]
    fn pool_stats_reject_inconsistent_or_untrusted_data() {
        let valid = |v| serde_json::from_value::<PreconnectStats>(v).is_ok_and(|s| s.valid());
        assert!(valid(sample()));
        assert!(valid(
            serde_json::json!({"version":1, "capacity":300, "ready":0, "dialing":0, "hits":0, "misses":0, "nodes":[]})
        ));
        for (field, value) in [
            ("version", 2),
            ("capacity", 0),
            ("ready", 299),
            ("dialing", 0),
            ("hits", 8),
            ("misses", -1),
        ] {
            let mut stats = sample();
            stats[field] = value.into();
            assert!(!valid(stats));
        }
        let mut stats = sample();
        stats["nodes"][0]["server"] = "hidden".into();
        assert!(!valid(stats));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn pool_stats_unix_transport() -> anyhow::Result<()> {
        use std::os::unix::fs::DirBuilderExt;
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::UnixListener,
        };
        let nonce = getrandom::u64().map_err(|_| anyhow::anyhow!("test nonce unavailable"))?;
        let dir = Path::new("/tmp").join(format!("cf-test-{nonce:x}"));
        std::fs::DirBuilder::new().mode(0o700).create(&dir)?;
        let path = dir.join("stats.sock");
        let listener = UnixListener::bind(&path)?;
        let serve = async {
            let (mut client, _) = listener.accept().await?;
            let mut buf = [0u8; 1024];
            let n = client.read(&mut buf).await?;
            assert!(buf[..n].starts_with(b"GET /wayline/poolV1 HTTP/1.1"));
            let body = sample().to_string();
            client
                .write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes())
                .await?;
            Ok::<_, anyhow::Error>(())
        };
        let result = tokio::try_join!(serve, read_pool_stats(&path));
        std::fs::remove_file(&path)?;
        std::fs::remove_dir(&dir)?;
        let (_, stats) = result?;
        assert_eq!((stats.ready, stats.dialing, stats.hits, stats.misses), (8, 2, 9, 1));
        Ok(())
    }
}
