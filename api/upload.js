// POST /api/upload?filename=x.jpg&index=0&total=1
// 请求体为原始二进制（一个分块，≤4MB）。在 GitHub 创建 blob，返回 sha 供 publish 组装。
// 原图原样上传，不做任何压缩。
const {
  isAuthenticated,
  readRawBody,
  safeFileName,
  createBlob,
} = require("./_shared");

// Vercel 函数请求体上限约 4.5MB，分块略小留余量
const MAX_CHUNK = 4 * 1024 * 1024;

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "方法不允许" });
  }
  if (!isAuthenticated(req)) {
    return res.status(401).json({ error: "未登录" });
  }
  if (!process.env.GITHUB_TOKEN) {
    return res.status(500).json({ error: "服务未配置：Vercel 缺少 GITHUB_TOKEN 环境变量" });
  }

  const q = req.query || {};
  const filename = safeFileName(q.filename);
  const index = Number(q.index || 0);
  const total = Number(q.total || 1);
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 0 || total < 1 || total > 200) {
    return res.status(400).json({ error: "分块参数错误" });
  }

  let body;
  try {
    body = await readRawBody(req, MAX_CHUNK);
  } catch (e) {
    if (e.code === "TOO_LARGE") {
      return res.status(413).json({ error: "分块过大（单块 ≤ 4MB）" });
    }
    return res.status(400).json({ error: "读取上传内容失败" });
  }
  if (!body || body.length === 0) {
    return res.status(400).json({ error: "上传内容为空" });
  }

  try {
    const sha = await createBlob(body.toString("base64"));
    return res.status(200).json({ ok: true, sha, filename, index, total });
  } catch (e) {
    return res.status(502).json({ error: e.message || "写入 GitHub 失败" });
  }
};
