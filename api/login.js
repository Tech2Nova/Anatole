// POST /api/login  { password }  -> 设置发布 Cookie
// GET  /api/login  -> 查询登录状态 { ok }
const crypto = require("crypto");
const { isAuthenticated, cookieHeader } = require("./_shared");

module.exports = async (req, res) => {
  if (req.method === "GET") {
    return res.status(200).json({ ok: isAuthenticated(req) });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "方法不允许" });
  }

  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) {
    return res.status(500).json({ error: "服务未配置：Vercel 缺少 ADMIN_PASSWORD 环境变量" });
  }

  let password = "";
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    password = String(body.password || "");
  } catch (e) {
    return res.status(400).json({ error: "请求格式错误" });
  }

  // 时序安全比较
  const a = crypto.createHash("sha256").update(password).digest();
  const b = crypto.createHash("sha256").update(String(adminPassword)).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "密码错误" });
  }

  res.setHeader("Set-Cookie", cookieHeader());
  return res.status(200).json({ ok: true });
};
