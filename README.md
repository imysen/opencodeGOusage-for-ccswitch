# OpenCode Go 用量查询 — CC Switch 自定义脚本

在 CC Switch 中显示 OpenCode Go 计划的月度用量。

## 环境变量说明

Worker 模式需要在 `wrangler.toml` 或 Cloudflare Dashboard 设置以下环境变量：

| 变量名 | 必填 | 说明 | 示例 |
|--------|:---:|------|------|
| `WORKSPACE_ID` | ✅ | OpenCode 的工作区 ID，从网页 URL 中获取 | `wrk_01KVFHY0WGTWXM76F1PSJRMBAK` |
| `AUTH_COOKIE` | ✅ | OpenCode 登录凭证，`pnpm refresh` 自动生成 | `auth=Fe26.2**...` |
| `API_KEY` | ✅ | 自定义访问密钥，防止别人滥用你的 Worker URL，随便设一个复杂字符串 | `5ee84a80fe47ebec...` |
| `SERVER_ID` | ❌ | SolidStart 服务端函数的路由 ID，一般不需要改，OpenCode 更新后可能需要重新抓取 | `15702f3a12ff8bff...` |
| `TZ_OFFSET` | ❌ | 时区偏移，影响按月统计的边界（UTC+8 = `+08:00`） | `+08:00` |

**从哪里获取？**

- `WORKSPACE_ID`：登录 opencode.ai，URL 里 `/workspace/wrk_XXXXX/...` 的 `wrk_XXXXX` 部分
- `AUTH_COOKIE`：运行 `pnpm refresh` 自动提取，保存到 `cookie.json`
- `API_KEY`：自己随便设，越复杂越好，CC Switch 脚本里要填一样的值
- `SERVER_ID`：一般用默认值即可。如果 OpenCode 更新后 Worker 报错，用浏览器 F12 抓 `_server` 请求的 `x-server-id` header
- `TZ_OFFSET`：中国用 `+08:00`，日本用 `+09:00`，美西用 `-08:00`

---

## 原理

OpenCode 网页端的用量数据通过 SolidStart 服务端函数返回（非 JSON），需要一个中间层转换：

- **本地模式**：`CC Switch → localhost:19876 → opencode.ai/_server`
- **Worker 模式**：`CC Switch → workers.dev → opencode.ai/_server`

---

## 方式一：本地代理（推荐调试用）

### 安装

```bash
cd E:\GitHubdev\opencode-go-usage
pnpm install
```

### 获取 Cookie

```bash
pnpm refresh
```

会打开浏览器，登录后自动提取 cookie 保存到 `cookie.json`。有效期约 14 个月。

### 启动代理

```bash
pnpm start
```

终端保持开启，代理运行在 `http://127.0.0.1:19876`。

### 测试

```bash
pnpm test
```

或浏览器打开 `http://127.0.0.1:19876/go-usage`。

---

## 方式二：部署到 Cloudflare Worker（推荐日常用）

### 1. 获取最新 Cookie

```bash
pnpm refresh
```

### 2. 登录 Cloudflare

```bash
wrangler login
```

### 3. 同步 cookie 到 wrangler.toml

`pnpm refresh` 只更新 `cookie.json`，需要手动同步到 `wrangler.toml`：

```powershell
node -e "
const fs = require('fs');
const cfg = JSON.parse(fs.readFileSync('cookie.json','utf-8'));
let toml = fs.readFileSync('wrangler.toml','utf-8');
toml = toml.replace(/WORKSPACE_ID = \".*\"/, 'WORKSPACE_ID = \"'+cfg.workspaceId+'\"');
toml = toml.replace(/AUTH_COOKIE = \".*\"/, 'AUTH_COOKIE = \"'+cfg.authCookie+'\"');
fs.writeFileSync('wrangler.toml', toml);
console.log('wrangler.toml 已更新（WORKSPACE_ID + AUTH_COOKIE）');
"
```

### 4. 部署

```bash
wrangler deploy
```

部署成功后会显示 Worker URL，类似：

```
https://opencode-go-usage.<你的子域>.workers.dev
```

### 5. 测试

```bash
curl https://opencode-go-usage.<你的子域>.workers.dev/go-usage
```

### 6. 更新 Cookie

Cookie 过期后：

```bash
pnpm refresh                    # 重新获取
# 执行上面的同步命令
wrangler deploy                 # 重新部署
```

---

## CC Switch 配置（两种方式通用）

### 步骤

1. 在供应商卡片上点击 用量查询
2. 启用用量查询
3. 模板类型选 **自定义**
4. API Key 和 Base URL **全部留空**
5. 粘贴下面的脚本
6. 点击「测试脚本」确认正常
7. 保存

### 本地模式脚本

```javascript
({
  request: {
    url: "http://127.0.0.1:19876/go-usage",
    method: "GET",
    headers: {
      "Content-Type": "application/json"
    }
  },
  extractor: function(response) {
    if (response.error) {
      return {
        isValid: false,
        invalidMessage: response.error
      };
    }
    return {
      isValid: true,
      planName: response.planName || "OpenCode Go",
      remaining: response.remaining,
      used: response.used,
      total: response.total,
      unit: response.unit || "USD"
    };
  }
})
```

### Worker 模式脚本

把 `url` 改成你的 Worker 地址，`Authorization` 里的值改成你在 `wrangler.toml` 里设的 `API_KEY`：

```javascript
({
  request: {
    url: "https://opencode-go-usage.你的子域.workers.dev/go-usage",
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer 5ee84a80fe47ebec9462c713e25876af480d095fa282179f"
    }
  },
  extractor: function(response) {
    if (response.error) {
      return {
        isValid: false,
        invalidMessage: response.error
      };
    }
    return {
      isValid: true,
      planName: response.planName || "OpenCode Go",
      remaining: response.remaining,
      used: response.used,
      total: response.total,
      unit: response.unit || "USD"
    };
  }
})
```

---

## 命令一览

| 命令 | 说明 |
|------|------|
| `pnpm start` | 启动本地代理 |
| `pnpm refresh` | 刷新 cookie（打开浏览器） |
| `pnpm test` | 测试本地代理 |
| `wrangler deploy` | 部署到 Cloudflare Worker |
| `wrangler tail` | 查看 Worker 日志 |

## 文件说明

| 文件 | 说明 |
|------|------|
| `proxy.mjs` | 本地代理 |
| `worker.js` | Cloudflare Worker |
| `refresh-cookie.mjs` | 自动获取 cookie |
| `cookie.json` | 本地存储的认证信息（自动生成，不要上传） |
| `cookie.json.1` | cookie.json 的示例文件，展示格式 |
| `wrangler.toml` | Worker 部署配置（含真实密钥，不要上传） |
| `wrangler.toml.1` | wrangler.toml 的示例文件，展示格式 |

**示例文件（`.1` 后缀）的作用：** 可以安全地传 GitHub，展示配置格式。真正的 `cookie.json` 由 `pnpm refresh` 自动生成，`wrangler.toml` 需要从 `cookie.json` 同步后手动填写 `API_KEY`。

首次使用时：
1. `pnpm refresh` → 自动生成 `cookie.json`
2. 复制 `wrangler.toml.1` 为 `wrangler.toml`
3. 执行 README 中的同步命令填充 `WORKSPACE_ID` 和 `AUTH_COOKIE`
4. 手动填写 `API_KEY`（自己随便设一个复杂字符串）


## 安全说明

Worker 有 API Key 保护：即使别人拿到你的 Worker URL，没有密钥也用不了。密钥在 `wrangler.toml` 的 `API_KEY` 字段，CC Switch 脚本里通过 `Authorization` header 发送。

`cookie.json` 和 `wrangler.toml` 都在 `.gitignore` 中，不会被推到 GitHub。

## 常见问题

**Q: CC Switch 显示「连接失败」？**
本地模式：确认代理终端没关。Worker 模式：确认 Worker URL 正确。

**Q: 显示「Cookie 已过期」？**
运行 `pnpm refresh`，然后重启代理或重新部署 Worker。

**Q: cookie.json 和 wrangler.toml 的 cookie 有什么区别？**
`cookie.json` 是本地代理用的，`wrangler.toml` 是 Worker 用的。两者内容一样，`pnpm refresh` 只自动更新前者，后者需要手动同步。
