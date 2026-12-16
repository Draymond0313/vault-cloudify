## the initial motivation: 
the "image auto upload+PicGo" workflow is not that good, if you are having poor network connection, and uploading the image takes you about 1-2 seconds, the lag during working is annoying enough. When working immersively, any lag is unacceptable. So I deem that automatically upload every image you paste and transform it to remote link is not a good paradigm, the true answer is: just save the images locally, and when you finish your work, click 'cloudify' and start uploading and transforming. This don't cause any lag and make the working process pleasant.

## function:
after correctly installing this plugin, a small icon will just show up in your left side bar, once you click on it all images in your vault get uploaded to your previously configured remote image bed and every quote link gets transfromed from local to remote.

> **Update in v1.1.0:** the original function description above is kept for history. The current version only uploads local images that are referenced by Markdown notes. After a successful upload and link replacement, each corresponding local original is permanently deleted. Unreferenced local images are neither uploaded nor deleted.

## Current behavior (v1.1.0)

- Pasting images still uses Obsidian's normal local attachment behavior. Nothing is uploaded while you edit.
- Clicking the ribbon icon (or running the command "云端化当前 Vault 中被引用的本地图片") scans Markdown notes in the current Vault and only processes local images referenced by those notes.
- Supported reference forms: Markdown images, wiki embeds and links, and HTML `<img src="...">` attributes. References inside inline code and fenced code blocks are ignored.
- Uploaded through the PicGo-Core executable you configure in the plugin settings. Any image bed configured in PicGo works.
- The progress window shows upload progress. The bar reaches 100% only after uploads succeed, references are replaced, and local originals are deleted.
- A local image is deleted only when:
  - its upload succeeded (or an unchanged cached upload exists),
  - all known references were replaced, and
  - a post-conversion scan confirms that no local reference to it remains.
- Upload failures, unresolved references, and link-update conflicts leave the local image and its local link untouched.
- Unreferenced local images are left exactly as they are.
- Remote filenames contain a short content-hash suffix to avoid collisions between images with the same basename (for example `image-3f6a1c2d9e4b.png`).

**Warning:** deleting local originals is permanent and does not use Obsidian's trash. Keep external backups of anything you cannot afford to lose.

## Requirements

- Obsidian desktop (the plugin uses Node APIs to call PicGo-Core).
- PicGo-Core installed and configured, for example:

```bash
npm install -g picgo
picgo set uploader github
```

Configure the image bed once and verify it with `picgo upload some-image.png`.

## Installation

1. Copy `main.js`, `manifest.json`, and `styles.css` into `<your-vault>/.obsidian/plugins/vault-cloudify/`.
2. Enable the plugin under **Settings → Community plugins**.
3. Open the plugin settings and set **PicGo-Core executable** to the absolute path of your `picgo` binary. If left as `picgo`, it must be available on the PATH used by Obsidian.

The files are also attached to each GitHub release.

## Usage

1. Work normally. Pasted images remain local.
2. When finished, click the upload icon in the left ribbon, or run "云端化当前 Vault 中被引用的本地图片" from the command palette.
3. Watch the progress window until it reaches 100%.
4. Close the window and quit Obsidian.

![Progress window at 100%](docs/progress-100.png)

## Development

```bash
npm install
npm run build
npm run typecheck
npm test
```

The build emits `main.js` in the project root.

## License

MIT
