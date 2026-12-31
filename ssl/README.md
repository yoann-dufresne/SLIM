# TLS certificate

No key or certificate is stored in this repository. They are only needed if you
set `secured_server = true` in `server/server.js` (HTTPS).

Create a self-signed pair from the root of the repository, before building the
docker image (replace `localhost` with the name of your server):

```bash
openssl req -x509 -newkey rsa:4096 -sha256 -nodes -days 365 \
  -keyout ssl/server.key -out ssl/server.crt -subj "/CN=localhost"
```

Both files are ignored by git: never commit them. The server listens on port 80
even with HTTPS enabled, so publish it accordingly (`docker run -p 8443:80 ...`).

The key `ssl/server.key` published in earlier versions of SLIM is compromised (it
is still readable in the git history). Replace it everywhere it was used.
