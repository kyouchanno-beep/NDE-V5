# NDE Next.8 隔离实玩宿主

**对照实玩按[操作者入口](../play/README.md)执行。** 下面的单机 `serve`、`smoke` 供独立检查。对照时只把这里的 `data/` 当干净模板，不启动模板。改用 `pair.py` 分别启动和核查各桌。费用记录接口见[请求记录与恢复](../play/handoff.md)，脚本不会自行接管任何请求。仓库根执行 `python3 -B scripts/next8/test_pair.py -v` 可离线自检，需 Python 3.12、PyYAML 和两份固定包。

将恢复文件整体放在空目录下的 `recovery/`，其父目录就是宿主根。请与 NDE 源码、个人酒馆和原始存档分开。脚本不含第三方源码、模型端点、令牌、聊天、角色卡或个人预设。

首次准备时，从仓库根目录执行以下命令。已有隔离环境就直接回到原宿主根执行 `check`，保留现有资料。

```bash
mkdir -m 700 ../nde-next8-host && cp -R scripts/next8/recovery ../nde-next8-host/
cd ../nde-next8-host
```

## 固定版本

| 来源 | 版本 | 提交 |
| --- | --- | --- |
| [SillyTavern](https://github.com/SillyTavern/SillyTavern/tree/591f1ebe607ef8939317be695b4c6235b98ae4fc) | 1.20.1 release | 591f1ebe607e |
| [酒馆助手](https://github.com/N0VI028/JS-Slash-Runner/tree/6ddfef8581bd0bbb578efe5c9082553ba27a416b) | 4.13.2 | 6ddfef8581bd |
| [提示词模板 EJS](https://github.com/zonde306/ST-Prompt-Template/tree/49bc7edb87fa41f2283d5eec31c91a73ce9338dd) | 1.17.10.1 | 49bc7edb87fa |

使用 Git、Node.js 24、npm 11、Python 3.12 和 PyYAML 6。离线浏览器检查另需 Python Playwright 与系统 Chromium。版本锁定在 `host.py` 中，扩展直接使用上游已编译资源。模型通道、NDE 工具壳、SPreset 和 MVU 由隔离实玩流程按需接入。

## 恢复

在宿主根下执行。第一步访问 GitHub 并核验固定提交，两项扩展分别装到 `SillyTavern/public/scripts/extensions/third-party/` 下的 `JS-Slash-Runner`、`ST-Prompt-Template`。重复执行保留已有配置和用户资料，检测到上游代码版本不符或本地改动即停止。

```bash
python3 -B recovery/host.py prepare
python3 -B recovery/host.py check
python3 -B recovery/smoke.py --browser-only
```

### 核对酒馆助手的运行文件

在隔离宿主根执行，先停本机测试服务。已正常加载的桌无需重开或重新导入。固定版 4.13.2 的 `dist/index.js` 会从 `../lib/jsoneditor.js` 导入模块。[准备脚本](host.py#L75-L76)没复制 `lib/`，[check](host.py#L123-L127) 只核版本和入口，因而可能显示就绪。以下操作只补同版缺件，已有文件有差异就停，不替换已有内容。

```bash
(
  set -eu
  src=shells/JS-Slash-Runner
  dst=SillyTavern/public/scripts/extensions/third-party/JS-Slash-Runner
  test "$(git -C "$src" rev-parse HEAD)" = 6ddfef8581bd0bbb578efe5c9082553ba27a416b
  git -C "$src" diff --quiet HEAD -- dist/index.js lib
  cmp "$src/dist/index.js" "$dst/dist/index.js"
  mkdir -p "$dst/lib"
  for name in jsoneditor.js tailwindcss.min.js; do
    if test -e "$dst/lib/$name"; then cmp "$src/lib/$name" "$dst/lib/$name"; fi
  done
  for name in jsoneditor.js tailwindcss.min.js; do
    cp -n "$src/lib/$name" "$dst/lib/$name"
    cmp "$src/lib/$name" "$dst/lib/$name"
  done
)
```

命令成功只证明两个文件齐全。开桌前仍须在真实宿主确认扩展已加载、NDE 按钮可打开、预设与工具壳实际生效。

需要预置私人档案时，在首次安装依赖前执行下面的可选步骤。此时宿主不应运行，资料目录应是本脚本刚建好的新目录。已经有卡或历史时另建隔离目录，不在原目录覆盖。

```bash
node recovery/profile.mjs "$PRESET" "$CONTROL" "$TRIAL" "$CARD1" "$CARD2" "$CARD3" "$CARD4"
python3 -B recovery/bridge.py "$PRESET" "$CONTROL" "$TRIAL"
```

上述变量依次是作者的个人预设、Playtest 2、Next.8 和卡片 JSON 的本机路径。卡片个数可变。脚本将原预设放进 OpenAI Settings，使用固定版酒馆的世界书转换函数，按原卡保留内嵌脚本并写入带角色元数据的默认头像。两份全局脚本都保持关闭，预设脚本、世界书脚本和卡片脚本不自动启用。导出包没有任何私有资料。

`bridge.py` 仅适用于已确认内容的本人预设。临时 Chromium 用离线请求和模拟宿主运行预设的最终处理回调、真实安装包，检查独立稿和对照稿之间的切换、工具壳及提示撤下。未运行整套预设加载器，也不启动酒馆。实际联调仍要在宿主中选择正确预设、核对脚本来源和启用项、按卡处理 EJS 与 MVU。模型凭据另由授权环境配置，不要写入恢复包。

安装使用 SillyTavern 自带的 `package-lock.json`，跳过生命周期脚本。完整安装依赖后再启动。前台进程保持打开，另开终端检查。

```bash
python3 -B recovery/host.py install
python3 -B recovery/host.py serve
```

只有本地 `local-home/.npm/` 已有完整 npm 缓存时，才可改用 `python3 -B recovery/host.py install --offline`。云代理返回 503 且环境显示 `vpn_enrollment_failed` 时，需要恢复 VPN 连接后再执行安装。主机对网络安装和测试分别验收，源码、静态插件与无头浏览器就绪仍不足以进行实玩。

```bash
python3 -B recovery/smoke.py
```

建议用未打开聊天、未启用外部脚本的隔离宿主做检查。完整检查需在本地服务运行时执行，核对实际酒馆版本、事件总线、酒馆助手函数及 EJS 表达式求值。检查使用临时无头 Chromium，拦截外部页面请求、WebSocket、模型后端和持久化写入。只运行 `--browser-only` 时仅检查本机浏览器能否执行脚本。

## 隔离与边界

- 宿主监听 `http://127.0.0.1:19880`，不对外开放。保留 CSRF 和主机检查，关闭自动浏览器、自动模型下载、外部导入域名、服务器插件、扩展自动更新、酒馆 CORS 代理及酒馆请求代理。云平台代理与证书遵从环境配置。Node 与浏览器通过允许列表继承运行环境，不传 API 密钥。
- 默认用户资料在 `data/default-user/`，配置在 `config.yaml`。只对新建资料写入初始设置，关闭自动连接和首次引导。不要复制原始酒馆的 secrets、配置、缓存或用户目录。
- 不要将宿主根目录打包或提交。父目录后续可能包含私人内容和运行数据。完整检查仅负责宿主与两个扩展，无法代替带卡、带个人预设的真实实玩。
- `extensions.SPreset` 或 `SPresetSettings` 提示项保存配置。查看预设的 `extensions.tavern_helper.scripts` 确认是否已绑定 SPreset 加载器，再确认在酒馆助手中已启用该预设。单有设置、存在脚本或插件显示已启用，都不能证明最终请求处理和输出预处理生效。后续须验证实际处理结果。
- 已检查 [starowo/SPreset 的独立发行版](https://github.com/starowo/SPreset/blob/7c4d91f548bc310d97e761becdc4026a11dc5cd7/inject.js#L106-L122)。该版尝试载入远端 HTML，并创建可执行脚本的同源 iframe。这里仅查阅其源码，未在宿主安装。预设自带的远程加载器与该版未必相同，不能重复启用或直接互换。
