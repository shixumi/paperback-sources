# Paperback 0.8 device checks

Installation and image rendering in the App Store app are still pending a device test. Record results here once someone runs the checks on an iPhone or iPad.

## Setup

Use the [production install page](https://shixumi.github.io/paperback-sources/) for a published version. For an unreleased change, build the checkout, run `node serve-local.mjs`, and add the Wi-Fi URL printed by the server. Record the iOS version, Paperback version, source versions, and whether you tested a fresh install or an update.

## Checklist

- **Install.** Add the repository and verify that Atsumaru, Kagane, and Comix appear separately. After a source update, confirm its saved titles and shortcuts still open.
- **Atsumaru filters.** Combine format, genre, and publication status, go to the next page, then clear the filters and search again. Check that the next page keeps the chosen filters.
- **Atsumaru adult titles.** While signed out of Paperback, check that **Content → Include adult titles** starts off in Atsumaru's source settings. Enable it, refresh browsing, and search for an adult-rated title. Record whether its result and title page appear, and whether Paperback lets you open a chapter. Relaunch to check that the switch is saved, then turn it off and repeat the search.
- **Atsumaru translations and reader navigation.** In Atsumaru's source settings, enter two **Preferred groups** separated by a comma and enable **Single translation mode**. Check that the second group fills gaps in the first. Refresh a title with multiple groups, such as *Omniscient Reader*. Check that both **Next** and scrolling past the last page advance to the next chapter. Check that a chapter the preferred group missed still opens, and that split uploads from the selected group remain available. Disable the switch, refresh, and check that the alternate groups return.
- **Kagane.** If Cloudflare prompts, check for repeated request logs while opening the source. Complete verification through Paperback’s cloud icon and retry. Open a title, check its chapter list, test a preferred group, and open a chapter with multiple images.
- **Comix preview.** Browse Trending and Most Followed, filter by format or status, then use a title's website link or Share button to open it in a browser.

For each failure, record the source, title or chapter, exact message, and whether it happens again after refreshing. Keep private account data and session details out of the notes.

## MangaBaka 0.1.1 preview

- On iPhone, the tester confirmed discovery, sign-in, linking and progress retrieval on 0.1.0. Automatic tracking failed for a new title on 0.1.0 and worked on retest with 0.1.1. Offline recovery and the remaining checks below still need separate verification.
- Link a test title absent from MangaBaka. Finish an unread chapter, exit the reader and check Last chapter sync in tracker settings. Verify the entry appears privately as Reading with the correct chapter. Repeat the chapter and check that no duplicate appears.
- Enter a [personal access token](https://mangabaka.org/developers/guides/authenticate-with-a-token) in the secure field on the phone. Never include the token in a report. Verify the login survives a restart.
- Find a title by name and by #ID. Confirm the selected edition, chapter and privacy match an existing entry. Linking alone must leave MangaBaka unchanged.
- Use a test title to submit a new private entry. Verify status and fractional progress. Check that reading a later chapter advances it once and an earlier one leaves it unchanged.
- Read offline, reconnect and verify the queued update. Check that notes, rating and lists stay intact. Repeat on a second source with matching chapter numbering.
- Clear the token to sign out. Verify authenticated requests stop. Do not switch accounts with pending reads.
- Record the outcome before release. OAuth, offsets, jump protection and automatic completion are outside this preview.

## MangaDot

- Browse Latest updates and load another page. Search for a common word and page through results.
- With single translation mode enabled, choose a preferred group missing a middle episode. Refresh the title. Scroll forward and backward across the gap and verify the fallback and the return to the preferred group without repeating the episode.
- Disable the mode, refresh and read an alternate upload. Re-enable it, refresh and reopen the reader. Check continuous reading again after restarting the app and with a previously downloaded alternative.
- Verify an extra with the same number remains available and a downloaded chapter opens offline.
