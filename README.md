<p align="center"><img width="108" height="108" src="desktop/src-tauri/icons/128x128@2x.png" alt="clashfast"></p>

# clashfast

基于 Clash Verge Rev 和 Mihomo 的独立桌面客户端。保留订阅、代理、规则、连接和设置的原有导航，提供按需预连接、Chrome 按资料分流和按应用分流。

[下载 macOS Apple Silicon 版](https://github.com/lianguooo/clashfast/releases/latest) · [反馈问题](https://github.com/lianguooo/clashfast/issues) · [组件来源和许可](licenses/NOTICE.md)

## 安装和更新

- 2.7.0 适用于 Apple Silicon 和 macOS 12 及以上版本。退出旧 Wayline Verge，将 ZIP 解压得到的 `clashfast.app` 放到有写入权限的“应用程序”目录，确认能正常打开后再移走旧版。两个版本共用配置，请勿同时运行。原 Wayline 和原版 Clash Verge Rev 使用各自的目录。
- 首次从 Wayline Verge 迁移需手动安装。建议先备份旧版配置。安装包提供 SHA-256 和独立更新签名，App 使用本地 ad-hoc 签名，未经过 Apple Developer ID 签名和公证。遇到 macOS 拦截时，核实来源和摘要后按系统“隐私与安全性”的提示操作。
- clashfast 启动约 25 秒后检查本仓库的 GitHub Releases，此后每 24 小时检查一次。也可在“设置”的版本号旁点“检查更新”。只有选择“下载并安装”才下载新包，客户端验证版本、地址和签名后安装并重启。更新会中断现有连接。上游桌面更新和内核在线替换保持禁用。
- 使用 TUN 时，按系统提示安装或更新配套特权服务。Chrome 扩展通信组件按当前用户注册，无需为它另外安装服务。

## 使用

**自动预连接**　兼容节点首次承载真实 TCP 流量时自动建池，不需要预选。支持静态配置和订阅中的直连公网 IP、VLESS、REALITY、Vision、TCP 组合。测速、导入、切换节点和 UDP 不会触发预连接。首次请求、空池或失效连接走正常拨号。备用连接只消费一次，并在空闲后过期。旧版预热名单不限制新策略。

**clashfastplugin**　先在桌面端载入配置，进入“设置 → clashfastplugin”分配浏览器入口和端口。点击“打开扩展目录”，在 Chrome 的 `chrome://extensions` 开启开发者模式，选择“加载已解压的扩展程序”并选中该目录。不同 Chrome 个人资料可分别使用全局代理、智能分流或跟随系统。浏览器接管期间应保持桌面端运行，连接中断时扩展会拦截公网请求，停用接管后释放设置。

旧扩展使用同一 ID 和原生通信协议。以前从下载包外部目录加载的用户，需要一次性将扩展加载位置切换到上面的托管目录。请先记录已有选择，删除扩展有可能清除它的本地状态。应用升级时会同步托管文件，已打开的 Chrome 可能需要在扩展页面点“重新加载”。

**应用分流**　在“设置 → 应用分流”添加应用路径和目标。macOS 选择应用包，Windows 选择可执行文件。使用 TUN 接管没有使用系统代理的应用流量。系统权限、流量是否到达内核和进程可识别性都会影响匹配。

## 从源码构建

在 Apple Silicon Mac 上安装 Xcode 命令行工具、Rust 1.100.1、Go 1.26.4、Node.js 26、pnpm、Python 3.10+ 和 curl。pnpm 需支持按 packageManager 选择对应版本。首次构建需要访问 npm、Crates、GitHub、Go 模块源及固定摘要的地理数据库。

```sh
sh scripts/build.sh --mac-only
```

入口依次运行扩展、内核、宿主、服务和桌面构建，完成类型检查、定向测试、Mac 签名检查与归档校验，输出到 `release/<版本>/`。构建过程不安装客户端。临时目录默认是 `.build/`，可用绝对路径环境变量 `WK` 指定构建缓存。离线资源可用 `CLASHFAST_RESOURCES` 指向与 `packaging/sources.sha256` 中同名同摘要的文件目录。Windows 交叉构建还要求 LLVM、cargo-xwin 和相应 SDK。本次发布只提供 macOS arm64 制品。

## 发布维护

源码只包含更新验签公钥。维护者在构建后使用 `python3 -B scripts/sign-release.py` 生成签名、更新包、`latest.json` 和摘要。私钥须存放在仓库外并单独备份。独立派生版应替换更新公钥、仓库地址及下载地址限制，使用自己的发行密钥。GitHub Release 的标签应与源码版本对应，格式为 `v主版本.次版本.修订号`。

项目按 GPL-3.0 分发。保留上游版权及独立组件许可。具体来源和修改记录见 [NOTICE](licenses/NOTICE.md)。
