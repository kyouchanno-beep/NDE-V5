# 对照实玩工具

从两个独立的新聊天开始，在同一配置下分别启用一份冻结安装件。先备份，使用隔离测试环境。不要在个人酒馆、原始存档或已有实玩目录上重新初始化。

[安装与环境检查](../recovery/README.md) · [请求记录与中断恢复](handoff.md) · [离线验证](../test_pair.py)

## 1　核对版本

在产品仓根目录执行 `python3 -B scripts/next8/test_pair.py -v`。这只检验离线分桌、请求记录和隔离逻辑。实际生成需要另行配置，可能产生费用。脚本不会授予模型调用权限。

两份根目录安装包按 [356ea3a](https://github.com/kyouchanno-beep/NDE-V5/commit/356ea3a01949917bf35cba280973fa2faa64fd53) 固定，`pair.py init` 会核对 SHA-256。遇到新包先取回这两份冻结原件到仓库外单独目录，传给 `--repo`。记录当前流程提交和实际包指纹。

## 2　恢复环境

操作细节和固定上游版本见[宿主恢复说明](../recovery/README.md)。新建目录只做一次。以下命令在同一终端操作，另开终端时记得先回到宿主根。若目录已存在，先识别是断点还是他人资料。

```bash
# 从 NDE 仓库根开始。仅限新目录
set -e
umask 077
REPO="$PWD"
LAB="$(dirname "$REPO")/nde-next8-host"
mkdir -m 700 "$LAB"
cp -R scripts/next8/recovery "$LAB/"
cd "$LAB"
python3 -B recovery/host.py prepare
python3 -B recovery/host.py check
python3 -B recovery/smoke.py --browser-only
```

新建和恢复的模板都先[核对酒馆助手的运行文件](../recovery/README.md#核对酒馆助手的运行文件)。`check` 通过仍可能缺少 4.13.2 启动必需的 `lib/jsoneditor.js`。已有桌确认助手实际加载后保留原进度。

确认网络、凭据绑定和 `NDE_EVAL_BASE_URL` 指向获准的 HTTPS 接口。不得打印或把密钥放进命令行。用 `python3 -B recovery/probe.py` 单独查 npm 和 `GET /models`，不生成，失败不自动重试。代理注册失败先处理环境，遇到 401/403 分清代理和上游，勿以网页能开或密钥已保存为准。新配置需要实际注册成功。不要绕过平台策略。

**在首次装依赖和启动宿主前**，把 `PRESET`、`CARD1` 等设为核过的本机路径，卡可传多份。先确认是支持的预设结构与含世界书的 v3 JSON 卡。已预置的干净模板跳过导入。没有私人材料时可以另起空白宿主先做安装和不带卡的联调。

```bash
CONTROL="$REPO/NDE-V5.4.0-playtest2.json"
TRIAL="$REPO/NDE-V5.4.0-next.8.json"
node recovery/profile.mjs "$PRESET" "$CONTROL" "$TRIAL" "$CARD1" "$CARD2"
python3 -B recovery/bridge.py "$PRESET" "$CONTROL" "$TRIAL"
python3 -B recovery/host.py install
```

`bridge.py` 只验浏览器内的固定回包、预设最终处理和工具接口。请勿把它当作酒馆中的一轮。没有实际生效的 SPreset、世界书和工具时先排查，不带病开跑。

## 3　一次分桌，分开运行

仅在已确认预算后，把以下变量设为本次总数。`PAIRS=1` 对应 A/B，`PAIRS=2` 额外预留 C/D。每对内部独立随机分配两个版本，同一份账本跨桌累计。先按操作便利性、题材差异和没有提前读过后文选卡，事先记下开场与顺序，不看成绩换版本。可以只开 A/B。

```bash
python3 -B recovery/pair.py init --repo "$REPO" --pairs "$PAIRS" --neon "$NEON" --helium "$HELIUM"
python3 -B recovery/pair.py status
# 以下为常驻进程，各用独立终端。不要再启动模板的 host.py serve
python3 -B recovery/pair.py serve A
```

保持每桌独立的持久化浏览器资料和酒馆进程。用 `status` 确认专用地址，按[请求记录](handoff.md)接好转发并核对授权后，才能启用实际生成。真实凭据、版本分配和原始资料只留本机。开局前核对预设、角色卡、世界书、工具调用，以及实际使用的 EJS 与 MVU。每桌只开启一份 NDE。

```bash
# 在宿主根另开终端
python3 -B recovery/pair.py smoke A
```

同一对保持公开开场和第一句一致。后续按各自实际读到的内容自由行动。先记录读者当时的感受，再查后台。响应成功、解析成功、改变了剧情是三个不同的结论。别把固定回包当作实玩效果。
