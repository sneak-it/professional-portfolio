# Docker deployment

Docker is the recommended way to run this site. The build uses Next.js standalone
output on a distroless base (no shell, no package manager).

## Reverse proxy

The compose file publishes no port. A reverse proxy (Caddy, nginx, Traefik) terminates
TLS and forwards plain HTTP to port 3000. Put one of the wirings below in a
`docker-compose.override.yml` beside `docker-compose.yml`; Compose merges it on
`docker compose up`, so the shipped file stays untouched.

**Proxy in a container.** Join the proxy's Docker network, then target
`http://professional-portfolio:3000`. Replace `proxy` with your network's name.

```yaml
services:
  portfolio:
    networks: [proxy]
networks:
  proxy:
    external: true
```

**Proxy on the host.** Publish the port on loopback only, then target
`http://127.0.0.1:3000`. Docker's published ports bypass host firewalls such as ufw,
so binding `127.0.0.1` is what keeps the site off the public interface.

```yaml
services:
  portfolio:
    ports:
      - "127.0.0.1:3000:3000"
```

For a quick local look without a proxy, use the `docker run` command under
[Building manually](#building-manually).

## Image

`:latest` and `:<version>` are releases; `:dev` follows `main`. All are published only
after the tests pass, and an image scan and a test start pass on both x64 and ARM. The latest
release is rebuilt weekly to pick up base image fixes; older versions are not. The image
runs as `nonroot` (uid 65532) and reads the mounts through their world-read bits, which
a default umask sets. If a tree genuinely is unreadable, the site renders empty and logs
`Cannot read content dir "<path>"`. Fix with `chmod -R a+rX content media`.

## Content files

Every file in `content/` is optional; [CONTENT.md](CONTENT.md) lists each one and its
defaults. The image ships a sample of each, but your `./content` mount hides them. To
start from a sample, copy it out of the image (it has no shell, so use `docker cp`):

```bash
docker create --name samples ghcr.io/sneak-it/professional-portfolio:latest
docker cp samples:/app/content/portfolio.mdx ./content/   # one file
docker cp samples:/app/content/. ./content/               # every sample; overwrites same names
docker rm samples
```

A release can add a content file. Your mount keeps hiding it, so its page uses the
defaults until you copy it in the same way.

## Building manually

```bash
docker build -t portfolio-app .
docker run -p 127.0.0.1:3000:3000 \
  -e SITE_URL=https://your-domain \
  -v "$(pwd)/content:/app/content:ro" \
  -v "$(pwd)/media:/app/media:ro" \
  portfolio-app
```

Those are the same two mounts Compose uses. Each shadows what the image ships wholesale,
so copy in any shipped image your content still uses. Create each host path yourself
before the first run, or Docker creates it root-owned.

The image ships only the placeholder images: `.dockerignore` keeps everything else under
`media/` out of the build context, so originals in your working tree never end up in a
layer.

## Runtime vs build time

Everything in `.env.example` is read at process start, so `env_file` or `-e` is enough.
Two things are not, because Next serializes them into the build output:

- **Response headers** (`next.config.ts` `headers()`, baked into `.next/routes-manifest.json`).
- **Optimizable image paths** (`images.localPatterns`, baked into `.next/required-server-files.json`).

Changing either requires a rebuild, using a build `ARG` if the value varies per deployment.
So does changing the CSP, which `proxy.ts` sends with a new nonce on every request.

This matters for `SITE_AVATAR_URL`. Images are same-origin only (no
`images.remotePatterns`, and the CSP sets `img-src 'self'`), so a remote URL will not
load. Point it at a path under `/media/images/`, with the file at the same path in the
host's `./media`. A path outside
`images.localPatterns` returns 400 from the optimizer while the page still returns 200,
so the portrait goes blank with no error.

## Caching

Content routes render per request, so edits and `SITE_*` changes take effect immediately.
Pages send Next's default `Cache-Control: private, no-cache, no-store`, so no shared cache
keeps a copy, and every page view reaches the Node process.

The generated brand images (`/brand/icon`, `/brand/apple-icon`, `/brand/opengraph-image`)
are cached far longer, since each request is a full rasterize. Their URLs carry a version
token derived from the identity and palette they draw, so a `SITE_*` change moves the URL
and takes effect immediately. Editing a renderer in `app/brand/` does not move the token,
and waits out the 24-hour `s-maxage` or a purge.

Compose keeps two named volumes: `images-cache` for Next's optimized images, and
`media-cache` for the stripped photos they are made from, one per file, replaced when
the file changes.
Both are safe to delete; each photo is rebuilt on its next request, one at a time.
Copies of deleted or renamed photos are no longer served, but stay in both volumes until
you delete them.
