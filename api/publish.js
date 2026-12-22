// POST /api/publish
// {
//   title, content, categories: ["动态"],
//   files: [{ name, type, chunks: ["blobSha", ...] }],
//   videoUrl: "https://www.bilibili.com/..."   // 可选外链
// }
// 组装 Markdown + 图片/视频，GitHub 一次原子 commit，触发 Vercel 自动部署。
const {
  isAuthenticated,
  gh,
  createBlob,
  getBlobBuffer,
  safeFileName,
  REPO,
  BRANCH,
} = require("./_shared");

const AUTHOR = process.env.COMPOSE_AUTHOR || "chenxi";
const UPLOAD_DIR = "static/images/uploads";

function shanghaiDate() {
  // en-CA → YYYY-MM-DD
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
}

function slugify() {
  const d = new Date().toLocaleString("en-CA", {
    timeZone: "Asia/Shanghai",
    hour12: false,
  });
  // "2026-12-22, 15:30:42" → 20261222-153042
  const m = d.match(/(\d{4})-(\d{2})-(\d{2}),?\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return "moment-" + Date.now();
  return "moment-" + m[1] + m[2] + m[3] + "-" + m[4] + m[5] + m[6];
}

function esc(s) {
  return String(s == null ? "" : s).replace(/"/g, '\\"');
}

function bilibiliEmbed(url) {
  const m = String(url).match(/bilibili\.com\/(?:video\/)?(BV[0-9A-Za-z]+)/);
  if (!m) return null;
  return (
    '<iframe src="//player.bilibili.com/player.html?bvid=' +
    m[1] +
    '&page=1&high_quality=1" scrolling="no" border="0" frameborder="no" framespacing="0" allowfullscreen="true" style="width:75%; height:430px; display:block; margin: 0 auto;"></iframe>'
  );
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

  const text = String(body.content || "").trim();
  const files = Array.isArray(body.files) ? body.files : [];
  const categories = (Array.isArray(body.categories) ? body.categories : ["动态"])
    .map((c) => String(c).trim())
    .filter(Boolean)
    .slice(0, 5);
  const videoUrl = String(body.videoUrl || "").trim();

  if (!text && files.length === 0 && !videoUrl) {
    return res.status(400).json({ error: "内容为空" });
  }
  if (files.length > 30) {
    return res.status(400).json({ error: "文件数量过多" });
  }

  const slug = slugify();
  const date = shanghaiDate();

  try {
    // ---- 1. 合并分块、生成最终文件 blob ----
    const uploaded = []; // { name, type, kind: image|video, sha, path }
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
        for (const sha of chunks) {
          parts.push(await getBlobBuffer(sha));
        }
        finalSha = await createBlob(Buffer.concat(parts).toString("base64"));
      }

      const kind = String(f.type || "").startsWith("video/") ? "video" : "image";
      uploaded.push({
        name,
        kind,
        type: f.type || "",
        sha: finalSha,
        path: UPLOAD_DIR + "/" + slug + "/" + name,
        url: "/images/uploads/" + slug + "/" + name,
      });
    }

    // ---- 2. 组装 Markdown 正文 ----
    const images = uploaded.filter((u) => u.kind === "image");
    const videos = uploaded.filter((u) => u.kind === "video");
    const title =
      String(body.title || "").trim() ||
      (text ? text.replace(/\s+/g, " ").slice(0, 20) : date + " 的动态");

    const parts = [];
    if (text) parts.push(text);

    if (images.length === 1) {
      parts.push(
        '<img src="' +
          images[0].url +
          '" style="width:75%; display:block; margin: 0 auto;">'
      );
    } else if (images.length > 1) {
      parts.push("{{< gallery >}}");
      for (const img of images) parts.push(img.url);
      parts.push("{{< /gallery >}}");
    }

    for (const v of videos) {
      parts.push(
        '<video controls style="width:75%; display:block; margin: 0 auto;">\n  <source src="' +
          v.url +
          '">\n</video>'
      );
    }

    const embed = bilibiliEmbed(videoUrl);
    if (embed) {
      parts.push(embed);
    } else if (videoUrl) {
      parts.push("🎬 [视频链接](" + videoUrl + ")");
    }

    const thumbnail = images.length > 0 ? images[0].path.replace(/^static\//, "") : "";

    const md = [
      "+++",
      'author = "' + esc(AUTHOR) + '"',
      'title = "' + esc(title) + '"',
      'date = "' + date + '"',
      'description = ""',
      "categories = [" + categories.map((c) => '"' + esc(c) + '"').join(", ") + "]",
      thumbnail ? 'thumbnail = "' + esc(thumbnail) + '"' : "",
      "+++",
      "",
      "<!--more-->",
      "",
      parts.join("\n\n"),
      "",
    ]
      .filter((line) => line !== null && line !== undefined)
      .join("\n");

    // ---- 3. GitHub 原子 commit（md + 全部文件）----
    const mdBlobSha = await createBlob(Buffer.from(md, "utf8").toString("base64"));

    const ref = await gh("/repos/" + REPO + "/git/ref/heads/" + BRANCH);
    const headSha = ref.object.sha;
    const headCommit = await gh("/repos/" + REPO + "/git/commits/" + headSha);

    const treeEntries = [
      {
        path: "content/Chinese/post/" + slug + ".md",
        mode: "100644",
        type: "blob",
        sha: mdBlobSha,
      },
    ];
    for (const u of uploaded) {
      treeEntries.push({ path: u.path, mode: "100644", type: "blob", sha: u.sha });
    }

    const tree = await gh("/repos/" + REPO + "/git/trees", {
      method: "POST",
      body: JSON.stringify({ base_tree: headCommit.tree.sha, tree: treeEntries }),
    });

    const commit = await gh("/repos/" + REPO + "/git/commits", {
      method: "POST",
      body: JSON.stringify({
        message: "post: " + title,
        tree: tree.sha,
        parents: [headSha],
      }),
    });

    await gh("/repos/" + REPO + "/git/refs/heads/" + BRANCH, {
      method: "PATCH",
      body: JSON.stringify({ sha: commit.sha }),
    });

    return res.status(200).json({
      ok: true,
      slug,
      path: "/post/" + slug + "/",
      commit: commit.sha,
    });
  } catch (e) {
    return res.status(502).json({ error: e.message || "发布失败" });
  }
};
