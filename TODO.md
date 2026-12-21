# TODO

## Contact details (privacy policy and store listing)

Use both: an email address for privacy questions and GitHub Issues for support.

- [ ] Create a **dedicated email address** for the project, not a personal one. It will be public
      (store listing, privacy policy, GitHub), so it will collect spam. A new mailbox or an alias
      you can forward or drop later, e.g. a new Gmail account or `tabspeaker@<your domain>`.
- [ ] Use the **same address** as the contact email on the Chrome Web Store developer account.
      The store requires a verified contact email and shows it on the listing.
- [ ] Fill in the `[contact]` placeholder in `store/privacy-policy.html` (last section):
      > Questions about privacy: `<email>`. Bug reports and feature requests: `github.com/<you>/tabspeaker/issues`.
- [ ] Put the GitHub Issues URL in the store listing's **Support URL** field (`store/listing.md`).

Why both: GitHub Issues works well for bug reports (public, searchable, doubles as the support
page), but not every user has a GitHub account, and privacy questions shouldn't have to be asked
in public. A privacy policy normally gives an email address for that.

## Public GitHub repository

- [ ] Choose a license (MIT or Apache-2.0), add it as `LICENSE`, and name it in the README's
      License section (placeholder there).
- [ ] Create the repo and push (`git status` must not list `node_modules/` or `dist/`).
- [ ] Host `store/privacy-policy.html` publicly (e.g. GitHub Pages from this repo); its URL is the
      store's privacy policy URL.

## Chrome Web Store submission

- [ ] Developer account: one-time $5 fee, 2-step verification, non-trader declaration (free, personal).
- [ ] Upload `dist/tabspeaker-<version>.zip` (`make zip`).
- [ ] Store listing tab: text from `store/listing.md`, images from `store/images/`.
- [ ] Privacy tab: answers from `store/privacy-tab.md`, plus the hosted privacy policy URL.
- [ ] Distribution: free, all regions, Public (or Unlisted for a soft launch).
- [ ] Test instructions for reviewers (optional): after install the setup page downloads the voice
      model (326 MB, once); wait for "All set", open any article, click the toolbar icon.
- [ ] Submit for review. For updates: bump `version` in `extension/manifest.json`, `make zip`,
      Package → Upload new package.

## Not yet tested

- [ ] GPU (WebGPU) on graphics cards other than AMD Radeon Pro 5300M and Intel UHD 630:
      ⚙ → Run on → GPU, then *Load model & check*. On Linux Chrome this may need `chrome://flags/#enable-unsafe-webgpu` and `#enable-vulkan`.
