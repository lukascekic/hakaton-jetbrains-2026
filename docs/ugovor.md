# Ugovor

**Verzija ugovora: 5** · 2026-12-06 · task 04 (izmene u verzijama 2 i 3), task 05 (verzija 4), task 10 (verzija 5: prijava admina u panel); dnevnik na dnu; pre toga nacrt 5, posle trećeg kruga pregleda. Razlozi za odluke su u `docs/arhitektura.md`; brojevi I1 do I10 upućuju na invarijante iz tog fajla.

Ovaj fajl je dovoljan da se napišu server i klijent koji se nikad nisu videli. Ako nešto fali, to je greška ugovora: javi Luki, ne pretpostavljaj.

## Šta kome treba

| Ko | Folderi | Čitaj |
|---|---|---|
| Luka | `contract/`, `sim/`, `client/src/game/`, `client/src/ui/`, `nalozi/` | 1, 3, 4, 10 |
| kaludev | `server/`, `client/src/net/`, `client/src/hall/`, `client/public/sw.js`, `tools/`, `deploy/` | sve |
| Jana | `tablet/`, `operator/`, `content/`, `design/` | 1, 7, 8, 9 |

`contract/` drži opise poruka iz ovog fajla kao kod. Menja se samo zajedno sa ovim fajlom.

## 1. Opšta pravila

**Adresa.** Sve je na istoj adresi kao igra, pod `/api`. Javnu adresu određuje podešavanje `PUBLIC_URL`. U primerima je `https://hakaton.autoservisx.rs`; pravu vrednost daje task 03, i to nikad nije goli domen.

**Oblik.** Telo zahteva i odgovora je JSON u UTF-8, sa `Content-Type: application/json`. Jedini izuzetak je `GET /api/op/export` (odeljak 12). Svaki odgovor pod `/api` i na `/healthz` nosi zaglavlja `X-Sim-Version`, `X-Contract-Version` i `Cache-Control: no-store`. Primeri u ovom fajlu pokazuju verziju ugovora 1 gde je pisana; važi broj iz zaglavlja naslova, koji kod uzima iz `contract/` (`CONTRACT_VERSION`).

**Stranice i statički fajlovi** (verzija 2). Stranice `/`, `/check`, `/tablet/` i `/operator/`, i `sw.js` kad ga bude, nose `Cache-Control: no-cache`, pa telefon posle objave nove verzije uvek dobije novu stranicu. Ostali fajlovi pod `/assets/` imaju otisak sadržaja u imenu i nose `Cache-Control: public, max-age=31536000, immutable`. Razlog: Cloudflare kešira `.js` (task 03).

**Vreme.** Važi samo sat servera. Server nikad ne šalje trenutak, nego koliko sekundi je ostalo (polja koja se završavaju na `InSec`). `hour` je ceo broj: sekunde servera od 1970. podeljene sa 3600, naniže.

**ID-jevi.** Pravi ih telefon, kao UUID v4 iz `crypto.getRandomValues`: `playerId`, `runId`, `reviveId`, `bankId`, `changeId`.

### Komande i ključ radnje

Komande su svi zahtevi `POST` i `PUT` osim `/api/pos`. Svaka komanda ima **ključ radnje**: vrstu komande, dvotačku i ID. Isti ključ koriste telefon kad čuva komandu i server u tabeli događaja.

| Putanja | Ključ radnje |
|---|---|
| `POST /api/run` | `run:{runId}` |
| `POST /api/bank` | `bank:{bankId}` |
| `POST /api/revive` | `revive.open:{reviveId}` |
| `POST /api/revive/{reviveId}/claim` | `revive.claim:{reviveId}:{playerId}` |
| `POST /api/revive/{reviveId}/ready` | `revive.ready:{reviveId}` |
| `POST /api/player` | `player:{changeId}` |
| `PUT /api/op/settings` | `op.settings:{changeId}` |
| `POST /api/op/reset` | `op.reset:{changeId}` |
| `POST /api/op/hide` | `op.hide:{changeId}` |

Primer: otvaranje, javljanje regruta i prelaz u `ready` za isto oživljavanje imaju tri različita ključa: `revive.open:c2f0…`, `revive.claim:c2f0…:f1e2…` i `revive.ready:c2f0…`. Svaki od ta tri zahteva može posebno da se ponovi i dobija svoj prvobitni odgovor.

Za komande važi (I1, I2):

- Odgovor 2xx znači da je radnja trajno upisana.
- Server pamti ishod samo za prihvaćene radnje. Isti ključ sa istim telom, poslat ponovo, dobija isti status 2xx i isto telo odgovora kao prvi put. Vrednosti u tom odgovoru su one iz trenutka prihvatanja.
- Isti ključ kao kod već prihvaćene radnje, ali sa drugačijim telom, dobija 409 `id_conflict`. Dva tela su ista ako daju isti JSON; redosled ključeva nije bitan.
- Odbijena radnja ne ostavlja trag. Isti ključ sme da se pošalje ponovo, i sa drugačijim telom.
- Dva ista zahteva u istom trenutku daju isti ishod kao dva jedan za drugim.

**Redosled obrade komande na serveru:**

1. Oblik zahteva: veličina, struktura, tipovi polja. Vrste poteza se u ovom koraku ne tumače (odeljak 4).
2. Pristup: za putanje panela prijava admina (odeljak 8, od verzije 5); `GET /api/op/state` i `GET /api/op/export` primaju i mašinski ključ, samo za čitanje. Bez važećeg pristupa odgovor je 401, i kad je radnja ranije prihvaćena: pristup se proverava pre traženja sačuvanog ishoda.
3. Da li je ključ radnje već prihvaćen. Ako jeste i telo je isto, vraća se sačuvan ishod, bez ijedne dalje provere. Zato runda prihvaćena pre objave nove verzije ili pre reseta dobija svoj prvobitni ishod i posle njih.
4. Provere po trenutnom stanju: potpis, stanje oživljavanja, dozvola, učestalost.
5. Računanje.
6. Jedan događaj i trajni upis.
7. Odgovor.

**Koje komande telefon čuva.**

| Komanda | Kako se šalje |
|---|---|
| `run` | Čuva se na telefonu čim se runda završi. Šalje se dok ne stigne odgovor, i posle zatvaranja i ponovnog otvaranja stranice |
| sve ostale | Šalju se dok je njihov ekran otvoren, uvek sa istim ID-jem. Kad igrač ode sa ekrana, pokušaj je gotov i ne ponavlja se sam |

### Greške

Telo je uvek ovog oblika:

```json
{ "error": "wrong_code", "message": "Code does not match.", "attemptsLeft": 3 }
```

`error` je kod iz tabele. `message` je za dnevnik; telefon prikazuje svoj tekst prema kodu. Dodatna polja su navedena uz putanju.

| Status | `error` | Značenje |
|---|---|---|
| 400 | `invalid` | Telo ne odgovara ovom ugovoru |
| 401 | `unauthorized` | Ključ nedostaje ili je pogrešan |
| 404 | `not_found` | Nepoznat ID u adresi ili u telu |
| 409 | `id_conflict` | Isti ključ radnje, drugačije telo |
| 409 | `version_mismatch` | Verzija simulacije u zahtevu nije serverova. Dodatno polje: `serverSimVersion`. Vraća ga samo `/api/revive/{reviveId}/ready` |
| 413 | `too_large` | Telo je veće od granice |
| 422 | kodovi uz putanje | Zahtev je ispravan, ali radnja nije dozvoljena |
| 429 | `rate_limited` | Prečesto. Dodatno polje: `retryAfterSec` |
| 503 | `unavailable` | Server trenutno ne može |

**Pravilo telefona.** Zahtev čeka najviše 8 s.

| Ishod | Šta telefon radi |
|---|---|
| 2xx | Komanda je gotova. Sačuvana komanda se briše |
| 408, 429, 5xx, istek vremena, greška mreže | Komanda ostaje. Ponavlja se posle 1, 2, 4, 8, pa na svakih 15 s, i odmah kad se mreža vrati ili stranica postane vidljiva |
| ostali 4xx | Komanda se briše. Igrač vidi razlog |

**Računa se samo odgovor našeg servera.** Odgovor koji nema zaglavlje `X-Contract-Version` dolazi od nekog između, na primer od stranice za prijavu na Wi-Fi. Telefon ga tretira kao grešku mreže, bez obzira na status.

**Granice.** Telo do 640 KB za `/api/run` (verzija 4) i do 32 KB za `/api/revive/{reviveId}/ready` (900 koraka regruta), do 2 KB za ostalo. `steps` najviše 36000. `inputs` najviše 36000 poteza (verzija 4); potez u JSON-u zauzima najviše 16 bajtova. Snimač poteza na telefonu završava rundu kad stigne do bilo koje od ove dve granice, pa svaka završena runda može da se pošalje. **Snimač upisuje najviše jedan potez MOVE po koraku** (verzija 4; u verziji 2 jedan na šest koraka, što se u igri osećalo kao kašnjenje palca). Simulacija na telefonu dobija iste poteze koje snimač upiše, nikad položaj palca neposredno. Runda koja se završi na granici, a ne padom, ima `alive: true` i server je prima kao svaku drugu. Potezi POWER i CONTINUE dele isti budžet od 36000. Nadimak ima 1 do 16 znakova: slova, cifre, razmak, `-` i `_`. Prikazuje se isključivo kao tekst (I8).

**Učestalost, po `playerId`:** runda jednom u 5 s · pokušaj upisa pet puta u minutu · položaj jednom u sekundi · otvaranje oživljavanja jednom u 10 s.

## 2. Igrač

Telefon pri prvom otvaranju napravi `playerId` i nadimak oblika `Kodee-4821`. Server igrača upoznaje iz prve runde ili prvog položaja koji stigne, i tada uzima nadimak iz tog zahteva. **Posle toga nadimak menja samo `POST /api/player`.** Nadimak u kasnijim rundama i položajima server ne čita, pa zakasnela runda ne može da vrati staro ime.

**`POST /api/player`**

```json
{ "changeId": "3d4e5f60-7182-493a-ab4c-5d6e7f809102", "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10", "nick": "Mika" }
```

Odgovor 200:

```json
{ "changeId": "3d4e5f60-7182-493a-ab4c-5d6e7f809102", "status": "saved" }
```

Dve različite izmene važe redom kojim prvi put stignu na server; taj red ne mora da bude red kojim ih je igrač napravio. Ponovljen zahtev sa već prihvaćenim `changeId` dobija isti odgovor i ne menja ništa. Telefon ovu komandu šalje samo dok je ekran za promenu imena otvoren. Koji nadimak trenutno važi, telefon saznaje iz `GET /api/round`. Greške: 400 `invalid`.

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
    "bankSymbols": 10,
    "sim": { "speedStart": 180, "speedMax": 520 }
  },
  "packUrl": "/content/kotlin.3f9a1c2e.json",
  "hourClosesInSec": 1740,
  "nick": "Kodee-4821"
}
```

- **`round` je zatvoren paket.** Telefon ga ne menja i vraća ga doslovno. `sig` je HMAC-SHA256 nad nizom `epoch|hour|variant|seed|simVersion|packId|packHash|configHash`, sa tajnom servera.
- `epoch` je broj događaja. Raste za jedan pri svakom resetu.
- `config.sim` su celi brojevi koje čita simulacija. Koji ključevi postoje određuje `sim/`; primer iznad nije spisak. Ostala četiri ključa su fiksna.
- `configHash` je prvih 8 heksadecimalnih znakova SHA-256 nad `config` zapisanim sa sortiranim ključevima i bez razmaka. `packHash` je isto to nad bajtovima fajla paketa.
- Server trajno pamti svaki `config` i oblik svakog paketa koji je izdao, u događajima `config_issued` i `pack_seen` (odeljak 12). Opis runde izdaje tek pošto su oba događaja za njegove otiske upisana. Zato rundu sa potpisanim opisom može da ponovi i posle izmene podešavanja, izmene paketa ili restarta.
- `nick` je nadimak koji server trenutno ima za tog igrača; `null` ako ga još ne poznaje.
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
- `permit`: postoji samo ako među potezima ima vrsta 3. `kind` je `revive` (verzija 3: dozvole `life` nema).

| Vrsta | Ime | Vrednost |
|---|---|---|
| 1 | MOVE | ciljno mesto po širini, 0 do 1023 |
| 2 | POWER | broj moći |
| 3 | CONTINUE | 0. Nastavak posle pada. Najviše jedan po rundi, i samo uz `permit` |

Nova vrsta poteza je nov broj i nova verzija simulacije; oblik zapisa se ne menja. Šta tačno znače vrednosti za MOVE i POWER određuje `docs/dizajn.md`.

**Vrstu poteza server tumači samo kad je verzija simulacije u rundi ista kao njegova.** Tada je nepoznata vrsta greška 400 `invalid`. Kad je verzija druga, server proverava samo oblik, to jest da je svaki potez niz od tri cela broja, i poteze čuva kako su stigli. Tako runda novije verzije, sa vrstom poteza koju server ne poznaje, dobija potvrdu i ne gubi se.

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
| `height` | Rezultat koji se pamti. Odakle potiče kaže `verify` |
| `verify` | `replay`: server je ponovio rundu, i `height` je njegova visina (I3). `bounds`: server je samo proverio da je javljena visina moguća. `none`: server visinu nije proveravao. Pamti se uz rundu zauvek |
| `mismatch` | Samo uz `replay`: serverova visina ili otisak se razlikuju od `claim` |
| `permitUsed` | Dozvola je važila i potrošena je |
| `onTable` | Runda se računa na tabeli svog sata, u trenutku prihvatanja. Kasnije to mogu da promene samo upis na štandu i sakrivanje igrača |
| `why` | Zašto nije na tabeli; `null` kad jeste |

**Ocena runde i mesto na tabeli su dve stvari.** Ocena su `height`, `verify`, `mismatch`, `permitUsed` i razlozi `old_event`, `late`, `old_version` i `permit_invalid`. Ona se određuje jednom, kad se runda prihvati, i nikad se ne menja; promena režima servera je ne dira. Mesto na tabeli zavisi od ocene i od dva kasnija događaja: upisa na štandu i sakrivanja igrača.

### Šta server radi sa rundom

Zavisi od tri stvari: da li je verzija simulacije u rundi ista kao serverova, u kom režimu server radi (`VERIFY_MODE`), i da li runda ima potez CONTINUE sa važećom dozvolom.

| Verzija | Režim | Bez CONTINUE, ili sa važećom dozvolom | CONTINUE bez važeće dozvole |
|---|---|---|---|
| ista | `replay` | Server ponovi celu rundu. `height` je serverova, `verify: "replay"`. Dozvola se troši | Server ponovi rundu do pada. `height` je visina na mestu pada, `verify: "replay"`, `permitUsed: false`, `mismatch: true` |
| ista | `lenient` | `height` je javljena visina, `verify: "bounds"`. Ako prelazi `maxHeight(steps, config)`, odgovor je 422 `impossible`. Dozvola se troši | Ista provera prema `maxHeight`, i isti 422 `impossible` ako je pređena. Inače `height` je javljena visina, `verify: "bounds"`, `permitUsed: false`, `onTable: false`, `why: "permit_invalid"` |
| druga | bilo koji | `height` je javljena visina, bez provere, `verify: "none"`. Dozvola se troši. `onTable: false`, `why: "old_version"` | Isto, uz `permitUsed: false` |

Runda sa drugom verzijom simulacije, runda od pre reseta i runda koja kasni se nikad ne odbijaju: potvrđuju se i ostaju zapisane, a `why` kaže zašto nisu na tabeli (I10). Granica `maxHeight` se primenjuje samo na rundu iste verzije, pa nova verzija ne može da odbije ispravnu staru rundu.

**Vrednosti `why`,** po prednosti kad ih važi više:

| `why` | Značenje |
|---|---|
| `old_event` | Opis runde je od pre reseta. Runda pripada svom, starom događaju |
| `late` | Runda je stigla na granici svog sata ili posle nje. Granica sata je kraj tog sata plus 120 s (vidi „Granica sata" niže) |
| `old_version` | Verzija simulacije u rundi nije serverova |
| `permit_invalid` | Runda je nastavljena bez važeće dozvole, a server nije mogao da je ponovi do pada |
| `needs_bank` | Treba upis na štandu. Važi ako je u `config` te runde `bankRequired` bilo `true` |

Greške: 400 `invalid` (i nepoznata vrsta poteza) · 409 `id_conflict` · 413 `too_large` · 422 `bad_signature` · 422 `impossible` · 429 `rate_limited`.

### Tabela sata

Tabela jednog sata u jednom događaju pravi se ovako, i dva servera iz istih događaja moraju da dobiju isto:

1. Uzimaju se prihvaćene runde tog sata i tog događaja čija ocena nema nijedan od razloga `old_event`, `late`, `old_version` i `permit_invalid`, i koje su upisane na štandu ako je u njihovom `config` polje `bankRequired` bilo `true`. Promena režima servera ne menja ništa.
2. Od svakog igrača ostaje jedna runda: najviša. Pri istoj visini ostaje ona koja je ranije prihvaćena.
3. Igrači se ređaju po visini, od najviše. Pri istoj visini je ispred onaj čija je runda ranije prihvaćena. „Ranije" znači manji redni broj događaja.
4. `rank` je mesto u tom redu, od 1. Dva igrača nikad nemaju isti `rank`.
5. Sakriveni igrači se izbacuju pre ređanja.
6. `record` je prvi red tabele, ili `null` ako je tabela prazna.

Svaki red nosi `verify`, pa se vidi koji rezultat je server izračunao, a koji je samo primio.

**Granica sata.** Za svaki sat postoji jedna granica: kraj tog sata plus 120 s. Ista granica važi za rundu, za upis na štandu i za dobitnika.

- Vreme radnje je `ts` njenog događaja. Server ga uzima unutar neprekinutog koraka obrade (odeljak 1), pa dve radnje nikad nemaju sporan redosled.
- Runda tog sata je na vreme ako je njen `ts` strogo manji od granice. Inače je `late`.
- Upis na štandu za rundu tog sata se prima ako je njegov `ts` strogo manji od granice. Inače je odgovor 422 `hour_closed`.

**Dobitnik sata.**

- Na početku svakog koraka obrade, pre same komande, server proverava da li je za neki sat granica prošla, a događaj `hour_final` još ne postoji. Ako jeste, prvo upisuje `hour_final`. Isto radi pri pokretanju, pre nego što primi prvi zahtev. Zato nijedna radnja sa `ts` na granici ili posle nje ne može da stigne pre `hour_final`.
- Za jedan događaj i jedan sat postoji najviše jedan `hour_final`. Ako već postoji, server ga posle restarta samo pročita.
- Dobitnik se računa iz događaja čiji je `ts` strogo manji od granice. **Bira se samo među rundama sa `verify: "replay"`:** od rundi iz pravila 1 uzmu se one koje je server ponovio, pa se na njih primene pravila 2 do 5. Dobitnik je prvi u tom redu, ili `null` ako takvih rundi nema. Igrači sakriveni pre granice se ne računaju.
- Dobitnik se posle toga ne menja: ni posle restarta, ni posle promene režima, ni kad operater kasnije sakrije igrača. Kasnije sakrivanje menja samo prikaz tabele.
- Zato u rezervnom režimu tabela može da pokazuje i samo primljene rezultate, a nagradu ipak odlučuje samo ono što je server izračunao.

**`GET /api/table?player={playerId}&hour={hour}`** · `hour` sme da se izostavi i tada važi tekući sat. Tabela je uvek za tekući događaj.

```json
{
  "hour": 495922,
  "closesInSec": 1740,
  "final": false,
  "verifyMode": "replay",
  "top": [ { "rank": 1, "nick": "Mika", "height": 1290, "verify": "replay" } ],
  "me": { "rank": 7, "height": 842, "verify": "replay", "onTable": true },
  "record": { "nick": "Mika", "height": 1290, "verify": "replay" },
  "winner": null
}
```

- `top` ima najviše deset redova.
- `closesInSec` je vreme do kraja sata, i 0 za sat koji je prošao. `final` je `true` od granice sata.
- `winner` je `null` dok tabela nije konačna, i kad dobitnika nema. Inače je `{ "nick": "Mika", "height": 1290 }`.
- `me` je `null` ako igrač u tom satu nema rundu. `me.rank` je `null` ako nijedna njegova runda nije na tabeli; tada su `me.height` i `me.verify` od njegove najviše prihvaćene runde u tom satu. Pri istoj visini uzima se runda sa manjim rednim brojem događaja.
- `verifyMode` je režim u kom server sada radi.

### Šta igrač vidi

| Stanje zapisa na telefonu | Tekst |
|---|---|
| sačuvan lokalno, nije potvrđen | „Sačuvano na telefonu, šalje se" |
| lokalno čuvanje nije uspelo | „Ne zatvaraj stranicu dok se rezultat ne pošalje" |
| 200 | „Upisano: 842", uvek sa brojem iz odgovora. Uz `why`: `needs_bank` „Unesi kod sa štanda" · `late` „Tabela za taj sat je zatvorena" · `old_event` „Ovaj događaj je završen" · `old_version` „Igra je ažurirana, pa ova runda nije na tabeli", posle čega se stranica ponovo učita · `permit_invalid` „Nastavak nije važio, pa ova runda nije na tabeli" |
| odbijanje | tekst prema kodu |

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
{ "bankId": "7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928", "status": "banked", "runId": "5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f", "onTable": true }
```

- **Jedna runda se upisuje jednom.** Upis donosi samo mesto na tabeli; dodatnog života nema (verzija 3, Lukina odluka u tasku 02). Upis runde koja je već upisana, sa novim `bankId`, dobija 200 i ne menja ništa.
- `onTable` se računa po pravilima iz odeljka 4.

Greške: 404 `not_found` (nepoznata runda) · 422 `wrong_code`, sa poljem `attemptsLeft` · 422 `not_your_run` · 422 `hour_closed` (upis je stigao na granici sata te runde ili posle nje; odeljak 4) · 422 `old_event` · 429 `rate_limited`.

### Dozvola za nastavak

Runda sme da se nastavi posle pada samo jednom, i samo uz dozvolu koju je izdao server (I9). Od verzije 3 postoji samo jedna, `revive`, iz oživljavanja regrutom; za nju treba mreža u trenutku pada.

Telefon doda potez `[korak pada, 3, 0]` i nastavi rundu. Server dozvolu proverava kad runda stigne.

| Dozvola | Važi ako | Troši se |
|---|---|---|
| `revive` | oživljavanje je u stanju `ready`, otvoreno je za taj `runId` i taj korak pada | u događaju koji prihvata rundu |

- Prihvatanje runde i potrošnja dozvole su jedan događaj. Druga runda sa istom dozvolom zatiče je potrošenu.
- **Dozvola koja je jednom stigla do `ready` ne ističe.** Vezana je za svoju rundu i čeka njeno prvo prihvatanje, ma koliko runda kasnila. Rok od 600 s važi samo za put do `ready`.
- Dozvole pripadaju događaju u kom su nastale. Posle reseta dozvola iz starog događaja više ne važi.

### Oživljavanje regrutom

Stanja: `open` → `claimed` → `ready` → `used`. Iz `open` i `claimed` prelazi se u `expired` 600 s posle otvaranja. Unazad se ne ide.

**1. `POST /api/revive`** · šalje igrač koji je pao.

```json
{ "reviveId": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10", "nick": "Kodee-4821", "runId": "5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f", "round": { "epoch": 1, "hour": 495922, "variant": 0, "seed": 1830492211, "simVersion": 1, "packId": "kotlin", "packHash": "3f9a1c2e", "configHash": "b71d04aa", "sig": "9c1f0a…" }, "atStep": 3120, "height": 640 }
```

`round` je opis runde koja je u toku. Server mu proveri potpis i oživljavanje veže za događaj iz `round.epoch`.

Odgovor 200:

```json
{ "reviveId": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "state": "open", "joinUrl": "https://hakaton.autoservisx.rs/?r=c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "expiresInSec": 600 }
```

Greške: 422 `bad_signature` · 422 `old_event` (opis runde je od pre reseta) · 422 `revive_disabled` · 422 `revive_limit` (za tu rundu već postoji drugo oživljavanje) · 429.

Telefon rundu u toku čuva kod sebe: opis runde, poteze do pada, korak pada i `reviveId`. Posle osvežavanja stranice stanje obnavlja funkcijom `restore` (odeljak 10).

**2. `GET /api/revive/{reviveId}`** · telefon igrača koji je pao pita na 2 s, samo dok je ekran za oživljavanje otvoren.

```json
{ "reviveId": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "state": "claimed", "byNick": "Kodee-9077", "expiresInSec": 512 }
```

`byNick` je `null` u stanju `open`. `expiresInSec` je `null` u stanjima `ready` i `used`, a 0 u stanju `expired`. Greška: 404 `not_found`.

**3. `POST /api/revive/{reviveId}/claim`** · šalje regrut čim otvori `joinUrl`.

```json
{ "playerId": "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b", "nick": "Kodee-9077" }
```

Odgovor 200:

```json
{ "reviveId": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "state": "claimed", "forNick": "Kodee-4821" }
```

Telefon se javlja kao regrut samo ako je svoj identitet napravio pod bravom browsera (odeljak 11). Telefon bez te brave ne šalje ovaj zahtev: igra mu se otvara normalno, a poziv ostaje otvoren za nekog drugog.

Regrut je identitet koji nema nijednu prihvaćenu rundu i nikad ranije nije bio regrut. Svoje jedino pravo da bude regrut troši ovde, i kad poziv posle istekne. Identitet je ono što telefon čuva u svom browseru: garancija je „jednom po sačuvanom identitetu", a ne po fizičkom uređaju.

Greške: 422 `self_revive` · 422 `not_new` · 422 `revive_taken` (drugi regrut je već tu) · 422 `revive_expired` · 422 `old_event` · 404. Ako regrut dobije grešku, igra mu se otvara normalno.

**4. `POST /api/revive/{reviveId}/ready`** · šalje regrut kad u svojoj rundi preživi 900 koraka, to jest 15 s.

```json
{ "playerId": "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b", "round": { "epoch": 1, "hour": 495922, "variant": 0, "seed": 1830492211, "simVersion": 1, "packId": "kotlin", "packHash": "3f9a1c2e", "configHash": "b71d04aa", "sig": "9c1f0a…" }, "steps": 900, "inputs": [ [0, 1, 512], [200, 1, 300] ] }
```

Server traži da je oživljavanje u stanju `claimed`, da je `playerId` isti onaj koji se javio u koraku 3, i da oživljavanje i opis regrutove runde pripadaju tekućem događaju. Zatim ponovi tih 900 koraka; regrut mora da bude živ na kraju.

Odgovor 200:

```json
{ "reviveId": "c2f09a8b-1d3e-4f5a-9b7c-6d5e4f3a2b1c", "state": "ready" }
```

Greške: 422 `not_claimed` (stanje nije `claimed`) · 422 `not_your_revive` (drugi `playerId`) · 422 `not_alive` (sme ponovo, sa novom rundom) · 422 `revive_expired` · 422 `old_event` (oživljavanje ili regrutova runda su od pre reseta) · 422 `bad_signature` · 409 `version_mismatch` · 404.

**5. Nastavak.** Telefon igrača koji je pao vidi `ready`, odbroji 3-2-1, doda potez `[3120, 3, 0]` i nastavi. Kad se runda završi, šalje je sa `"permit": { "kind": "revive", "id": "…" }`. Server tada prevodi oživljavanje u `used`.

**Reset događaja.** Oživljavanja pripadaju događaju iz svog opisa runde.

| Stanje u trenutku reseta | Šta biva |
|---|---|
| `open` ili `claimed` | Oživljavanje se završava: prelazi u `expired`. Javljanje na njega i prelaz u `ready` posle toga dobijaju 422 `old_event` |
| `ready` | Dozvola i dalje važi za svoju rundu, koja i sama pripada starom događaju |
| `used` | Ništa se ne menja |

Ponovljen zahtev koji je prihvaćen pre reseta dobija svoj prvobitni odgovor i posle njega. Brojači regruta se vode po događaju.

## 7. Stranica za iPad

**`GET /api/tablet`** · zaglavlje `X-Display-Key`. Stranica čita jednom u sekundi i ništa ne pamti (I5).

```json
{
  "v": 18377,
  "verifyMode": "replay",
  "event": { "name": "Hakaton 2026", "prizes": "Kodee za rekord sata" },
  "joinUrl": "https://hakaton.autoservisx.rs/",
  "hour": { "hour": 495922, "label": "10:00–11:00", "closesInSec": 1740 },
  "bank": { "required": true, "symbols": 10, "code": [3, 0, 5], "changesInSec": 41 },
  "tower": [ { "nick": "Kodee-4821", "height": 412 } ],
  "table": [ { "rank": 1, "nick": "Mika", "height": 1290, "verify": "replay" } ],
  "recruiters": [ { "rank": 1, "nick": "Kodee-4821", "count": 3 } ],
  "record": { "nick": "Mika", "height": 1290, "verify": "replay" },
  "stats": { "playingNow": 12, "playersThisHour": 57 }
}
```

- `v` raste kad se promeni bilo šta osim dva polja `InSec`.
- `verifyMode` je `replay` ili `lenient`. Uz `lenient` stranica pokazuje da nove rezultate server samo prima. Red tabele čiji `verify` nije `replay` stranica označava.
- `table` i `record` su tabela tekućeg sata po pravilima iz odeljka 4; `table` ima najviše 10 redova.
- `tower`: igrači čiji je položaj stigao u poslednjih 6 s, najviše 50.
- `recruiters`: najviše 5. Broji oživljavanja tekućeg događaja koja su stigla do `ready`, po igraču koji je pao. Pri istom broju je ispred onaj koji je do njega stigao ranije.
- Sakriveni igrači se ne pojavljuju nigde.
- **Bez veze:** stranica drži poslednju sliku i pokaže oznaku da veze nema. Ako slike još nema, jer prvo čitanje nije uspelo, pokazuje samo „Povezivanje" i pokušava dalje. Nikad ne ostaje prazna.

Greška: 401 `unauthorized`.

Ključ prikaza stranica dobija iz adrese `…/tablet/#k={ključ}`, koju daje panel operatera, i čuva ga kod sebe. Deo adrese posle `#` ne putuje na server.

**Od verzije 5:** svaki link za iPad ima svoj ključ, HMAC-SHA256(`EVENT_SECRET`, „display-key:" + ID linka), prva 32 hex znaka; ID je 32 nasumična hex znaka. Važi samo ključ linka koji nije opozvan. `DISPLAY_KEY` i ključ verzije 4 („display-key:v1") ne važe. Opozvan link dobija 401 već pri sledećem čitanju, i stranica tada sklanja i poslednju sliku.

## 8. Panel operatera

**Pristup (verzija 5).** U panel ulazi admin, prijavom preko Google-a (odeljak 8a). Prijava je kolačić `op_session` (`HttpOnly; SameSite=Lax; Path=/api/op/`, uz `Secure` na https) koji šalje browser; panel ne šalje zaglavlje `Authorization`. Svaka putanja panela traži važeću prijavu admina koji je i dalje na spisku. Bez nje je odgovor 401 `unauthorized`, i za ponovljenu komandu: pristup se proverava pre sačuvanog ishoda. POST i PUT sa kolačićem moraju da nose `Origin` jednak `PUBLIC_URL`, inače 403 `origin`.

**Izuzetak za alate** (odluka člana, task 10): `Authorization: Bearer {OPERATOR_KEY}` važi samo na `GET /api/op/state` i `GET /api/op/export`, samo za čitanje. Stanje tada ne sadrži `me` ni `tabletLinks`, a `tabletUrl` je `null`. Ključ ne dobija nijedan čovek; ostaje u `.env` zbog alata za proveru i zbog vraćanja na verziju 4. Mašinsko čitanje ništa ne upisuje, ni `hour_final`: dospeo `hour_final` upisuje prvi sledeći zahtev koji nije mašinsko čitanje (odeljak 12). Do tada mašinski pogled za taj sat pokazuje dobitnika izračunatog isto kao što će ga `hour_final` upisati.

**`GET /api/op/state`**

```json
{
  "settings": { "eventName": "Hakaton 2026", "prizes": "Kodee za rekord sata", "difficulty": 2, "packId": "kotlin", "reviveEnabled": true, "bankRequired": true },
  "packs": [ { "packId": "kotlin", "title": "Kotlin" } ],
  "me": { "email": "admin@example.com", "owner": true },
  "tabletLinks": [ { "id": "9f1c0b2e4d6a8c0e1f3a5b7d9e0c2a4b", "label": "booth", "url": "https://hakaton.autoservisx.rs/tablet/#k=4f3e2d1c" } ],
  "tabletUrl": "https://hakaton.autoservisx.rs/tablet/#k=4f3e2d1c",
  "stats": { "playersTotal": 143, "runsTotal": 911, "runsThisHour": 96, "recruitsTotal": 31, "banksThisHour": 22, "mismatches": 0, "notReplayed": 1, "lateRuns": 2, "playingNow": 12, "rejectedSinceStart": 4 },
  "hours": [
    { "hour": 495921, "label": "09:00–10:00", "final": true, "winner": { "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10", "nick": "Mika", "height": 1290 }, "top": { "nick": "Mika", "height": 1290, "verify": "replay" } },
    { "hour": 495922, "label": "10:00–11:00", "final": false, "winner": null, "top": { "nick": "Jana", "height": 900, "verify": "bounds" } }
  ],
  "server": { "epoch": 1, "simVersion": 1, "contractVersion": 1, "verifyMode": "replay", "startedSecAgo": 512, "restarts": 5, "events": 2210 }
}
```

`hours` su tekući sat i do jedanaest prethodnih sati tekućeg događaja, od najstarijeg. `winner` je dobitnik iz događaja `hour_final` (odeljak 4); `null` dok sat nije konačan ili kad dobitnika nema. `top` je prvi red tabele tog sata kako se sada prikazuje, ili `null`. Da li je prvi red rezultat koji je server izračunao, čita se iz `top.verify`. `winner` i `top` mogu da se razlikuju iz dva razloga: prvi red nije ponovljena runda, ili je operater posle granice sata sakrio igrača. Zapisani dobitnik ostaje isti u oba slučaja.

| Polje | Odakle | Posle restarta |
|---|---|---|
| `playersTotal`, `runsTotal`, `runsThisHour`, `recruitsTotal`, `banksThisHour`, `mismatches`, `notReplayed`, `lateRuns` | iz tabele događaja, za tekući događaj | isto kao pre |
| `restarts`, `events`, `epoch` | iz tabele događaja | isto kao pre; `restarts` veći za jedan |
| `hours` | iz tabele događaja; `winner` iz događaja `hour_final` | isto kao pre |
| `playingNow` | iz položaja u poslednjih 6 s | kreće od nule |
| `rejectedSinceStart` | brojač u memoriji; odbijena radnja ne ostavlja događaj | kreće od nule |
| `startedSecAgo` | sat procesa | kreće od nule |

`notReplayed` broji runde čiji `verify` nije `replay`.

**`GET /api/op/players`** daje igrače tekućeg događaja, da operater može da izabere jednog.

```json
{ "players": [ { "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10", "nick": "Mika", "hidden": false, "runs": 9, "best": { "height": 1290, "verify": "replay" }, "bestReplay": 1290 } ] }
```

`best` je najviša prihvaćena runda igrača u tekućem događaju, sa načinom provere; pri istoj visini uzima se runda sa manjim rednim brojem događaja. `bestReplay` je visina njegove najviše runde koju je server ponovio, ili `null`.

**`PUT /api/op/settings`** · šalje se svih šest podešavanja. `difficulty` je 1, 2 ili 3.

```json
{ "changeId": "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", "settings": { "eventName": "Hakaton 2026", "prizes": "Kodee za rekord sata", "difficulty": 3, "packId": "kotlin", "reviveEnabled": true, "bankRequired": false } }
```

Odgovor 200:

```json
{ "changeId": "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", "settings": { "eventName": "Hakaton 2026", "prizes": "Kodee za rekord sata", "difficulty": 3, "packId": "kotlin", "reviveEnabled": true, "bankRequired": false }, "configHash": "c40e19b2" }
```

Runde koje su već u toku ostaju pri svom opisu runde i primaju se. Greške: 400 `invalid` · 422 `unknown_pack`.

**`POST /api/op/reset`** počinje nov događaj: tabele i statistika kreću od nule, a `epoch` raste. Ništa se ne briše iz tabele događaja.

```json
{ "changeId": "1b2c3d4e-5f60-4718-892a-3b4c5d6e7f80" }
```

Odgovor 200:

```json
{ "changeId": "1b2c3d4e-5f60-4718-892a-3b4c5d6e7f80", "status": "reset", "epoch": 2 }
```

**`POST /api/op/hide`** sakriva ili vraća jednog igrača, po `playerId`. Sakrivanje prati igrača i kad promeni nadimak.

```json
{ "changeId": "2c3d4e5f-6071-4829-9a3b-4c5d6e7f8091", "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10", "hidden": true }
```

Odgovor 200:

```json
{ "changeId": "2c3d4e5f-6071-4829-9a3b-4c5d6e7f8091", "playerId": "a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10", "hidden": true }
```

Greška: 404 `not_found`.

## 8a. Prijava admina, admini i linkovi za iPad (verzija 5)

Prijava je Google OpenID Connect tok sa kodom, koji vodi server: `state`, PKCE (`S256`) i `nonce`; opseg `openid email`. ID token stiže direktno sa Google-ove adrese za razmenu, preko HTTPS-a, uz tajnu klijenta, pa se potpis ne proverava, a proveravaju se `iss`, `aud`, `exp` i `nonce`. Ulazi samo adresa za koju je Google autoritativan (`@gmail.com`, ili `hd` jednak domenu imejla, uz `email_verified`) i koja je na spisku admina. Pri prvom ulasku admin se vezuje za Google `sub`; drugi Google nalog sa istom adresom posle toga ne ulazi.

| Putanja | Ko | Šta |
|---|---|---|
| `GET /api/op/login` | svako | 302 ka Google-u; kolačić `op_login` (rok 10 min). 429 `busy` kad čeka 100 započetih prijava (istekle se prvo brišu) |
| `GET /api/op/callback?code&state` | svako | `state` iz kolačića i iz baze, jednokratno; razmena koda; provere iznad. Uspeh: kolačić `op_session` (12 h) i 302 na `/operator/`. Neuspeh: 302 na `/operator/#login=denied`, razlog samo u dnevniku servera |
| `GET /api/op/dev-login` | samo van produkcije, bez Google podešavanja | prijava za `OWNER_EMAIL` (podrazumevano `dev@localhost`); u produkciji 404 |
| `POST /api/op/logout` | admin | `{}` → `{ "status": "signed_out" }` |
| `GET /api/op/admins` | admin | `{ "admins": [ { "email": "…", "owner": true, "signedIn": true } ] }` |
| `POST /api/op/admins` | admin | `{ "email": "ana@example.com" }` → `{ "email": "ana@example.com", "owner": false }`; 400 `invalid` za adresu koja nije adresa. Ponovno dodavanje ne menja ništa |
| `POST /api/op/admins/remove` | admin | `{ "email": "…" }` → `{ "email": "…", "removed": true }`; 409 `owner` za prvog admina; 404 `not_found`. Brisanje briše i sve prijave tog admina, u istoj transakciji |
| `POST /api/op/links` | admin | `{ "label": "MacBook" }` (1–40 znakova) → `{ "id": "…", "label": "MacBook", "url": "…/tablet/#k=…" }` |
| `POST /api/op/links/revoke` | admin | `{ "id": "…" }` → `{ "id": "…", "revoked": true }`; 404 `not_found` |

Admini, prijave, prijave na čekanju i linkovi su u posebnim tabelama iste baze (`meta`, `admins`, `sessions`, `login_pending`, `tablet_links`), nikad u tabeli događaja; izvoz ih ne sadrži, a reset događaja ih ne dira. Ovo nisu komande iz odeljka 1: nemaju `changeId` i ne idu u tabelu događaja. Prvi admin (`OWNER_EMAIL`) upisuje se jednom; start sa drugom vrednošću nad istom bazom se odbija. Pri prvom startu server napravi jedan link, „booth"; posle opoziva svih linkova novi se ne pravi sam.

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

Primer iznad je ceo ispravan paket.

| Polje | Pravilo |
|---|---|
| `packId` | mala slova, cifre i `-`; isto kao ime fajla |
| `pairs` | 1 do 20 parova. Koliko ih treba za dobru rundu određuje `docs/dizajn.md`. Redosled je deo paketa: promena redosleda menja `packHash` |
| `id` | jedinstven u paketu; mala slova, cifre i `-` |
| `enemy.icon` | ime sličice iz skupa koji određuje `docs/dizajn.md` |
| `enemy.label` | najviše dve reči i 12 znakova |
| `right`, stavke u `traps` | bar jedno od `chip` (najviše 6 znakova) i `icon` |
| `traps` | jedna ili dve zamke; `why` do 80 znakova |
| `fixed` | ispravljen primer, do 24 znaka |
| `ask` | pitanje za čoveka sa štanda, do 60 znakova |

Simulacija iz paketa čita samo `PackShape` (odeljak 10). Tekstovi i sličice su za prikaz.

## 10. Simulacija prema ostalima

`sim/` izvozi ovo i ništa drugo ne sme da se uvozi iz njega:

```ts
export const SIM_VERSION: number;

export type Input = readonly [step: number, kind: number, value: number];
export interface RoundRef { seed: number; simVersion: number }
export interface PackShape { trapsPerPair: readonly number[] }   // one entry per pair, in pack order
export type SimConfig = Readonly<Record<string, number>>;         // integers only
export interface Result { height: number; hash: string; steps: number; alive: boolean; fellAtStep: number | null }
export interface View { readonly step: number; readonly height: number; readonly alive: boolean }

export function shapeOf(pack: unknown): PackShape;
export function configFor(difficulty: 1 | 2 | 3): SimConfig;
export function maxHeight(steps: number, config: SimConfig): number;

export function createRun(round: RoundRef, shape: PackShape, config: SimConfig): Run;
export function step(run: Run, inputsForThisStep: readonly Input[]): void;
export function view(run: Run): View;
export function result(run: Run): Result;

export function replay(round: RoundRef, shape: PackShape, config: SimConfig, inputs: readonly Input[], steps: number, canContinue: boolean): Result;
export function restore(round: RoundRef, shape: PackShape, config: SimConfig, inputs: readonly Input[], steps: number): Run;
```

- `Run` je neproziran: van `sim/` se samo prosleđuje.
- `shapeOf` pravi `PackShape` iz pročitanog paketa: za svaki par broj njegovih zamki.
- `replay` zove server za svaku rundu. `canContinue` kaže da li potez vrste 3 važi; kad je `false`, runda se završava na mestu pada, a `Result` nosi visinu i korak pada.
- `restore` vraća rundu u stanju posle `steps` koraka. Telefon ga zove kad obnavlja rundu u toku: `restore(...)`, zatim `view(run)` za crtanje i `step(run, ...)` za sledeći korak.
- `configFor` daje `config.sim` za izabranu težinu. Zove ga server.
- `maxHeight` je najveća visina moguća za dati broj koraka u ovoj verziji simulacije.
- `View` ima bar tri navedena polja. Ostala polja za crtanje dodaje `sim/`, a čita ih samo `client/src/game/`; oba foldera imaju istog vlasnika, pa ta polja nisu deo ovog ugovora.

## 11. Čuvanje na telefonu

Ključevi u `localStorage`. Jedan vlasnik po ključu.

**Nijedan ključ nije lista koja se čita, menja i piše.** Igra može da bude otvorena u dve kartice istog browsera, i tada bi jedna kartica pregazila upis druge. Zato svaka sačuvana komanda, svaka runda u toku i svaka dozvola ima svoj ključ. Ključ se upiše jednom i obriše jednom. Komanda se briše samo kad je potvrđena ili konačno odbijena. Koje komande čekaju saznaje se prolaskom kroz ključeve sa prefiksom.

| Ključ | Sadržaj | Vlasnik |
|---|---|---|
| `game.player` | `playerId` | `client/src/net/` |
| `game.nick` | poslednji poznat nadimak | `client/src/net/` |
| `game.round` | poslednji odgovor na `GET /api/round` | `client/src/net/` |
| `game.pack.{packHash}` | paket | `client/src/net/` |
| `game.cmd.{ključ radnje}` | jedna komanda koja čeka: putanja i telo | `client/src/net/` |
| `game.frozen.{runId}` | runda u toku koja čeka oživljavanje | `client/src/hall/` |
| `game.displayKey` | ključ prikaza | `tablet/` |
| `game.opKey` | ključ operatera | `operator/` |

**`game.player` u dve kartice.** Čitanje ključa i pravljenje identiteta, ako ga nema, izvršava se pod bravom `navigator.locks.request("game.player", …)`. Kartica ne šalje nijedan zahtev dok iz brave ne izađe sa identitetom. Tako dve kartice otvorene u istom trenutku dobijaju isti `playerId` pre prve upotrebe.

Ako browser nema `navigator.locks`, kartica koja ne nađe ključ napravi `playerId`, upiše ga, pročita ključ ponovo i koristi ono što u njemu piše. U tom slučaju dve kartice otvorene u istom trenutku mogu jednom da pošalju dva različita identiteta. Takav telefon zato igra normalno, ali se ne javlja kao regrut (odeljak 6). Tako pravilo „jednom po sačuvanom browseru" važi i za njega.

## 12. Server iznutra, koliko treba alatima

Jedna tabela, u koju se samo dodaje (I4):

| Kolona | Sadržaj |
|---|---|
| `id` | redni broj, raste za jedan |
| `ts` | vreme servera u milisekundama |
| `type` | vrsta događaja |
| `key` | ključ radnje iz odeljka 1; jedinstven; `null` za događaje bez radnje |
| `epoch` | događaj kome pripada |
| `body` | za komandu telo zahteva; za događaj bez komande sadržaj iz tabele ispod |
| `outcome` | `{ "status": 200, "body": { … } }`; `null` za događaje bez komande |

**Događaji komandi:** `player_named` · `run_accepted` · `banked` · `revive_opened` · `revive_claimed` · `revive_ready` · `settings_changed` · `event_reset` · `player_hidden`. Prelaz oživljavanja u `used` stoji u `run_accepted`.

**Događaji bez komande** imaju `key: null` i `outcome: null`, a u `body` nose ovo:

| `type` | Kada se upisuje | `body` |
|---|---|---|
| `server_started` | pri svakom pokretanju procesa | `{ "simVersion": 1, "verifyMode": "replay" }` |
| `config_issued` | prvi put kad server izda opis runde sa tim `configHash` | `{ "configHash": "b71d04aa", "config": { … ceo `config` iz odeljka 3 … } }` |
| `pack_seen` | prvi put kad server izda opis runde sa tim `packHash` | `{ "packId": "kotlin", "packHash": "3f9a1c2e", "shape": { "trapsPerPair": [1] } }` |
| `hour_final` | za sat u kom je bilo bar jedne runde: u prvom koraku obrade na granici sata ili posle nje, pre same komande; ako je server tada bio ugašen, pri pokretanju, pre prvog zahteva. Najviše jedan po događaju i satu | `{ "hour": 495921, "winner": { "playerId": "a3c1…", "nick": "Mika", "height": 1290, "runId": "5b0e…" } }`; `winner` je `null` kad dobitnika nema |

Iz `config_issued` i `pack_seen` nezavisan čitač za svaku rundu nalazi tačno ona podešavanja i onaj oblik paketa koje navode `configHash` i `packHash` u njenom opisu runde.

**`GET /api/op/export`** · traži prijavu admina ili mašinski ključ `OPERATOR_KEY` (odeljak 8). Odgovor je `Content-Type: application/x-ndjson`: jedan JSON objekat po redu, redom po `id`, svaki red završen znakom novog reda. Prazan izvoz je 200 sa telom od nula bajtova.

U primeru je sat 495922 počeo u trenutku `ts` = 1785319200000, a runda je stigla 42 s kasnije.

```
{"id":1,"ts":1785319200000,"type":"server_started","key":null,"epoch":1,"body":{"simVersion":1,"verifyMode":"replay"},"outcome":null}
{"id":2,"ts":1785319201500,"type":"config_issued","key":null,"epoch":1,"body":{"configHash":"b71d04aa","config":{"difficulty":2,"reviveEnabled":true,"bankRequired":true,"bankSymbols":10,"sim":{"speedStart":180,"speedMax":520}}},"outcome":null}
{"id":3,"ts":1785319201501,"type":"pack_seen","key":null,"epoch":1,"body":{"packId":"kotlin","packHash":"3f9a1c2e","shape":{"trapsPerPair":[1]}},"outcome":null}
{"id":4,"ts":1785319242113,"type":"run_accepted","key":"run:5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f","epoch":1,"body":{"runId":"5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f","playerId":"a3c1e0d2-7b1f-4c55-9d3e-0f6a2b8c4d10","nick":"Kodee-4821","round":{"epoch":1,"hour":495922,"variant":0,"seed":1830492211,"simVersion":1,"packId":"kotlin","packHash":"3f9a1c2e","configHash":"b71d04aa","sig":"9c1f0a…"},"steps":4980,"inputs":[[0,1,512],[37,1,640]],"claim":{"height":842,"hash":"5d41402a"}},"outcome":{"status":200,"body":{"runId":"5b0e6f1a-93c2-4d7e-8a10-2f3b4c5d6e7f","status":"accepted","height":842,"verify":"replay","mismatch":false,"permitUsed":false,"epoch":1,"hour":495922,"onTable":false,"why":"needs_bank"}}}
```

Iz ovoga nezavisan čitač dobija svaku potvrđenu rundu, njen ishod, redosled, i podešavanja i oblik paketa sa kojima je odigrana.

**`GET /healthz`** ne traži ključ:

```json
{ "ok": true, "simVersion": 1, "contractVersion": 3, "commit": "3f8893d", "startedSecAgo": 512, "events": 2210 }
```

`commit` (verzija 2) je doslovno vrednost promenljive `APP_VERSION`, koju image dobija pri gradnji (`--build-arg VERSION=`). Alat za objavu iz taska 03 prihvata novu verziju tek kad javna adresa vrati baš taj `commit`.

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
| Rezervni režim provere | `VERIFY_MODE` je uvek `replay`; server ne pravi `lenient`. Tada je `verify` uvek `replay` ili `none`, greška `impossible` se ne javlja, a `maxHeight` se ne koristi. Pravi se samo ako provera P5 pokaže da se simulacija razilazi | sve ostalo |
| Izazov i „duh" | nisu u verziji 1 ugovora | — |

## 14. Šta ugovor čeka od taska 02

- Šta znače vrednosti poteza MOVE i brojevi moći.
- Šta je tačno visina koju igrač vidi.
- Kod za upis: odgovoreno u verziji 3. Tri cifre od 0 do 9, `bankSymbols` je 10.
- Skup imena sličica za pakete, i koliko parova paket treba da ima.

Nijedan odgovor ne menja oblik poruka u ovom fajlu.

## Dnevnik izmena

| Verzija | Datum | Šta |
|---|---|---|
| 1 | 2026-12-06 | Prvi nacrt |
| 1, nacrt 2 | 2026-12-06 | Posle falsifier-a: sačuvan ishod se vraća pre provera po trenutnim pravilima · runda sa starom verzijom, od pre reseta ili zakasnela se potvrđuje · način provere se pamti uz rundu · 408 se ponavlja; računa se samo odgovor sa našim zaglavljem · jedan ključ po komandi na telefonu · 6000 poteza i 128 KB |
| 1, nacrt 3 | 2026-12-06 | Posle prvog kruga pregleda: ključ radnje sadrži vrstu komande · promena nadimka ima `changeId`, a runde i položaji više ne menjaju nadimak · `restore`, `shapeOf`, `PackShape` i `View` u interfejsu simulacije · izvoz je NDJSON, sa primerom · pravila za tabelu sata, izjednačenje i rekord · tabela „šta server radi sa rundom"; `verify` ima i vrednost `none`; `why` ima `old_version` i `permit_invalid` · pristup se proverava pre sačuvanog ishoda · dozvola u stanju `ready` ne ističe · jedna runda donosi najviše jedan život · otvaranje oživljavanja nosi opis runde · sakrivanje po `playerId`; `GET /api/op/players` · poreklo svakog polja statistike · adresa u primerima nije goli domen; `Cache-Control: no-store` |
| 1, nacrt 4 | 2026-12-06 | Posle drugog kruga pregleda: sadržaj događaja `config_issued`, `pack_seen` i `hour_final`, sa primerima u izvozu; vreme u primeru usklađeno sa satom · ocena runde je odvojena od mesta na tabeli · tabela je konačna 120 s posle kraja sata; dobitnik sata se bira samo među ponovljenim rundama i pamti se · `verify` uz `me` i u panelu; `hours` u stanju panela · vrsta poteza se tumači samo za rundu iste verzije · reset završava oživljavanja u stanjima `open` i `claimed` · identitet se pravi pod bravom · promene nadimka važe redom prijema |
| 4 | 2026-12-06 | Task 05, Lukina odluka (oko 07:45, posle prve objave igre: „malo laguje … povecaj 6000 na 36000"): `MAX_INPUTS` 36000, snimač upisuje MOVE u svakom koraku (`MOVE_EVERY_STEPS` = 1), telo `/api/run` do 640 KB, telo `/api/revive/{reviveId}/ready` do 32 KB · `SIM_VERSION` se ne menja: učestalost poteza ne menja simulaciju |
| 3 | 2026-12-06 | Task 04, po Lukinoj odluci u tasku 02 (oko 04:05 i 04:08; `decisions.md`, „Bez dodatnog života; kod za upis su cifre"): nema dodatnog života, pa nema `lives`, dozvole `life`, polja `life` u odgovoru na upis ni ključa `game.life.*`; nastavak posle pada samo uz oživljavanje · `bankSymbols` je 10, kod su tri cifre |
| 2 | 2026-12-06 | Task 04, Lukina odluka B (03:34): `/healthz` vraća `commit` · stranice nose `no-cache`, a fajlovi pod `/assets/` otisak u imenu · snimač upisuje najviše jedan MOVE na šest koraka; runda na granici ima `alive: true`. Uz to: zaglavlja i na `/healthz`; nadimak „slova" znači latinicu sa našim slovima i ćirilicu (`contract/`, `NICK_PATTERN`) |
| 5 | 2026-12-06 | Task 10 (kaludev, odluke u `decisions.md`): prijava admina preko Google-a umesto ključa operatera; kolačić prijave; admini i linkovi za iPad (odeljak 8a); `OPERATOR_KEY` samo za čitanje stanja (mašinski pogled) i izvoza; `tabletUrl` može da bude `null`, uz `me` i `tabletLinks`; ključ prikaza po linku, a `DISPLAY_KEY` i ključ v4 ne važe. |
| 1, nacrt 5 | 2026-12-06 | Posle trećeg kruga pregleda: jedna granica sata za rundu, upis i dobitnika, sa strogim poređenjem; `hour_final` se upisuje pre prve radnje na granici ili posle nje · sakrivanje posle granice ne menja dobitnika · izjednačenje za `me` i `best` · telefon bez brave browsera se ne javlja kao regrut · rezervni režim je na spisku onoga što sme da se iseče |
