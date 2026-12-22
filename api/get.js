// GET /api/get?slug=xxx  -> 文章源内容（编辑用）
const { isAuthenticated, ghRaw, REPO, BRANCH } = require("./_shared");

function parseMd(md) {
  const m = String(md).match(/^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+\r?\n?([\s\S]*)$/);
  if (!m) return { front: "", body: String(md), title: "", date: "", categories: [] };
  const front = m[1];
  const body = m[2].replace(/^\r?\n/, "");
  const title = ((front.match(/^title\s*=\s*"((?:[^"\\]|\\.)*)"/m) || [])[1] || "")
    .replace(/\\"/g, '"');
  const date = (front.match(/^date\s*=\s*"([^"]*)"/m) || [])[1] || "";
  const catLine = (front.match(/^categories\s*=\s*\[([^\]]*)\]/m) || [])[1] || "";
  const categories = catLine
    .split(",")
    .map((s) => s.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
  return { front, body, title, date, categories };
}

module.exports = async (req, res) => {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "方法不允许" });
  }
  if (!isAuthenticated(req)) {
    return res.status(401).json({ error: "未登录" });
  }
  const slug = String((req.query || {}).slug || "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(slug)) {
    return res.status(400).json({ error: "slug 不合法" });
  }

  try {
    const md = await ghRaw(
      "/repos/" + REPO + "/contents/content/Chinese/post/" + slug + ".md?ref=" + BRANCH
    );
    const parsed = parseMd(md);
    return res.status(200).json({ ok: true, slug, ...parsed });
  } catch (e) {
    if (e.status === 404) {
      return res.status(404).json({ error: "文章不存在（可能已被删除）" });
    }
    return res.status(502).json({ error: e.message || "读取失败" });
  }
};
