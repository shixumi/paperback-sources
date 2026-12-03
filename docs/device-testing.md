# Paperback 0.8 device checks

Installation and image rendering in the App Store app are still pending a device test. Record results here once someone runs the checks on an iPhone or iPad.

## Setup

Use the [production install page](https://shixumi.github.io/paperback-sources/) for a published version. For an unreleased change, build the checkout, run `node serve-local.mjs`, and add the Wi-Fi URL printed by the server. Record the iOS version, Paperback version, source versions, and whether you tested a fresh install or an update.

## Checklist

- **Install.** Add the repository and verify that Atsumaru, Kagane, and Comix appear separately. After a source update, confirm its saved titles and shortcuts still open.
- **Atsumaru filters.** Combine format, genre, and publication status, go to the next page, then clear the filters and search again. Check that the next page keeps the chosen filters.
- **Atsumaru adult titles.** While signed out of Paperback, check that **Content → Include adult titles** starts off in Atsumaru's source settings. Enable it, refresh browsing, and search for an adult-rated title. Record whether its result and title page appear, and whether Paperback lets you open a chapter. Relaunch to check that the switch is saved, then turn it off and repeat the search.
- **Atsumaru translations.** Set a preferred group for a title with duplicate chapter uploads. Check the order and open a chapter with multiple images. Use *Tower of God* to check that chapters from different seasons or episodes that share a number keep their order.
- **Atsumaru reader navigation.** Enable **One version per chapter** in the source settings and refresh a title with multiple uploads of the same episode. Check that both **Next** and scrolling past the last page advance to the next episode. Disable the switch, refresh, and check that the alternate uploads return.
- **Kagane.** If Cloudflare prompts, check for repeated request logs while opening the source. Complete verification through Paperback’s cloud icon and retry. Open a title, check its chapter list, test a preferred group, and open a chapter with multiple images.
- **Comix preview.** Browse Trending and Most Followed, filter by format or status, then use a title's website link or Share button to open it in a browser.

For each failure, record the source, title or chapter, exact message, and whether it happens again after refreshing. Keep private account data and session details out of the notes.
