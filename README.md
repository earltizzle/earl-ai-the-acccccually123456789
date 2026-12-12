# Bot desk

A chat page with ten bots: a calendar bot and nine you can rename.

## Files
- index.html: the page
- css/style.css: styles
- js/app.js: the bots and chat logic
- favicon.svg: tab icon
- 404.html: shown for missing pages
- robots.txt: search engine rules
- .nojekyll: tells GitHub Pages to serve files as they are
- .gitignore: files Git should skip
- LICENSE: MIT license
- README.md: this file

## Publish on GitHub Pages
1. Create a new repository on github.com.
2. Upload every file and folder here, keeping the css and js folders.
3. Settings > Pages > Source: Deploy from a branch, branch main, folder / (root).
4. Your site appears at https://YOUR-USERNAME.github.io/REPO-NAME/ after a minute or two.

## Important
The chat only works inside Claude, where the page can use Claude and save chats.
On GitHub Pages it loads, but sending a message shows an error until you add your own server that calls the Claude API.
