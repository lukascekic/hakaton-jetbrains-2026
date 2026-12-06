# Ugovor

**Verzija ugovora: 1** · nacrt 2, 2026-12-06 · posle falsifier-a, pre pregleda. Razlozi za odluke su u `docs/arhitektura.md`; brojevi I1 do I9 upućuju na invarijante iz tog fajla.

Ovaj fajl je dovoljan da se napišu server i klijent koji se nikad nisu videli. Ako nešto fali, to je greška ugovora: javi Luki, ne pretpostavljaj.

## Šta kome treba

| Ko | Folderi | Čitaj |
|---|---|---|
| Luka | `sim/`, `client/src/game/`, `client/src/ui/` | 1, 3, 4, 10 |
| kaludev | `server/`, `client/src/net/`, `client/src/hall/`, `sw.js`, `tools/` | sve |
| Jana | `tablet/`, `operator/`, `content/` | 1, 7, 8, 9 |

## 1. Opšta pravila

**Adresa i oblik.** Sve je na istoj adresi kao igra, pod `/api`. Telo zahteva i odgovora je JSON u UTF-8, sa `Content-Type: application/json`. Svaki odgovor nosi zaglavlja `X-Sim-Version` i `X-Contract-Version`.

**Vreme.** Važi samo sat servera. Server nikad ne šalje trenutak, nego koliko sekundi je ostalo (polja koja se završavaju na `InSec`). `hour` je ceo broj: sekunde servera od 1970. podeljene sa 3600, naniže.

**ID-jevi.** Pravi ih telefon, kao UUID v4 iz `crypto.getRandomValues`: `playerId`, `runId`, `reviveId`, `bankId`, `changeId`.

**Komande** su svi zahtevi `POST` i `PUT` osim `/api/pos`. Za njih važi (I1, I2):

- Odgovor 2xx znači da je radnja trajno upisana.
- Server pamti ishod samo za prihvaćene radnje. Isti ID sa istim telom, poslat ponovo, dobija isti status 2xx i isto telo odgovora kao prvi put. Vrednosti u tom odgovoru su one iz trenutka prihvatanja.
- Isti ID kao kod već prihvaćene radnje, ali sa drugačijim telom, dobija 409 `id_conflict`. Dva tela su ista ako daju isti JSON; redosled ključeva nije bitan.
- Odbijena radnja ne ostavlja trag. Isti ID sme da se pošalje ponovo, i sa drugačijim telom.
- Dva ista zahteva u istom trenutku daju isti ishod kao dva jedan za drugim.

**Redosled obrade komande na serveru.** (1) Oblik zahteva. (2) Da li je ID već prihvaćen: ako jeste i telo je isto, vraća se sačuvan ishod, bez ijedne dalje provere. (3) Provere po trenutnom stanju: potpis, verzija, dozvola, učestalost. (4) Računanje. (5) Jedan događaj i trajni upis. (6) Odgovor. Zbog koraka 2 runda prihvaćena pre objave nove verzije ili pre reseta dobija svoj prvobitni ishod i posle njih.

| Putanja | ID radnje |
|---|---|
| `POST /api/run` | `runId` |
| `POST /api/bank` | `bankId` |
| `POST /api/revive` | `reviveId` |
| `POST /api/revive/{reviveId}/claim` | `reviveId` zajedno sa `playerId` |
| `POST /api/revive/{reviveId}/ready` | `reviveId` |
| `PUT /api/op/settings`, `POST /api/op/reset`, `POST /api/op/hide` | `changeId` |
| `POST /api/player` | nema; poslednji upis važi |

**Greške.** Telo je uvek ovog oblika:

```json
{ "error": "wrong_code", "message": "Code does not match.", "attemptsLeft": 3 }
```

`error` je kod iz tabele. `message` je za dnevnik; telefon prikazuje svoj tekst prema kodu. Dodatna polja su navedena uz putanju.

| Status | `error` | Značenje |
|---|---|---|
| 400 | `invalid` | Telo ne odgovara ovom ugovoru |
| 401 | `unauthorized` | Ključ nedostaje ili je pogrešan |
| 404 | `not_found` | Nepoznat ID u adresi ili u telu |
| 409 | `id_conflict` | Isti ID, drugačije telo |
| 409 | `version_mismatch` | Verzija simulacije u zahtevu nije serverova. Dodatno polje: `serverSimVersion`. Vraća ga samo `/api/revive/{reviveId}/ready`; runda sa starom verzijom se ne odbija (odeljak 4) |
| 413 | `too_large` | Telo je veće od granice |
| 422 | kodovi uz putanje | Zahtev je ispravan, ali radnja nije dozvoljena |
| 429 | `rate_limited` | Prečesto. Dodatno polje: `retryAfterSec` |
| 503 | `unavailable` | Server trenutno ne može |

**Pravilo telefona za komande.** Zahtev čeka najviše 8 s.

| Ishod | Šta telefon radi |
|---|---|
| 2xx | Komanda je gotova i briše se |
| 408, 429, 5xx, istek vremena, greška mreže | Komanda ostaje sačuvana. Ponavlja se posle 1, 2, 4, 8, pa na svakih 15 s, i odmah kad se mreža vrati ili stranica postane vidljiva |
| ostali 4xx | Komanda se briše. Igrač vidi razlog |

**Računa se samo odgovor našeg servera.** Odgovor koji nema zaglavlje `X-Contract-Version`, ili mu telo nije JSON, dolazi od nekog između, na primer od stranice za prijavu na Wi-Fi. Telefon ga tretira kao grešku mreže, bez obzira na status.

**Granice.** Telo do 128 KB za `/api/run` i `/api/revive/{reviveId}/ready`, do 2 KB za ostalo. `steps` najviše 36000. `inputs` najviše 6000 poteza; potez u JSON-u zauzima najviše 16 bajtova. Snimač poteza na telefonu završava rundu kad stigne do bilo koje od ove dve granice, pa svaka završena runda može da se pošalje. Nadimak ima 1 do 16 znakova: slova, cifre, razmak, `-` i `_`. Prikazuje se isključivo kao tekst (I8).

**Učestalost, po `playerId`:** runda jednom u 5 s · pokušaj upisa pet puta u minutu · položaj jednom u sekundi · otvaranje oživljavanja jednom u 10 s.

## 2. Igrač

Telefon pri prvom otvaranju napravi `playerId` i nadimak oblika `Kodee-4821`, i čuva ih kod sebe. Nadimak putuje u svakoj rundi i svakom položaju, pa server zna igrača i ako se ova putanja nikad ne pozove.

**`POST /api/player`** menja nadimak. Poslednji upis važi.

```json
{ "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10", "nick": "Mika" }
```

Odgovor 200: isto telo. Greške: 400 `invalid`.

## 3. Opis runde

**`GET /api/round?player={playerId}`** daje sve što telefonu treba da počne rundu.

```json
{
  "round": {
    "epoch": 1,
    "hour": 495922,
    "variant": 0,
    "seed": 1830492211,
    "simVersion": 1,
    "packId": "kotlin",
    "packHash": "3f9a1c2e",
    "configHash": "b71d04aa",
    "sig": "9c1f0a…64 heksadecimalna znaka"
  },
  "config": {
    "difficulty": 2,
    "reviveEnabled": true,
    "bankRequired": true,
    "bankSymbols": 8,
    "sim": { "speedStart": 180, "speedMax": 520 }
  },
  "packUrl": "/content/kotlin.3f9a1c2e.json",
  "hourClosesInSec": 1740,
  "lives": [ { "lifeId": "0d9b7f3a-2c44-4e8b-a1f0-5b6c7d8e9f00" } ]
}
```

- **`round` je zatvoren paket.** Telefon ga ne menja i vraća ga doslovno u zapisu runde. `sig` je HMAC-SHA256 nad nizom `epoch|hour|variant|seed|simVersion|packId|packHash|configHash`, sa tajnom servera.
- `epoch` raste za jedan pri svakom resetu događaja.
- `config.sim` su celi brojevi koje čita simulacija. Koji ključevi postoje određuje `sim/`; primer iznad nije spisak. Ostala četiri ključa su fiksna.
- `configHash` je prvih 8 heksadecimalnih znakova SHA-256 nad `config` zapisanim sa sortiranim ključevima i bez razmaka. `packHash` je isto to nad bajtovima fajla paketa.
- `lives` su neiskorišćene dozvole za nastavak koje igrač ima (odeljak 6).
- Telefon ceo odgovor i paket čuva kod sebe. **Bez mreže koristi poslednji sačuvan odgovor.** Sa istim opisom runde sme da se odigra više rundi; svaka ima svoj `runId`.
- Ako se `round.simVersion` razlikuje od verzije simulacije na telefonu, telefon pre runde ponovo učita stranicu.

**`GET /content/{packId}.{packHash}.json`** vraća paket (odeljak 9). Sadržaj na toj adresi se nikad ne menja.

## 4. Runda

### Zapis runde

**`POST /api/run`**

```json
{
  "runId": "5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f",
  "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10",
  "nick": "Kodee-4821",
  "round": { "epoch": 1, "hour": 495922, "variant": 0, "seed": 1830492211, "simVersion": 1, "packId": "kotlin", "packHash": "3f9a1c2e", "configHash": "b71d04aa", "sig": "9c1f0a…" },
  "steps": 4980,
  "inputs": [ [0, 1, 512], [37, 1, 640], [410, 2, 1], [3120, 3, 0] ],
  "claim": { "height": 842, "hash": "5d41402a" },
  "permit": { "kind": "revive", "id": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c" }
}
```

- `steps`: koliko je koraka simulacija izvršila do kraja runde.
- `inputs`: potezi kao `[korak, vrsta, vrednost]`, sve celi brojevi. Poređani su po koraku; pri istom koraku važi redosled u nizu. `korak` je od 0 do `steps - 1`.
- `claim`: visina i otisak završnog stanja kako ih je izračunao telefon. Otisak ima 8 heksadecimalnih znakova.
- `permit`: postoji samo ako među potezima ima vrsta 3. `kind` je `revive` ili `life`.

| Vrsta | Ime | Vrednost |
|---|---|---|
| 1 | MOVE | ciljno mesto po širini, 0 do 1023 |
| 2 | POWER | broj moći |
| 3 | CONTINUE | 0. Nastavak posle pada. Najviše jedan po rundi, i samo uz `permit` |

Nova vrsta poteza je nov broj i nova verzija simulacije; oblik zapisa se ne menja. Šta tačno znače vrednosti za MOVE i POWER određuje `docs/dizajn.md`.

Odgovor 200:

```json
{
  "runId": "5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f",
  "status": "accepted",
  "height": 842,
  "verify": "replay",
  "mismatch": false,
  "permitUsed": true,
  "epoch": 1,
  "hour": 495922,
  "onTable": false,
  "why": "needs_bank"
}
```

| Polje | Značenje |
|---|---|
| `height` | Rezultat. Uz `verify: "replay"` to je visina koju je izračunao server (I3). Uz `"bounds"` to je javljena visina |
| `verify` | Kako je runda proverena. `replay`: server ju je ponovio. `bounds`: server je samo proverio da je visina moguća za taj broj koraka. Pamti se uz rundu zauvek |
| `mismatch` | Samo uz `replay`: serverova visina ili otisak se razlikuju od `claim` |
| `permitUsed` | Dozvola je važila i potrošena je. Ako je `false`, a potez vrste 3 postoji, server je rundu završio na mestu pada |
| `onTable` | Runda se računa na tabeli sata, u trenutku prihvatanja |
| `why` | Zašto nije na tabeli; `null` kad jeste |

**Kada je `verify` jednako `bounds`:** kad je verzija simulacije u rundi drugačija od serverove, ili kad server radi u režimu `VERIFY_MODE=lenient`. Tada server ne ponavlja rundu, nego traži samo da `claim.height` ne pređe najveću visinu moguću za `steps`.

**Vrednosti `why`,** po prednosti kad ih važi više:

| `why` | Značenje |
|---|---|
| `old_event` | Opis runde je od pre reseta. Runda pripada starom događaju |
| `late` | Runda je stigla više od 120 s posle kraja svog sata |
| `unverified` | `verify` je `bounds`, a server radi u režimu `replay` |
| `needs_bank` | Treba upis na štandu |

Na tabeli sata je najbolja runda svakog igrača za koju bi `why` bilo `null`: iz tekućeg događaja, stigla na vreme, proverena po režimu servera, i upisana na štandu ako je upis obavezan (I10). U režimu `lenient` na tabeli su i runde sa `bounds`, a stranica za iPad i panel to pokazuju.

Greške: 400 `invalid` (i nepoznata vrsta poteza) · 409 `id_conflict` · 413 `too_large` · 422 `bad_signature` · 422 `unknown_pack` · 422 `unknown_config` · 422 `impossible` (javljena visina nije moguća za taj broj koraka, uz `bounds`) · 429 `rate_limited`.

Runda sa starom verzijom simulacije, runda od pre reseta i runda koja kasni se ne odbijaju: potvrđuju se, a `why` kaže zašto nisu na tabeli.

### Šta igrač vidi

| Stanje zapisa na telefonu | Tekst |
|---|---|
| sačuvan lokalno, nije potvrđen | „Sačuvano na telefonu, šalje se" |
| lokalno čuvanje nije uspelo | „Ne zatvaraj stranicu dok se rezultat ne pošalje" |
| 200 | „Upisano: 842", uvek sa brojem iz odgovora. Uz `why`: `needs_bank` „Unesi kod sa štanda" · `late` „Tabela za taj sat je zatvorena" · `old_event` „Ovaj događaj je završen" · `unverified` „Igra je ažurirana, pa ova runda nije na tabeli", posle čega se stranica ponovo učita |
| odbijanje | tekst prema kodu |

### Tabela za telefon

**`GET /api/table?player={playerId}&hour={hour}`** · `hour` sme da se izostavi i tada važi tekući sat.

```json
{
  "hour": 495922,
  "closesInSec": 1740,
  "top": [ { "rank": 1, "nick": "Mika", "height": 1290 } ],
  "me": { "rank": 7, "height": 842, "onTable": true },
  "record": { "nick": "Mika", "height": 1290 }
}
```

`top` ima najviše deset redova. `me` je `null` ako igrač u tom satu nema rundu; `rank` je `null` ako runda nije na tabeli. `record` je `null` dok nema nijedne runde.

## 5. Položaj za kulu

**`POST /api/pos`** se šalje na 2 s dok runda traje. Odgovor je 204 bez tela. Nikad se ne ponavlja i ne čuva se na telefonu. Server pamti poslednji položaj igrača 6 s.

```json
{ "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10", "nick": "Kodee-4821", "hour": 495922, "height": 412 }
```

## 6. Sloj za salu

Ovaj odeljak može da se iseče bez promene ostalih: vidi odeljak 13.

### Upis na štandu

**`POST /api/bank`** · telefon ga nudi tek kad je runda potvrđena.

```json
{ "bankId": "7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928", "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10", "runId": "5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f", "code": [3, 0, 5] }
```

`code` su tri broja od 0 do `bankSymbols - 1`, redom kako stoje na iPad-u. Važi kod tekućeg i prethodnog minuta.

Odgovor 200:

```json
{ "bankId": "7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928", "status": "banked", "runId": "5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f", "onTable": true, "life": { "lifeId": "0d9b7f3a-2c44-4e8b-a1f0-5b6c7d8e9f00" } }
```

`life` je dozvola za jedan nastavak u nekoj sledećoj rundi. Igrač ima najviše jednu neiskorišćenu; ako je već ima, `life` je `null`.

Greške: 404 `not_found` (nepoznata runda) · 422 `wrong_code`, sa poljem `attemptsLeft` · 422 `not_your_run` · 422 `hour_closed` · 429 `rate_limited`. Posle pogrešnog koda nov pokušaj ima nov `bankId`.

### Dozvola za nastavak

Runda sme da se nastavi posle pada samo jednom, i samo uz dozvolu koju je izdao server (I9). Postoje dve:

| `kind` | Odakle | Treba li mreža u trenutku pada |
|---|---|---|
| `life` | iz upisa na štandu; stoji u `lives` | ne |
| `revive` | iz oživljavanja regrutom | da |

Telefon u oba slučaja doda potez `[korak pada, 3, 0]` i nastavi rundu. Server dozvolu proverava kad runda stigne: pripada li igraču, odnosno toj rundi, i da li je neiskorišćena.

**Šta se kada troši:**

| Pravo | Troši se | Posledica |
|---|---|---|
| Dozvola `life` ili `revive` | u događaju koji prihvata rundu; to je jedan događaj | Druga runda sa istom dozvolom dobija `permitUsed: false` i završava se na mestu pada |
| Pravo identiteta da bude regrut, jednom | u trenutku `claim` | Isti identitet više ne može da se javi ni na jedan poziv, i kad poziv istekne |
| Mesto regruta u pozivu | u trenutku `claim` | Drugi regrut za isti poziv dobija 422 `revive_taken` |

Identitet je ono što telefon čuva u svom browseru. Garancija je „jednom po sačuvanom identitetu", a ne po fizičkom uređaju.

### Oživljavanje regrutom

Stanja: `open` → `claimed` → `ready` → `used`. Iz prva tri stanja prelazi se u `expired` 600 s posle otvaranja. Unazad se ne ide.

**1. `POST /api/revive`** · šalje igrač koji je pao.

```json
{ "reviveId": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10", "nick": "Kodee-4821", "runId": "5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f", "atStep": 3120, "height": 640 }
```

Odgovor 200:

```json
{ "reviveId": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "state": "open", "joinUrl": "https://autoservisx.rs/?r=c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "expiresInSec": 600 }
```

Greške: 422 `revive_disabled` · 422 `revive_limit` (za tu rundu već postoji drugo oživljavanje) · 429.

Telefon rundu u toku čuva kod sebe: opis runde, poteze do pada, korak pada i `reviveId`. Posle osvežavanja stranice stanje obnavlja ponavljanjem tih poteza.

**2. `GET /api/revive/{reviveId}`** · telefon igrača koji je pao pita na 2 s, samo dok je ekran za oživljavanje otvoren.

```json
{ "reviveId": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "state": "claimed", "byNick": "Kodee-9077", "expiresInSec": 512 }
```

`byNick` je `null` u stanju `open`. Greška: 404 `not_found`.

**3. `POST /api/revive/{reviveId}/claim`** · šalje regrut čim otvori `joinUrl`.

```json
{ "playerId": "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b", "nick": "Kodee-9077" }
```

Odgovor 200:

```json
{ "reviveId": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "state": "claimed", "forNick": "Kodee-4821" }
```

Regrut je identitet koji nema nijednu prihvaćenu rundu i nikad ranije nije bio regrut. Greške: 422 `self_revive` · 422 `not_new` · 422 `revive_taken` (drugi regrut je već tu) · 422 `revive_expired` · 404. Ako regrut dobije grešku, igra mu se otvara normalno.

**4. `POST /api/revive/{reviveId}/ready`** · šalje regrut kad u svojoj rundi preživi 900 koraka, to jest 15 s.

```json
{ "playerId": "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b", "round": { "epoch": 1, "hour": 495922, "variant": 0, "seed": 1830492211, "simVersion": 1, "packId": "kotlin", "packHash": "3f9a1c2e", "configHash": "b71d04aa", "sig": "9c1f0a…" }, "steps": 900, "inputs": [ [0, 1, 512], [200, 1, 300] ] }
```

Server ponovi tih 900 koraka. Regrut mora da bude živ na kraju.

Odgovor 200:

```json
{ "reviveId": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "state": "ready" }
```

Greške: 422 `not_alive` (sme ponovo, sa novom rundom) · 422 `revive_expired` · 409 `version_mismatch` · 404.

**5. Nastavak.** Telefon igrača koji je pao vidi `ready`, odbroji 3-2-1, doda potez `[3120, 3, 0]` i nastavi. Kad se runda završi, šalje je sa `"permit": { "kind": "revive", "id": "…" }`. Server tada prevodi oživljavanje u `used`, ako je u stanju `ready`, pripada toj rundi i `atStep` se poklapa.

## 7. Stranica za iPad

**`GET /api/tablet`** · zaglavlje `X-Display-Key`. Stranica čita jednom u sekundi i ništa ne pamti (I5).

```json
{
  "v": 18377,
  "verifyMode": "replay",
  "event": { "name": "Hakaton 2026", "prizes": "Kodee za rekord sata" },
  "joinUrl": "https://autoservisx.rs/",
  "hour": { "hour": 495922, "label": "10:00–11:00", "closesInSec": 1740 },
  "bank": { "required": true, "symbols": 8, "code": [3, 0, 5], "changesInSec": 41 },
  "tower": [ { "nick": "Kodee-4821", "height": 412 } ],
  "table": [ { "rank": 1, "nick": "Mika", "height": 1290 } ],
  "recruiters": [ { "rank": 1, "nick": "Kodee-4821", "count": 3 } ],
  "record": { "nick": "Mika", "height": 1290 },
  "stats": { "playingNow": 12, "playersThisHour": 57 }
}
```

- `v` raste kad se promeni bilo šta osim dva polja `InSec`.
- `verifyMode` je `replay` ili `lenient`. Uz `lenient` stranica pokazuje da tabela nije proverena.
- `tower`: igrači čiji je položaj stigao u poslednjih 6 s, najviše 50. `table`: najviše 10. `recruiters`: najviše 5; broji oživljavanja koja su stigla do `ready`.
- Sakriveni igrači se ne pojavljuju nigde.
- `record` je `null` dok nema runde.
- Ako čitanje ne uspe, stranica drži poslednju sliku i pokaže oznaku da veze nema. Nikad ne ostaje prazna.

Greška: 401 `unauthorized`.

Ključ prikaza stranica dobija iz adrese `…/tablet/#k={ključ}`, koju daje panel operatera, i čuva ga kod sebe. Deo adrese posle `#` ne putuje na server.

## 8. Panel operatera

Sve putanje traže zaglavlje `Authorization: Bearer {OPERATOR_KEY}`. Greška bez njega: 401 `unauthorized`.

**`GET /api/op/state`**

```json
{
  "settings": { "eventName": "Hakaton 2026", "prizes": "Kodee za rekord sata", "difficulty": 2, "packId": "kotlin", "reviveEnabled": true, "bankRequired": true },
  "packs": [ { "packId": "kotlin", "title": "Kotlin" } ],
  "tabletUrl": "https://autoservisx.rs/tablet/#k=4f3e2d1c",
  "stats": { "playersTotal": 143, "playingNow": 12, "runsTotal": 911, "runsThisHour": 96, "recruitsTotal": 31, "banksThisHour": 22, "mismatches": 0, "unverified": 1, "rejected": 4, "lateRuns": 2 },
  "server": { "simVersion": 1, "contractVersion": 1, "verifyMode": "replay", "startedSecAgo": 512, "restarts": 5, "events": 2210 }
}
```

**`PUT /api/op/settings`** · šalje se svih šest podešavanja. `difficulty` je 1, 2 ili 3.

```json
{ "changeId": "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", "settings": { "eventName": "Hakaton 2026", "prizes": "Kodee za rekord sata", "difficulty": 3, "packId": "kotlin", "reviveEnabled": true, "bankRequired": false } }
```

Odgovor 200: `{ "changeId": "…", "settings": { … }, "configHash": "c40e19b2" }`. Runde koje su već u toku ostaju pri svom opisu runde i primaju se. Greške: 400 `invalid` · 422 `unknown_pack`.

**`POST /api/op/reset`** počinje nov događaj: tabele i statistika kreću od nule, a `epoch` raste. Ništa se ne briše iz tabele događaja.

```json
{ "changeId": "1b2c3d4e-5f60-4718-892a-3b4c5d6e7f80" }
```

Odgovor 200: `{ "changeId": "…", "status": "reset", "epoch": 2 }`.

**`POST /api/op/hide`** sakriva ili vraća igrača po nadimku.

```json
{ "changeId": "2c3d4e5f-6071-4829-9a3b-4c5d6e7f8091", "nick": "Mika", "hidden": true }
```

Odgovor 200: `{ "changeId": "…", "nick": "Mika", "hidden": true, "players": 1 }`.

**`GET /api/op/export`** vraća sve događaje, jedan JSON objekat po redu, redom upisa. Koristi ga `tools/verify`.

## 9. Paket sadržaja

Fajl `content/{packId}.json`. Build ga iznosi kao `/content/{packId}.{packHash}.json`.

```json
{
  "formatVersion": 1,
  "packId": "kotlin",
  "title": "Kotlin",
  "lang": "sr",
  "pairs": [
    {
      "id": "null-safe-call",
      "enemy": { "icon": "ghost", "label": "null" },
      "right": { "chip": "?." },
      "traps": [ { "chip": "!!", "why": "Baca NullPointerException kad je vrednost null." } ],
      "fixed": "user?.name",
      "ask": "Kada je !! ipak u redu?"
    }
  ]
}
```

| Polje | Pravilo |
|---|---|
| `packId` | mala slova, cifre i `-`; isto kao ime fajla |
| `pairs` | 6 do 20 parova. Redosled je deo paketa: promena redosleda menja `packHash` |
| `id` | jedinstven u paketu; mala slova, cifre i `-` |
| `enemy.icon` | ime sličice iz skupa koji određuje `docs/dizajn.md` |
| `enemy.label` | najviše dve reči i 12 znakova |
| `right`, stavke u `traps` | bar jedno od `chip` (najviše 6 znakova) i `icon` |
| `traps` | jedna ili dve zamke; `why` do 80 znakova |
| `fixed` | ispravljen primer, do 24 znaka |
| `ask` | pitanje za čoveka sa štanda, do 60 znakova |

Simulacija iz paketa čita samo broj parova i broj zamki u svakom paru. Tekstovi i sličice su za prikaz.

## 10. Simulacija prema ostalima

`sim/` izvozi ovo i ništa drugo ne sme da se uvozi iz njega:

```ts
export const SIM_VERSION: number;

export type Input = readonly [step: number, kind: number, value: number];
export interface RoundRef { seed: number; simVersion: number }
export interface Result { height: number; hash: string; steps: number; alive: boolean; fellAtStep: number | null }

export function configFor(difficulty: 1 | 2 | 3): SimConfig;
export function createRun(round: RoundRef, pack: PackShape, config: SimConfig): Run;
export function step(run: Run, inputsForThisStep: readonly Input[]): void;
export function view(run: Run): View;
export function result(run: Run): Result;
export function replay(round: RoundRef, pack: PackShape, config: SimConfig, inputs: readonly Input[], steps: number, canContinue: boolean): Result;
export function maxHeight(steps: number, config: SimConfig): number;
```

- `replay` zove server za svaku rundu, i telefon kad obnavlja rundu u toku.
- `canContinue` kaže da li potez vrste 3 važi. Kad je `false`, runda se završava na mestu pada.
- `configFor` daje `config.sim` za izabranu težinu. Zove ga server.
- `maxHeight` je najveća visina moguća za dati broj koraka. Server je koristi kad rundu ne ponavlja (`verify: "bounds"`).
- `view` je slika za crtanje i samo se čita.
- `PackShape` je broj parova i broj zamki po paru.

## 11. Čuvanje na telefonu

Ključevi u `localStorage`. Jedan vlasnik po ključu.

**Nijedan ključ nije lista koja se čita, menja i piše.** Igra može da bude otvorena u dve kartice istog browsera, i tada bi jedna kartica pregazila upis druge. Zato svaka komanda, svaka runda u toku i svaka dozvola ima svoj ključ. Ključ se upiše jednom i obriše jednom. Komanda se briše samo kad je potvrđena ili konačno odbijena. Koje komande čekaju saznaje se prolaskom kroz ključeve sa prefiksom.

| Ključ | Sadržaj | Vlasnik |
|---|---|---|
| `game.player` | `playerId` i nadimak. Upisuje se samo ako ključ ne postoji | `client/src/net/` |
| `game.round` | poslednji odgovor na `GET /api/round` | `client/src/net/` |
| `game.pack.{packHash}` | paket | `client/src/net/` |
| `game.cmd.{ID radnje}` | jedna komanda koja čeka: putanja i telo | `client/src/net/` |
| `game.frozen.{runId}` | runda u toku koja čeka oživljavanje | `client/src/hall/` |
| `game.life.{lifeId}` | jedna neiskorišćena dozvola `life` | `client/src/hall/` |
| `game.displayKey` | ključ prikaza | `tablet/` |
| `game.opKey` | ključ operatera | `operator/` |

## 12. Server iznutra, koliko treba alatima

Jedna tabela, u koju se samo dodaje (I4):

| Kolona | Sadržaj |
|---|---|
| `id` | redni broj |
| `ts` | vreme servera u milisekundama |
| `type` | vrsta događaja |
| `key` | ID radnje; jedinstven; prazan za događaje bez radnje |
| `body` | telo zahteva |
| `outcome` | status i telo odgovora |

Vrste: `server_started` · `settings_changed` · `event_reset` · `player_named` · `player_hidden` · `run_accepted` · `banked` · `revive_opened` · `revive_claimed` · `revive_ready`. Prelaz u `used` i potrošnja dozvole `life` stoje u `run_accepted`.

**`GET /healthz`** ne traži ključ:

```json
{ "ok": true, "simVersion": 1, "contractVersion": 1, "startedSecAgo": 512, "events": 2210 }
```

**Probni režim.** Dve promenljive okruženja, obe samo za provere; u kontejneru na javnoj adresi nisu postavljene.

| Promenljiva | Šta radi | Provera |
|---|---|---|
| `FAULT_DROP_AFTER_COMMIT`, na primer `0.3` | Sa tom verovatnoćom server upiše događaj, pa prekine vezu bez odgovora | P2 |
| `FAULT_EXIT_AFTER_COMMIT=1` | Server upiše prvi sledeći događaj i ugasi se pre izmene stanja u memoriji | P3 |

## 13. Šta sme da se iseče

| Seče se | Kako | Šta ostaje netaknuto |
|---|---|---|
| Oživljavanje regrutom | `reviveEnabled` je `false`; telefon ne zove `/api/revive` | sve ostalo |
| Upis na štandu | `bankRequired` je `false`; `why` nikad nije `needs_bank`; `bank.code` je `null` | sve ostalo |
| Tabela regruta | `recruiters` je prazan niz | sve ostalo |
| Izazov i „duh" | nisu u verziji 1 ugovora | — |

## 14. Šta ugovor čeka od taska 02

- Šta znače vrednosti poteza MOVE i brojevi moći.
- Šta je tačno visina koju igrač vidi.
- Koliko sličica ima kod za upis (`bankSymbols`) i koje su.
- Skup imena sličica za pakete.

Nijedan odgovor ne menja oblik poruka u ovom fajlu.

## Dnevnik izmena

| Verzija | Datum | Šta |
|---|---|---|
| 1 | 2026-12-06 | Prvi nacrt |
| 1, nacrt 2 | 2026-12-06 | Posle falsifier-a: sačuvan ishod se vraća pre svake druge provere · runda sa starom verzijom, od pre reseta ili zakasnela se potvrđuje, a `why` kaže zašto nije na tabeli · `verify` se pamti uz rundu · 408 se ponavlja; računa se samo odgovor sa našim zaglavljem · jedan ključ po komandi na telefonu · 6000 poteza i 128 KB · tabela „šta se kada troši" |
