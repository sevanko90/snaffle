# Building the Firefox extension from this source

Needs Node 26 and npm 11. From the root of the source zip (the folder with `package-lock.json`):

```bash
npm ci -w extension
npm run zip:firefox -w extension
```

The result is `extension/.output/snaffle-<version>-firefox.zip`, with the same files as the
extension submitted.

Snaffle's extension and server share one repository, https://github.com/sevanko90/snaffle. This zip
has the extension and the two files it takes from the server's folder: `server/src/shared/icons.ts`
(icons) and `server/static/snaffle.css` (shared styles). The other `package.json` files are only
there so npm accepts the lock file.

Built with WXT (https://wxt.dev), which bundles and minifies with Vite. The one library included in
the extension is `@mozilla/readability`, unmodified.
