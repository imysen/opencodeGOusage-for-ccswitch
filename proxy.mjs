/**
 * OpenCode Go 用量代理 — 供 CC Switch 自定义脚本调用
 *
 * 从 cookie.json 读取认证信息，无需手动传 cookie
 * 启动：node proxy.mjs
 */

import http from "node:http";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── 配置 ───────────────────────────────────────────────
const PORT = 19876;
const OPENCODE_SERVER = "https://opencode.ai/_server";
const FUNCTION_ID = 31;
const SERVER_INSTANCE = "server-fn:2";
const DEFAULT_SERVER_ID = "15702f3a12ff8bff357f8c2aa154a17e65b746d5f6b96adc9002c86ee0c15205";
const SUBSCRIPTION_PRICE = 10;
const COOKIE_FILE = resolve(__dirname, "cookie.json");

// ─── 读取 cookie.json ──────────────────────────────────
function loadConfig() {
  try {
    const raw = readFileSync(COOKIE_FILE, "utf-8");
    const cfg = JSON.parse(raw);
    if (!cfg.authCookie || !cfg.workspaceId) {
      throw new Error("cookie.json 缺少 authCookie 或 workspaceId");
    }
    return cfg;
  } catch (e) {
    throw new Error(`读取 cookie.json 失败: ${e.message}\n请先运行 node refresh-cookie.mjs`);
  }
}

// ─── 获取 Go 用量 ─────────────────────────────────────
async function fetchGoUsage() {
  const cfg = loadConfig();
  const now = new Date();

  const body = JSON.stringify({
    t: {
      t: 9, i: 0, l: 4,
      a: [
        { t: 1, s: cfg.workspaceId },
        { t: 0, s: now.getFullYear() },
        { t: 0, s: now.getMonth() },
        { t: 1, s: "+08:00" },
      ],
      o: 0,
    },
    f: FUNCTION_ID,
    m: [],
  });

  const resp = await fetch(OPENCODE_SERVER, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cfg.authCookie,
      Referer: `https://opencode.ai/workspace/${cfg.workspaceId}/usage`,
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
      "x-server-id": DEFAULT_SERVER_ID,
      "x-server-instance": SERVER_INSTANCE,
    },
    body,
  });

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => "");
    if (resp.status === 302 || resp.status === 401) {
      throw new Error("Cookie 已过期，请运行 node refresh-cookie.mjs 刷新");
    }
    throw new Error(`OpenCode HTTP ${resp.status}: ${errBody.slice(0, 300)}`);
  }

  const text = await resp.text();

  // 解析 SolidStart 响应
  const jsCode = text.replace(/^;[^;]*;/, "");
  const $R = {};
  const sandbox = { $R, self: null, Date, console: { log() {} } };
  sandbox.self = sandbox;

  try {
    vm.runInContext(jsCode, vm.createContext(sandbox));
  } catch (e) {
    throw new Error(`解析响应失败: ${e.message}`);
  }

  const fnKey = Object.keys($R).find((k) => k.startsWith("server-fn:"));
  const data = fnKey && $R[fnKey] && $R[fnKey][0];

  if (!data || !data.usage) {
    throw new Error("响应中无用量数据，请检查 cookie.json 是否正确");
  }

  const goEntries = data.usage.filter((u) => u.plan === "lite");
  const goCostNano = goEntries.reduce((s, u) => s + (u.totalCost || 0), 0);
  const goCostUSD = goCostNano / 1e8;

  return {
    planName: "OpenCode Go",
    used: +goCostUSD.toFixed(4),
    total: SUBSCRIPTION_PRICE,
    remaining: +Math.max(0, SUBSCRIPTION_PRICE - goCostUSD).toFixed(4),
    unit: "USD",
    month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
    models: [...new Set(goEntries.map((u) => u.model))],
    expires: cfg.expires,
  };
}

// ─── HTTP 服务 ────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname === "/go-usage") {
    try {
      const data = await fetchGoUsage();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
  } else if (url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end('{"ok":true}');
  } else {
    res.writeHead(404);
    res.end("Not Found");
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const cfg = loadConfig();
  console.log(`
  ✅  OpenCode Go 用量代理已启动: http://127.0.0.1:${PORT}

  Workspace : ${cfg.workspaceId}
  Cookie 过期: ${cfg.expires || "未知"}

  ─── CC Switch 配置 ───
  1. 供应商卡片 → 📊 用量查询 → 启用
  2. 模板类型：自定义
  3. API Key / Base URL：全部留空
  4. 粘贴 README 中的脚本 → 测试 → 保存

  ─── 常用命令 ───
  测试:   curl http://127.0.0.1:19876/go-usage
  刷新:   node refresh-cookie.mjs
`);
});
