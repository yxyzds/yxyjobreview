# 自研仓库技术剖析笔记（首轮）

> 本文档基于对 `yxyzds/imageArtBE` 与 `yxyzds/imageFE-wx` 公开仓库源码的初步分析整理，供模拟面试出题与复盘参考（不含任何密钥或凭证信息）。

## 1. `yxyzds/imageArtBE`（Node.js / Express 5 / MongoDB 后端）

- **核心模块**：用户积分（`userService.js`）、异步任务状态（`taskService.js` / `taskController.js`）、Flux 图像编辑回调（`fluxController.js` / `routes/flux.js`）、微信支付下单与回调（`payController.js`）、文件上传（`uploadController.js`）、动态配置与风格配置。
- **重点面试考点 / 真实代码发现**：
  1. **事务边界断裂**：`services/taskService.js` 的 `updateTaskAndCredit()` 开启了 Mongoose `session` 事务，但调用 `userService.refundCredit(taskRecord.openid)` 时未传入 `session`，且退款内部采用 `findOne → credits += 1 → save()` 非原子写入。
  2. **积分并发竞态**：`services/userService.js` 的 `deductCredit()` 为典型 Read-Modify-Write（TOCTOU）模式，连击场景存在超扣/丢更新风险，建议改为原子条件更新 `findOneAndUpdate({ openid, credits: { $gte: cost } }, { $inc: { credits: -cost } })`。
  3. **支付回调幂等与核账**：`controllers/payController.js` 的 `notifyPaymentResult()` 先查再判 `status === 'PAID'` 非原子，并发重推可能导致重复加积分；同时应显式校验回调金额 `total_fee === order.totalFee`，并将订单状态更新与加积分纳入事务或唯一流水表。
  4. **异步回调与转存可靠性**：`controllers/fluxController.js` 中 `callBackUrl` 硬编码路径为 `/imageArt/flux/callbackHandler/`，需与 `app.js` 挂载路径 `/imageArt/superPhotoShop` 对齐；且先写临时 URL 再异步 `.then()` 转存 COS 缺少持久化补偿队列。
  5. **重试与超时控制**：`pollForResult()` 固定 1s 间隔重试 10 次 404，缺乏指数退避 + Jitter、axios timeout 与总重试预算。
  6. **索引与分页**：`models/taskRecord.js` 缺少 `{ openid: 1, createdAt: -1 }` 复合索引；`getUserTasks()` 可演进为游标分页。
  7. **工程安全基线**：环境变量注入替代硬编码连接串、`.env` 排除出版本控制、上传接口 MIME/大小校验与异常统一捕获、Express 4 参数全局错误处理中间件。

## 2. `yxyzds/imageFE-wx`（微信小程序 / TypeScript 客户端）

- **核心模块**：`app.ts` 全局初始化、`utils/request.ts` 双环境网络封装、`pages/stylization/` 与 `pages/textGen/` 生图交互、`packageTask/` 分包任务列表与详情、`custom-tab-bar/` 自定义底部导航。
- **重点面试考点 / 真实代码发现**：
  1. **冷启动初始化竞态**：`app.ts` 在 `async onShow()` 拉取远端配置写入 `globalData`，但 `pages/stylization/stylization.ts` 在模块顶层即解构 `app.globalData` 并读取 `initSupePhotoShopStyle` 字段，存在弱网/冷启动/分享深链下的 `undefined` 报错风险。
  2. **双环境请求封装与 TS 类型安全**：`utils/request.ts` 按 `envVersion === 'develop'` 切换 `localRequest` 与 `wx.cloud.callContainer`，可补充 `trial` 环境映射、泛型 `ApiResponse<T>` 收窄并消除 `as any`。
  3. **分包与包体积治理**：任务中心拆入 `packageTask` 分包，可进一步配置 `preloadRule` 预下载、静态资源迁 CDN、管理 `miniprogram_npm` 构建产物。
  4. **生图状态机与体验优化**：将零散 loading 布尔状态收敛为显式状态机，结合退避轮询/订阅消息与缩略图 WebP 预览提升流畅度。

## 3. 待补充仓库

- 在对话中发送其他仓库链接后，将在此追加分析并生成对应的模拟面试场次。
