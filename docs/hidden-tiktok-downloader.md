# TikTok downloader: hidden for the Paddle review (INS-032)

Hidden on 11 Dec 2026, on Armand's decision. Lemon Squeezy is closing, so we applied to Paddle. Paddle reviews instroom.io, and the downloader's "Without Watermark" wording can read as helping people take content that isn't theirs.

The tool still exists. Only its links are hidden, and its page redirects to the homepage.

## What was changed

Each change is marked with an `INS-032` comment.

| File | Change |
|---|---|
| `next.config.ts` | Added `redirects()`: `/tools/tiktok-downloader` → `/` (301) |
| `components/shared/main-footer.tsx` | "TikTok Downloader Without Watermark" commented out of `FREE_TOOLS` |
| `app/tools/page.tsx` | Downloader card commented out of `TOOLS`; SEO description no longer mentions it |

## Left as is

- `app/tools/tiktok-downloader/page.tsx` (the page itself; unreachable while the redirect is in place)
- `components/tools-page/tiktok-downloader-hero.tsx` and `tiktok-downloader-features.tsx`
- `app/api/tools/tiktok-downloader/` (the download API; still works if called directly)

The header menus and blog never linked to it.

## Putting it back

1. In `next.config.ts`, delete the `redirects()` block and its `INS-032` comment. If other redirects have been added since, remove only the `/tools/tiktok-downloader` entry.
2. In `main-footer.tsx`, uncomment the `FREE_TOOLS` entry and delete the `INS-032` comment.
3. In `app/tools/page.tsx`, uncomment the card, restore the description (the old text is in the `INS-032` comment) and delete the comments.
4. Deploy, then check that `/tools/tiktok-downloader` opens the tool and that the footer and `/tools` link to it.

Browsers cache 301 redirects, so someone who hit the redirect may keep landing on the homepage until their cache clears. Opening it in a private window shows the restored page.

## Moving it to another domain instead

Copy the page, both components and the API route to the new project. Then here, change the redirect's `destination` to the new URL. The footer and `/tools` links can stay hidden, or be pointed at the new URL.
