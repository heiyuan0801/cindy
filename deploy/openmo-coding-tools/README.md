# OpenMo 的云端项目与本机编程工具

首次连接请看[用 OpenMo 连接自己的云服务器](../../docs/openmo-cloud-server.zh-CN.md)，其中包含表单示例、密钥配置、首次验证和手机操作。

## 连接自有的开发环境

1. 在 OpenMo 桌面端打开「设置 → 远程连接 → SSH 远程主机」，点「添加」填写服务器信息，保存后点「连接」。首次连接请核实主机指纹。需要跳板时，在本机 SSH 配置中单独声明跳板主机，使用 `ProxyJump <别名>`，先连接跳板，再连接目标。每个跳板单独验证身份。暂不支持逗号列表、未声明的地址或任意代理命令。
2. 使用 GitHub Codespaces 时，请先安装 [GitHub CLI](https://cli.github.com/)，通过 `gh auth status` 核对所用账号。使用 GitHub CLI 浏览器登录时可通过 `gh auth refresh -h github.com -s codespace` 补充授权。在 GitHub 中启动已有的 Codespace，确保容器[启用 SSH 服务](https://cli.github.com/manual/gh_codespace_ssh)。在 OpenMo 的 SSH 主机列表展开 GitHub Codespaces，选中要导入的环境，导入会在本机的 SSH 托管配置中保存主机别名、云环境标识、用户名和密钥路径，必要时更新 `~/.ssh/config` 中的 Include。导入后点击连接。GitHub CLI 会管理其专用 SSH 密钥。程序连接前复查运行状态，没有创建环境或启动已停止环境的操作。云资源费用、保留时间与自动暂停策略由 GitHub 或服务器提供方决定。
3. 新建任务时选择「添加远程项目」。已有代码可直接从远端选择，Codespaces 优先打开 `/workspaces`，该目录不存在时从远端主目录开始浏览。自定义工作目录可以直接输入绝对路径。克隆新仓库时选择「克隆仓库」，填入 `owner/repo`、GitHub HTTPS 地址或 `git@github.com:owner/repo.git`，指定已有父目录。服务端需要 Bash、Git、写入权限和仓库访问权限。私有仓库需预先在远端配好凭据，SSH 克隆还需要预先信任 GitHub 的主机密钥。禁止填写令牌。克隆目标已存在时操作会停止，中断后请先检查远端目录。
4. SSH 项目使用原有远程模型选择、文件与 Git 审查流程。只在普通桌面模式提供克隆和导入入口。此次新增的四个适配器仅用于本机项目，不能把本机的订阅授权转给远程主机。

## 用手机控制云端编程

手机和电脑都需要包含此功能的版本。电脑负责连接远程主机和转发任务，手机发出指令、查看进度、处理审批或停止任务，代码与命令在所选远端目录执行。任务期间请保持电脑和远端主机在线。这种连接方式不支持关掉电脑后由手机直连服务器。

1. 在电脑上连接自己的 SSH 服务器，或导入并连接已经运行的 GitHub Codespace。需要从 GitHub 取代码时，先在电脑端将仓库克隆到云端。只提供仓库地址无法运行代码。
2. 电脑端开启同账号远程控制，手机端登录同一账号并配对。在手机新建任务页选择这台电脑，点「云端环境」。
3. 选择主机后进入项目目录，或在路径栏输入完整绝对路径并点箭头，核对解析出的路径后点「使用当前远程目录」。目录列表最多显示 256 项。若列表为空，先在电脑检查连接，再在手机点刷新。
4. 选择可用的内置引擎和模型并发送任务。首次可让 Agent 报告当前目录和 Git 分支，核对后再要求修改文件。审批与停止沿用手机任务页已有操作。切换电脑后需重新选择云端环境。
5. 手机只可通过该入口读取主机别名和目录列表。新增、连接服务器、处理主机指纹与密钥、导入 Codespaces 仍由电脑完成。云端项目不使用本机插件引擎、其他设备上的 Agent 或电脑本地的 Git 工作树。

## 添加编程工具

在连接模型的「添加供应商」窗口，选择本机编程工具并核对安装权限。也可从插件页导入单独的 `.cindy` 文件。插件不包含第三方二进制文件，安装后需让对应命令在本机 PATH 中可用。在官方工具内登录，回到插件设置点「重新检测」，再从本机项目的模型选择器选用引擎。检测到命令只说明文件存在，账号有效性、支持的模型和额度由各工具决定。

| 工具 | 首次登录 | 本地 ACP 入口 |
| --- | --- | --- |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli) | `copilot login` | [`copilot --acp --stdio`](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) |
| [JetBrains Junie](https://junie.jetbrains.com/docs/junie-cli-usage.html) | `junie`，选择 JetBrains 账号 | [`junie --acp true`](https://junie.jetbrains.com/docs/junie-cli-acp.html) |
| [Mistral Vibe](https://docs.mistral.ai/vibe/code/cli) | `vibe --setup` | [`vibe-acp`](https://github.com/mistralai/mistral-vibe/blob/main/docs/acp-setup.md) |
| [Auggie](https://docs.augmentcode.com/cli/setup-auggie/authentication) | `auggie auth login` | [`auggie --acp`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/get-started/agents.mdx) |

外部工具能够读取项目、编辑文件并运行命令。仅为可信项目启用。适配器使用标准 ACP 输入输出，保留工具的权限请求，不添加自动批准参数，不读取登录文件，不申请完整宿主环境。插件使用默认图标，提供中英文设置说明。

## 本地构建与验证

仓库根目录运行以下命令。桌面的 Forge 在启动和打包时也会生成相同的四个本地插件。生成步骤不安装或发布插件。

```sh
node --import tsx deploy/openmo-coding-tools/stage.mjs
node --import tsx --test deploy/openmo-coding-tools/adapters.test.mjs
pnpm ui:check --page openmo-cloud-coding --case all --theme all --locale zh-CN,en
```

独立作者目录使用 `pnpm exec tsx deploy/openmo-coding-tools/build.mjs <新的输出目录>` 生成。文件名和命令白名单来自 `apps/desktop/src/shared/openmoCodingTools.json`。打包产物位于 `apps/desktop/resources/dist/openmo-coding-tools/`，按本地插件流程校验并要求用户确认。
