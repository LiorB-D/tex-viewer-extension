# tectonic-live-preview

Live LaTeX preview for VS Code / Cursor using [Tectonic](https://tectonic-typesetting.github.io).

```sh
brew install tectonic
npm install && npm run package
```

Install the `.vsix` via **Extensions: Install from VSIX…**, open a `.tex` file, hit `Cmd+Alt+V`.

For multi-file projects, put `% !TeX root = main.tex` in included files.
