# GupianKB
股票看版

## 行情获取

### 方式一：Cloudflare Worker（推荐）

1. 按 [worker/README.md](worker/README.md) 部署 Worker，并设置 `PROXY_KEY`。
2. 打开看板 → 行情获取 → Worker 设置，填写 Worker 地址与 `X-Proxy-Key`。
3. 点击「获取行情」，非纳指资产价格自动填入。
4. 纳指现价会进入「收盘确认」；输入真实溢价率后自动反推净值，点「确认今日净值」标记为已确认。

### 方式二：手动粘贴 / X 浏览器脚本（保留）

1. 将 `quotes.user.js` 添加到 X 浏览器的用户脚本。
2. 打开任意网页，右下角会出现「复制行情」按钮；点击后五只 ETF 最新价会以 JSON 复制到剪贴板。
3. 看板 → 行情获取 → 手动粘贴 → 解析并填入。
4. 后续填价与纳指净值反推流程同上。

## 地址与数据

- 总页：`https://xin171.github.io/`
- 单个看板：`https://xin171.github.io/#/d/<看板id>`
- 看板及各页数据仅保存在本机浏览器（localStorage），请定期使用「导出备份」。
- Worker 地址与暗号只保存在本机浏览器，不进入仓库。
