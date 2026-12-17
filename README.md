# Loversworlds — Our Universe

A cinematic 3D love-story experience with an optional multi-photo parallax gallery.

## Deploy

This is a static site and can be hosted on GitHub Pages. It does not need your Windows PC to stay on after deployment.

## Photo Memories

Open **✦ Photo memories** in the top-right corner.

- **Private — only this browser:** choose at least 3 photos in one batch. They are stored in that browser's IndexedDB and are not uploaded anywhere. Other people/devices cannot see them. Clearing browser site data can remove them.
- **Shared — everyone can see:** choose at least 3 photos in one batch. Photos are uploaded to a public Supabase Storage bucket and gallery metadata is stored in Supabase. All visitors using the same project configuration see the shared gallery.

Limits: 2–12 photos per batch, JPG/PNG/WebP/GIF, maximum 8 MB each.

## Enable Shared Mode

1. Create a Supabase project.
2. Open the Supabase SQL Editor and run the contents of `supabase-setup.sql`.
3. In Project Settings → API, copy the Project URL and the public anon/publishable key.
4. Open the website → Photo memories → choose **Shared** → enter those two values → **Connect shared gallery**.
5. To make Shared mode ready automatically for every visitor, fill in supabase-config.js with the Project URL and public anon/publishable key, then commit and push that file. Alternatively, each visitor can enter the project details in the setup panel. The URL and public key are safe to expose when RLS policies are correctly configured.

**Security note:** the supplied SQL intentionally enables anonymous public reads and uploads. The bucket is public, so uploaded photos are visible to anyone who can access the gallery or its image URLs. Do not upload sensitive images. Anonymous public upload endpoints can be abused; for a production public community, add CAPTCHA/rate limiting and moderation via a server-side function before opening uploads widely. Never use a Supabase service-role key in browser code.

## Preservation

- Keep the GitHub repository public or private as desired; the published Pages site is independently accessible.
- Keep a local backup of the original `index.html` (created automatically before the photo-studio patch).
- Git history preserves earlier versions and allows rollback.
- Private-mode photos live in each visitor's browser, not in GitHub or Supabase.
- Shared-mode photos persist in Supabase until someone with project access deletes them or the project is removed. Export/backup the Supabase database and Storage bucket periodically.

## Technology

Original inline Three.js scene retained; photo studio uses IndexedDB for private mode and Supabase REST + Storage for shared mode. No visitor uploads are committed to GitHub.

Original unmodified site is preserved in index.original.html in this repository; a timestamped backup also remains on the Windows PC.