# App icon and launch screen (MOB-25)

The one CampaignSites mark (plan §5.4): the web's check mark
(`apps/web/public/icon-512.svg`), white, on platform blue `#2563eb`.

| File | Size | Used for |
| --- | --- | --- |
| `icon.png` | 1024, opaque | iOS (every iPhone and iPad size is made from it) and the stores |
| `adaptive-icon.png` | 1024, transparent | Android adaptive icon foreground; the mark sits inside the 66% safe circle |
| `monochrome-icon.png` | 1024, transparent | Android 13 themed icon (the system tints it) |
| `splash-icon.png` | 1024, transparent | the launch screen's mark, drawn 200 points wide on platform blue |

They are drawn from SVG, so a new mark means new SVG, not hand edits: the
check is `M128 256L230 358L384 154` on a 512 grid, stroke 32, round caps,
scaled about the centre by 2 (icon), 1.44 (adaptive, monochrome) or 2.6
(splash). Render each at 1024 × 1024 in a browser and save it as PNG, with a
transparent background except `icon.png`.
