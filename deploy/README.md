# Server igre

Igra radi na `https://hakaton.autoservisx.rs`, kao Docker kontejner `hakaton-game` na kaludev-ovom serveru, u folderu `/srv/hakaton`. Put zahteva: telefon → Cloudflare → Caddy (već postoji na serveru) → naš kontejner. Kontejner nema otvoren port i vidi samo Caddy.

Sve komande se kucaju na laptopu, u folderu repoa. Lozinku ssh ključa traže jednom po komandi.

## Jednom, pre prve upotrebe

```bash
cp deploy/local.env.example deploy/local.env   # upiši ssh adresu servera i ime hakaton.autoservisx.rs
node deploy/check-existing.mjs --baseline      # snimi polazno stanje postojećih servisa
```

## Svakodnevno

| Šta | Komanda |
|---|---|
| Pošalji verziju (commit koji je na GitHub-u) | `node deploy/deploy.mjs` |
| Vrati prethodnu verziju | `node deploy/rollback.mjs` |
| Šta radi, šta je prethodno, starost kopije | `node deploy/status.mjs` |
| Dnevnik | `ssh SERVER docker logs --tail 100 -f hakaton-game` |
| Ugasi | `ssh SERVER docker stop hakaton-game` |
| Upali | `ssh SERVER docker start hakaton-game` |

Objava prihvata verziju tek kad prođu tri provere: na serveru radi baš taj image, javna adresa odgovara, i postojeći servisi (`deploy/existing.txt`) rade. Ako ijedna padne, sama vraća poslednju ispravnu verziju i kaže šta je palo. Vraćanje verzije nikad ne dira podatke.

Ako komanda stane sa „the lock stays held", server je u nepoznatom stanju: pogledaj `status`, pa `node deploy/rollback.mjs --take-lock`.

## Podaci i kopije

Podaci su u volumenu `hakaton-data`, van image-a. Kontejner `hakaton-backup` pravi kopiju na 5 minuta u `/srv/hakaton/backups/` i čuva poslednjih 48. SQLite se kopira kao snimak aktivne baze.

| Šta | Komanda |
|---|---|
| Povuci najnoviju kopiju na laptop i proveri je | `node deploy/pull-backup.mjs` |
| Proveri da se kopija čita (na serveru, bez diranja podataka) | `node deploy/restore-test.mjs` |

Objava sama povlači kopiju pre svake izmene. Povuci je ručno pre nego što ljudi počnu da igraju.

Vraćanje podataka iz kopije, samo kad su živi podaci izgubljeni; `IME` je ime foldera kopije:

```bash
ssh SERVER 'docker stop hakaton-game hakaton-backup'
ssh SERVER 'docker run --rm -v hakaton-data:/data -v /srv/hakaton/backups:/b node:22.23.5-alpine sh -c "mkdir /b/pre-restore && cp -a /data/. /b/pre-restore/ && rm -rf /data/* && cp -a /b/IME/. /data/ && chown -R 1000:1000 /data"'
ssh SERVER 'docker start hakaton-game hakaton-backup'
```

## Provere

| Šta | Komanda |
|---|---|
| Postojeći servisi rade | `node deploy/check-existing.mjs` |
| Proces se sam diže posle `kill -9` (proba iz faze 1) | `node deploy/kill-test.mjs` |
| Nema tajni u repou, istoriji, stanju i zapisu sesije | `node deploy/scan-secrets.mjs --repo PUTANJA_DO_STANJA PUTANJA_DO_ZAPISA` |
| Alati rade, bez servera | `sh deploy/test/dry-run.sh` |

## Nikad

- `docker system prune`, `docker volume prune`, `docker compose down` van `/srv/hakaton`. Na serveru radi produkcija.
- `docker kill hakaton-game`: Docker to vidi kao ručno gašenje i ne diže ga ponovo.
- Otvaranje `/root/AutoServisX/infra/Caddyfile` editorom. Fajl je montiran pojedinačno; menja se samo dopisivanjem (`cat >>`) ili sa `cp` preko njega.
- Lepljenje `.env`, žetona ili adrese sa `#t=` u chat ili u repo. Tajne žive samo u `/srv/hakaton/.env`.
- Objava AutoServisX-a dok igra radi. Ako se Caddy kontejner ipak ponovo napravi: `docker network connect --gw-priority=-1 hakaton-edge autoservisx-prod-caddy-1`.

## Kad stigne prava igra (task 04)

Aplikacija mora da: sluša na `PORT` (8080), piše samo u `DATA_DIR` (`/data`), radi kao korisnik `node` (uid 1000), i odgovara na proveru zdravlja sa `"ok": true`. Tajne (`OPERATOR_KEY`, `EVENT_SECRET`) kaludev upisuje u `/srv/hakaton/.env`. U `deploy/deploy.config.json` se menja: `dockerfile` na `deploy/Dockerfile`, `healthPath` na `/healthz`, a `versionField` na ime polja u kom aplikacija javlja verziju (`APP_VERSION` u kontejneru nosi git SHA), ili `null` ako ga ne javlja.

## Gašenje posle događaja

Redom: `node deploy/pull-backup.mjs` · vrati `/srv/hakaton/Caddyfile.pre-hakaton` preko Caddyfile-a, pa `caddy validate` i `caddy reload` · `docker network disconnect hakaton-edge autoservisx-prod-caddy-1` · `cd /srv/hakaton && TAG=x docker compose down` · obriši DNS zapis `hakaton` · `node deploy/check-existing.mjs`.
