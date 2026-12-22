// Compose 功能的共享工具：Cookie 鉴权 + GitHub API 封装。
// 以下划线开头，Vercel 不会把它暴露为 /api 路由。
const crypto = require("crypto");

const COOKIE_NAME = "compose_auth";
const MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 天

// 仓库与分支（默认指向本站仓库）
const REPO = process.env.GITHUB_REPOSITORY || "Tech2Nova/Anatole";
const BRANCH = process.env.GITHUB_BRANCH || "main";

function getSecret() {
  // AUTH_SECRET 优先；缺失时退回 ADMIN_PASSWORD（个人博客够用）
  return process.env.AUTH_SECRET || process.env.ADMIN_PASSWORD || "";
}

function signPayload(payload) {
  return crypto.createHmac("sha256", getSecret()).update(payload).digest("base64url");
}

function issueToken() {
  const exp = String(Date.now() + MAX_AGE_SEC * 1000);
  return exp + "." + signPayload(exp);
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return false;
  const dot = token.indexOf(".");
  if (dot < 1) return false;
  const exp = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^\d+$/.test(exp)) return false;
  if (Number(exp) <= Date.now()) return false;
  const expected = signPayload(exp);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function parseCookies(req) {
  const out = {};
  const header = req.headers && req.headers.cookie;
  if (!header) return out;
  for (const part of String(header).split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function cookieHeader() {
  return (
    COOKIE_NAME +
    "=" +
    encodeURIComponent(issueToken()) +
    "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" +
    MAX_AGE_SEC
  );
}

function isAuthenticated(req) {
  return verifyToken(parseCookies(req)[COOKIE_NAME]);
}

// 文件名净化：去掉路径，只保留安全字符
function safeFileName(name) {
  const base = String(name || "file").replace(/\\/g, "/").split("/").pop() || "file";
  return base.replace(/[^A-Za-z0-9._一-龥-]/g, "_").replace(/^\.+/, "_") || "file";
}

// 读取原始请求体（图片二进制上传用）
function readRawBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > limitBytes) {
        return reject(Object.assign(new Error("文件过大"), { code: "TOO_LARGE" }));
      }
      return resolve(req.body);
    }
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(Object.assign(new Error("文件过大"), { code: "TOO_LARGE" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function githubHeaders() {
  return {
    Authorization: "Bearer " + process.env.GITHUB_TOKEN,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "compose-publish",
    "Content-Type": "application/json",
  };
}

async function gh(path, options) {
  const res = await fetch("https://api.github.com" + path, {
    ...options,
    headers: { ...githubHeaders(), ...(options && options.headers) },
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (e) {
    data = { message: text };
  }
  if (!res.ok) {
    const msg = (data && data.message) || res.statusText;
    const err = new Error("GitHub API " + res.status + ": " + msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

// 创建 blob，返回 sha
async function createBlob(base64Content) {
  const data = await gh("/repos/" + REPO + "/git/blobs", {
    method: "POST",
    body: JSON.stringify({ content: base64Content, encoding: "base64" }),
  });
  return data.sha;
}

// 获取原始文本内容（如 markdown 源文件）
async function ghRaw(path) {
  const res = await fetch("https://api.github.com" + path, {
    headers: { ...githubHeaders(), Accept: "application/vnd.github.raw" },
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error("GitHub API " + res.status + ": " + text);
    err.status = res.status;
    throw err;
  }
  return text;
}

// 读取 blob 内容（分块合并用）
async function getBlobBuffer(sha) {
  const data = await gh("/repos/" + REPO + "/git/blobs/" + sha);
  return Buffer.from(data.content || "", "base64");
}

module.exports = {
  COOKIE_NAME,
  MAX_AGE_SEC,
  REPO,
  BRANCH,
  issueToken,
  verifyToken,
  isAuthenticated,
  cookieHeader,
  safeFileName,
  readRawBody,
  gh,
  ghRaw,
  createBlob,
  getBlobBuffer,
};
