use super::{AppRule, Policy, Settings};
use anyhow::{Context as _, Result, bail, ensure};
use serde::Serialize;
use serde_yaml_ng::{Mapping, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fmt::Write as _,
    net::IpAddr,
};

pub(super) fn digest(data: impl AsRef<[u8]>) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

fn field<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn eligible(node: &Value) -> bool {
    let Ok(ip) = field(node, "server").parse::<IpAddr>() else {
        return false;
    };
    let public = match ip.to_canonical() {
        IpAddr::V4(v) => {
            !v.is_private()
                && !v.is_unspecified()
                && !v.is_loopback()
                && !v.is_broadcast()
                && !v.is_documentation()
                && !v.is_multicast()
                && !v.is_link_local()
                && !matches!(
                    v.octets(),
                    [0, ..] | [100, 64..=127, ..] | [198, 18..=19, ..] | [240..=255, ..]
                )
        }
        IpAddr::V6(v) => (0x2000..0x4000).contains(&v.segments()[0]) && !matches!(v.segments(), [0x2001, 0xdb8, ..]),
    };
    public
        && field(node, "type") == "vless"
        && field(node, "flow") == "xtls-rprx-vision"
        && matches!(field(node, "network"), "" | "tcp")
        && field(node, "dialer-proxy").is_empty()
        && field(node, "encryption").is_empty()
        && node.get("tls").and_then(Value::as_bool) == Some(true)
        && node
            .get("reality-opts")
            .is_some_and(|o| !field(o, "public-key").is_empty())
        && node
            .get("smux")
            .is_none_or(|o| o.get("enabled").and_then(Value::as_bool) == Some(false))
        && !node.get("tfo").is_some_and(|v| v.as_bool() != Some(false))
}

fn list<'a>(config: &'a Mapping, key: &str) -> &'a [Value] {
    config.get(key).and_then(Value::as_sequence).map_or(&[], Vec::as_slice)
}

fn list_mut<'a>(config: &'a mut Mapping, key: &str) -> Result<&'a mut Vec<Value>> {
    config
        .entry(key.into())
        .or_insert_with(|| Value::Sequence(vec![]))
        .as_sequence_mut()
        .ok_or_else(|| anyhow::anyhow!("配置中的 {key} 必须是列表"))
}

pub(crate) fn sanitize(config: &mut Mapping) -> Result<()> {
    // The core also decodes merge keys and accepts case-insensitive field names.
    for key in ["listeners", "proxies"] {
        if let Some(Value::Sequence(items)) = config.get_mut(key) {
            for item in items.iter_mut().filter(|v| v.get("<<").is_some()) {
                item.apply_merge().context("无法解析订阅中的合并字段")?;
            }
        }
    }
    if let Some(Value::Sequence(nodes)) = config.get_mut("proxies") {
        for node in nodes.iter_mut().filter_map(Value::as_mapping_mut) {
            node.retain(|k, _| {
                !k.as_str()
                    .is_some_and(|s| s.eq_ignore_ascii_case("wayline-warm") || s.eq_ignore_ascii_case("wayline_warm"))
            });
        }
    }
    if let Some(Value::Sequence(listeners)) = config.get_mut("listeners") {
        listeners.retain(|l| {
            !l.as_mapping().is_some_and(|m| {
                m.iter().any(|(k, v)| {
                    k.as_str().is_some_and(|s| s.eq_ignore_ascii_case("name"))
                        && v.as_str().is_some_and(|s| s.starts_with("wv:"))
                })
            })
        });
    }
    Ok(())
}

impl Policy {
    // V3 owns browser selection per Chrome profile. While reading a v1 file,
    // discard only obsolete pins and never weaken an application's exit check.
    pub(super) fn without_legacy_bindings(mut self) -> Self {
        self.settings.warm.clear();
        self.settings.entries.clear();
        let pinned: HashSet<_> = self.settings.apps.iter().map(|app| &app.target).collect();
        self.hashes.retain(|name, _| pinned.contains(name));
        self
    }
}

pub(super) fn check_chain(policy: &Policy, before: &Mapping, after: &Mapping) -> Result<()> {
    let pinned = |cfg: &Mapping| {
        list(cfg, "proxies")
            .iter()
            .filter(|v| policy.hashes.contains_key(field(v, "name")))
            .cloned()
            .collect::<Vec<_>>()
    };
    ensure!(
        pinned(before) == pinned(after),
        "临时代理链会改变已绑定出口，请先在增强设置中移除该绑定"
    );
    Ok(())
}

#[derive(Serialize)]
pub(super) struct Catalog {
    pub nodes: Vec<String>,
    pub groups: Vec<String>,
    pub warmable: Vec<String>,
    #[serde(skip)]
    pub hashes: BTreeMap<String, String>,
}

impl Catalog {
    pub fn new(config: &Mapping) -> Result<Self> {
        let mut catalog = Self {
            nodes: vec![],
            groups: vec![],
            warmable: vec![],
            hashes: BTreeMap::new(),
        };
        for key in ["proxies", "proxy-groups"] {
            for item in list(config, key) {
                let name = field(item, "name");
                if name.trim().is_empty()
                    || name.chars().any(char::is_control)
                    || matches!(
                        name,
                        "DIRECT" | "REJECT" | "REJECT-DROP" | "PASS" | "COMPATIBLE" | "PASS-RULE" | "GLOBAL"
                    )
                {
                    continue;
                }
                if key == "proxies" {
                    if matches!(field(item, "type"), "" | "direct" | "reject" | "dns" | "rematch") {
                        continue;
                    }
                    catalog.nodes.push(name.to_owned());
                    if eligible(item) {
                        catalog.warmable.push(name.to_owned());
                    }
                } else {
                    catalog.groups.push(name.to_owned());
                }
                let hash = digest(serde_yaml_ng::to_string(item)?);
                ensure!(
                    catalog.hashes.insert(name.to_owned(), hash).is_none(),
                    "配置存在同名节点或策略组"
                );
            }
        }
        Ok(catalog)
    }

    pub fn bind(&self, mut settings: Settings, previous: &Policy) -> Result<Policy> {
        settings.warm.clear();
        ensure!(settings.entries.is_empty(), "请在 clashfastplugin 内选择节点");
        ensure!(settings.apps.len() <= 256, "应用数量无效");
        let mut hashes = BTreeMap::new();
        for name in settings
            .apps
            .iter()
            .map(|a| &a.target)
            .filter(|t| !matches!(t.as_str(), "DIRECT" | "REJECT"))
        {
            let Some(hash) = self.hashes.get(name) else {
                bail!("目标已失效，请移除后重新选择")
            };
            ensure!(
                previous.hashes.get(name).is_none_or(|old| old == hash),
                "同名目标的配置已变化，请先移除原绑定并保存，再重新添加"
            );
            hashes.insert(name.clone(), hash.clone());
        }
        Ok(Policy {
            settings,
            hashes,
            serial: previous
                .serial
                .checked_add(1)
                .ok_or_else(|| anyhow::anyhow!("修订号已达上限"))?,
        })
    }
}

fn app_pattern(path: &str, windows: bool) -> Result<String> {
    ensure!(
        !path.is_empty() && path.trim() == path && path.len() <= 4096 && !path.chars().any(char::is_control),
        "应用路径无效"
    );
    let normalized = if windows {
        path.replace('/', "\\")
    } else {
        path.trim_end_matches('/').to_owned()
    };
    let separator = if windows { '\\' } else { '/' };
    let relative = if windows {
        ensure!(
            normalized.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
                && normalized.get(1..3) == Some(":\\")
                && normalized.to_ascii_lowercase().ends_with(".exe"),
            "请选择带盘符的完整 exe 路径"
        );
        &normalized[3..]
    } else {
        ensure!(
            normalized.starts_with('/') && normalized.ends_with(".app"),
            "请选择完整的 .app 应用路径"
        );
        &normalized[1..]
    };
    ensure!(
        !relative.split(separator).any(|p| matches!(p, "" | "." | ".."))
            && (!windows || !relative.contains(['*', '?', ':', '"', '<', '>', '|'])),
        "应用路径含无效目录或字符"
    );
    // The logic parser counts literal parentheses even inside a regex.
    let mut pattern = if windows {
        r"\A".to_owned()
    } else {
        r"(?-i)\A".to_owned()
    };
    for ch in normalized.chars() {
        if ch.is_ascii() && !ch.is_ascii_alphanumeric() && !matches!(ch, '_' | '-' | '/') {
            write!(&mut pattern, r"\x{:02x}", ch as u32)?;
        } else {
            pattern.push(ch);
        }
    }
    pattern.push_str(if windows { r"\z" } else { "/" });
    Ok(pattern)
}

pub(super) fn compile(config: &mut Mapping, policy: &Policy, catalog: &Catalog) -> Result<()> {
    let settings = &policy.settings;
    let valid = |name: &str| {
        policy
            .hashes
            .get(name)
            .is_some_and(|v| catalog.hashes.get(name) == Some(v))
    };
    let mut rules = vec![];
    let mut seen = HashSet::new();
    for AppRule { path, target, enabled } in &settings.apps {
        let pattern = app_pattern(path, cfg!(windows))?;
        ensure!(
            !target.contains(',') && target.trim() == target && !target.chars().any(char::is_control),
            "应用出口名称不可包含逗号、换行或首尾空格"
        );
        if !enabled {
            continue;
        }
        let key = if cfg!(windows) {
            pattern.to_lowercase()
        } else {
            pattern.clone()
        };
        ensure!(seen.insert(key), "同一应用只能启用一条规则");
        // A removed exit must not fall through to the profile's default route.
        let route = if matches!(target.as_str(), "DIRECT" | "REJECT") || valid(target) {
            target.as_str()
        } else {
            "REJECT"
        };
        rules.push(Value::String(format!(
            "AND,((IN-TYPE,TUN),(PROCESS-PATH-REGEX,{pattern})),{route}"
        )));
    }
    if !rules.is_empty() {
        config.insert("find-process-mode".into(), "strict".into());
        list_mut(config, "rules")?.splice(0..0, rules);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::wayline::{Entry, response, revision};

    fn fixture() -> Result<Mapping> {
        Ok(serde_yaml_ng::from_str(
            r#"
mixed-port: 7897
proxies:
  - {name: A, type: vless, server: 8.8.8.8, flow: xtls-rprx-vision, tls: true, reality-opts: {public-key: sample}, uuid: private-id, wayline-warm: true}
  - {name: B, type: vless, server: 127.0.0.1, flow: xtls-rprx-vision, tls: true, reality-opts: {public-key: sample}}
  - {name: C, type: vless, server: 9.9.9.9, flow: xtls-rprx-vision, tls: true, reality-opts: {public-key: sample}, smux: {enabled: true}}
listeners:
  - {name: 'wv:fixed:B', type: socks, port: 8888}
  - {Name: 'wv:fixed:A', type: socks, port: 8889}
  - {<<: {name: 'wv:system'}, type: socks, port: 9898}
  - {name: user, type: socks, port: '9000-9005/2222'}
rules: ['MATCH,DIRECT']
"#,
        )?)
    }

    fn settings() -> Settings {
        Settings {
            warm: vec!["A".to_owned()],
            apps: vec![AppRule {
                path: if cfg!(windows) {
                    r"C:\Program Files\Test.exe"
                } else {
                    "/Applications/ACME (A,B).app"
                }
                .to_owned(),
                target: "A".to_owned(),
                enabled: true,
            }],
            ..Default::default()
        }
    }

    #[test]
    fn desktop_never_opens_browser_listeners_and_warm_is_automatic() -> Result<()> {
        let mut config = fixture()?;
        sanitize(&mut config)?;
        let catalog = Catalog::new(&config)?;
        assert_eq!(catalog.warmable, ["A"]);
        assert_eq!(list(&config, "listeners").len(), 1);
        assert!(list(&config, "proxies")[0].get("wayline-warm").is_none());
        let policy = catalog.bind(settings(), &Policy::default())?;
        let view = response("profile", &policy, &catalog)?;
        assert!(!view.contains("private-id") && !view.contains("hashes") && !view.contains("8.8.8.8"));
        compile(&mut config, &policy, &catalog)?;
        assert_eq!(list(&config, "listeners").len(), 1);
        assert_eq!(field(&list(&config, "listeners")[0], "name"), "user");
        assert!(list(&config, "proxies").iter().all(|p| p.get("wayline-warm").is_none()));
        assert_eq!(list(&config, "rules")[1], "MATCH,DIRECT");
        assert_eq!(config["find-process-mode"], "strict");
        Ok(())
    }

    #[test]
    fn stale_warm_list_cannot_pin_or_invalidate_other_bindings() -> Result<()> {
        let mut config = fixture()?;
        sanitize(&mut config)?;
        let catalog = Catalog::new(&config)?;
        let mut previous = catalog.bind(settings(), &Policy::default())?;
        let expected = revision(&previous, &catalog)?;
        previous.settings.warm = vec!["A".into(), "B".into(), "renamed".into()];
        previous.hashes.insert("B".into(), "obsolete".into());
        previous.hashes.insert("renamed".into(), "gone".into());
        previous.settings.entries.push(Entry {
            name: "B".into(),
            port: 19641,
            smart_port: Some(29641),
        });
        let previous = previous.without_legacy_bindings();
        assert_eq!(expected, revision(&previous, &catalog)?);
        assert!(previous.hashes.contains_key("A"));
        assert!(!previous.hashes.contains_key("B"));
        let mut next = settings();
        next.warm = vec!["missing".into(), "missing".into()];
        let bound = catalog.bind(next, &previous)?;
        assert!(bound.settings.warm.is_empty());
        assert!(!bound.hashes.contains_key("B"));
        compile(&mut config, &bound, &catalog)?;
        assert_eq!(list(&config, "listeners").len(), 1);
        Ok(())
    }

    #[test]
    fn changed_exit_revokes_bindings_and_blocks_affected_tun_flows() -> Result<()> {
        let mut config = fixture()?;
        sanitize(&mut config)?;
        let catalog = Catalog::new(&config)?;
        let policy = catalog.bind(settings(), &Policy::default())?;
        let mut relayed = config.clone();
        relayed["proxies"][1]["dialer-proxy"] = "C".into();
        check_chain(&policy, &config, &relayed)?;
        relayed["proxies"][0]["dialer-proxy"] = "B".into();
        assert!(check_chain(&policy, &config, &relayed).is_err());
        config["proxies"][0]["uuid"] = "replacement".into();
        let changed = Catalog::new(&config)?;
        assert_ne!(revision(&policy, &catalog)?, revision(&policy, &changed)?);
        assert!(changed.bind(settings(), &policy).is_err());
        assert!(changed.bind(Settings::default(), &policy).is_ok());
        compile(&mut config, &policy, &changed)?;
        assert_eq!(list(&config, "listeners").len(), 1);
        assert!(list(&config, "proxies")[0].get("wayline-warm").is_none());
        let rule = list(&config, "rules")[0].as_str().unwrap_or_default();
        assert!(rule.starts_with("AND,((IN-TYPE,TUN),(PROCESS-PATH-REGEX,") && rule.ends_with(")),REJECT"));
        Ok(())
    }

    #[test]
    fn paths_escape_logic_delimiters_and_preserve_boundaries() -> Result<()> {
        assert_eq!(
            app_pattern("/Applications/ACME (A,B).app", false)?,
            r"(?-i)\A/Applications/ACME\x20\x28A\x2cB\x29\x2eapp/"
        );
        assert_eq!(
            app_pattern(r"C:\Program Files\Test.exe", true)?,
            r"\AC\x3a\x5cProgram\x20Files\x5cTest\x2eexe\z"
        );
        for path in ["", "/", "/../X.app", "./X.app", "/Desktop/Mail.app.sh"] {
            assert!(app_pattern(path, false).is_err());
        }
        for path in ["", "Test.exe", r"C:\..\Test.exe", r"C:\*.exe"] {
            assert!(app_pattern(path, true).is_err());
        }
        Ok(())
    }

    #[test]
    fn persisted_v2_entries_cannot_open_ports_or_drop_application_pins() -> Result<()> {
        let mut config = fixture()?;
        sanitize(&mut config)?;
        let catalog = Catalog::new(&config)?;
        let mut old = catalog.bind(settings(), &Policy::default())?;
        old.settings.entries.push(Entry {
            name: "A".into(),
            port: 19641,
            smart_port: Some(29641),
        });
        let bytes = serde_json::to_vec(&old)?;
        assert!(catalog.bind(old.settings, &Policy::default()).is_err());
        let restored = serde_json::from_slice::<Policy>(&bytes)?.without_legacy_bindings();
        assert!(restored.settings.entries.is_empty());
        assert_eq!(restored.hashes.get("A"), catalog.hashes.get("A"));
        compile(&mut config, &restored, &catalog)?;
        assert_eq!(list(&config, "listeners").len(), 1);
        assert!(list(&config, "rules")[0].as_str().is_some_and(|r| r.ends_with(")),A")));
        Ok(())
    }
}
