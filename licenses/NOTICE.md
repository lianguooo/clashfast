# 组件来源与修改记录

2026-12-18，clashfast 2.8.1 延续独立版 Wayline Verge，未获上游项目背书。桌面、内核和服务沿用各自的 GNU GPL v3 许可和版权声明。

- desktop 来自 https://github.com/clash-verge-rev/clash-verge-rev/tree/v2.6.0 ，变更包含身份隔离、禁用原版升级、配置增强和设置页面。
- core 来自 https://github.com/MetaCubeX/mihomo/tree/v1.19.35 ，变更包含 VLESS 预连接、浏览器路由、插件节点目录、按需本地监听、宿主和更新限制。
- service 来自 https://github.com/clash-verge-rev/clash-verge-service-ipc/tree/v2.8.2 ，变更包含服务身份、路径和进程名称。
- 连接池移植自 Wayline 0.7.15 的 Xray 定制模块，关联源文件见 core/adapter/outbound/wayline_*.go，保留 Mozilla Public License 2.0。clashfastplugin 基于本地 Wayline ChromeVless 1.4.0，独立扩展标识与授权宿主。新增文件、变更源代码和对应构建步骤随源码归档提供。
- 地理数据库来自 https://github.com/MetaCubeX/meta-rules-dat/releases/tag/latest 。本产品包含由 MaxMind 制作的 GeoLite 数据，可在 https://www.maxmind.com 获取。Windows UWP 工具来自 https://github.com/Kuingsmile/uwp-tool 。第三方资源文件摘要见 packaging/sources.sha256。
- 本版包含按使用触发且共享容量的预连接、按需接管的内置浏览器扩展、应用分流和 GitHub 签名更新。界面风格参考 https://github.com/concord-net/FlClash ，图标由本项目的 SVG 生成。构建入口为 scripts/build.sh。对应源代码可在 https://github.com/lianguooo/clashfast/releases 获取。
