# Loversworlds — Our Universe

A cinematic 3D love-story experience with private, account-based photo galleries and parallax memories.

## Live site
https://dbillion.github.io/loversworldsweb/

## Accounts and galleries
- Passwordless email sign-in (magic link).
- Google and Apple sign-in buttons (each provider needs OAuth credentials enabled in Supabase Auth).
- Private galleries are visible only to their owner.
- Shared galleries are visible only to invited members.
- Invitations are email-based. The recipient signs in using the exact invited email address; membership is accepted automatically.
- Gallery photos use a PRIVATE Supabase Storage bucket, signed URLs and row-level security.
- Members can upload; owners and uploaders can delete.
- Photo metadata and gallery membership are protected by PostgreSQL RLS.

## Private browser mode
Private mode remains available without signing in. Photos are stored only in the current browser's IndexedDB. They are not uploaded or visible to other users/devices. Clearing browser site data can remove them.

## Upload limits
JPG, PNG, WebP or GIF; maximum 8 MB per photo and 3–12 photos per batch. Storage bucket restrictions are enforced server-side for MIME type and file size.

## Supabase project
Project: loversworlds
Region: eu-north-1 (EU)
Project URL: https://ilouaifixzixxvygdnnl.supabase.co

The secure schema and private storage policies are provisioned in the connected Supabase project. `supabase-setup.sql` is the reproducible schema reference. The browser only contains the public publishable key; never put a service-role key in the website.

### Required dashboard configuration before email links work reliably
In Supabase Dashboard → Authentication → URL Configuration:
- Site URL: `https://dbillion.github.io/loversworldsweb/`
- Add Redirect URL: `https://dbillion.github.io/loversworldsweb/**`

Email passwordless sign-in uses Supabase's configured email delivery. For production delivery, configure a custom SMTP provider and appropriate rate limits.

### Google and Apple one-click sign-in
In Supabase Dashboard → Authentication → Providers:
- Enable Google and provide its OAuth Client ID and Client Secret.
- Enable Apple and provide its Services ID, Team ID, Key ID and private key.
- Add the Supabase callback URL shown by the provider setup to each OAuth provider's allowed redirect/callback URLs.

The buttons are wired in the website; provider credentials are not present in this repository. Do not commit provider secrets.

## Cloudflare
A Cloudflare Pages project named `loversworlds` has been created at https://loversworlds.pages.dev, but it has no deployment yet. Cloudflare returned an internal Git installation error when connecting the GitHub repository. The existing GitHub Pages deployment remains production until the GitHub integration is reinstalled or a direct Pages deployment is completed.

## Preservation
- The original Three.js scene is retained in `index.html`.
- `index.original.html` preserves the untouched original experience.
- Git history preserves earlier versions and allows rollback.
- Private-browser photos remain local; account-gallery photos are stored in Supabase and never committed to GitHub.

## How Our Story Began
- Couples can record when and where they met, who made the first move, who asked first, who said yes, and how long it took.
- Includes first conversation/date, each partner's first impression, the turning point, separate partner narratives, a shared story, and three milestones.
- Private drafts are saved in the current browser. For cross-device collaboration, sign in, switch Photo memories to Shared, create a shared gallery, and invite the other partner using their email address.
- Shared stories are stored in `public.relationship_stories`, protected by row-level security so only shared-gallery members can read or edit them. Realtime updates are enabled for the story table.
- The story can be printed or saved as PDF from the browser print dialog.

## Guest accounts
- Visitors can choose **Continue as guest** in Shared mode; the site calls Supabase Auth `signInAnonymously()` and gives each browser a separate authenticated identity.
- Guests can create galleries, upload memories, write relationship stories, and invite a partner by email to a shared gallery.
- Guest identities are temporary and device/browser-bound. Signing out, clearing browser data, or switching devices loses access to that guest identity and its galleries. Guests should not sign out until an account-linking/upgrade flow is available.
- Enable **Authentication > Sign In / Providers > Allow anonymous sign-ins** in the Supabase project `ilouaifixzixxvygdnnl` before guest sign-in will work. Supabase recommends CAPTCHA/abuse protection before public production rollout. Supabase recommends CAPTCHA/abuse protection before public production rollout.


## Live guest collaboration

Shared galleries support one-use guest invitation links. The owner can copy a link from the shared gallery; the invited person opens it, creates a guest account if needed, and joins the same gallery. Links expire after seven days and can be redeemed once. Gallery photo changes and shared-story edits are delivered through Supabase Realtime WebSockets. In-page notices appear immediately, and optional browser notifications work while the site is open. Browser push notifications after the site is closed are not included. Guest identities remain tied to their browser and cannot be recovered after sign-out or browser-data loss.

Apply `supabase-realtime-collaboration.sql` to reproduce the additional database schema and Realtime publication setup.\n