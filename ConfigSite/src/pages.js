/** Small standalone pages (sign-in problems, signed out). */

const { pageHeaders } = require("./headers");

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function message(res, status, title, text, action = "Try again") {
  pageHeaders(res);
  res.status(status).type("html").send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · FeatureLink</title>
<link rel="stylesheet" href="/static/look.css">
<link rel="stylesheet" href="/static/site.css">
</head>
<body>
<main class="notice">
  <h1>${esc(title)}</h1>
  ${text ? `<p>${esc(text)}</p>` : ""}
  <a class="btn primary" href="/">${esc(action)}</a>
</main>
</body>
</html>`);
}

module.exports = { message };
