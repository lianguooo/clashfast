use super::IProfiles;
use anyhow::{Result, ensure};
use std::path::Path;
use tokio::{fs, io::AsyncWriteExt};

pub(crate) struct RuleEdit<'a> {
    pub profile: &'a str,
    pub require_current: bool,
    pub original: &'a str,
}

impl RuleEdit<'_> {
    pub fn check(&self, profiles: &IProfiles, index: &str) -> Result<()> {
        let owner = profiles.get_item(self.profile)?;
        ensure!(
            (!self.require_current || profiles.current.as_deref() == Some(self.profile))
                && matches!(owner.itype.as_deref(), Some("remote" | "local"))
                && owner.current_rules().is_some_and(|id| id.as_str() == index)
                && profiles.get_item(index)?.itype.as_deref() == Some("rules"),
            "订阅或规则文件已切换，请重新打开编辑器"
        );
        Ok(())
    }
}

pub(crate) async fn replace_checked(path: &Path, expected: Option<&str>, next: Option<&str>) -> Result<()> {
    let temporary = path.with_extension(format!("{:016x}.tmp", getrandom::u64()?));
    let mut file = if next.is_some() {
        Some(
            fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&temporary)
                .await?,
        )
    } else {
        None
    };
    let result: Result<()> = async {
        if let (Some(mut writer), Some(data)) = (file.take(), next) {
            if expected.is_some() {
                let metadata = fs::symlink_metadata(path).await?;
                ensure!(metadata.is_file(), "规则文件不是普通文件");
                writer.set_permissions(metadata.permissions()).await?;
            }
            writer.write_all(data.as_bytes()).await?;
            writer.sync_all().await?;
        }
        let current = match fs::read_to_string(path).await {
            Ok(content) => Some(content),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => None,
            Err(err) => return Err(err.into()),
        };
        ensure!(current.as_deref() == expected, "规则已被其他操作修改，请重新打开编辑器");
        if next.is_some() {
            fs::rename(&temporary, path).await?;
        } else {
            fs::remove_file(path).await?;
        }
        Ok(())
    }
    .await;
    if result.is_err() && next.is_some() {
        let _ = fs::remove_file(temporary).await;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rule_edit_tracks_the_owning_subscription() -> Result<()> {
        let profiles: IProfiles = serde_json::from_value(serde_json::json!({
            "current":"b", "items":[
                {"uid":"a","type":"local","option":{"rules":"r"}},
                {"uid":"b","type":"remote","option":{"rules":"s"}},
                {"uid":"r","type":"rules"},{"uid":"s","type":"rules"}
            ]
        }))?;
        let mut edit = RuleEdit {
            profile: "a",
            require_current: true,
            original: "",
        };
        assert!(edit.check(&profiles, "r").is_err());
        edit.require_current = false;
        edit.check(&profiles, "r")?;
        assert!(edit.check(&profiles, "s").is_err());
        Ok(())
    }

    #[tokio::test]
    async fn stale_save_and_rollback_cannot_overwrite_a_later_edit() -> Result<()> {
        let dir = std::env::temp_dir().join(format!("cf-rules-{:016x}", getrandom::u64()?));
        fs::create_dir(&dir).await?;
        let path = dir.join("rules.yaml");
        replace_checked(&path, None, Some("original")).await?;
        replace_checked(&path, Some("original"), Some("new")).await?;
        assert!(replace_checked(&path, Some("original"), Some("stale")).await.is_err());
        assert!(replace_checked(&path, Some("stale"), Some("original")).await.is_err());
        assert_eq!(fs::read_to_string(&path).await?, "new");
        replace_checked(&path, Some("new"), Some("original")).await?;
        replace_checked(&path, Some("original"), None).await?;
        fs::remove_dir(dir).await?;
        Ok(())
    }
}
