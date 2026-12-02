# Paperback sources for the App Store version

This is a Paperback **0.8** repository, built with the official 0.8.7 extension SDK for the 0.8.11 App Store app.

| Source | Features | Verification |
| --- | --- | --- |
| Atsumaru | Search by format, genre, or publication status. Browse and read comics. | Checked two live pages with combined filters, plus title details and a sample chapter's page URLs. |
| Kagane | Browse, search, title details, chapters, and source settings | Based on Popmango's 0.8 implementation. Kagane returned a Cloudflare challenge during direct checks. |
| Comix (catalog preview) | Filter the public Trending and Most Followed lists by format or status. Find the website link on the title page or in its Share menu. | Checked the catalog and a title page. Chapters open on the Comix website. |

Installation and image rendering in the iOS app remain unverified.

In Atsumaru or Kagane's source settings, enter a **Preferred group** using the name shown in the chapter list. When adjacent uploads can be matched to the same chapter and the source supplies matching group credits, the preferred upload sorts first. Other uploads remain available. Leave the setting blank to restore the regular order. Atsumaru keeps the last available filter options when its filter service is unavailable. If Paperback requests Cloudflare verification, open the source and use its cloud icon before retrying.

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

Kagane and the shared 0.8 runtime are from [PoppingMango Sources](https://github.com/PoppingMangoSources/popmango-paperback-sources/tree/a5385129706d812c49447b0fce0ad4024a955f11). The Atsumaru port uses data formats and an icon from [Inkdex's Atsumaru extension](https://github.com/inkdex/general-extensions/tree/149ad84f1f25587e8feb139c97ccf9bbcfb6a3ae/src/Atsumaru). The Comix preview uses the [Inkdex Comix icon](https://github.com/inkdex/general-extensions/tree/d22b8296348daca5ea344b275be78cac70d8a349/src/Comix/static). See `LICENSE` for redistribution terms.
