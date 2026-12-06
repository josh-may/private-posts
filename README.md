# Private Posts

Postmark is a single-user journal for writing drafts and publishing Markdown posts. Run it on your computer or host it behind a password.

## Run locally

With Node.js 24 or newer:

```sh
npm ci
npm start
```

Open [the local journal](http://127.0.0.1:5178). Choose New post to write, save a draft, or publish. The editor supports Markdown headings, lists, links, and emphasis. Publish moves a draft into the published archive. In hosted mode, every page requires the same login.

## Storage and backups

The local app stores each entry as a Markdown file in `~/.local/share/postmark/posts/`. For example, `1.md` is the file for `/posts/1`. A short header contains the title and dates. Edit the body in a text editor and refresh the page to see the change.

Stop Postmark before restoring a backup. Back up and restore the entire `~/.local/share/postmark/` directory, including the migration marker when present. Set `DATA_DIR` to use another data location.

On the first run with an existing `data/journal.sqlite`, Postmark imports the entries with their original IDs and dates and keeps the database. With `DATA_DIR` set, Postmark reads the legacy database from `$DATA_DIR/journal.sqlite` and writes files under `$DATA_DIR/posts/`.

## Host with Docker Compose

1. Copy `.env.example` to `.env`. Set `PUBLIC_ORIGIN` to the journal's HTTPS origin and choose a username and a strong password.
2. Set up an HTTPS reverse proxy on the Docker host. Forward requests to `http://127.0.0.1:5178` and preserve the public `Host` header. The Compose service binds its published port to loopback.
3. Run `docker compose up -d --build` and open the HTTPS address.

One login grants access to both reading and editing. The browser remembers the login for 90 days. Changing the credentials invalidates remembered sessions. Back up the Compose `journal_data` volume, which holds the journal files across container replacements.

## Tests

Run `npm test` to check draft and publication behavior, SQLite migration, and hosted authentication.

## License

[MIT](LICENSE)
