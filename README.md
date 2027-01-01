# QQ 农场多账号挂机 + Web 面板

> 上游项目于 2026 年 11 月 25 日宣布停更。

基于 Node.js 的 QQ 农场自动化工具，提供多账号挂机、农场与好友自动化、牧场和餐厅经营、独立图鉴与藏品、活动中心、商城、数据分析和 Web 控制面板。QQ 与微信默认游戏协议版本均为 `1.19.0.10_20261228`，两端独立维护版本配置和 TSDK/WASM。

> [!IMPORTANT]
> Web 面板默认端口为 `3007`。首次启动时，管理员 `admin` 使用部署时设置的 `ADMIN_PASSWORD`，或使用数据目录中的随机初始密码。

## 界面预览

以下截图使用示例账号和模拟活动。实际活动与奖励以当前账号收到的游戏数据为准。另可查看[手机登录页的深色模式](docs/screenshots/login.png)。

| 今日待办 | 活动中心 | 旅行纪念 | 装扮商店 |
| --- | --- | --- | --- |
| ![手机首页](docs/screenshots/home.png) | ![活动目录](docs/screenshots/activities.png) | ![四川明信片图鉴](docs/screenshots/postcards.png) | ![深色模式下的装扮商店](docs/screenshots/shop.png) |

<details>
<summary>桌面首页与管理员控制台</summary>

![桌面首页](docs/screenshots/desktop.png)

![管理控制台](docs/screenshots/admin.png)

</details>

## 功能概览

### 账号与登录

- 游戏账号按用户配额添加并独立运行，每个账号可单独配置种植、好友、自动化和执行间隔策略
- 支持 Code 登录、微信扫码登录和 QQ 扫码登录
- 微信扫码默认使用应用宝，也可选择腾讯手游助手。两者支持授权续期，授权失效后需要重新扫码。第三方雷电模拟器仅供新建账号使用，掉线后需要重新授权
- 支持账号启停、状态监控、实时日志和离线提醒
- Web 面板保留单个超级管理员，普通用户可通过激活码注册，游戏账号按租户隔离

### 宠物旅行和日常任务

- 接受好友的同游邀请时，只需选择出行宠物。自动接受邀请也不会为这次行程购买食物或玩具。
- 零点后，账号按固定顺序错开每日领奖、好友和牧场巡查，最多延后 9 分 30 秒。农场收菜、手动操作和心跳照常运行。
- 从「宠物旅行」查看行程、信件、明信片和游历日记。与好友同游时，选择伙伴并在出发时提交邀请信息。「川蜀纪行奖励」也可从活动中心进入。
- 在「设置」内按游戏账号启用自动化。新增开关默认关闭。可以单独领取信件、结算和活动奖励，自动出游、调整看护宠物、购买食物需要分别开启。购买还需勾选允许使用的货币。
- 节令奖励、季度奖励和已知答案的自动答题可以分别启用。密友奖励可单独领取。放置互动道具仅消耗背包库存，须选择好友并确认有剩余额度。

### 餐厅经营

- 在侧栏或手机底栏打开「餐厅」。游戏角色需要先解锁餐厅。手动经营支持补货、研究菜谱、员工安排、装修、好友互动和商城购买。餐厅操作结束后会尝试返回原场景。
- 「餐厅 → 策略设置」按游戏账号保存，自动化默认关闭。请先核对启用的动作、保留余额与每日上限。待核对记录、招聘和消费额度按面板用户、游戏账号、账号创建时间及游戏角色分开保存。
- 餐厅相聚、新手红包和年度报告仅在当前账号实际收到入口时展示。领取奖励和查看个人报告仍需进入小游戏。
- 独立会话宿主需要支持餐厅场景 3。只发布业务容器不会升级宿主。升级宿主前应安排维护时间，现有 QQ 连接可能需要重新扫码。
- 餐厅实现与资源参考 [qq-farm-bot-li](https://github.com/muyuewang/qq-farm-bot-li/tree/fcb4e8c912)，活动入口参考 [qq-farm-evolution](https://github.com/Hrh97/qq-farm-evolution/commit/59a1e4683e)，心跳和牧场逻辑参考 [qq-farm-bot-404](https://github.com/muyuewang/qq-farm-bot-404)。

### 牧场与活动设置

- 满桶后暂停该账号同类罐头的自动补充，桶内余量下降或 30 分钟后再检查。装扮页可查看搭配建议，替换需手动操作。
- 在「宠物旅行 → 奖励与收藏」可分别开启四川图鉴进度奖励、藏品评分奖励和点亮文创。评分达标每半小时核对一次，单独开启领奖不会自动消耗藏品。
- 在牧场的「自动控制」里，好友巡查总开关可以暂停所有自动拜访，同时保留子项。新账号默认关闭，旧账号按已有好友动作迁移。
- 仓鼠集市默认沿用有机化肥兑换策略。开启「每轮兑换全部商品」后，分别填写粑粑、松果、金券的每日上限和余额保留量。这个模式下，上限为 0 的货币不会使用。每种商品还受单轮兑换次数限制。
- 普通、有机罐头可分别选择加速阶段、每日分钟数和桶内保留时长，库存补充按件设置每日上限和保留量。罐头与原有化肥模式的每日上限填 0 表示不限额。
- 好友页可手动放置「玉兔望月」「花好月圆」。自动放置在「好友互动与密友奖励」中分开勾选，按选中的好友、每种库存保留量和两种烟花合计的每日上限执行。总上限为 0 时暂停。优先用临期库存，安静时段和黑名单生效。
- 自动操作额度按游戏账号记录在数据目录的 `automation-usage` 中，按北京时间每日零点重算。手动操作不计入自动额度。未确认的消费保留预扣，避免重启后重复操作。

### 农场自动化

- 首页将本次实际经验与理论时均分开展示。理论值按生长中的作物和土地加成计算，净金币扣除种子成本。土地快照过期、切换账号或经验变化后，等待下一次土地数据。
- 自动收获、种植、浇水、除草、除虫、铲除和土地升级
- 自动施肥、多季作物补肥、指定土地类型施肥和化肥自动购买
- 支持一键务农、一键种植、一键收获、一键铲除和一键全收等面板操作
- 支持多种种植策略、背包种子优先级、作物黑名单和执行间隔配置
- 农场商城免费礼包对照奖励和限购进度确认领取，未确认的项目会提示手动核对，当前账号进程当日不会自动重复提交。
- 牧场分享礼包已领过时，面板显示今日完成。服务器仅保存已确认的游戏日期，按账号和角色隔离，重新接管时沿用当天的结果。
- 牧场每日福利跟随商城当日的免费商品和限购次数。暂时没有福利时保留待检查状态，广告、分享专属或付费商品不会自动领取。
- 汇总任务、免费礼包、分享奖励、会员礼包、月卡礼包和图鉴奖励等每日状态，并按天自动处理支持的领取项

### 图鉴

- 在“个人 → 图鉴”中查看作物图鉴和超变图鉴的等级、进度及果实收藏状态
- 作物图鉴按游戏配置排序展示作物，收藏奖励统一放在详情弹窗中查看
- 超变图鉴依据 `Illustrated.json` 的 `param` 和 `type` 字段区分黄金果实、活动果实与装扮果实，不依赖果实名或协议奖励分类字段推断
- 超变属性弹窗顶部汇总当前生效加成，等级列表展示属性名称、触发概率或数量，以及已达成状态或所需进度
- 移动端图鉴使用四列果实布局，等级进度和弹窗样式与现有面板保持一致

### 好友互动

- 自动访问好友、偷菜、帮忙浇水、除草除虫及放草放虫
- 支持好友黑名单、安静时段和互动经验上限
- 支持已知好友 GID 的批量维护、同步参数和互动记录查询
- 好友巡查合并为单次访问：每位好友只进一次农场，一次做完帮忙（除草/除虫/浇水）、偷菜和捣乱（放草/放虫）
- 好友上场宠物按天缓存：进好友农场时顺手记录，另有后台分批的每日补齐，“护主犬经验满仍帮忙”不再每轮逐个进农场试探
- 面板可对指定好友执行单次访问或农场操作

### 背包与交易

- 「游戏商城」的「装扮与宠物」可查看场景、宠物、旅行食物与活动来源，换上已有的场景装扮。购买一律手动确认，游戏返回的商品、余额和限购状态优先。
- 查看背包，使用、出售或批量出售物品
- 根据游戏配置判断活动区间外、活动结束后和道具过期后的物品可售状态
- 查看神秘商人活动商品及购买状态
- 浏览游戏商城商品、价格、折扣和限购信息，并执行购买
- 查询种子、果实、道具和作物收益数据

### 活动中心

- 川蜀纪行支持查看地区图鉴、领取进度奖励、激活文创藏品，明信片可以按好友赠送、索要和收取。自动化按游戏账号设置。
- 故友重逢按游戏下发的开放期展示，支持查看可邀请和已回归的好友、领取召回奖励和回归礼包。邀请由玩家在游戏内确认。
- 可在服务器上单独更新节令题库和活动说明，无需重启。新增玩法与同类活动复刻请参考[活动接入与复刻](docs/activity-adapters.md)。
- 可按名称或编号搜索活动。未接入玩法的活动也能查看游戏下发的规则，往期活动按月收起。
- 千星游记：查看赛季与通行证进度，领取可用奖励
- 观星礼录：查看星座进度、点亮星座并领取奖励
- 星砂商店：查看星砂余额和活动商品，执行兑换
- 从「活动 → 节令日历」查看本期进度，参与答题和领取开放奖励
- 鹊桥寄情：查看筑桥阶段、领取鹊桥奖励，并向好友赠送鹊羽香囊
- 雨落成诗：查看雷雨剩余时间和闪电变异配置，兑换或使用天气瓶，并推进气象研究节点
- 活动快照请求采用串行和重复请求合并，避免登录或切换账号时占满游戏网关请求队列
- 青梅酿酒活动已下线，前端不再提供入口；相关协议和实现暂时保留用于兼容

### Web 控制面板

- 概览、个人、活动、好友、分析、神秘商人、游戏商城和设置页面
- Socket.IO 实时状态与日志。界面支持浅色、深色与跟随系统，手机底部导航和桌面侧栏根据用户角色展示。
- PC 端使用固定侧栏，移动端使用顶部栏和底部导航，并针对常用操作完成响应式适配
- 作物收益分析、策略预览、批量维护作物黑名单
- 设置页统一管理游戏账号、自动化策略、运行环境、管理员密码和下线提醒
- 在「系统设置 → 通知设置」中可同时启用多个推送渠道、单独测试各渠道，并设置离线自动清理时间

## 技术栈

| 模块 | 技术 |
| --- | --- |
| 后端 | Node.js 20、Express 4、Socket.IO 4、TypeScript 5.9 |
| 前端 | Vue 3.5、Naive UI 2、Vue Router 5、Pinia 3、Vite 7、UnoCSS 66 |
| 工程 | pnpm 10.30.2、ESLint 9、Docker Compose |
| 协议 | WebSocket、Protocol Buffers、TSDK WASM |

## 快速开始

### 环境要求

| 运行方式 | 要求 |
| --- | --- |
| 源码运行 | Node.js 20.19+、pnpm 10+ |
| Docker | Docker 20+、Docker Compose 2+、Node 20.19.6（镜像内置） |
| 二进制发布版 | 无需安装 Node.js |

推荐通过 Corepack 启用项目指定版本的 pnpm：

```bash
corepack enable
pnpm --version
```

### 源码运行

Windows、Linux 和 macOS 均可使用以下方式：

```bash
git clone https://github.com/liyangpengs/qq-farm-bot.git
cd qq-farm-bot
pnpm install
pnpm dev
```

`pnpm dev` 会先构建前端，再启动后端服务。启动后访问：

- 本机：`http://localhost:3007`
- 局域网：`http://<服务器 IP>:3007`

如需分别启动开发服务：

```bash
# 终端 1：Vite 前端开发服务
pnpm dev:web

# 终端 2：后端开发服务
pnpm dev:core
```

只运行 `pnpm dev:core` 并由后端托管页面时，应先执行一次 `pnpm build:web`。

### Linux 后台脚本

```bash
git clone https://github.com/liyangpengs/qq-farm-bot.git
cd qq-farm-bot
corepack enable
bash start.sh
bash status.sh
```

首次启动会安装构建依赖并打包前端、后端和会话宿主。默认只显示当前步骤、进度和耗时。需要查看编译器的完整输出时，在命令后加 `--verbose` 或 `-v`。再次启动可复用现有发布包。如果从旧版单进程脚本迁移，请先在旧版本运行一次原有的 `bash stop.sh`，升级后启动服务并登录账号。从这次登录开始，会话由独立宿主管理。

源码部署通过 `bash start.sh` 启动后，可以在「设置 → 系统设置 → 版本更新」检查当前分支，选择「仅拉取代码」或「拉取并更新」。只改页面时，只更新网页；只改服务端时，复用当前网页。两者都已是目标版本时直接结束。第一次从旧版升级时会先记录版本信息。构建期间可以继续使用面板。新版就绪后页面会在当前位置刷新，有未保存的设置时会先提示。

「历史版本与回滚」默认开启备份。关闭后，从下次更新起不再新增可回退版本，已有备份仍可回退或手动删除。QQ、微信客户端版本一致且后端支持当前会话宿主时，可以在线回滚。有配对记录的备份会一起恢复前端，旧备份可单独回退后端。批量清理会保留正在使用的版本和旧页面仍需加载的静态资源。

| 操作 | 命令 | 对在线账号的影响 |
| --- | --- | --- |
| 拉取代码并在线更新 | `git pull --ff-only` 后运行 `bash update.sh all`（直接运行 `bash update.sh` 等效） | 先构建候选版本，再替换后端并切换前端。宿主保持连接，后端接回原会话 |
| 单独更新前端 | `bash update.sh web` | 切换页面入口，并继续提供上一版的静态资源 |
| 单独更新后端 | `bash update.sh backend` | 管理面板与业务操作短暂停顿，宿主继续发送心跳 |
| 查看会话状态 | `bash status.sh --json` | 可对照更新前后的 `sessionId`、`heartbeatReplies` 和 `backendInstanceId` |
| 配套回退前后端 | `bash rollback.sh all` | 切换到上一后端及其配套前端，会话宿主继续维持游戏连接 |
| 回退后端或前端 | `bash rollback.sh backend` 或 `bash rollback.sh web` | 使用上一版发布包。后端候选启动或接管失败时，也会自动尝试恢复旧版 |
| 暂停和恢复后端 | `bash stop.sh backend`，然后 `bash start.sh` | 已在线的账号由宿主保活，后端启动后继续使用原会话 |
| 停止全部服务 | `bash stop.sh all` | 关闭游戏连接。下次启动后需重新登录 |

直接运行 `bash stop.sh` 只显示用法。`bash stop.sh host` 会关闭会话宿主及所有游戏连接。

运行数据默认位于 `core/data/`，后端日志为 `core/data/logs/service.log`，宿主日志为 `core/data/session-host/logs/service.log`。发布包保存在 `releases/`，当前版本和进程锁位于 `runtime/`。面板内主动停止账号会关闭该账号的游戏连接。宿主退出或游戏服务器结束会话后，需要按正常流程重新登录。

### Docker Compose

本仓库的腾讯云实例已单独配置 [master 推送后自动发布](tools/tencent-deploy/README.md)。该实例使用 GitHub Actions 构建产物，日常发布只需推送到 `origin/master`。下列命令供其他自行构建的实例使用。

```bash
git clone https://github.com/liyangpengs/qq-farm-bot.git
cd qq-farm-bot
docker compose up -d --build

# 更新前端与后端，并保留正在运行的会话宿主
docker compose build qq-farm-bot
docker compose up -d --no-deps qq-farm-bot

# 查看状态和日志
docker compose ps
docker compose logs -f

# 检查 Compose 配置展开结果
docker compose config

# 停止并移除容器
docker compose down
```

默认访问 `http://<服务器 IP>:3007`。修改根目录 `.env` 中的 `PORT` 后，可调整宿主机映射端口：

```dotenv
PORT=3008
TZ=Asia/Shanghai
```

Compose 分别运行 `session-host` 和 `qq-farm-bot`，通过 `qq-farm-runtime` 卷共享本地套接字。需要更换宿主镜像时，请安排账号重新登录。

Docker 数据保存在 `qq-farm-data` 和 `qq-farm-logs` 命名卷中。执行 `docker compose down` 不会删除这些卷；不要使用 `docker compose down -v`，除非确认要删除运行数据。

Compose 使用根目录作为构建上下文，Dockerfile 位于 `core/Dockerfile`。镜像构建阶段固定使用 Node `20.19.6` 和 pnpm `10.30.2`，通过 BuildKit 缓存 pnpm store，并在相互独立的阶段构建 Web、Core 和生产依赖；仅修改一侧源码时可直接复用另一侧缓存。运行阶段只保留生产依赖、编译产物、协议定义、游戏配置和 TSDK WASM。容器内部固定监听 `3007`，根目录 `.env` 中的 `PORT` 只用于宿主机端口映射。

依赖源默认使用 npm 官方源；网络受限时可以在根目录 `.env` 中覆盖构建参数后重新构建：

```dotenv
NPM_REGISTRY=https://registry.npmmirror.com/
```

如需显式指定基础镜像或 pnpm 版本，也可以配置 `NODE_IMAGE` 和 `PNPM_VERSION`。修改构建参数或排查旧缓存问题时请执行 `docker compose build --pull --no-cache`，确保重新拉取基础镜像并安装依赖。

### 二进制发布版

可从 [Releases](https://github.com/liyangpengs/qq-farm-bot/releases) 下载对应平台文件，也可以自行构建：

```bash
pnpm install
pnpm package:release
```

Windows x64、Linux x64、macOS Intel 和 macOS Apple Silicon 产物生成在 `core/dist/bin/`。运行后，程序会在可执行文件同级创建 `data/` 目录。

Linux 和 macOS 首次运行可能需要添加执行权限：

```bash
chmod +x ./qq-farm-bot
./qq-farm-bot
```

## 首次使用

1. 打开 Web 面板，使用 `admin` 和启动前设置的 `ADMIN_PASSWORD` 登录。未设置时，从数据目录下的 `owner-bootstrap-password.txt` 读取随机初始密码。
2. 使用随机初始密码登录时，根据登录页提示设置新密码，再重新登录。
3. 如需使用 QQ 扫码登录，先部署并启动 [qq-miniapp-auth](https://github.com/liyangpengs/qq-miniapp-auth) 服务，再在“设置 → 系统设置 → 登录设置”开启 QQ 扫码登录，并填写 NapCat 接口地址和接口签名。
4. 在设置页添加游戏账号，可使用有效 Code、微信扫码或 QQ扫码登录。
5. 为账号配置种植、自动化和好友策略，并按需设置实例级下线提醒。
6. 启动账号，在概览页确认连接状态、农场数据和实时日志。

Code 具有时效性；登录失败时应先重新获取 Code 或重新扫码。QQ 客户端被挤下线后，官方“重新登录”会签发新的 Code；可启动 QQFarmCodeHelper 的标准获取模式并开启自动同步，再点击官方“重新登录”，Helper 会更新匹配账号的 Code 并重新启动远程账号。协议监听模式只落盘抓包，永远不会自动上传 Code。

QQ 扫码登录依赖外部 [qq-miniapp-auth](https://github.com/liyangpengs/qq-miniapp-auth) 服务。登录设置中的 NapCat 接口地址需填写该服务的可访问地址，NapCat 接口签名需与其 `API_SIGNING_SECRET` 配置一致；两者会保存在本机数据目录中，由后端调用外部服务时读取。QQ 扫码登录默认关闭，开启前必须同时配置接口地址和签名。

## 配置说明

### 环境变量

| 变量 | 默认值 | 适用范围 | 说明 |
| --- | --- | --- | --- |
| `ADMIN_PORT` | `3007` | 源码、二进制 | Web 面板监听端口；Compose 容器内固定为 `3007` |
| `PORT` | `3007` | Docker Compose | 宿主机映射端口，从根目录 `.env` 读取 |
| `TZ` | `Asia/Shanghai` | Docker Compose | 容器时区 |
| `NODE_ENV` | `production` | Docker | Compose 当前固定为生产环境 |
| `LOG_LEVEL` | `info` | 后端 | 服务端日志级别 |
| `HIDE_UPSTREAM_LINKS` | `0` | 后端、面板 | 设为 `1` 时隐藏面板登录页和侧边栏的上游 GitHub 链接；仓库根目录 `.env` 示例已设为 `1` |
| `SITE_NAME` | `QQ农场智能助手` | 后端、面板 | 登录页、兑换页和侧边栏显示的站点名称 |
| `SESSION_TTL_HOURS` | `168` | 后端 | 登录会话有效期（小时），默认 7 天 |
| `DEFAULT_MAX_ACCOUNTS` | `3` | 后端 | 新激活码默认允许添加的账号数量（生成激活码时可按批次覆盖） |
| `TRUSTED_PROXIES` | 空 | 后端 | 可以提供转发 IP 的反向代理地址或 CIDR，多个值以逗号分隔 |

管理员凭据保存在数据目录的 `users.json` 中。升级时会迁移旧版 `admin.json`，原密码为 `admin` 的账号会切换到部署时设置的 `ADMIN_PASSWORD` 或随机初始密码。

### 多租户与激活码

项目支持集中托管多租户：owner 保留管理员权限，朋友通过激活码注册独立账号，只能看到和操作自己名下的游戏账号。

1. owner 登录后进入「用户与激活码」，批量生成新用户激活码或续费码。
2. 朋友访问 `/redeem`，输入激活码、用户名和密码完成注册；有效期从兑换成功时开始计算。
3. 到期后 API 立即拒绝访问，后台会停止该租户正在挂机的 worker；朋友在 `/renew` 输入续费码即可恢复。
4. owner 可以随时延期、停用、重置密码、踢下线或删除租户；删除租户会同时删除其名下账号。

租户之间通过账号 `ownerId` 隔离：账号列表、日志、实时推送、扫码登录任务和全局设置都按租户过滤。管理员专属设置（运行环境、登录设置、下线提醒、主题）仅 owner 可修改。详细说明见 [多租户与激活码](docs/multi-tenant.md)。

### 界面与主题

- 普通用户登录后进入 `/home` 用户工作台：今日概览、农场/牧场入口、新手清单和账号状态。
- owner 登录后进入 `/admin` 管理控制台：租户、激活码、到期提醒和快捷操作；农场/牧场放在“游戏控制台”分组。
- `外观设置` 提供海盐蓝、靛青、紫罗兰、玫瑰、琥珀、青瓷、森林绿、石墨等预设，也支持自定义 Hex。品牌色由 owner 统一控制，实时广播给在线用户；明暗模式仍由每个用户自己选择。
- 品牌色只影响按钮、链接、选中态等 UI 强调色，不会改变农场地块、作物、动物等游戏画面颜色。

### 种植策略

| 策略值 | 面板名称 | 行为 |
| --- | --- | --- |
| `preferred` | 优先种植种子 | 优先使用指定种子，不可用时自动回退 |
| `level` | 最高等级作物 | 优先选择当前可种植的高等级作物 |
| `max_exp` | 最大经验/时 | 按单位时间经验选择，默认策略 |
| `max_fert_exp` | 最大普通肥经验/时 | 按普通肥条件下的单位时间经验选择 |
| `max_profit` | 最大净利润/时 | 按单位时间净利润选择 |
| `max_fert_profit` | 最大普通肥净利润/时 | 按普通肥条件下的单位时间净利润选择 |
| `bag_priority` | 背包种子优先 | 先按优先级消耗背包种子，再使用回退策略 |

### 施肥模式

| 模式值 | 面板名称 | 行为 |
| --- | --- | --- |
| `none` | 不施肥 | 新账号默认值，关闭自动施肥 |
| `smart` | 智能施肥（普通 + 有机催熟） | 常规使用普通肥，有机肥只在临近成熟时使用 |
| `both` | 普通 + 有机 | 同时使用普通肥和有机肥 |
| `normal` | 仅普通化肥 | 只使用普通化肥 |
| `organic` | 仅有机化肥 | 只使用有机化肥 |
| `normal_ripen` | 仅普通化肥催熟 | 只在临近成熟时用普通肥，播种后不提前施肥 |
| `organic_ripen` | 仅有机化肥催熟 | 只在临近成熟时用有机肥，播种后不提前施肥 |

已保存的施肥策略和催熟秒数保持不变。催熟策略共用土地范围和成熟时间阈值（默认 300 秒）。两个「仅催熟」策略每季独立判断，不受「多季补肥」开关影响；每次巡田最多发一条批量施肥请求。巡田施肥成功后复查一次土地，已经成熟的作物当轮收获，未成熟的留给下次巡田。手动施肥不受自动施肥策略限制。

### 图鉴配置

图鉴使用 `core/src/gameConfig/Illustrated.json` 和 `core/src/gameConfig/BuffCfg.json` 两份游戏配置：

| 配置 | 字段 | 说明 |
| --- | --- | --- |
| `Illustrated.json` | `param` | 与图鉴协议返回的果实 ID 对应 |
| `Illustrated.json` | `type` | 果实分类，包括普通果实、黄金果实、活动果实和装扮果实 |
| `Illustrated.json` | `illustrated_type` | 区分普通图鉴和超变图鉴 |
| `Illustrated.json` | `sort` | 图鉴中的展示顺序 |
| `BuffCfg.json` | `source_type` | 超变图鉴只展示 `超变升级`，隐藏 `活动加成` |
| `BuffCfg.json` | `source_param` | 触发该属性加成的图鉴等级 |
| `BuffCfg.json` | `attr_id` | 属性加成名称 |
| `BuffCfg.json` | `attr_value` | 大于 `10` 时为触发概率，小于 `10` 时为数量 |

概率值按千分值转换为百分比展示，例如 `100` 显示为 `10%`、`500` 显示为 `50%`；数量值直接展示，例如 `2` 显示为 `数量 +2`。当前加成会按属性名称取当前等级已生效的最新配置。

## 数据与备份

| 运行方式 | 数据位置 |
| --- | --- |
| 源码运行 | `core/data/` |
| 二进制运行 | 可执行文件同级的 `data/` |
| Docker | `/app/core/data`，映射到 `qq-farm-data` 命名卷 |

管理员凭据、游戏账号、配置、活动状态和日志都属于运行数据。升级、迁移或重新部署前，建议先停止服务并备份整个数据目录或 Docker 命名卷，而不是只复制单个 JSON 文件。

游戏账号属于当前实例，不带用户归属字段，也没有数量上限。通知类型和推送渠道对当前实例的所有账号生效。神秘商人的到货和自动购买提醒还需在对应账号的「自动控制」中开启。

## 项目结构

```text
qq-farm-bot/
├── core/                  # Node.js 后端、账号 Worker 与协议实现
│   ├── src/
│   │   ├── controllers/   # Web API 与鉴权路由
│   │   ├── core/          # 单账号 Worker 与任务调度
│   │   ├── runtime/       # 多账号运行时和状态同步
│   │   ├── session/       # 会话宿主、连接接管与本地通信
│   │   ├── services/      # 农场、好友、图鉴、活动、商城、微信登录等业务
│   │   ├── proto/         # Protocol Buffers 定义
│   │   ├── gameConfig/    # 作物、道具、等级、图鉴与属性加成等游戏配置
│   │   └── models/        # 超级管理员、游戏账号与配置持久化
│   └── data/              # 源码模式运行数据
├── web/                   # Vue 3 Web 面板
│   ├── src/components/    # 农场、图鉴、背包、任务、活动与基础组件
│   ├── src/stores/        # Pinia 状态管理
│   ├── src/views/         # 各功能页面
│   └── dist/              # 前端构建产物
├── docs/                  # 项目专题文档
├── packages/session-contract/ # 本地通信、运行路径与进程锁
├── tools/                 # 发布控制、配置下载、图片下载与协议分析工具
├── docker-compose.yml
├── pnpm-workspace.yaml
└── package.json
```

## 开发命令

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 构建前端并启动后端开发服务 |
| `pnpm dev:web` | 启动 Vite 前端开发服务 |
| `pnpm dev:core` | 使用 `tsx` 启动后端 |
| `pnpm lint` | 检查并自动修复前后端代码风格 |
| `pnpm -C core typecheck` | 执行后端 TypeScript 类型检查 |
| `pnpm typecheck:web` | 执行前端 TypeScript 类型检查（不参与生产启动） |
| `pnpm build:web` | 构建 Web 面板到 `web/dist/` |
| `pnpm -C web build:compressed` | 构建 Web 并额外生成预压缩 `.gz` 文件 |
| `pnpm -C web build:analyze` | 构建 Web 并生成 bundle 分析报告 |
| `pnpm build:core` | 编译后端 TypeScript |
| `pnpm build` | 构建前端和后端，复用本机已编译的文件 |
| `pnpm package:release` | 构建四个平台的独立二进制文件 |
| `pnpm -C core test` | 编译 Core 并运行抓包协议、活动和请求并发测试 |

### 清理构建产物

```bash
# Linux/macOS
bash ./clean.sh

# Windows
clean-for-pack.bat

# 保留 core/data 运行数据
clean-for-pack.bat --keep-data
```

`clean.sh` 会停止当前服务，然后删除项目根目录下除 `.git` 以外的全部文件和目录，包括源码、依赖、构建产物、运行数据以及脚本自身。该操作不可撤销，只应用于准备通过 Git 重新检出工作区的场景。

Windows 的 `clean-for-pack.bat` 会清理依赖、构建产物、覆盖率文件、日志以及 `core/data` 运行数据，适合生成不包含账号和凭据的发布目录。如需保留 `core/data`，必须显式传入 `--keep-data`。

### 抓包协议分析

```bash
# 解码指定抓包目录中的协议帧
pnpm -C core exec tsx ../tools/decode-latest-protocols.js <capture-dir>

# 检查抓包 RPC 与本地 Protobuf 定义的兼容性
pnpm -C core exec tsx ../tools/audit-capture-compatibility.js <capture-dir>
```

## 项目文档

专题说明统一收录在 [`docs/`](docs/README.md)：

- [工具脚本](docs/tools.md)
- [网络并发模型](docs/network-concurrency.md)
- [TSDK Node.js 运行约定](docs/tsdk-runtime.md)
- [配置存储、迁移与缓存](docs/config-storage.md)
- [2026-10-22 游戏版本与资源对齐](docs/game-update-20261022.md)
- [雨落成诗活动协议与实现](docs/weather-activity.md)
- [神秘商人、游戏商城与购买协议](docs/shop-protocols.md)
- [好友宠物缓存与每日同步](docs/friend-pet-cache.md)
- [个人页宠物协议](docs/pet-protocols.md)

## 免责声明

本项目仅供学习与研究用途。使用本工具可能违反游戏服务条款，由此产生的一切后果由使用者自行承担。

<div align="center">
  <p>如果觉得项目有用，欢迎点一个 Star。</p>
</div>

- [图鉴、变异宝典与藏品](docs/collections-20261101.md)
