//! Install only the native host and unpacked extension shipped with this executable.
use anyhow::{Context, Result, ensure};
use std::path::PathBuf;

static REGISTRATION: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[cfg(any(target_os = "macos", windows))]
fn register() -> Result<PathBuf> {
    use std::process::Command;

    let executable = tauri::utils::platform::current_exe()?;
    let dir = executable.parent().context("无法定位 clashfast 安装目录")?;
    #[cfg(target_os = "macos")]
    let (mut command, support) = {
        let path = dir
            .parent()
            .context("无法定位应用资源")?
            .join("Resources/clashfastplugin/install.command");
        ensure!(path.is_file(), "未找到内置插件，请安装完整的 clashfast");
        let mut command = Command::new("/bin/zsh");
        command.arg("-f").arg(path);
        (command, dirs::data_dir())
    };
    #[cfg(windows)]
    let (mut command, support) = {
        use std::os::windows::process::CommandExt as _;
        // Windows PowerShell 5.1 can classify a verbatim local path from
        // Tauri as remote under RemoteSigned. Keep the user's policy intact.
        let script = dir.join("clashfastplugin/install.ps1");
        let script = dunce::simplified(&script);
        ensure!(script.is_file(), "未找到内置插件，请安装完整的 clashfast");
        let mut command = Command::new("powershell.exe");
        command
            .creation_flags(0x08000000)
            .args(["-NoProfile", "-NonInteractive", "-File"])
            .arg(script);
        (command, dirs::data_local_dir())
    };

    let result = command.output().context("无法启动 clashfastplugin 注册程序")?;
    ensure!(
        result.status.success(),
        "clashfastplugin 注册失败，请检查当前用户的权限或同名宿主冲突"
    );
    let path = support
        .context("无法定位当前用户的配置目录")?
        .join("app.wayline.verge.chrome/clashfastplugin");
    ensure!(path.join("manifest.json").is_file(), "扩展目录缺少 manifest.json");
    Ok(path)
}

#[cfg(not(any(target_os = "macos", windows)))]
fn register() -> Result<PathBuf> {
    anyhow::bail!("当前平台尚不支持内置扩展")
}

pub async fn ensure_registered() -> Result<PathBuf> {
    let _guard = REGISTRATION.lock().await;
    tauri::async_runtime::spawn_blocking(register).await?
}

#[cfg(not(debug_assertions))]
pub fn register_in_background() {
    tauri::async_runtime::spawn(async {
        if let Err(error) = ensure_registered().await {
            log::warn!("clashfastplugin: {error}");
        }
    });
}
