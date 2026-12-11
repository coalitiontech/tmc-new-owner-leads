# New Owner Leads — The Monitoring Center

A cold-outreach dashboard that lists recent home sales in the company's South Florida service area, so sales staff can contact new homeowners about security installation and monitoring.

The site is password protected. The page is encrypted with AES-256-GCM, and the password is the key, so nobody can read the lead data without it. No lead data is stored in this repository.

## Where the data comes from

Florida property sales are public record. County property appraisers publish each sale with the buyer's name, the property address, the owner's mailing address, the price and the deed type. The fetcher reads each county's public GIS sales service directly:

| County | Cities | Source |
|---|---|---|
| Palm Beach | Boca Raton, Boynton Beach, Delray Beach, Wellington, West Palm Beach, Jupiter, Lake Worth, Greenacres, Palm Beach Gardens | Palm Beach County Property Appraiser sales layer, `gis.pbcgov.org` |
| St. Lucie | Port St. Lucie | City of Port St. Lucie parcel layer with the county appraiser's sale fields (`services1.arcgis.com`). It has no mailing address or deed type. |
| Broward | Fort Lauderdale, Pompano Beach | Broward County Property Appraiser public map service (`gisweb-adapters.bcpa.net`, `BCPA_EXTERNAL_*`). Sales are about 3 days behind recording. It has no mailing address or deed type. The service name carries a version suffix, so the fetcher finds the newest one on each run. |

**Not covered yet: Martin (Hobe Sound) and Indian River (Vero Beach).** Their property appraiser GIS servers did not respond during setup. The only public alternative is the statewide Florida DOR parcel layer, but its newest sales are from June 2026, so it is too old for a 30-day lead list. Martin County's appraiser publishes a "Twelve Months of Sales" download, which could be added once it is reachable.

See `lib/sources.js` for the exact endpoints. Every source sends CORS headers, so the same code also runs in the browser for **Refresh now**.

**The 30-day window.** Appraisers post a sale several weeks after the deed is recorded. Each county shows the latest 30 days of sales it has published, and the dashboard prints how current each county is.

**Phone and email.** These are not part of Florida property records. Use **Skip-trace file** to export names and addresses in the column layout skip-trace vendors expect (for example BatchData, REISkip or PropStream), then import the phone numbers they return. Check every number against the National and Florida Do Not Call lists before calling.

## Lead grade

Each sale gets a score from 0 to 100. The detail panel lists every rule that changed a lead's score.

| Signal | Points |
|---|---|
| Arm's-length sale (qualified, market price) | +25; a nominal price (family or estate transfer) is −25 |
| Buyer is an individual / personal trust / company / bank or government | +20 / +12 / −5 / −30 |
| Single-family / townhouse / condo / multifamily / mobile home / not a home | +20 / +15 / +8 / +6 / +3 / −30 |
| Price $1M+ / $500K–1M / $300–500K / lower | +15 / +12 / +8 / +4 |
| Owner lives there / out-of-state owner (seasonal home) | +10 / +8 |
| Sold within 14 / 30 / 60 days | +10 / +6 / +3 |
| New construction | +5 |
| Quit-claim, life-estate or corrective deed | −15 |

Grades: **A** is 70 or more, **B** is 50–69, **C** is 30–49, and **D** (not a real lead) is below 30. Each lead also gets a suggested pitch, for example "Seasonal owner: remote video, freeze/flood and hurricane monitoring".

## Refreshing

- **Automatically:** a GitHub Actions workflow (`.github/workflows/refresh.yml`) runs every morning. It pulls the data, builds the encrypted page and deploys it to GitHub Pages.
- **Manually, for everyone:** in the repository, go to Actions → "Refresh leads and deploy" → **Run workflow**.
- **Manually, in your own browser:** click **Refresh now** on the dashboard. This queries the county servers straight from your browser.
- **To stop automatic refreshes:** disable the workflow under Actions, or delete the `schedule:` block.

GitHub pauses scheduled workflows in a public repository after 60 days with no commits. If that happens, re-enable the workflow from the Actions tab.

Outreach status and notes are saved in each user's own browser (localStorage). They are not shared between users.

## Run locally

Requires Node 18 or later. There are no dependencies.

```bash
node scripts/fetch.mjs                          # writes data/leads.json (git-ignored)
SITE_PASSWORD='your-password' node scripts/build.mjs   # writes dist/index.html
```

To change the password, update the repository secret `SITE_PASSWORD` and re-run the workflow.
