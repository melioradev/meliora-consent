# Changelog

## 0.3.0 — 2026-12-29

**License and credit**

- The visible credit is now **"Made by Meliora"** (or a translation), with one link, on the word "Meliora", to <https://melioranovotech.com>. The second link, to this repository, is no longer needed. The settings dialog shows the new credit, and condition 2 of the license says the same.

**A "no" now holds everywhere**

- **Other tabs:** a choice made in one tab applies in the site's other open tabs. If it turns off something that is running there, that tab reloads too. A tab where the visitor has unsaved input isn't reloaded; what already runs there stops at its next page load. A page brought back by the Back button follows the newest choice as well.
- **Leftovers:** "Reject all" also deletes the declared cookies and storage keys of an *earlier* yes, for example when the banner asks again after a new policy version. Cookies that a script writes again while the page closes are removed on the next page.
- **Subdomains:** with `cookieDomain`, withdrawing on one subdomain now wins over an older "accept" stored on another. Before, scripts kept running there.
- **Tags with an empty `data-consent`** ran before any choice. They now stay blocked. So do tags whose category isn't configured, and the console names them. A placeholder for such an embed no longer offers an "Allow" button that stored a refusal and closed the banner.
- A cookie that is also listed as necessary, or under a category that stays on, is no longer deleted.
- With Global Privacy Control, "Accept all" no longer turns marketing off after the visitor turned it on with its own switch, and the "marketing cookies are off" note is hidden then.

**Accessibility and layout**

- "Accept all" and "Reject all" have exactly the same width and stay side by side on small phones, in all ten languages.
- Switches show whether they are on in Windows contrast themes (forced colors). Before, on and off looked the same.
- In the settings dialog, the title bar no longer covers the control that has focus. In a very short window it scrolls away with the rest.
- With 200% text on a 320px screen, nothing in the banner, the dialog or an embed's placeholder is cut off sideways, also when the site's font is wide. The "Cookie choices saved" message no longer sticks out of its box there: it has the width of the screen, above the accessibility button.
- Dragging the mouse from the dialog to the page behind it no longer closes the dialog and loses the open choices.

**Also**

- A nonce on the script tag is passed on to the stylesheet, for policies that work with nonces.
- A choice works in a sandboxed frame where cookies are blocked and `cookieDomain` is set.
- The example consent-log Worker measures the text it receives, not only the `Content-Length` header, and refuses a list as `choices`.
- New demo page, in English and [Hebrew](https://melioradev.github.io/meliora-consent/he/), that shows live what is blocked and what runs.
- Tests: other tabs, leftovers, subdomains, forced colors, zoom, credit and translations. They run on GitHub for every change.

**Upgrading:** nothing to change. Settings, functions and the stored choice stay the same, so visitors aren't asked again. One thing to check: a cookie listed under a category that a visitor refused is now deleted on every page, not only at the moment of withdrawing. If your site needs that cookie, list it under `necessary`.

## 0.2.0 — 2026-11-15

- **One-line install:** `dist/meliora-consent.js` is the whole banner in one file. The stored choice and Consent Mode defaults apply at once, before any tag; the banner is built when the page is parsed; `meliora-consent.css` loads from next to the file. Settings can come from `data-` attributes on the script tag (`data-categories`, `data-policy`, `data-policy-<lang>`, `data-policy-version`, `data-consent-mode`, `data-gpc`, `data-renew-days`, `data-cookie-domain`, `data-log`, `data-insert-after`, `data-css="none"`). `window.MelioraConsentConfig` still works and wins over the attributes. The separate files in `src/` still work.
- **On npm:** `npm install meliora-consent`. The package has `dist/` and `src/`, no dependencies; `import 'meliora-consent'` and `import 'meliora-consent/css'` work in bundlers. The script only loads its stylesheet by itself when it is its own file, so bundling it never requests a wrong CSS URL.
- `npm run build` regenerates `dist/`; `npm run check` fails when it is out of date.
- Meliora Accessibility 1.1.0 shows a "Cookie settings" button in its menu when this banner is on the page.
- The demo page uses the one-file build and has a snippet builder for the install.
- Tests: the whole suite now runs against the one-file build, plus tests for both packages installed with one tag each.

## 0.1.0 — 2026-11-15

First version.

- Banner with Accept all, Reject all and Choose cookies, all in the same style. No ×; ignoring the banner is not consent.
- Settings dialog: one switch per category (functional, analytics, marketing), "Always on" for necessary, cookie lists, Save / Reject all / Accept all.
- Tagged scripts (`type="text/plain" data-consent`) and embeds (`iframe data-consent data-src`) are released only after consent, in document order. Embeds get an accessible placeholder.
- Withdrawing a category deletes its declared first-party cookies and storage keys, then reloads.
- Google Consent Mode v2 defaults and updates, `ads_data_redaction`, and a `meliora_consent_update` dataLayer event.
- Global Privacy Control keeps marketing off.
- Choice stored in `localStorage` (`meliora.consent`), asked again on a new policy version, a new category, or after 365 days. Optional cookie for subdomains and optional consent log (example Cloudflare Worker with D1).
- Works with the Meliora accessibility panel: card beside its button, or a sheet that lifts it; follows its High contrast, Stop animations and text size settings.
- Focus never hidden behind the banner; spacer at the end of the page while it shows.
- Ten languages, following the page's `<html lang>`. Non-English strings need a native speaker's review.
- Works under a strict Content-Security-Policy (no inline scripts or styles).
