# 活动接入与复刻

活动目录只读取当前账号的活动时间表。选择正在进行的活动时，面板才加载对应页面和详情。目录按可进入、即将开始、游戏内活动和常驻福利分组，往期按结束月份收起。搜索可以使用活动名、组编号或子活动编号。

看到「查看说明」时，点开即可阅读游戏随活动下发的规则。展开说明无需额外的游戏请求，也不会触发领奖或其他操作。尚未接入专属页面的活动仍需在游戏内参与。已结束的活动也可以查看留存的说明。

## 故友重逢

在活动中心打开「故友重逢」可以查看本期状态、回归礼包和召回奖励。名单暂时读取失败时，已获取的本人奖励仍可查看和领取。

自动领奖在每个账号的「自动控制 → 故友重逢」单独开启，默认关闭。它只领取本人的两种奖励，不读取好友名单、不邀请好友，也不会发送消息。账号上线并启动业务循环后约 3 分 30 秒首次检查，此后每 30 分钟检查一次。关闭开关会取消后续检查，已发出的领取请求仍可能完成。

## 本次接入参考

- [ChenFu0420 的故友重逢](https://github.com/ChenFu0420/qq-farm-bot/commit/c8232d1e09907ca8d9a8d0c4a1e7990fa49ff997) 提供活动字段与操作参考，按账号开关参考[分项自动巡检](https://github.com/ChenFu0420/qq-farm-bot/commit/20f55093b328a570a39d84af69fd6818be3c8f63)。是否开放按当前账号的时间表判断。
- 川蜀纪行参考 [明信片交换](https://github.com/muyuewang/qq-farm-bot-li/commit/fa2c9befbbe00eb1690f2c09db91046861316b8a)、[图鉴奖励与文创藏品](https://github.com/muyuewang/qq-farm-bot-li/commit/518ffaffa9e25eba7715f5f13f94c92baaa053f7) 和 [奖励档位修正](https://github.com/muyuewang/qq-farm-bot-li/commit/fbbf74c61b7e34e0cc9089414c11c14945718da6)。赠送和索要需要手动选择好友。已有的以薯换福与分享票据仍保留。
- [活动说明](https://github.com/coolxy/qq-farm-bot-lengxiaobingege/commit/3b39a42ced505977fd1dab4e05a24a7de893e1b6) 与 [节令显示](https://github.com/muyuewang/qq-farm-bot-li/commit/52f4e4cb7df5d8a542e29e2a0454f7781df67a20) 提供活动列表显示参考。尚未划入任何季度的节令保留在列表中，等游戏补齐季度后再按季度筛选。
- [牧场每日福利](https://github.com/muyuewang/qq-farm-bot-404/commit/4153b694d065b31798c4d5b4c926d795efc6d3a2) 按商城字段识别免费商品。[农场免费礼包](https://github.com/qq805141715/qq-farm-evolution-card-license/commit/8bdf7fe8c166976a9b6d349b5506a449e1326705) 逐项核对回执。[装扮与宠物商店](https://github.com/muyuewang/qq-farm-bot-li/commit/3444216c02914b701625f3100d358d21c5299feb) 在购买前核对价格、奖励和数量，按账号隔离。

## 只更新说明或节令题库

参考 [Hanc 的活动资料热更新](https://github.com/Hanc/qq-farm-bot-docker/commit/3742de9ee4afc23b330035bf5114fb14f54c573c)。管理员可在服务器数据目录放一份可选的 `activity-data/supplement.json`。每个账号下次读取活动目录或节令日历时检查文件变化。无需重启服务、重新登录或重新打包。未设置 `FARM_DATA_DIR` 时使用项目默认数据目录。

以下仅展示文件格式。实际维护时只填游戏已经确认的编号和资料，可以省略不需要的数组。

```json
{
  "farm": [{ "id": "90001", "title": "活动玩法", "paragraphs": ["请在游戏内查看本期任务。"] }],
  "ranch": [{ "id": "90002", "paragraphs": ["完成当日任务可积累进度。"] }],
  "events": [{
    "id": 406, "name": "冬至",
    "question": "冬至这一天，我国南方部分地区有吃什么的习俗？",
    "answer": "A.汤圆;B.麻花;C.烧饼;D.年糕",
    "answer_index": 0
  }],
  "seasons": [{ "id": 4, "name": "第四季度", "year": "2026" }]
}
```

- `farm` 和 `ranch` 分开匹配当前账号已有的目录编号。游戏已给出说明时优先展示游戏说明。面板补充的内容会标明来源。场景列表有名称和日期的活动，即使缺少公共时间表，也能进入目录。
- `events` 和 `seasons` 沿用 `core/src/activity-data/solar-calendar.json` 的格式，按编号整条替换。只更新有变化的条目即可。选项用英文分号分隔，`answer_index` 从 0 开始。未核实正确答案时请省略该字段，保留手动选择。题目、选项顺序或答案标注发生变化，旧页面需要刷新再提交。
- 文件上限为 256 KiB，每类最多 256 条。请先写同目录下的临时文件，核对后原子替换。当前进程读到损坏的文件会保留上次有效内容，首次读取失败或移除文件后使用内置资料。
- 这些资料是公开文案，所有账号共用。请勿填入用户信息、凭证或票据。账号能看到的活动、时间、可领取状态和已答错选项仍取自游戏。文件无法增加可执行的操作，也不改变背包可售判定。

## 接入新的独立活动

先确认活动编号、活动组、起止时间、业务字段和实际回执。把未知字段或不确定的操作留在游戏内。可以从以下各层分别接入。

| 需要实现的功能 | 改动位置 |
| --- | --- |
| 识别活动和不同期次 | `core/src/services/activity-gameplay-registry.ts` 的 `standalone` |
| 编解码、状态、动作 | `core/src/proto/`、`core/src/services/activity-center/<玩法>.ts` 和服务入口 `core/src/services/activity-center.ts` |
| 公开读取与操作 | `core/src/services/activity-center/endpoints.ts` 的 `routes` |
| 目录入口、懒加载、参数 | `web/src/components/activity/gameplays/index.ts` 的 `pages`，对应页面放入 `web/src/views/activity-center/` |
| 可选的本人免费领奖 | `core/src/services/activity-center/automation.ts` 的 `jobs` 和账号设置开关 |

例如，只想为一个现有玩法增加手动操作时，在服务实现和页面之外，只需在 `routes` 增加一条声明。已有 HTTP 路由注册、账号解析、provider 转发和 worker 分发都读取这份清单。后端无需在各层重复写一遍方法名。

### 1. 识别期次

以故友重逢为例，以下条目同时声明固定编号和可识别复刻的业务字段。

```ts
'friend-recall': {
    id: '2026111801', groupId: '2026111800', name: '故友重逢', dataField: 'friend_recall',
},
```

- 活动组和子活动同时下发时，入口使用子活动的实际开放时间。两期同名活动各自携带 `instanceId`，读、写都必须绑定当前期次。
- 复刻换了编号且 `ActivityData` 仍带有专属业务字段时，目录可以自动识别。相同标题和排序值不足以确认。没有可靠业务字段时，`dataField` 留空，按已确认的编号接入。
- 服务端时间单位为秒，前端归一化为毫秒。零或省略的结束时间表示未知。仅在确认过开放期的情况下登记 `beginTime` 和 `endTime` 作为目录缺项时的补充。川蜀纪行的窗口和服务共用 `TRAVEL_PASS`。
- `activity-windows.ts` 中的背包可售条件只使用服务端下发的原始时间表。新增入口和补充日期不能作为卖出依据。

### 目录说明

农场和牧场共用 `core/src/services/activity-center/rules.ts` 处理当前场景的活动说明。目录项的 `type` 是游戏活动类型，`rules` 包含 `title` 和 `paragraphs`，`rulesSource` 表示来源。当前活动说明优先，缺省时可用活动组说明。只有一个子活动的组还可引用该子活动的说明。类型和标题仅用于展示，不能据此关联操作。

解析器只读取已知的提示、规则和描述字段，忽略超过 64 KiB 的内容。每项最多显示 8 段、每段 200 个字符。前端按纯文本渲染，不传递原始配置、二进制和 HTML。增加新的说明字段时请在 `core/tests/activity-directory-instances.test.js` 补上脱敏样例。

### 2. 让一个动作可供面板调用

采用 `createFriendRecallService` 的组织方式，在账号 worker 内注入协议类型、发送函数、服务器时间和 `serializeMutation`。在 `activity-center.ts` 汇总服务导出，再在 `endpoints.ts` 声明公开路径。以下是现有接口的简化示例。

```ts
getFriendRecallActivity: get('friend-recall', input => [input.activityId]),
operateFriendRecallActivity: post('friend-recall/operate', ({ action, activityId }) => {
    if (action !== 'claimRecallReward' && action !== 'claimReturnGift') {
        throw Object.assign(new Error('请选择有效的故友重逢奖励'), { code: 'FR_INVALID_ACTION' });
    }
    return [action, activityId];
}),
```

- `get` 从查询参数取值，`post` 从请求体取值。参数按服务签名显式排列。大整数编号以十进制字符串传递。
- 路径统一加 `/api/activity-center/`。身份取自登录会话和经 `withAccount` 校验的 `x-account-id`。禁止从请求体读取账号身份、服务名、方法名或任意命令号。分享票据保留在主进程的按账号存储中。
- 默认读写都走账号独占队列。只有确认不会切换场景、领取、消耗或修改游戏状态的小查询才可用 `panelRead`。旧旅行服务需首参数占位的写操作可用 `travelWrite`。
- 业务层再次核对动作、期次和可领取状态。允许网关省略协议默认值，但显式冲突的编号和操作必须拒绝。成功字段不足时只读回查，结果仍不明确时提示用户核对。写请求不自动重发。
- 仅可把本地生成的友好消息标为 `FR_` 错误。其他服务的错误提示在 `core/src/controllers/admin/activity-center/error-handler.ts` 登记，避免透传原始回包。

### 3. 页面只需一个入口

```ts
'friend-recall': {
  load: () => import('@/views/activity-center/FriendRecallPage.vue'),
  props: entry => ({ activityId: entry.instanceId || undefined }),
  image: '/activity-assets/friend-recall/icon.png',
},
```

页面通过 `defineEmits<{ back: [] }>()` 返回目录，按当前账号和 `activityId` 加载数据。目录按清单生成页面键类型和动态组件，无需在父组件或 store 里增加分支。需要沿用集中快照的旧页面可以指定 `detail`，新活动默认按需自取详情。

在账号切换、退出或卸载时清空私有状态。每次异步请求都捕获账号和请求序号，丢弃晚到的旧响应。即使用户从账号 A 切到 B 又切回 A，第一轮 A 的请求也已经失效。

### 4. 可选的自动领奖

在 `core/src/types/config.ts`、`core/src/models/store/shared-state.ts`、`web/src/stores/setting.ts` 和设置表单添加独立、默认关闭的布尔开关。按 `friend_recall_auto_claim` 的方式做严格布尔归一化。只为不消耗资源、不联系他人的操作添加 `jobs` 任务。

调度器会在配置变化、账号退出时清理任务，并与其他业务共用账号锁。服务在写入前仍要调用 `canRun()`，以便用户在排队期间关闭开关。使用 `getAutomationActivities(key)` 复用活动时间查询，近期时间表明确没有开放的玩法时可以跳过网络请求。原始玩家状态只供本次检查使用，不写入公共目录缓存。

## 验证

在隔离的服务器测试目录中构建后运行下列模拟测试。它们使用本地测试数据替代实际网关，不要求登录 QQ 或微信。

```sh
node --test core/tests/activity-endpoints.test.js core/tests/activity-directory-instances.test.js core/tests/friend-recall.test.js
node --test web/tests/activity-directory.test.mjs web/tests/autumn-commerce.test.mjs
```

每次增加玩法时补齐对应的窗口、跨期、授权、超时或空回执样例。检查所有公开路径对应真实服务方法，内部自动化和状态读取方法不得暴露到面板。按账号同时开启和关闭开关，确认关闭的账号没有自动请求。
