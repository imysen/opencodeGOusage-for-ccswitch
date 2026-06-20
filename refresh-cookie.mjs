/**
 * 自动刷新 OpenCode auth cookie
 *
 * 会打开浏览器窗口，你登录后自动提取 cookie 并保存
 * 用法：node refresh-cookie.mjs
 */

import { chromium } from "playwright";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const COOKIE_FILE = resolve(__dirname, "cookie.json");
const OPENCODE_URL = "https://opencode.ai";
const AUTH_URL = "https://opencode.ai/auth";

// 读取现有配置
function loadExisting() {
  try {
    if (existsSync(COOKIE_FILE)) {
      return JSON.parse(readFileSync(COOKIE_FILE, "utf-8"));
    }
  } catch {}
  return {};
}

async function main() {
  const existing = loadExisting();
  const existingWorkspace = existing.workspaceId;

  console.log("\n  🔄 正在启动浏览器...\n");

  const browser = await chromium.launch({
    headless: false,
    args: ["--disable-blink-features=AutomationControlled"],
  });

  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
  });

  // 如果有已保存的 cookie，先注入
  if (existing.authCookie) {
    await context.addCookies([
      {
        name: "auth",
        value: existing.authCookie.replace(/^auth=/, ""),
        domain: "opencode.ai",
        path: "/",
      },
    ]);
  }

  const page = await context.newPage();

  // 先尝试直接访问 workspace 页面
  const targetUrl = existingWorkspace
    ? `${OPENCODE_URL}/workspace/${existingWorkspace}/go`
    : AUTH_URL;

  console.log(`  📍 打开 ${targetUrl}`);
  await page.goto(targetUrl, { waitUntil: "domcontentloaded" });

  // 检查是否需要登录
  const currentUrl = page.url();
  if (currentUrl.includes("auth.opencode.ai") || currentUrl.includes("/auth")) {
    console.log("\n  ⏳ 请在浏览器中完成登录...");
    console.log("  登录成功后会自动提取 cookie\n");

    // 等待跳转回 opencode.ai
    await page.waitForURL("**/opencode.ai/**", { timeout: 300_000 });
    console.log("  ✅ 登录成功！");
  } else {
    console.log("  ✅ 已登录，正在提取 cookie...");
  }

  // 等待页面稳定
  await page.waitForTimeout(2000);

  // 提取 auth cookie
  const cookies = await context.cookies("https://opencode.ai");
  const authCookie = cookies.find((c) => c.name === "auth");

  if (!authCookie) {
    console.error("\n  ❌ 未找到 auth cookie，请确认登录成功");
    await browser.close();
    process.exit(1);
  }

  // 提取 workspace ID（从 URL）
  const url = page.url();
  const wrkMatch = url.match(/workspace\/(wrk_[a-zA-Z0-9]+)/);
  const workspaceId = wrkMatch ? wrkMatch[1] : existingWorkspace;

  if (!workspaceId) {
    console.error("\n  ❌ 未找到 Workspace ID，请确保进入了 workspace 页面");
    await browser.close();
    process.exit(1);
  }

  // 保存
  const config = {
    workspaceId,
    authCookie: `auth=${authCookie.value}`,
    expires: new Date(authCookie.expires * 1000).toISOString(),
    updatedAt: new Date().toISOString(),
  };

  writeFileSync(COOKIE_FILE, JSON.stringify(config, null, 2), "utf-8");

  console.log(`\n  ✅ Cookie 已保存到 cookie.json`);
  console.log(`  Workspace : ${config.workspaceId}`);
  console.log(`  过期时间  : ${config.expires}`);
  console.log(`\n  现在可以启动代理: node proxy.mjs\n`);

  await browser.close();
}

main().catch((err) => {
  console.error("\n  ❌ 错误:", err.message);
  process.exit(1);
});
