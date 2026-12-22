// POST /api/delete  { slug }  -> 删除文章 md + 其上传图片目录（一个 commit）
const { isAuthenticated, gh, REPO, BRANCH } = require("./_shared");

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

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (e) {
      return res.status(400).json({ error: "请求格式错误" });
    }
  }
  const slug = String((body && body.slug) || "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(slug)) {
    return res.status(400).json({ error: "slug 不合法" });
  }

  try {
    // 递归树里找出文章与配图
    const tree = await gh(
      "/repos/" + REPO + "/git/trees/" + BRANCH + "?recursive=1"
    );
    const mdPath = "content/Chinese/post/" + slug + ".md";
    const uploadPrefix = "static/images/uploads/" + slug + "/";

    const deletions = (tree.tree || [])
      .filter((t) => t.type === "blob" && (t.path === mdPath || t.path.startsWith(uploadPrefix)))
      .map((t) => ({ path: t.path, mode: "100644", type: "blob", sha: null }));

    if (deletions.length === 0) {
      return res.status(404).json({ error: "文章不存在（可能已被删除）" });
    }

    const ref = await gh("/repos/" + REPO + "/git/ref/heads/" + BRANCH);
    const headSha = ref.object.sha;
    const headCommit = await gh("/repos/" + REPO + "/git/commits/" + headSha);

    const newTree = await gh("/repos/" + REPO + "/git/trees", {
      method: "POST",
      body: JSON.stringify({ base_tree: headCommit.tree.sha, tree: deletions }),
    });
    const commit = await gh("/repos/" + REPO + "/git/commits", {
      method: "POST",
      body: JSON.stringify({
        message: "delete: " + slug,
        tree: newTree.sha,
        parents: [headSha],
      }),
    });
    await gh("/repos/" + REPO + "/git/refs/heads/" + BRANCH, {
      method: "PATCH",
      body: JSON.stringify({ sha: commit.sha }),
    });

    return res.status(200).json({ ok: true, deleted: deletions.length });
  } catch (e) {
    return res.status(502).json({ error: e.message || "删除失败" });
  }
};
