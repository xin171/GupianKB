# 行情 Worker

把 `api.ashareapi.com` 的行情接口代理给看板使用，带 CORS 白名单、暗号校验和可选速率限制。

## 1. 安装与登录

```bash
cd worker
npx wrangler login
```

## 2. 生成暗号并设置为 Secret

```bash
openssl rand -hex 32
npx wrangler secret put PROXY_KEY
```

把生成的随机串粘贴进去。这个值要填到看板的「Worker 设置 → X-Proxy-Key」，不要提交到仓库。

如果你有 ashareapi 的付费 API Key，可额外设置，Worker 会转发 `X-API-Key`：

```bash
npx wrangler secret put ASHARE_API_KEY
```

## 3. 配置允许来源

编辑 `wrangler.toml`：

```toml
[vars]
ALLOWED_ORIGINS = "https://xin171.github.io"
```

多个来源用英文逗号分隔。本地调试可临时加 `http://localhost:8080`，上线前移除。

## 4. 部署

```bash
npx wrangler deploy
```

部署后会得到形如 `https://gupian-quotes.<子域>.workers.dev` 的地址。

## 5. 在看板中配置

打开看板 → 行情获取 → Worker 设置：

- Worker 地址：`https://gupian-quotes.<子域>.workers.dev`
- X-Proxy-Key：第 2 步设置的暗号

保存后点击「获取行情」。

## 6. 验证

```bash
# 不带暗号：403
curl -i "https://<worker>/v1/quote?code=sh563020"

# 带暗号：200，返回 JSON
curl -i -H "X-Proxy-Key: <暗号>" "https://<worker>/v1/quote?code=sh563020"

# 非白名单来源：403
curl -i -H "Origin: https://example.com" -H "X-Proxy-Key: <暗号>" \
  "https://<worker>/v1/quote?code=sh563020"
```

速率限制只有在通过 Wrangler 部署且 `[[ratelimits]]` 绑定生效时才可用；网页编辑器部署会跳过限流。

## 说明

- 上游 ashareapi 匿名访问限制约 1 次/分钟，看板一次请求拉取五只，脚本/看板自带 60 秒冷却
- 若配置了 `ASHARE_API_KEY`，上游限制以你的套餐为准
- 不要把 `PROXY_KEY`、`ASHARE_API_KEY`、`SAVE_KEY` 写进 `wrangler.toml` 或提交到 git

## 云端看板快照（D1）

除行情代理外，Worker 还提供按看板保存/恢复快照的接口（同域、同 `PROXY_KEY`）：

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| POST | `/api/dash/save` | `X-Proxy-Key` + `X-Save-Key` | 保存当前看板快照 |
| GET | `/api/dash/history?syncCode=<码>&limit=50` | `X-Proxy-Key` | 历史列表 |
| GET | `/api/dash/history/<snapshotId>` | `X-Proxy-Key` | 单条快照完整数据 |
| POST | `/api/dash/clear` | `X-Proxy-Key` + `X-Save-Key` | 清空某同步码的全部快照 |

- `syncCode` 为看板「云同步码」，留空时回退到看板 id。

- 保存口令优先取 Secret `SAVE_KEY`，未设置时回退 `PROXY_KEY`。
- 每个看板保留最近 100 条快照，单条上限 512KB。
- 完整配置步骤见 [D1-设置指南.md](./D1-设置指南.md)。
