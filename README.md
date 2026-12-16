# Paperback sources

Four sources and a tracker preview for the **Paperback 0.8 App Store app**, built with the official 0.8.7 extension SDK.

[**Install on iPhone or iPad**](https://shixumi.github.io/paperback-sources/) · [Published version manifest](https://shixumi.github.io/paperback-sources/versioning.json)

## MangaBaka tracker preview

Install the standalone [MangaBaka](https://mangabaka.org/) tracker from the repository above. Enter a [personal access token](https://mangabaka.org/developers/guides/authenticate-with-a-token) in tracker settings and link each title individually. The first reported read adds a missing entry privately as Reading. Automatic updates only advance progress. The preview does not import your library.

## Published sources

| Source | Published version | What you can do |
| --- | --- | --- |
| Atsumaru | ![Published Atsumaru version](https://img.shields.io/endpoint?url=https%3A%2F%2Fshixumi.github.io%2Fpaperback-sources%2FAtsumaru%2Fpublished.json) | Browse and read with format, genre, and publication status filters. Choose a preferred translation group or show one upload per chapter. |
| Kagane | ![Published Kagane version](https://img.shields.io/endpoint?url=https%3A%2F%2Fshixumi.github.io%2Fpaperback-sources%2FKagane%2Fpublished.json) | Browse and read with language, content, and upload preferences. |
| MangaDot | ![Published MangaDot version](https://img.shields.io/endpoint?url=https%3A%2F%2Fshixumi.github.io%2Fpaperback-sources%2FMangaDot%2Fpublished.json) | Browse, search and read English chapters with ranked translation groups. |
| Comix (catalog preview) | ![Published Comix Preview version](https://img.shields.io/endpoint?url=https%3A%2F%2Fshixumi.github.io%2Fpaperback-sources%2FComixPreview%2Fpublished.json) | Browse Trending and Most Followed. Open a title on Comix to read. |

The badges use version data published with each Pages build and may take a few minutes to reflect a release.

See the [device checklist](docs/device-testing.md) for iOS verification.

In Atsumaru’s **Chapter translations** settings, **Single translation mode** defaults to on. Enter **Preferred groups** in priority order, separated by commas. If none match, Atsumaru picks the group covering the most episodes. Ambiguous matches, split releases and extras stay visible. Reading history and downloads belong to each upload, so changing groups can change the read state you see. Turn the switch off to restore all uploads. Refresh the title and reopen the reader after changes.

In Kagane's source settings, enter a **Preferred group** to sort matching translations first. Atsumaru keeps the last available filter options when its filter service is unavailable. If Paperback requests Cloudflare verification, open the source and use its cloud icon before retrying.

In MangaDot settings, **Single translation mode** is on by default. Enter **Preferred groups** in order, separated by commas (for example, Asura Scans, Reaper Scans). If none match, the team covering the most episodes of that series wins. Turn the switch off to see every English upload. Refresh the title and reopen the reader after changes.

MangaDot matches English uploads by number and volume. A single descriptive title can match a generic label like “Chapter 1”. Conflicting titles and labeled extras stay separate. Reading history and downloads belong to individual uploads. Switching groups can therefore show a different read state.

## Install in Paperback

Open the [repository install page](https://shixumi.github.io/paperback-sources/) on your iPhone or iPad and tap **Add Repository to Paperback**. You can also paste the page URL into **Settings → Extensions → + → Source Repository**. Open the repository in Paperback and choose the sources to install.

In Atsumaru's source settings, turn on **Content → Include adult titles** to include them in search and browsing. The switch is off by default and saves on your device. Paperback 0.8 can still apply its own content filter when opening a title.

## Install from your computer

1. Open a terminal in the project folder. The downloadable ZIP includes `bundles/`. If you cloned the source from GitHub, build it first using the commands below.
2. Run `node serve-local.mjs` on a trusted Wi-Fi network. This serves the prebuilt files, so it needs Node.js but no `npm install`.
3. On your iPhone or iPad, connect to the same Wi-Fi. In Paperback, open **Settings → Extensions → + → Source Repository** and enter the `http://…:8080/` URL printed for that network. If your device cannot connect, make sure Paperback has local-network permission and Windows allows Node.js on your private network. Leave the terminal open while installing or refreshing extensions.
4. Open the repository and install the desired sources. To read a Comix title, use the title's website link.

For a permanent URL, place the contents of `bundles/` on a static HTTPS host. Add the directory URL containing `versioning.json`.

## Publish with GitHub Pages

Push this project to a GitHub repository with a `main` branch. Under **Settings → Pages → Build and deployment**, select **GitHub Actions**. Run **Publish the Paperback repository** from the Actions tab for the initial deployment. Later pushes to `main` rebuild the extensions and deploy the new `bundles/` directory.

Once the workflow completes, open the Pages URL shown in the workflow and use **Add Repository to Paperback** on your device. The same Pages URL can also be entered manually in Paperback.

## Rebuild from source

Use Node.js 24 and run `npm ci`, then `npm run check`. This type-checks the sources, builds the Paperback 0.8 bundles, and runs compatibility tests with simulated responses. Use the [device checklist](docs/device-testing.md) for iOS verification.

## Contribute

Open a pull request against `main` and describe how you verified the affected sources. CI runs on pull requests and on pushes to branches other than `main`. Keep the branch up to date and wait for the **Paperback 0.8 compatibility** check before merging. GitHub Pages runs the same checks before deploying from `main`. The automated checks cover the bundle format and reading workflows with sample data. Live website behavior and the iOS app still need separate checks.

## Credits

Kagane and the shared 0.8 runtime are from [PoppingMango Sources](https://github.com/PoppingMangoSources/popmango-paperback-sources/tree/a5385129706d812c49447b0fce0ad4024a955f11). The Atsumaru port uses data formats and an icon from [Inkdex's Atsumaru extension](https://github.com/inkdex/general-extensions/tree/149ad84f1f25587e8feb139c97ccf9bbcfb6a3ae/src/Atsumaru). The MangaDot icon comes from [MangaDot](https://mangadot.to/icon.png). The Comix preview uses the [Inkdex Comix icon](https://github.com/inkdex/general-extensions/tree/d22b8296348daca5ea344b275be78cac70d8a349/src/Comix/static). See `LICENSE` for redistribution terms.
