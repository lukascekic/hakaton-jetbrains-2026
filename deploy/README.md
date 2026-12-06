# Server igre

Igra radi na `https://hakaton.autoservisx.rs`, kao Docker kontejner `hakaton-game` na kaludev-ovom serveru, u folderu `/srv/hakaton`. Put zahteva: telefon → Cloudflare → Caddy (već postoji na serveru) → naš kontejner. Kontejner nema otvoren port i vidi samo Caddy.

Komande se kucaju na laptopu, u folderu repoa, na grani koja se objavljuje. Treba Node 22.13 ili noviji. Lozinku ssh ključa traže jednom po komandi.

`SERVER` u komandama niže je ssh adresa servera, ista koja stoji u `deploy/local.env` u redu `HAKATON_SSH`, oblika `korisnik@adresa`. Primer sa izmišljenom adresom: `root@203.0.113.10`.

## Jednom, pre prve upotrebe

```bash
cp deploy/local.env.example deploy/local.env   # upiši HAKATON_SSH=korisnik@adresa i HAKATON_HOST=hakaton.autoservisx.rs
node deploy/check-existing.mjs --baseline      # snimi polazno stanje postojećih servisa, dok sve radi
```

## Svakodnevno

| Šta | Komanda |
|---|---|
| Pošalji verziju (commit koji je na GitHub-u) | `node deploy/deploy.mjs` |
| Vrati prethodnu verziju | `node deploy/rollback.mjs` |
| Šta radi, šta je prethodno, starost kopije | `node deploy/status.mjs` |
| Dnevnik | `ssh SERVER docker logs --tail 100 -f hakaton-game` |
| Ugasi, pa upali | `ssh SERVER docker stop hakaton-game`, `ssh SERVER docker start hakaton-game` |

Objava prihvata verziju tek kad prođu tri provere: na serveru radi baš taj image, javna adresa odgovara, i postojeći servisi rade. Ako ijedna padne, sama vraća poslednju ispravnu verziju i kaže šta je palo. Vraćanje verzije nikad ne dira podatke.

- `another deploy or rollback holds the lock`: neko drugi objavljuje; ništa nije promenjeno. Kad znaš da je taj proces stao: `node deploy/status.mjs`, pa `node deploy/unlock.mjs --i-checked`.
- `the lock stays held` ili `MISMATCH` u `status`: možda server nije na proverenoj verziji. Posle `unlock --i-checked` pokreni istu objavu ponovo; ona utvrdi šta je zapisano i dovede server na proverenu verziju.

## Podaci i kopije

Podaci su u volumenu `hakaton-data` (`/data` u kontejneru, vlasnik uid 1000), van image-a. Kontejner `hakaton-backup` pravi kopiju na 5 minuta u `/srv/hakaton/backups/` i čuva poslednjih 48, to jest četiri sata. SQLite se kopira kao snimak aktivne baze. Kopije sa servera na laptop prenosi onaj ko objavljuje: `deploy` to radi sam pre svake izmene, a ručno pre nego što ljudi počnu da igraju.

| Šta | Komanda |
|---|---|
| Povuci najnoviju kopiju na laptop i proveri je | `node deploy/pull-backup.mjs` |
| Proveri da se kopija čita, bez diranja podataka | `node deploy/restore-test.mjs [IME]` |
| Vrati podatke iz kopije, samo kad su živi podaci izgubljeni | `node deploy/restore-data.mjs IME --replace-live-data` |

Vraćanje podataka prvo proveri kopiju, pa ugasi igru, pa sačuva žive podatke u `backups/pre-restore-<vreme>`, pa stavi kopiju, pa upali igru. Ako neki korak padne, igra ostaje ugašena i prethodni podaci su u tom folderu.

## Provere

| Šta | Komanda |
|---|---|
| Postojeći servisi rade | `node deploy/check-existing.mjs` |
| Proces se sam diže posle `kill -9` (proba iz faze 1) | `node deploy/kill-test.mjs` |
| Nema tajni u repou, istoriji, stanju i zapisu sesije | `node deploy/scan-secrets.mjs --repo PUTANJA_DO_STANJA PUTANJA_DO_ZAPISA` |
| Alati rade, bez servera (traži mrežu) | `sh deploy/test/dry-run.sh` |

## Nikad

- `docker system prune`, `docker volume prune`, `docker compose down` van `/srv/hakaton`. Na serveru radi produkcija.
- `docker kill hakaton-game`: Docker to vidi kao ručno gašenje i ne diže ga ponovo.
- Otvaranje `/root/AutoServisX/infra/Caddyfile` editorom. Fajl je montiran pojedinačno; menja se samo dopisivanjem (`cat >>`) ili sa `cp` preko njega.
- Lepljenje `.env`, žetona ili adrese sa `#t=` u chat ili u repo. Tajne žive samo u `/srv/hakaton/.env`.
- Objava AutoServisX-a dok igra radi. Ako se Caddy kontejner ipak ponovo napravi: `docker network connect --gw-priority=-1 hakaton-edge autoservisx-prod-caddy-1`.

## Kad stigne prava igra (taskovi 04 i 06)

- Aplikacija sluša na `PORT` (8080), piše samo u `DATA_DIR` (`/data`), radi kao korisnik `node` (uid 1000), i na proveru zdravlja odgovara sa `"ok": true`.
- U `deploy/deploy.config.json`: `dockerfile` postaje `deploy/Dockerfile`, `healthPath` postaje `/healthz`, a `versionField` ime polja u kom aplikacija javlja `APP_VERSION` (git SHA), ili `null`. Sa `null` alat zna koji image radi na serveru i da adresa odgovara, ali ne i da adresa služi baš taj image.
- Prva objava igre menja putanju provere. Alat za svaku prihvaćenu verziju pamti kako je proverena, pa se proba vraća po svojoj putanji ako igra ne prođe. Pre nje pokreni `node deploy/deploy.mjs --drill-health-path`.
- kaludev u `/srv/hakaton/.env` upisuje `OPERATOR_KEY` i `EVENT_SECRET`, a briše `PROBE_TOKEN`. Pre toga: Cloudflare pravilo samo za `hakaton.autoservisx.rs` koje traži proveru sertifikata servera (Full strict).
- Izmena formata podataka koja nije kompatibilna unazad traži svoj korak: vraćanje verzije ne vraća podatke. Proba: na kopiji podataka stara verzija upiše, nova upiše, stari image čita i piše.

## Prijava u panel (task 10, ugovor v5)

U panel ulazi admin, svojim Google nalogom. Ključ operatera više ne dobija nijedan čovek. Prvi admin si ti (`OWNER_EMAIL`); ostale dodaješ u panelu, po imejlu. Ulaze samo Gmail adrese i adrese Google Workspace-a (i fakultetske Google adrese).

### Jednom: Google klijent

1. Google Cloud Console → APIs & Services → Credentials → Create credentials → OAuth client ID → tip **Web application**.
2. Authorized redirect URIs, tačno ovako, bez kose crte na kraju:
   - `https://hakaton.autoservisx.rs/api/op/callback`
   - `http://localhost:8080/api/op/callback`
3. Ekran za saglasnost (Audience): status **In production**, opsezi samo `openid` i `email`. U statusu „Testing" ulaze samo test korisnici upisani tu, pa bi svakog admina morao da upišeš dvaput.
4. ID i tajnu klijenta ne lepi u chat ni u repo.

### Jednom: `/srv/hakaton/.env`

Dopiši tri reda (ime=vrednost), pa **pre objave** upiši i svež `DISPLAY_KEY` (`openssl rand -hex 32`):

```
GOOGLE_CLIENT_ID=…
GOOGLE_CLIENT_SECRET=…
OWNER_EMAIL=tvoja.adresa@gmail.com
DISPLAY_KEY=…
```

`OPERATOR_KEY` ostaje: s njim alati za proveru čitaju stanje i izvoz, a vraćanje na staru verziju (ugovor v4) bez njega ne startuje. Nova verzija `DISPLAY_KEY` ne koristi; služi samo da stara verzija, ako se vrati, ne prihvati stari link za iPad. Bez `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` i `OWNER_EMAIL` nova verzija namerno ne startuje, a objava sama vraća prethodnu.

### Posle objave

1. Otvori `https://hakaton.autoservisx.rs/operator/` → **Sign in with Google** → tvoj nalog.
2. **Admins** → upiši imejl drugog člana → **Add**. On otvori isti panel i prijavi se svojim nalogom.
3. **iPad links**: prvi link, „booth", već postoji. **New link** pravi nov, **Revoke** gasi link odmah, i na ekranu koji je otvoren.
4. Oduzimanje pristupa: **Remove** kod admina. Njegova prijava prestaje odmah. Tebe kao prvog admina panel ne može da obriše.

### Kad nešto ne radi

| Šta vidiš | Šta radiš |
|---|---|
| „That Google account is not an admin here." | imejl nije na spisku, nije Gmail ni Workspace, ili je ta adresa već vezana za drugi Google nalog. Razlog piše u `docker logs hakaton-game` („admin sign-in refused: …") |
| U dnevniku `token endpoint said 401 invalid_client` | pogrešan ID ili tajna klijenta u `.env` |
| Google kaže `redirect_uri_mismatch` | adresa za povratak u Console nije tačno kao u koraku 2 |
| Igra ne startuje: `OWNER_EMAIL does not match the stored owner` | `OWNER_EMAIL` je promenjen; vrati prvobitnu adresu. Server namerno ne prepisuje vlasnika |
| Vraćanje na staru verziju | `DISPLAY_KEY` u `.env` mora biti nov (pre objave nove verzije, ili sada `openssl rand -hex 32`), pa `node deploy/rollback.mjs`; u staroj verziji panel opet traži ključ operatera, a iPad dobija nov link iz njega |

## Gašenje posle događaja

Koraci su u `deploy/teardown.md`: prvo poslednja kopija, pa naš blok iz Caddyfile-a (kandidat se proverava pre zamene), pa mreža, kontejneri i DNS zapis.
