import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false, breaks: true });
markdown.renderer.rules.image = (tokens, index, options, env, renderer) =>
  escape(renderer.renderInlineAsText(tokens[index].children, options, env));

const dateFormat = new Intl.DateTimeFormat('en', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

function escape(value = '') {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function dateMarkup(value) {
  const date = new Date(value);
  return `<time datetime="${escape(value)}">${dateFormat.format(date)}</time>`;
}

function entryUrl(entry) {
  return `/posts/${encodeURIComponent(entry.id)}`;
}

function editorUrl(entry) {
  return `/edit/${encodeURIComponent(entry.id)}`;
}

function shell(title, contents) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="only light">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)} · Postmark</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  ${contents}
</body>
</html>`;
}

function entryList(entries, drafts = false) {
  return `<ul class="entry-list">
    ${entries.map((entry) => `<li>
      <a href="${drafts ? editorUrl(entry) : entryUrl(entry)}">
        <span class="entry-title">${escape(entry.title || 'Untitled')}</span>
        ${dateMarkup(drafts ? entry.updated_at : entry.published_at)}
      </a>
    </li>`).join('')}
  </ul>`;
}

export function archivePage({ entries = [] } = {}) {
  const published = entries.filter((entry) => entry.published_at);
  const drafts = entries.filter((entry) => !entry.published_at);
  return shell('Archive', `<main class="content archive">
    <header class="page-bar">
      <h1>Archive</h1>
      <a href="/write">New post</a>
    </header>
    <section aria-labelledby="published">
      <h2 id="published">Published</h2>
      ${published.length ? entryList(published) : '<p class="empty">No published posts yet.</p>'}
    </section>
    ${drafts.length ? `<section aria-labelledby="drafts">
      <h2 id="drafts">Drafts</h2>
      ${entryList(drafts, true)}
    </section>` : ''}
  </main>`);
}

export function editorPage({ entry, error } = {}) {
  const heading = entry?.published_at ? 'Edit post' : entry?.id ? 'Edit draft' : 'New post';
  const back = entry?.published_at ? `<a href="${entryUrl(entry)}">View post</a>` : '<a href="/">Archive</a>';
  return shell(heading, `<main class="content editor">
    <nav class="navigation" aria-label="Post navigation">${back}</nav>
    <h1>${heading}</h1>
    <form action="/save" method="post">
      ${error ? `<p class="error" role="alert">${escape(error)}</p>` : ''}
      ${entry?.id ? `<input type="hidden" name="id" value="${escape(entry.id)}">` : ''}
      <label for="title">Title</label>
      <input id="title" name="title" type="text" maxlength="200" value="${escape(entry?.title)}" required>
      <label for="body">Body</label>
      <textarea id="body" name="body" rows="12" maxlength="50000">
${escape(entry?.body)}</textarea>
      <div class="actions">
        ${entry?.published_at ? '' : '<button name="action" value="draft">Save draft</button>'}
        <button name="action" value="publish">${entry?.published_at ? 'Save changes' : 'Publish'}</button>
      </div>
    </form>
  </main>`);
}

export function postPage({ entry }) {
  const title = entry.title || 'Untitled';
  return shell(title, `<main class="content reading">
    <nav class="navigation" aria-label="Post navigation">
      <a href="/">Archive</a>
      <a href="${editorUrl(entry)}">Edit</a>
    </nav>
    <article>
      <header class="article-header">
        <h1>${escape(title)}</h1>
        ${entry.published_at ? dateMarkup(entry.published_at) : '<p>Draft</p>'}
      </header>
      <div class="article-body">
        ${markdown.render(entry.body)}
      </div>
    </article>
  </main>`);
}

export function errorPage({ error = 'Something went wrong.' } = {}) {
  return shell('Error', `<main class="content">
    <nav class="navigation" aria-label="Post navigation"><a href="/">Archive</a></nav>
    <h1>${escape(error)}</h1>
  </main>`);
}
