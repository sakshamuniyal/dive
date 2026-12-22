# Hosting the keeper

The keeper (`chain/keeper.mjs`) serves the page and runs every on-chain table. Put it somewhere public and anyone can play by link. Devnet and test tokens only.

## What it needs

- **https.** The page makes a key and signs in the browser, and browsers allow that only on https (or localhost). Every option below gives https.
- **One instance.** Tables live in the keeper's memory. Never run two copies, and don't let a host scale it out.
- **Its own keys, never the deployer.** The deployer key can upgrade the program, so it stays on this machine. Make a separate set once:

  ```sh
  cd chain && node client/server-keys.mjs sol=1.5
  ```

  This writes `~/.dive-server/`: a `keeper` host key with test SOL (from the faucet first, then the deployer), its own test-token mint, and six bot keys. `~/.dive-server/DIVE_KEYS_JSON.txt` holds all of them in one line. That line is the only secret the server needs. Run the command again to top up the SOL.
- **Test SOL.** A round costs the host about 0.03 devnet SOL. Below 0.2 SOL the keeper stops opening tables, says so on the page, and asks the devnet faucet for more (at most every 15 minutes). The faucet often refuses busy addresses, so check the balance before a demo.

## The image

The `Dockerfile` at the top of the repo builds everything: the page, the rules as WebAssembly, and the keeper. No keys go into the image.

```sh
podman build -t dive .          # or: docker build -t dive .
podman run -p 8080:8080 -e DIVE_KEYS_JSON="$(cat ~/.dive-server/DIVE_KEYS_JSON.txt)" dive
```

Then open http://localhost:8080. Settings, all optional:

| Setting | Default in the image | What it does |
|---|---|---|
| `DIVE_KEYS_JSON` | none | The keys, as written by `server-keys.mjs`. Required. Keep it secret. |
| `DIVE_HOST` | `keeper` | Which key opens tables and pays fees. |
| `PORT` | `8080` | |
| `TABLES` | `4` | Tables running at once. |
| `PER_IP` | `30` | New tables and seats one address may take in an hour. |
| `TRUST_PROXY` | `1` | Read the visitor's address from the host's proxy headers, for the limit above. |

Records of finished rounds go to `/app/chain/results` inside the container. They're lost when it restarts, unless you mount a volume there. The keeper's log also prints each round's settlement and payout transaction.

Every push to `main` redeploys, and the old keeper gets SIGTERM: it opens no new tables and finishes the requests it is answering, for up to 25 seconds. The page retries if the host answers with its own error page meanwhile. Tables that never got going, from any earlier run, are found on Solana when the keeper starts (and every 10 minutes after) and refunded once the program allows it. So don't push while people are playing.

## Where to run it

Pick one.

### A small server you control (most reliable)

Any Linux server with Docker or Podman. Caddy in front gets an https certificate by itself:

```sh
podman run -d --restart=always --name dive -p 127.0.0.1:8080:8080 -e DIVE_KEYS_JSON="$(cat DIVE_KEYS_JSON.txt)" dive
# Caddyfile:   dive.example.com { reverse_proxy 127.0.0.1:8080 }
```

### Render or Fly.io (no server to look after)

- **Render** (what Dive uses): `render.yaml` describes the service. In Render choose *New → Blueprint*, pick the repo, and paste `DIVE_KEYS_JSON` when asked. Pushing to `main` redeploys. The free plan stops a service after 15 minutes with no visits from outside, and the next visitor waits about a minute, so the keeper visits itself through its public address (`RENDER_EXTERNAL_URL`, which Render sets) every 9 minutes and never goes quiet, until `KEEP_AWAKE_UNTIL` (by default 29 Dec 2026, 15:00 IST, a week after it was turned on). After that it sleeps as usual. That week uses 168 of the 750 free hours a Render workspace gets in a month. `KEEP_AWAKE=0` turns it off sooner, and a later `KEEP_AWAKE_UNTIL` keeps it up longer (all month would use 744 of the 750 hours, too many to share with another free service). On another host, `KEEP_AWAKE=<its public address>` does the same. The free plan has a tenth of a CPU. Two tables at once (one with two people) played to payout on a container held to those limits, so `render.yaml` sets `TABLES=2`. Raise it on a paid plan.
- **Fly.io**: `fly launch --no-deploy` (it finds the Dockerfile; internal port 8080), then `fly secrets set DIVE_KEYS_JSON="$(cat ~/.dive-server/DIVE_KEYS_JSON.txt)"`, then `fly scale count 1` and `fly deploy`.

### This laptop, for a few hours

`cloudflared tunnel --url http://localhost:8080` gives a temporary https address with no account. It only works while this machine is awake and online, and it exposes this machine's keeper to the internet.

## Before a demo

1. Open the page and play one solo round: the results should show "Checked" and a payout link.
2. Check the host's SOL: `solana balance <keeper address> -u https://api.devnet.solana.com`. `/api/hello` on the site shows the keeper address as `host`.
3. If a round ever stalls, `payout` and `refund` are permissionless: anyone can finish it, and it pays at most once.
