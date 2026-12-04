# Self-hosting pulsrm (from this repo)

This guide runs the stack from the **repo root** on your own machine (home PC, office Mac, or a spare Linux box), and attaches your domain with HTTPS.

**DNS today:** the domain is registered at **GoDaddy**; **nameservers are Cloudflare**. All DNS records are created in the [Cloudflare dashboard](https://dash.cloudflare.com/), not in GoDaddy. GoDaddy is only the registrar (renewal, whois). Changing records at GoDaddy has no effect while Cloudflare nameservers are active.

Worked example in this file: `pulseevo.picominds.com`.

## What you host vs what stays in the cloud

```
Phone WhatsApp
      ↓
Evolution API  ← you host this (Docker in vps/)
      ↓ HTTPS webhook
Supabase (Auth, Postgres, Edge Functions)  ← cloud project
      ↓
CRM dashboard (Vite React)  ← npm on this machine, or a static host
```

| Piece | Where it runs | This repo |
|---|---|---|
| Evolution API + Postgres (+ Redis/Nginx or Tunnel) | Your machine (Docker) | `vps/` |
| CRM database, login, webhooks | Supabase Cloud | `supabase/` |
| CRM UI | Your machine (`npm run dev` / `npm run build`) or Netlify/Vercel | `src/` |

You do **not** self-host Supabase in this project. Create a free/paid project at [supabase.com](https://supabase.com) and point the app at it.

---

## Two ways to run Evolution

| Mode | Compose file | URL | Use when |
|---|---|---|---|
| **Local only** | `vps/docker-compose.local.yml` | `http://localhost:8080` | Dev on this machine, no public domain |
| **Public + HTTPS (home / ISP blocks 80)** | `vps/docker-compose.local.yml` + `vps/docker-compose.tunnel.yml` | `https://pulseevo.picominds.com` | Cloudflare Tunnel — **use this on a home Mac** |
| **Public + HTTPS (VPS, ports 80/443 open)** | `vps/docker-compose.yml` | `https://pulseevo.picominds.com` | Nginx + Let’s Encrypt — not for a typical home ISP |

WhatsApp / Evolution webhooks need a **public HTTPS URL**. Local-only is fine for UI work; for real inbound messages use the Tunnel (or a VPS).

---

## Requirements

- Git, Node.js 22+, npm
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Mac/Windows) or Docker Engine + Compose (Linux)
- [Supabase CLI](https://supabase.com/docs/guides/cli): `npm install -g supabase`
- Cloudflare zone **Active** (nameservers already switched from GoDaddy)
- **Cloudflare Tunnel (home):** no public IPv4 and no router ports. See [section 3.2](#32-cloudflare-tunnel-use-this-on-a-home-mac).
- **Let’s Encrypt on a VPS only:** inbound **80** and **443**. Many home ISPs block those — `init-ssl.sh` will time out. Do not use it on this Mac unless a phone-on-cellular test of port 80 succeeds.

Optional: `make` (already on macOS / most Linux).

---

## 0. Clone and install (repo root)

```bash
cd /path/to/whatsapp-crm

npm install
cp .env.example .env
```

Edit **root** `.env`:

```bash
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=your_anon_key_here
```

Get URL + anon key from Supabase → **Project Settings → API**.

```bash
# optional helper
make env
make install
```

---

## 1. Supabase project (cloud)

From **repo root**:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

Deploy Edge Functions (needed for WhatsApp webhooks and Shopify orders):

```bash
supabase functions deploy
```

Set Evolution secrets **after** you know the public Evolution URL and API key (section 4). Until then, skip `supabase secrets set`.

Create the first admin:

1. Supabase Dashboard → **Authentication → Users → Add user** (email + password, auto-confirm)
2. SQL Editor — invites are unique per **email + organization**, not email alone (`ON CONFLICT (email)` will fail). Run:

```sql
-- Replace the email. Safe if the Auth user already exists or not yet.
do $$
declare
  v_email  text := 'you@example.com';
  v_org_id uuid;
  v_inst_id uuid;
  v_auth_id uuid;
begin
  select id into v_org_id from public.organizations where slug = 'default' limit 1;
  if v_org_id is null then
    insert into public.organizations (name, slug, active)
    values ('Default', 'default', true)
    returning id into v_org_id;
  end if;

  select id into v_inst_id
  from public.instances
  where organization_id = v_org_id
  order by created_at
  limit 1;

  if v_inst_id is null then
    insert into public.instances (organization_id, name, evolution_instance_name, active)
    values (v_org_id, 'default', 'crm', true)
    returning id into v_inst_id;
  end if;

  if not exists (
    select 1 from public.invited_emails
    where lower(email) = lower(v_email) and organization_id = v_org_id
  ) then
    insert into public.invited_emails (email, role, organization_id)
    values (lower(v_email), 'admin', v_org_id);
  else
    update public.invited_emails
    set role = 'admin'
    where lower(email) = lower(v_email) and organization_id = v_org_id;
  end if;

  select id into v_auth_id from auth.users where lower(email) = lower(v_email) limit 1;

  if v_auth_id is not null then
    insert into public.users (id, email, role, is_platform_admin, last_organization_id, last_instance_id)
    values (v_auth_id, v_email, 'admin', true, v_org_id, v_inst_id)
    on conflict (id) do update
      set role = 'admin',
          is_platform_admin = true,
          last_organization_id = excluded.last_organization_id,
          last_instance_id = excluded.last_instance_id;

    insert into public.organization_members (organization_id, user_id, role)
    values (v_org_id, v_auth_id, 'admin')
    on conflict (organization_id, user_id) do update set role = 'admin';
  end if;
end $$;
```

If you added the Auth user **before** this SQL, the signup trigger skipped the profile. The block above backfills `users` + org membership. Then log in at `/login`.

---

## 2. Local Evolution (no domain)

From **repo root**:

```bash
make evolution-up
# same as:
# docker compose -f vps/docker-compose.local.yml up -d
```

| Check | Command |
|---|---|
| Status | `make evolution-ps` |
| Logs | `make evolution-logs` |
| API | `curl -sS http://localhost:8080/` |

Default local API key is `changeme123` unless you set `EVOLUTION_API_KEY` in `vps/.env`.

**Postgres password:** the local compose default is `localdev`. If `vps/.env` exists with a different `POSTGRES_PASSWORD`, Compose uses that. Postgres only applies the password the **first time** the volume is created. Changing it later causes `P1000` — see [Troubleshooting](#troubleshooting).

Do **not** use local compose (`8080`) as `EVOLUTION_API_URL` for production webhooks. WhatsApp cannot reach `localhost`.

Stop:

```bash
make evolution-down
```

---

## 3. Public Evolution + Cloudflare DNS

Goal: `https://pulseevo.picominds.com` → Evolution on this machine with public HTTPS.

Create hostnames in **Cloudflare DNS** (or via a Tunnel public hostname). Do not add them in GoDaddy.

| Host | Purpose |
|---|---|
| `pulseevo.picominds.com` | Evolution API (this stack) |
| `app.picominds.com` | CRM UI (optional; can stay on localhost / Netlify) |

Keep Evolution on a **subdomain**. Do not point the bare domain at Evolution unless you intend the API to be the website.

### 3.1 Confirm Cloudflare is serving DNS

1. [Cloudflare dashboard](https://dash.cloudflare.com/) → `picominds.com` → status **Active**.
2. GoDaddy → the domain → **Nameservers** still lists Cloudflare’s two hosts (do not switch back to GoDaddy).
3. Recreate any records that used to live at GoDaddy (MX, `www`, TXT/SPF) **in Cloudflare DNS**. Old GoDaddy records are ignored.

```bash
dig NS picominds.com +short
# should list *.ns.cloudflare.com, not domaincontrol.com
```

### 3.2 Cloudflare Tunnel (use this on a home Mac)

Outbound-only. No router ports, no public IPv4, no Let’s Encrypt. HTTPS terminates at Cloudflare. **Do not run `./init-ssl.sh`.**

1. Cloudflare Zero Trust → **Networks → Tunnels → Create** → name `pulse-evolution` → environment **Docker**. Copy the token.
2. **Public hostname** on that tunnel:
   - Subdomain: `pulseevo`
   - Domain: `picominds.com`
   - Type: `HTTP`
   - URL: `http://evolution:8080`  
     (Docker **service** name from `docker-compose.local.yml`, not `localhost` and not `127.0.0.1`)
3. Cloudflare creates a CNAME for `pulseevo` (proxied / orange cloud). You do **not** add an A record to this machine’s home IP.
4. From **repo root**, env (`vps/.env`, Compose reads `KEY=value` — **no** `export`):

```bash
cp vps/.env.example vps/.env   # skip if it already exists
```

```bash
DOMAIN=pulseevo.picominds.com
EVOLUTION_API_KEY=   # openssl rand -hex 32
POSTGRES_PASSWORD=   # openssl rand -hex 24 — letters/numbers only, no @ : / # $
WEBHOOK_URL=https://YOUR_PROJECT_REF.supabase.co/functions/v1/evolution-webhook
CLOUDFLARE_TUNNEL_TOKEN=paste-the-docker-token
```

```bash
echo "EVOLUTION_API_KEY=$(openssl rand -hex 32)"
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
```

Save `EVOLUTION_API_KEY`. Edge Functions and CRM Settings must use the same key. `POSTGRES_PASSWORD` is applied only the **first** time the Postgres volume is created.

5. Stop any leftover Nginx from a failed Let’s Encrypt run, then start the tunnel stack.

From **repo root**:

```bash
cd vps
docker compose -f docker-compose.yml stop nginx
docker compose -f docker-compose.local.yml -f docker-compose.tunnel.yml up -d
docker compose -f docker-compose.local.yml -f docker-compose.tunnel.yml logs -f cloudflared
```

Or without `cd`:

```bash
make evolution-tunnel-up
```

6. Open `https://pulseevo.picominds.com/` — Evolution JSON welcome. Then [section 4](#4-point-the-crm-at-evolution).

Day-to-day:

```bash
make evolution-tunnel-up
docker compose -f vps/docker-compose.local.yml -f vps/docker-compose.tunnel.yml logs -f cloudflared
```

Stop (keep volumes):

```bash
make evolution-tunnel-down
```

### 3.3 Let’s Encrypt + Nginx (VPS only — inbound 80/443)

Skip this on a home ISP. Certbot HTTP-01 times out if the internet cannot open port 80 (`Timeout during connect (likely firewall)`). Re-running `init-ssl.sh` does not fix that and can hit rate limits.

On a VPS with a public IP and security-group ports 80/443:

1. Cloudflare → **DNS** → **A** record (not GoDaddy):

| Type | Name | IPv4 | Proxy |
|---|---|---|---|
| A | `pulseevo` | *VPS public IPv4* | **DNS only** (grey cloud) for HTTP-01 |

Orange-cloud proxy hides the origin and Let’s Encrypt cannot complete the challenge against your box.

2. Wait until it resolves:

```bash
dig +short pulseevo.picominds.com A
# must print the VPS public IPv4
```

3. `vps/.env`: `DOMAIN=pulseevo.picominds.com` plus API/Postgres/Redis keys and `WEBHOOK_URL`. Optional `CERTBOT_EMAIL`.
4. From `vps/` (script expects `./.env` and `./nginx/`):

```bash
cd vps
chmod +x init-ssl.sh
./init-ssl.sh
```

The script patches Nginx, obtains a cert, then starts Postgres, Redis, Evolution, Nginx, Certbot. Do **not** run it on every restart.

```bash
docker compose ps
curl -sS https://pulseevo.picominds.com/
```

Day-to-day from `vps/`: `docker compose up -d`.

Router/firewall notes apply only to this path (not Tunnel):

- Forward WAN **80** and **443** TCP to the Docker host LAN IP; DHCP-reserve that IP.
- **macOS:** skip `ufw` (`command not found` is expected). If Docker cannot bind 80, turn off **System Settings → General → AirDrop & Handoff → AirPlay Receiver**.
- **Linux:** `sudo ufw allow 22,80,443/tcp && sudo ufw enable`

Full VPS walkthrough: [docs/aws-ec2-domain-setup.md](docs/aws-ec2-domain-setup.md). Point the Cloudflare **A** record at the VPS Elastic IP.

---

## 4. Point the CRM at Evolution

From **repo root**, after `https://pulseevo.picominds.com/` is reachable:

```bash
supabase secrets set \
  EVOLUTION_API_KEY='the-same-key-as-vps/.env' \
  EVOLUTION_API_URL=https://pulseevo.picominds.com \
  EVOLUTION_INSTANCE=crm
```

Redeploy functions if they were deployed before secrets existed:

```bash
supabase functions deploy
```

In the CRM UI: **Settings** → Evolution URL + API key (same values) → save → connect instance → scan QR.

Webhook is already set on Evolution via `WEBHOOK_URL` in `vps/.env`. Events: messages upsert/update, connection, QR.

---

## 5. Run the CRM UI from this machine

From **repo root**:

```bash
npm run dev
# http://localhost:5173
```

Login at `/login` with the admin user from section 1.

Production build (static files in `dist/`):

```bash
npm run build
npm run preview
```

### Production UI on `pulse.picominds.com` (Vercel + Cloudflare)

The CRM is deployed on Vercel (`pulse-crm`). The hostname must exist in **Cloudflare DNS** and be **proxied** (orange cloud), or Chrome shows `ERR_SSL_VERSION_OR_CIPHER_MISMATCH`.

`dig pulse.picominds.com` must **not** be `NXDOMAIN`. Grey-cloud (DNS only) sends the browser straight to Vercel. If Vercel’s certificate for that hostname is not issued yet, you get a cipher mismatch. Orange cloud uses Cloudflare Universal SSL (already active for `picominds.com`).

1. Vercel → **Settings → Domains** → `pulse.picominds.com` → Production. Copy the CNAME target Vercel shows (e.g. `….vercel-dns-017.com` or `cname.vercel-dns.com`).
2. Cloudflare → **DNS → Records**. If `pulse` is missing, **Add record**. If it exists as DNS only, click the grey cloud.

| Type | Name | Content | Proxy |
|---|---|---|---|
| CNAME | `pulse` | *Vercel CNAME target* | **Proxied** (orange) |

Same pattern as the apex: you can use **A** `pulse` → `216.198.79.1` (Vercel anycast, already used by `picominds.com`) **Proxied**, instead of the CNAME.

3. Cloudflare → **SSL/TLS → Overview** → **Full (strict)**. Do not use Flexible (redirect loops with Vercel).
4. Confirm:

```bash
dig +short pulse.picominds.com A
# Cloudflare IPs (104.x / 172.67.x), not NXDOMAIN

curl -sSI https://pulse.picominds.com/ | head
```

5. Hard-refresh or an incognito window (Chrome caches HSTS / old IPs).
6. Vercel → **Settings → Environment Variables** (Production): `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` must match the Supabase project you created the admin user in, then **Redeploy**. Vite bakes these in at build time.

Do not add this record in GoDaddy.

---

## 6. Shopify orders (optional)

1. Shopify Dev Dashboard app, scopes: `read_products`, `read_customers`, `write_customers`, `read_orders`, `write_orders`. Install on the shop.
2. CRM **Settings → Shopify**: shop domain, Client ID, Client secret.
3. Deploy order functions if not already:  
   `supabase functions deploy`  
   (includes `create-shopify-order`, `shopify-packing-slip`, sync functions.)
4. **Orders** → Sync products → parse prompt → create. **Packing slip** loads live Shopify order data and prints it (Shopify has no packing-slip PDF API).

Admin API version is set in code (`2026-07`), not in Settings.

---

## Command cheat sheet (repo root)

| Task | Command |
|---|---|
| Install UI deps | `make install` or `npm install` |
| Frontend dev | `make dev` or `npm run dev` |
| Frontend build | `make build` |
| Local Evolution up/down | `make evolution-up` / `make evolution-down` |
| Local Evolution logs | `make evolution-logs` |
| **Public on this Mac (Tunnel)** | `make evolution-tunnel-up` |
| Tunnel logs | `docker compose -f vps/docker-compose.local.yml -f vps/docker-compose.tunnel.yml logs -f cloudflared` |
| Stop Tunnel stack | `make evolution-tunnel-down` |
| Apply DB migrations | `make supabase-db-push` |
| Deploy all Edge Functions | `make functions-deploy` |
| VPS Nginx stack (after SSL) | `cd vps && docker compose up -d` |
| VPS logs | `cd vps && docker compose logs -f evolution` |
| Stop VPS stack (keep data) | `cd vps && docker compose down` |
| Update Evolution image | `cd vps && docker compose pull evolution && docker compose up -d evolution` |

**Never** `docker compose down -v` on a working public stack unless you intend to wipe Postgres, WhatsApp sessions, and TLS certs.

---

## If Let’s Encrypt timed out (home ISP)

`Timeout during connect (likely firewall)` means **stop re-running `./init-ssl.sh`**. Nameservers being on Cloudflare does not open inbound port 80 on a home connection.

Use [section 3.2 Cloudflare Tunnel](#32-cloudflare-tunnel-use-this-on-a-home-mac). Nginx answering on `http://127.0.0.1/` does **not** mean the internet can reach you.

A VPS with open 80/443 is the other option ([section 3.3](#33-lets-encrypt--nginx-vps-only--inbound-80443)). ngrok is a short test only (URL changes unless you pay).

---

## Troubleshooting

### `P1000` / Evolution “credentials for `evolution` are not valid`

Postgres volume was created with a **different** password than `vps/.env`.

Keep data — reset the role to the password in `.env` / the Database URL in logs:

```bash
cd vps
docker compose exec postgres \
  psql -U evolution -d evolution \
  -c "ALTER USER evolution WITH PASSWORD 'PASSWORD_FROM_ENV';"
docker compose restart evolution
```

Local / Tunnel compose:

```bash
docker compose -f vps/docker-compose.local.yml exec postgres \
  psql -U evolution -d evolution \
  -c "ALTER USER evolution WITH PASSWORD 'PASSWORD_FROM_ENV';"
docker compose -f vps/docker-compose.local.yml restart evolution
```

Wipe local DB only:

```bash
docker compose -f vps/docker-compose.local.yml down
docker volume ls | grep postgres
docker volume rm vps_postgres_data   # use the name listed
docker compose -f vps/docker-compose.local.yml up -d
```

Avoid `@ : / # $` in `POSTGRES_PASSWORD`.

### `pulse.picominds.com` — `ERR_SSL_VERSION_OR_CIPHER_MISMATCH`

The browser reached an IP that has no TLS cert for `pulse`. Usual causes:

1. **NXDOMAIN** — Cloudflare is not publishing `pulse`. Re-add/save the record (dashboard list can show a row that is not live). `dig @marge.ns.cloudflare.com pulse.picominds.com A` must not return NXDOMAIN.
2. **DNS only (grey cloud)** — Cloudflare Universal SSL is not used. Turn **Proxied** on, or wait until Vercel → Domains shows a valid certificate.
3. **SSL/TLS Flexible** — set **Full (strict)**.

### Tunnel hostname 502 / not resolving

- Cloudflare zone **Active**; `dig NS picominds.com +short` shows Cloudflare.
- Tunnel public hostname URL is `http://evolution:8080` (service name), not `localhost`.
- `CLOUDFLARE_TUNNEL_TOKEN` is set in `vps/.env`.
- `docker compose -f vps/docker-compose.local.yml -f vps/docker-compose.tunnel.yml logs cloudflared` shows registered / connected.
- Do not point `pulseevo` at a home A record while the Tunnel CNAME exists.

### Let’s Encrypt / `init-ssl.sh` fails (VPS path only)

- `dig +short pulseevo.picominds.com A` must be the **VPS** public IP
- Cloudflare A record is **DNS only** (grey cloud), not proxied
- Nginx answers locally: `curl -sS http://127.0.0.1/` should print `bootstrapping SSL...` during `init-ssl.sh`
- **Timeout during connect:** inbound **80** is closed. On a home Mac, switch to Tunnel instead of retrying Certbot.

### WhatsApp stays “connecting”

Sessions live in Docker volume `evolution_instances`. Do not copy a live session from another machine while it is still connected. See [docs/aws-ec2-domain-setup.md](docs/aws-ec2-domain-setup.md) for migrate steps.

---

## Related files

| Path | Role |
|---|---|
| `vps/docker-compose.local.yml` | Evolution on `:8080` (dev + Tunnel backend) |
| `vps/docker-compose.tunnel.yml` | Cloudflare Tunnel overlay |
| `vps/docker-compose.yml` | VPS Evolution + Nginx + Certbot |
| `vps/.env.example` | Secrets template (`DOMAIN`, keys, `CLOUDFLARE_TUNNEL_TOKEN`) |
| `vps/init-ssl.sh` | Let’s Encrypt (VPS only; run from `vps/`) |
| `vps/nginx/conf.d/evolution.conf` | Reverse proxy (placeholder `YOUR_DOMAIN`) |
| `Makefile` | Root shortcuts including `evolution-tunnel-up` |
| [docs/aws-ec2-domain-setup.md](docs/aws-ec2-domain-setup.md) | Same stack on AWS instead of this machine |
| [vps/README.md](vps/README.md) | Short VPS README |
