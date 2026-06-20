/**
 * OpenCode Go 用量查询 — Cloudflare Worker
 *
 * 环境变量（在 Cloudflare Dashboard 或 wrangler.toml 设置）：
 *   WORKSPACE_ID  — workspace ID（wrk_XXXXX）
 *   AUTH_COOKIE   — auth=Fe26.2**... 完整值
 *   API_KEY       — 访问密钥（防滥用，随便设一个复杂字符串）
 *   SERVER_ID     — x-server-id（可选）
 *   TZ_OFFSET     — 时区偏移（默认 +08:00）
 */

const OPENCODE_SERVER = "https://opencode.ai/_server";
const FUNCTION_ID = 31;
const SERVER_INSTANCE = "server-fn:2";
const DEFAULT_SERVER_ID = "15702f3a12ff8bff357f8c2aa154a17e65b746d5f6b96adc9002c86ee0c15205";
const SUBSCRIPTION_PRICE = 10;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS });
    }

    if (url.pathname === "/health") {
      return json({ ok: true });
    }

    if (url.pathname === "/go-usage") {
      // 验证 API Key
      if (env.API_KEY) {
        const auth = request.headers.get("Authorization") || "";
        const token = auth.replace("Bearer ", "");
        if (token !== env.API_KEY) {
          return json({ error: "Unauthorized" }, 401);
        }
      }
      try {
        const data = await fetchGoUsage(env);
        return json(data);
      } catch (err) {
        return json({ error: err.message }, 500);
      }
    }

    return new Response("Not Found", { status: 404 });
  },
};

async function fetchGoUsage(env) {
  const workspaceId = env.WORKSPACE_ID;
  const cookie = env.AUTH_COOKIE;
  const serverId = env.SERVER_ID || DEFAULT_SERVER_ID;
  const tzOffset = env.TZ_OFFSET || "+08:00";

  if (!workspaceId || !cookie) {
    throw new Error("缺少 WORKSPACE_ID 或 AUTH_COOKIE 环境变量");
  }

  const now = new Date();

  const body = JSON.stringify({
    t: {
      t: 9, i: 0, l: 4,
      a: [
        { t: 1, s: workspaceId },
        { t: 0, s: now.getUTCFullYear() },
        { t: 0, s: now.getUTCMonth() },
        { t: 1, s: tzOffset },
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
      Cookie: cookie,
      Referer: `https://opencode.ai/workspace/${workspaceId}/usage`,
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
      "x-server-id": serverId,
      "x-server-instance": SERVER_INSTANCE,
    },
    body,
  });

  if (!resp.ok) {
    if (resp.status === 302 || resp.status === 401) {
      throw new Error("AUTH_COOKIE 已过期，请更新环境变量");
    }
    throw new Error(`OpenCode HTTP ${resp.status}`);
  }

  const text = await resp.text();
  return parseResponse(text, now);
}

function parseResponse(text, now) {
  const jsCode = text.replace(/^;[^;]*;/, "");
  const $R = {};
  const self = { $R };

  try {
    const fn = new Function("self", "$R", jsCode);
    fn(self, $R);
  } catch (e) {
    throw new Error(`解析响应失败: ${e.message}`);
  }

  const fnKey = Object.keys($R).find((k) => k.startsWith("server-fn:"));
  const data = fnKey && $R[fnKey] && $R[fnKey][0];

  if (!data || !data.usage) {
    throw new Error("响应中无用量数据");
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
    month: `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`,
    models: [...new Set(goEntries.map((u) => u.model))],
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}
