// POST /api/update
// { slug, title, categories, body, deleteFiles: ["1.jpg"], files: [{name,type,chunks}] }
// 保留原 front matter 中的 author/date/thumbnail/description 等字段，只替换标题/分类/正文；
// 可同时删旧图、加新图（新图引用自动追加到正文末尾），一个 commit 完成。
const {
  isAuthenticated,
  gh,
  ghRaw,
  createBlob,
  getBlobBuffer,
  safeFileName,
  REPO,
  BRANCH,
} = require("./_shared");

function esc(s) {
  return String(s == null ? "" : s).replace(/"/g, '\\"');
}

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
  body = body || {};

  const slug = String(body.slug || "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(slug)) {
    return res.status(400).json({ error: "slug 不合法" });
  }
  const title = String(body.title || "").trim();
  const content = String(body.body || "");
  const categories = (Array.isArray(body.categories) ? body.categories : [])
    .map((c) => String(c).trim())
    .filter(Boolean)
    .slice(0, 5);
  const deleteFiles = (Array.isArray(body.deleteFiles) ? body.deleteFiles : [])
    .map((f) => safeFileName(f))
    .slice(0, 50);
  const files = Array.isArray(body.files) ? body.files : [];

  try {
    // 1. 读原文，保留 front matter 中除 title/categories 外的所有行（date/thumbnail/author…）
    const original = await ghRaw(
      "/repos/" + REPO + "/contents/content/Chinese/post/" + slug + ".md?ref=" + BRANCH
    );
    const m = String(original).match(/^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+\r?\n?([\s\S]*)$/);
    if (!m) {
      return res.status(400).json({ error: "原文格式异常，无法解析 front matter" });
    }
    const keptFront = m[1]
      .split(/\r?\n/)
      .filter((l) => !/^\s*(title|categories)\s*=/.test(l));

    // 2. 新上传的文件：合并分块生成 blob
    const uploaded = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i] || {};
      const name = safeFileName(f.name) || i + 1 + ".bin";
      const chunks = Array.isArray(f.chunks) ? f.chunks.filter(Boolean) : [];
      if (chunks.length === 0) continue;
      let finalSha;
      if (chunks.length === 1) {
        finalSha = chunks[0];
      } else {
        const parts = [];
        for (const sha of chunks) parts.push(await getBlobBuffer(sha));
        finalSha = await createBlob(Buffer.concat(parts).toString("base64"));
      }
      const kind = String(f.type || "").startsWith("video/") ? "video" : "image";
      uploaded.push({
        name,
        kind,
        sha: finalSha,
        path: "static/images/uploads/" + slug + "/" + name,
      });
    }

    // 3. 新图引用自动追加到正文末尾
    const extras = uploaded.map((u) => {
      const url = "/images/uploads/" + slug + "/" + u.name;
      return u.kind === "image"
        ? '<img src="' + url + '" style="width:75%; display:block; margin: 0 auto;">'
        : '<video controls style="width:75%; display:block; margin: 0 auto;">\n  <source src="' +
          url +
          '">\n</video>';
    });
    const fullBody =
      content.replace(/^\r?\n/, "") + (extras.length ? "\n\n" + extras.join("\n\n") : "");

    const newFront = [
      'title = "' + esc(title || slug) + '"',
      ...keptFront,
      "categories = [" + categories.map((c) => '"' + esc(c) + '"').join(", ") + "]",
    ].join("\n");
    const md = "+++\n" + newFront + "\n+++\n\n" + fullBody + "\n";

    // 4. 一次 commit：新 md + 新图 + 删旧图
    const mdSha = await createBlob(Buffer.from(md, "utf8").toString("base64"));
    const ref = await gh("/repos/" + REPO + "/git/ref/heads/" + BRANCH);
    const headSha = ref.object.sha;
    const headCommit = await gh("/repos/" + REPO + "/git/commits/" + headSha);

    const entries = [
      {
        path: "content/Chinese/post/" + slug + ".md",
        mode: "100644",
        type: "blob",
        sha: mdSha,
      },
    ];
    for (const u of uploaded) {
      entries.push({ path: u.path, mode: "100644", type: "blob", sha: u.sha });
    }
    for (const name of deleteFiles) {
      entries.push({
        path: "static/images/uploads/" + slug + "/" + name,
        mode: "100644",
        type: "blob",
        sha: null, // 删除
      });
    }

    const tree = await gh("/repos/" + REPO + "/git/trees", {
      method: "POST",
      body: JSON.stringify({ base_tree: headCommit.tree.sha, tree: entries }),
    });
    const commit = await gh("/repos/" + REPO + "/git/commits", {
      method: "POST",
      body: JSON.stringify({
        message: "edit: " + (title || slug),
        tree: tree.sha,
        parents: [headSha],
      }),
    });
    await gh("/repos/" + REPO + "/git/refs/heads/" + BRANCH, {
      method: "PATCH",
      body: JSON.stringify({ sha: commit.sha }),
    });

    return res.status(200).json({ ok: true, slug, commit: commit.sha });
  } catch (e) {
    if (e.status === 404) {
      return res.status(404).json({ error: "文章不存在（可能已被删除）" });
    }
    return res.status(502).json({ error: e.message || "保存失败" });
  }
};
