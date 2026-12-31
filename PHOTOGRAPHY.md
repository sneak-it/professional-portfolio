# Photography galleries

Everything about getting photographs onto the site: where the files go, what happens to
them on the way out, and what is and is not stripped.

Blog and project images work differently and are covered in [CONTENT.md](CONTENT.md).

## How a gallery is assembled

Each gallery is two things in two places:

| What | Where | Holds |
| --- | --- | --- |
| The gallery entry | `content/portfolio/photography/<slug>.mdx` | Title, description, alt text |
| The photographs | `media/portfolio/photography/<slug>/` | The image files |

The folder names must match. The MDX filename becomes both the slug and the URL, so
`content/portfolio/photography/iceland.mdx` plus `media/portfolio/photography/iceland/`
serves at `/portfolio/photography/iceland`. Use only the letters A to Z, digits, hyphens, and
underscores in that name.

There is no list of images to maintain. The folder is scanned per request, so adding or
removing a file changes the gallery immediately, with no rebuild and no edit to the MDX.

## Hiding file names

**Highly recommended, once, before you publish images.** A phone names a photo after the date
and time it was taken, and that name is part of the photo's address. To hide the names of all
your images, set a secret key in `.env`, then run `docker compose up -d`:

```bash
openssl rand -hex 32   # paste the result after MEDIA_NAME_KEY= in .env
```

`PXL_20230704_183012345.jpg` is then published as something like `e9e43ec6990c985c9700.jpg`,
and no longer opens under its own name.

- **You keep using the file names.** Posts, covers, `alt`, and the order of a gallery go by
  the file on disk: write `![](/media/images/blog/boat.jpg)`, and the page shows the hidden
  name.
- **Use images and links only.** Any other attribute that can hold an address, such as
  `srcSet`, `poster`, or `data-…`, is left out of the page. `npm run check:content` lists these.
- **Your text is published as you write it**, so keep file names out of captions, alt text,
  and posts.
- **Keep the key** with your backups. The addresses stay the same across restarts, updates,
  and moves, but a new key changes all of them.
- **Folder names stay public**, as in `/media/images/smith-wedding/`.

## Adding a gallery

1. Create the MDX file, for example `content/portfolio/photography/iceland.mdx`:

   ```mdx
   ---
   title: 'Iceland'
   description: 'Ten days around the ring road.'
   date: '2026-08-01'
   alt: # optional, keyed by filename
     dsc_0142.jpg: 'Fog lifting off the ridge at sunrise'
     dsc_0187.jpg: 'Basalt columns at Reynisfjara, low tide'
   ---
   ```

2. Create `media/portfolio/photography/iceland/`.
3. Drop the photographs in. Straight off the camera or phone is fine once you
   [hide the file names](#hiding-file-names); see
   [What happens to your photograph](#what-happens-to-your-photograph).
4. Load `/portfolio/photography/iceland`.

An empty folder is not an error. The gallery renders with "No images in this gallery yet."

### Frontmatter

| Field | Required | Purpose |
| --- | --- | --- |
| `title` | yes | Gallery heading, and the fallback alt text. Without one the gallery is left off the site |
| `description` | yes | Subheading and meta description |
| `date` | no | Sorts the gallery within the Photography listing, newest first |
| `updated` | no | Your last change to the title, description, or alt text. Added and removed photos count on their own |
| `coverImage` | no | Card image for the listing. Defaults to the first file in the folder, also when the file it names is missing |
| `alt` | no | Per-file alt text, keyed by filename |
| `draft` | no | `true`, or any value but `false`, hides it from listings while keeping the URL reachable |

The MDX body is ignored for galleries. There is nowhere on the page that renders it.

## Alt text

Write it. A photo with no `alt:` entry falls back to "Iceland, photo 3 of 24", which tells
a screen reader its position and nothing about the picture.

The keys are filenames exactly as they appear on disk, including the extension and case:

```mdx
alt:
  dsc_0142.jpg: 'Fog lifting off the ridge at sunrise'
  IMG_4471.HEIC: 'ignored, HEIC is not scanned'
```

Keys that match no file are ignored, and files that match no key get the positional
fallback, so a rename fails quietly on the site. `npm run check:content` names each key
that matches no file, once the gallery's folder exists.

## File formats

Scanned: `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`. Case-insensitive.

Anything else in the folder is skipped, including **`.heic`**, which is what iPhones
produce by default unless "Most Compatible" is set in Camera settings. A HEIC dropped into
a gallery folder simply will not appear. Convert to JPEG first.

Animated GIF and WebP files keep their frames.

Any file name works, including spaces, accents, `#`, `?` and `%`. Only `coverImage` needs
care, because it is an address: write `#` as `%23`, `?` as `%3F` and `%` as `%25` there.

The extension only decides what the gallery *scans*. Stripping is decided by the file's
actual contents, so a photo saved with the wrong extension is still rebuilt and served
with the correct content type rather than handed over as-is.

An image that is still over 50 MB after it is rebuilt is not shown, and its address does not
open either. An ordinary photo never gets there; a huge transparent PNG, a long animation, or
an SVG with large photos inside can.

## Ordering and the cover

Photos appear in filename order, read the way people count: `IMG_2` comes before
`IMG_10`. The default cover is the first of them. To pick a different cover, set
`coverImage`; to change the order, rename the files.

A cover more than twice as wide as it is tall, or the reverse, is shown whole over a
blurred copy of itself instead of cropped, and so is one under 640 px wide.

## What happens to your photograph

Nothing under `media/` is served as a file. Every request goes through
[app/media/[...path]/route.ts](app/media/[...path]/route.ts), which rebuilds the image
from its pixels before sending it. Concretely, a photo off a phone:

| | Your file on disk | What a visitor receives |
| --- | --- | --- |
| EXIF (GPS, camera, serial, timestamps) | present | gone |
| XMP and IPTC blocks | present | gone |
| Color profile (ICC) | present | removed, converted to sRGB |
| Orientation | an EXIF flag | applied to the pixels |
| Long edge | 6000px | at most 3840px |
| File name | present | hidden, if you [set the key](#hiding-file-names) |

The rebuild is the mechanism. Metadata is not filtered out block by block, it is simply
never copied into the new image, so there is no list of tags to keep up to date.

Each version of a file is rebuilt on its first request, and the stripped copy is
stored (the `media-cache` volume under compose). Changing the file starts a new version. So
does anything else that moves its change time: `chmod`, `chown`, restoring a backup, or
moving to another host.

Two consequences worth knowing:

- **Orientation is baked in, not flagged.** Since the EXIF being dropped is where "which
  way up" normally lives, the pixels are rotated instead. Portraits stay portrait. An
  animation cannot be rotated, so save it the right way up.
- **The original is not downloadable.** The full-resolution file never leaves the server.
  A direct link, a right-click save, or a Slack preview all get the capped, stripped copy.
  In a gallery, the lightbox's download button saves that copy; a right-click save gets
  the size on screen.

Both routes that can reach an image are covered. `/media/...` strips as described, and
`/_next/image` reads through that same route, so even its passthrough cases (animated
images, or an optimizer failure) hand back bytes that were already stripped.

### What is not stripped

Be clear-eyed about the limits:

- **The picture itself.** If the frame shows a house number or a school uniform, stripping
  metadata changes nothing.
- **The filename**, unless you [hide it](#hiding-file-names). It is in the address, and in the
  name of a downloaded copy. `dsc_0142.jpg` says nothing; `back-garden-42-oak-street.jpg`
  says plenty.
- **Images no page shows.** Anyone who has the address of an image in `media/` can open it,
  also from a draft. With public file names, they can guess it too. Keep private ones
  elsewhere.
- **Images behind a symlink.** They are public too, wherever they are on the server. So let
  only people and programs you trust write to `media/`.
- **Anything already published.** Copies that Slack, Google or the Internet Archive have
  already fetched are beyond reach, and a photo committed to git stays in the history.
- **SVG.** Sent as drawn, without its comments, metadata, and most of what programs like
  Inkscape add. Layer names, file paths, and hidden layers can stay, and a photo inside one
  keeps its EXIF, GPS included. The rare file that cannot be cleaned is sent with everything
  in it. So remove what is private before you export.

## Adding photos to a running site

Compose bind-mounts `./media` read-only, so copying a file in
publishes it. No rebuild, no restart, no container write access.

Create the host paths yourself before the first `docker compose up`. Docker creates a
missing bind source root-owned, and a later `mkdir` under it fails with
`Permission denied` for a non-root user:

```bash
mkdir -p ./content ./media
```

Then each gallery folder is a plain `mkdir` and a copy:

```bash
mkdir -p ./media/portfolio/photography/iceland
cp ~/Pictures/iceland/*.jpg ./media/portfolio/photography/iceland/
```

If Docker got there first, `sudo chown -R "$(id -u):$(id -g)" ./content ./media` hands the
trees back.

Because the container cannot write to that mount, stripping happens on the way out rather
than in place, which is why a file dropped in this way is still safe.

### Photographs are not committed

`media/portfolio/` is gitignored, so a clone of this repository contains no photographs
and every gallery renders empty until you add your own. Gallery MDX stays tracked, so
`npm run check:content` fails on a clean checkout for any gallery whose `coverImage` names
a file: the shipped galleries use `coverImage: ""` to avoid that, and your own pass once
the photographs are in place.

That is deliberate. Committing a photograph would publish the full-resolution original
that the route withholds, and git would keep it after any later unpublish. Back
photographs up somewhere that is not git.

`.dockerignore` excludes everything under `media/` except the shipped placeholders, so a
local `docker build .` leaves them out just as the release workflow's clean checkout does.

## Checks

```bash
npm run check:content   # frontmatter: required fields, unknown keys, dates, covers, photos, alt keys
npm test                # includes the two guards below
```

Two tests in [tests/media.test.ts](tests/media.test.ts) exist to keep the guarantee true
rather than merely documented:

- **Nothing in `public/`.** That directory *is* served verbatim by Next, so a photo there
  would bypass stripping entirely. Any file there but `.gitkeep` fails the test.
- **No committed image carries EXIF, XMP or IPTC,** and no committed SVG carries what the
  site would cut. A photo inside an SVG is not checked. `media/portfolio/` is gitignored, but
  anything else under `media/` can still be committed, a blog cover for instance. Stripping on
  the way out does not help if the original is also downloadable from the repository.

If the second one fails, strip that file and `git add` it again: the test reads the staged copy.

## Replacing and removing

Removing a file removes it from the gallery on the next request, and the site stops
serving it at once, resized copies included. A CDN or browser that already has the photo
may keep it for up to two weeks.

To replace a photo, give the new file a new name and delete the old one, then update
`coverImage` and `alt` if they named it. The change shows at once.

Under the **same name**, visitors can get resized copies of the old photo for two weeks or
more, and purging a CDN does not help, because those copies are stored on the server.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| Gallery 404s | No MDX file at `content/portfolio/photography/<slug>.mdx`, one with a space, an accent or a dot in its name, or one with no readable `title`, often because a `---` line is missing or mistyped. The server log names the file |
| "No images in this gallery yet" | Folder missing, empty, or named differently from the MDX file |
| One photo missing from an otherwise fine gallery | Unsupported extension (`.heic`, `.tif`, `.raw`, `.dng`), or a file that is damaged, [too large](#file-formats) or cannot be read, which the gallery's card still counts. `npm run check:content` names it, and the server logs `[media] cannot send …`: once for a damaged file, until you replace it |
| A photo answers 503 | The server could not read the file, for example because of its permissions or a disk problem. The log names the file and the error: `[media] cannot send …: EACCES` |
| Listing card shows a gradient instead of a photo | The folder is empty, or the cover photo is damaged or [too large](#file-formats). `npm run check:content` names it |
| An SVG does not show | It is damaged, [over 50 MB](#file-formats), or larger than 268 million pixels, about 16,000 × 16,000. For the last, set a smaller `width` and `height` in the file |
| Photo appears sideways | If it is an animation, save it the right way up. Otherwise report it. Orientation is applied server-side, so this would be a bug rather than a metadata problem |
| Old version of a replaced photo persists | Optimizer and CDN caches; see [Replacing and removing](#replacing-and-removing) |
| `unknown frontmatter key` from `check:content` | Only the fields in the table above are recognised |
