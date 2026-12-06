# Arhitektura

**Stanje:** nacrt 5, 2026-12-06, posle falsifier-a i tri kruga pregleda; od tada vlasnik je task 04, koji je promenio samo bazni image (odeljak 1). Ugovor je u `docs/ugovor.md`.

Nivo dokaza uz svaku odluku: **A** ugovor ili standard · **H** odluka tima · **1** izvršena provera · **2** zvanična dokumentacija · **3** istraživanje · **4** nezavisna kritika drugog modela · **5** obrazloženje bez provere.

## U pet rečenica

Igra se cela vrti na telefonu, a server ništa ne veruje telefonu na reč: iz semena i zapisa poteza sam ponovi rundu i sam izračuna visinu. Ista simulacija, čist TypeScript bez sata i slučajnosti, služi za igru, za proveru na serveru i za nastavak zamrznute runde. Telefon svaku radnju čuva dok je server ne potvrdi i šalje je ponovo pod istim ID-jem, a server isti ID prima najviše jednom. Server potvrđuje tek pošto je događaj trajno upisan u tabelu u koju se samo dodaje, pa sve potvrđeno preživljava `kill -9`. Zato su loš Wi-Fi, pad servera i rad bez mreže za telefon isti slučaj, i pokriva ih isti mehanizam.

```mermaid
flowchart LR
  subgraph Telefon
    UI[Canvas i ekrani] --> SIM1[sim/]
    UI --> RED[komande koje čekaju, u čuvanju telefona]
    SW[service worker: dodatak]
  end
  subgraph Server["Node proces u Docker kontejneru"]
    API[HTTP API] --> SIM2[sim/ ponavljanje]
    API --> ST[stanje u memoriji]
    API --> DOG[(tabela događaja, SQLite, trajni volumen)]
    DOG -. pri startu .-> ST
  end
  RED -- "HTTPS, isti ID pri ponavljanju" --> API
  IPAD[iPad: jedno čitanje u sekundi] --> API
  OP[panel operatera] --> API
```

## Invarijante

Na ove tvrdnje se oslanjaju svi taskovi izrade. Pregled i testovi ih proveravaju po broju.

| # | Invarijanta |
|---|---|
| I1 | **Potvrđeno preživljava.** Odgovor 2xx na komandu šalje se tek pošto je njen događaj trajno upisan. |
| I2 | **Najviše jednom.** Jedan ID radnje daje najviše jedan događaj. Ponovljen isti zahtev dobija isti sačuvani ishod. Isti ID sa drugačijim sadržajem je greška 409. |
| I3 | **Ništa na reč, i poreklo se vidi.** Kad server može da ponovi rundu, rezultat je visina koju on izračuna, a visina koju javi telefon služi samo za poređenje. Kad ne može, jer je verzija simulacije druga ili radi u rezervnom režimu, uz rezultat trajno stoji da ga server nije izračunao, i to se vidi na svakom prikazu. |
| I4 | **Stanje je izvedeno.** Sve što mora da preživi restart izračunava se iz tabele događaja i ni iz čega drugog. Namerno se ne čuvaju samo položaji za kulu i brojači u memoriji; za svako polje koje server prikazuje ugovor kaže odakle potiče. |
| I5 | **Stranice bez pamćenja.** Stranica za iPad i panel operatera posle osvežavanja dobijaju sve jednim čitanjem. |
| I6 | **Simulacija je čista.** Isto seme, paket, podešavanja i potezi daju isti ishod u svakom browseru i na serveru. |
| I7 | **Dodaci su dodaci.** Bez service worker-a, Wake Lock-a i trajnog čuvanja igra se i dalje igra i šalje rezultat dok je stranica otvorena. |
| I8 | **Tuđ tekst je tekst.** Nadimak ima ograničenu dužinu i skup znakova i prikazuje se isključivo kao tekst. |
| I9 | **Nastavak samo uz dozvolu servera.** Runda se nastavlja posle pada samo uz dozvolu koju je izdao server i koja se troši jednom. |
| I10 | **Potvrda i tabela su odvojene.** Svaka ispravno poslata runda dobija potvrdu i ostaje zapisana. Na tabelu sata ulazi samo ona koja je proverena po pravilu koje za tabelu trenutno važi. |

## 1. Stack

**Odluka.** TypeScript svuda. Na serveru Node 22.23.5 u Docker kontejneru (`node:22.23.5-alpine`), isti image kao kontejner za kopije iz taska 03, pa oba otvaraju tabelu događaja istim SQLite-om (task 04, po nalazu falsifier-a; ranije je ovde pisalo Node 24). Lokalno radi Node 22.13 ili noviji. Jedan repo sa npm radnim prostorima: `contract/`, `sim/`, `server/`, `client/`, `tablet/`, `operator/`, `tools/`.

- Telefon: Vite, TypeScript, Canvas 2D, bez okvira za igru.
- Server: Fastify. Ulaz se proverava po opisima poruka iz `contract/`, iz kojih nastaju i tipovi za telefon i server.
- Testovi: Vitest za `sim/` i `server/`, Playwright za browser.
- Jedan proces i jedna adresa: isti proces daje igru na `/`, stranicu za iPad na `/tablet/`, panel na `/operator/` i `/api`.

**Razlog.** Ponavljanje runde traži jednu simulaciju koja radi i u browseru i na serveru. Sa jednim jezikom to je isti prevedeni kod, jedan build i najkraći put do prve verzije koja radi.

**Odbačeno.** Kotlin Multiplatform za simulaciju i server: tehnički jednako dobar na serveru, ali dva prevoda iste simulacije i teži alat na početku kritičnog puta. Kotlin na telefonu: slabiji izbor, jer Kotlin/Wasm traži WasmGC, koji Safari ima tek od decembra 2024. Dva jezika sa dve simulacije: ponavljanje ne bi bilo moguće.

**Dokaz.** H: Luka, 2026-12-06 00:50, „Biram typescript". 4: oba modela nezavisno preporučuju isto. 5: procena vremena.

## 2. Istina o rezultatu

**Odluka.** Server ponavlja rundu i njegova visina je rezultat (I3).

1. Zapis runde nosi opis runde koji je izdao server: seme, sat, verziju simulacije, otisak paketa i otisak podešavanja, sa potpisom servera. Telefon seme nikad ne izmišlja. Server opis ne pamti, nego mu proveri potpis, pa i ovo preživljava restart bez upisa. Podrazumevano svi u istom satu dobijaju isto seme; `docs/dizajn.md` može da traži više staza po satu bez promene ugovora.
2. **Paket i podešavanja su podaci.** Server čuva svaku verziju koju je izdao i rundu ponavlja sa onom koju runda navodi. Operater zato sme da menja težinu usred događaja.
3. **Runda sa drugom verzijom koda simulacije se ne ponavlja, ali se ne gubi** (I10). Server je potvrdi i zapiše sa javljenom visinom, bez ikakve provere visine, i sa oznakom `none`. Poteze čuva kako su stigli i ne tumači im vrstu, pa runda novije verzije sa potezom koji server ne poznaje takođe dobija potvrdu. Na tabelu ne ulazi nikad, ni u rezervnom režimu. Telefon zatim preuzima novu verziju. To pogađa samo runde koje su bile u toku ili na čekanju kad je objavljena nova verzija.
4. **Neslaganje pri istoj verziji:** upisuje se serverova visina, runda nosi oznaku `mismatch`, telefon prikaže serverov broj, a operater vidi brojač neslaganja.
5. **Uz svaki rezultat se pamti kako je proveren** (I3): `replay`, server je ponovio rundu · `bounds`, server je samo proverio da je visina moguća za taj broj koraka · `none`, server visinu nije proveravao. To preživljava restart.
6. **Prekidač `VERIFY_MODE=lenient`** je rezerva za slučaj da se simulacija razilazi, a ne možemo brzo da je popravimo. Tada server rundu iste verzije ne ponavlja, nego je prima kao `bounds`. Pravilo za tabelu je jedno i zapisano u ugovoru (odeljak 4):
   - ocena runde (visina, način provere, da li je stigla na vreme, da li je dozvola važila) određuje se jednom, kad se runda prihvati, i ne menja se. Promena režima je ne dira. Mesto na tabeli zavisi od te ocene i od dva kasnija događaja: upisa na štandu i sakrivanja igrača;
   - runda primljena kao `bounds` jeste na tabeli, ali svaki red nosi svoj način provere, i telefon, iPad i panel ga pokazuju;
   - **dobitnik sata se bira samo među rundama koje je server ponovio.** Svaki sat ima jednu granicu, kraj sata plus 120 s, i ona važi za rundu, za upis na štandu i za dobitnika. Radnja je na vreme samo ako je njeno vreme strogo pre granice. Server upiše dobitnika pre prve radnje na granici ili posle nje, pa redosled ne može da promeni ishod. Dobitnik se više ne menja, ni kad operater kasnije sakrije igrača. Panel pokazuje za svaki sat dobitnika i prvi red tabele. Tvrdnja u demou se u rezervnom režimu sužava;
   - rezervni režim se ne pravi dok provera P5 prolazi. Ugovor ga opisuje da bi postojao gotov odgovor ako P5 padne.
7. **Nastavak posle pada** nije deo ponavljanja. Server zasebno proverava dozvolu (I9). Ako dozvola ne važi, a server rundu ponavlja, runda se završava na mestu pada. Ako ne važi, a server rundu ne ponavlja, visinu pada ne može da zna, pa runda ne ulazi na tabelu.
8. **Šta tačno server vraća** za svaku kombinaciju verzije, režima i dozvole stoji u jednoj tabeli u ugovoru, odeljak 4.

**Pravila za `sim/`** (I6):

- Čist TypeScript. Ne uvozi ništa iz browsera ni iz Node-a. Ne čita sat ni slučajne brojeve.
- Korak je 1/60 s. Telefon meri stvarno vreme i poziva onoliko koraka koliko treba; simulacija stvarno vreme ne vidi. Crtanje sme da koristi razlomke, simulacija ne.
- Samo celi brojevi: položaji u delovima piksela, svaka operacija svedena na 32 bita, množenje kroz `Math.imul`. Bez `Math.sin` i srodnih funkcija.
- Sopstveni generator slučajnih brojeva sa semenom.
- Potezi su lista događaja `[korak, vrsta, vrednost]`. Simulacija čita poteze iz iste liste koja se šalje serveru.
- Paket i podešavanja su ulaz simulacije, a ne kod.
- Otisak stanja se računa na svakih 600 koraka i na kraju.
- `SIM_VERSION` je ceo broj. Ko promeni ponašanje simulacije, povećava ga. Test sa snimljenom rundom pada ako se otisak promeni, a broj nije.
- Lint na folderu `sim/` zabranjuje `Math.random`, `Date`, `performance` i funkcije sa razlomcima.
- Granice: najviše 36.000 koraka (deset minuta), najviše 6.000 poteza, zahtev do 128 KB. Najgori slučaj je 16 bajtova po potezu, to jest 96 KB. Snimač poteza na telefonu završava rundu kad stigne do bilo koje granice, pa ne postoji završena runda koja ne može da se pošalje. Prvi nacrt je dozvoljavao 20.000 poteza u 64 KB; falsifier je izmerio da već 6.000 poteza zauzima 70.148 bajtova.

**Razlog.** Uz jedan jezik ponavljanje je skoro besplatno, a daje i nastavak zamrznute runde iz zapisa i „duha". Tvrdnja „lažan rezultat ne prolazi" može da se pokaže jednim zahtevom.

**Odbačeno.** Samo provera mogućeg kao glavni put: prolazi lažan zahtev sa najvećom mogućom visinom. Čuvanje starih verzija koda simulacije na serveru: nijedan slučaj koji se ocenjuje ga ne traži. Odbijanje runde sa starom verzijom (prvi nacrt): telefon bi posle objave izgubio rundu za koju je već prikazao „sačuvano" (falsifier, nalaz 1). Rupa „javi staru verziju i izbegni ponavljanje" je zatvorena time što neproverena runda ne ulazi na tabelu.

**Svesno ne pokrivamo.** Bot koji igra savršeno i igru usporenu alatom: oba daju ispravan zapis poteza.

**Dokaz.** A: svođenje na 32 bita i `Math.imul` su određeni standardom jezika. 4: oba modela preporučuju ponavljanje. Da naš kod daje isto u Chrome-u, Safari-ju i Node-u nije dokazano; pokazuje ga provera P5 (odeljak 7).

## 3. Stanje i restart

**Odluka.** Jedna SQLite tabela događaja u koju se samo dodaje, u trajnom Docker volumenu. Stanje je u memoriji i pri startu se izračuna iz tabele (I4).

1. **Redosled za svaku komandu,** u jednom neprekinutom koraku procesa:
   1. provera oblika zahteva;
   2. pristup: za putanje panela ključ operatera. Bez njega je odgovor 401, i za radnju koja je ranije prihvaćena;
   3. da li je ključ radnje već prihvaćen. Ako jeste i telo je isto, vraća se sačuvan ishod i tu je kraj. Ovo ide pre svake provere po trenutnim pravilima igre, pa runda prihvaćena pre objave ili reseta dobija svoj prvobitni ishod i posle njih;
   4. provere po trenutnom stanju: potpis, stanje oživljavanja, dozvola;
   5. računanje (ponavljanje runde);
   6. upis jednog događaja i `COMMIT`;
   7. izmena stanja u memoriji;
   8. odgovor.

   Zato dva ista zahteva u istom trenutku ne mogu da se preteknu (I1, I2).
2. **Ključ radnje je vrsta komande i ID.** Otvaranje oživljavanja, javljanje regruta i prelaz u `ready` nose isti `reviveId`, ali tri različita ključa. Isti ključ koriste telefon i tabela događaja.
3. **Jedan događaj nosi ceo prelaz.** Prihvatanje runde i potrošnja dozvole za nastavak su isti događaj. Dve različite runde sa istom dozvolom zato ne mogu obe da je potroše: druga je u koraku 4 zatekne potrošenu (I9).
4. **Uz događaj se pamti ishod.** Ponovljen zahtev dobija isti ishod, doslovno.
5. **Pad između koraka 6 i 7 nije poseban slučaj.** Posle restarta se stanje izračuna iz tabele, pa memorija, panel operatera i nezavisno čitanje događaja pokazuju isto.
6. **Mesto čuvanja ima tri operacije:** dodaj događaj, nađi po ključu radnje, pročitaj sve. Ako ugrađeni modul `node:sqlite` zakaže u kontejneru, zamenjuje se dnevnikom u fajlu bez izmene ostatka servera. Zamena prenosi već potvrđene događaje i mora da prođe provere P2 i P3.

| Šta | Preživljava restart | Kako |
|---|---|---|
| Potvrđena runda | da | događaj `run_accepted`, sa zapisom poteza i načinom provere |
| Zamrznuta runda | da | na serveru događaji oživljavanja; na telefonu opis runde i potezi do pada |
| Kod za upis | da, bez upisa | računa se iz tajne i tekućeg minuta |
| Podešavanja operatera | da | događaj `settings_changed`; svaka verzija ostaje |
| Svaka izdata verzija podešavanja i oblik svakog izdatog paketa | da | događaji `config_issued` i `pack_seen`; zato runda može da se ponovi i posle izmene paketa ili podešavanja |
| Dozvola za nastavak koja je stigla do `ready` | da, i ne ističe | događaj `revive_ready`; čeka prvo prihvatanje svoje runde |
| Dobitnik sata | da | događaj `hour_final`, upisan pre prve radnje na granici sata ili posle nje, ili pri prvom pokretanju posle granice; najviše jedan po događaju i satu |
| Reset događaja | da | događaj `event_reset`; ništa se ne briše |
| Nadimci, upisi na štandu, iskorišćene dozvole | da | događaji |
| Položaji za kulu | ne, namerno | pune se sami za dve sekunde |
| Brojači učestalosti | ne, namerno | |

**Razlog.** SQLite daje dokazano atomski upis i sam odbija dupli ID. Oblik „samo dodaj" znači da se istina ne prepisuje: greška u računanju stanja popravlja se novom objavom, a šema se ne menja dok taskovi rade uporedo.

**Odbačeno.** Dnevnik u fajlu kao glavno čuvanje: sami bismo pisali oporavak nedovršenog reda i prepoznavanje duplikata. Tabele stanja koje se menjaju na mestu: šema bi se menjala tokom izrade, a greška u kodu bi kvarila samu istinu. Jedan fajl sa celim stanjem: upis raste sa stanjem i istorija se gubi.

**Granica tvrdnje.** Pad procesa i restart kontejnera. Nestanak struje ne tvrdimo.

**Dokaz.** 1: proba drugog modela na Node 22.23.4 sa `node:sqlite`: proces ubijen pre `COMMIT` ne ostavlja ništa, ubijen posle ostavlja tačno jedan red, a ponovljen ključ ne dodaje red. 2: `node:sqlite` je u Node-u 24 „release candidate" (dokumentacija Node-a, pročitano 2026-12-06). Nedostaje ista proba u pravom kontejneru sa volumenom: provera P3.

## 4. Loša mreža i rad bez mreže

**Odluka.** Tri vrste poruka, i svaka ima svoje pravilo.

| Vrsta | Primeri | Pravilo |
|---|---|---|
| Komanda | runda, upis na štandu, oživljavanje, nadimak | ID pravi telefon. Šalje se ponovo sa razmakom 1, 2, 4, 8, pa najviše 15 s. **Runda** se čuva na telefonu i šalje dok ne stigne odgovor, i posle zatvaranja stranice. Ostale komande se šalju samo dok je njihov ekran otvoren. Runde i položaji ne menjaju nadimak, pa zakasnela runda ne može da vrati staro ime. Dve promene nadimka važe redom kojim stignu na server. |
| Javljanje | položaj za kulu | Šalje se na 2 s. Nikad se ne ponavlja i ne ide na disk. |
| Čitanje | opis runde, tabela, stanje oživljavanja, stranica za iPad | Sme da se ponovi bilo kad. |

1. **Odgovor odlučuje sudbinu komande.** 2xx: gotovo. 408, 429, 5xx, istek vremena i greška mreže: komanda ostaje i šalje se ponovo. Ostali 4xx: komanda se briše i igrač vidi razlog. Tako jedan trajno odbijen zapis ne zadržava ostale.
   - **Računa se samo odgovor našeg servera.** Odgovor bez zaglavlja `X-Contract-Version` dolazi od nekog između: od stranice za prijavu na Wi-Fi sale, ili od Cloudflare-a i proxy-ja dok se server vraća. Telefon ga tretira kao grešku mreže, i kad je status 200 i kad je 4xx. Odgovori pod `/api` nose `Cache-Control: no-store`, da ih niko između ne sačuva.
   - **Svaka komanda ima svoj ključ u čuvanju telefona.** Nema zajedničke liste koja se čita, menja i piše, pa dve kartice istog browsera ne mogu jedna drugoj da pregaze zapis. Briše se samo komanda koja je potvrđena ili konačno odbijena.
2. **Šta igrač vidi.** „Sačuvano na telefonu, šalje se" tek kad lokalni upis uspe · „Upisano: 842" kad stigne 2xx · razlog kad stigne odbijanje. Ako telefon ne dozvoljava čuvanje: „Ne zatvaraj stranicu dok se rezultat ne pošalje".
3. **Tvrdnja za rad bez mreže.** Telefon koji je igru već otvorio može bez mreže da odigra još jednu rundu, a potvrdu dobija kad se veza vrati. Koristi poslednji opis runde koji ima. Telefon koji adresu prvi put otvara bez mreže ne može ništa. Oživljavanje i upis na štandu čekaju mrežu.
4. **Runda koja stigne kasno, posle reseta događaja ili sa starom verzijom simulacije** se prima, potvrđuje i računa u statistiku svog događaja. Na tabelu ne ulazi, a igrač vidi zašto (I10). Dozvola za nastavak koja je jednom odobrena čeka svoju rundu i ne ističe, pa igrač ne gubi nastavak zato što je rezultat čekao mrežu.
5. **Service worker je dodatak** (I7). Stranicu traži prvo sa mreže, a keš koristi kad mreže nema, pa telefon sa mrežom uvek dobije novu verziju.
6. **Čuvanje na telefonu** je `localStorage`: identitet, poslednji opis runde, komande koje čekaju i runda u toku. Zapis runde je obično 2 do 16 KB, a najviše oko 100 KB.

**Razlog.** Gledano sa telefona, loš Wi-Fi, pad servera i rad bez mreže su isti događaj: zahtev nije potvrđen. Jedan mehanizam pokriva sva tri.

**Odbačeno.** Background Sync: Safari ga nema. IndexedDB: za ovu veličinu ne donosi ništa, a asinhron je.

**Dokaz.** H: obim tvrdnje, Luka, 2026-12-06 00:38. 5: ostalo, do provera P2 i P4.

## 5. Veza sa serverom

**Odluka.** Obični HTTP zahtevi i JSON. Bez stalne veze. iPad čita jednom u sekundi, ekran za oživljavanje na dve sekunde i samo dok je otvoren, telefon javlja položaj na dve sekunde dok runda traje.

**Razlog.** Igra se cela vrti na telefonu, pa server telefonu ne mora ništa da javlja usred runde. Treba mu jedan zahtev na kraju runde i povremeno čitanje.

**Zašto ne WebSocket.** Pitanje je postavio kaludev pri čitanju ugovora.

- Na telefonu stalna veza puca pri zaključavanju ekrana, prelasku u drugu aplikaciju i promeni mreže. Zato bi nam trebali ponovno povezivanje, brojevi poruka i ponovno slanje. To je isto ono što zahtev sa ID-jem i odgovorom već daje.
- WebSocket nema potvrdu po poruci. Naše pravilo „potvrda tek posle trajnog upisa" morali bismo da gradimo preko njega.
- Restart servera sa običnim zahtevima niko ne primeti: sledeći zahtev prosto uspe. Sa stalnom vezom se svi telefoni povezuju ponovo u istom trenutku.
- Proxy i Cloudflare gase vezu koja ćuti, pa bi trebalo i redovno javljanje.
- Dobit bi bila manje kašnjenje. Ono nama ne treba nigde osim, možda, na kuli na iPad-u.

**Odbačeno.** WebSocket i SSE, iz razloga iznad. Ako kuli na iPad-u jednom zatreba glatkije kretanje, SSE samo za tu stranicu dodaje se bez promene ostalog.

**Dokaz.** 3: DR-7 i DR-8. Račun opterećenja: oko 62 zahteva u sekundi u najjačem satu, od toga 80% položaj (procena, nivo 5).

## 6. Ugovor i vlasništvo foldera

**Odluka.** Ugovor je `docs/ugovor.md`: zapis runde, sve putanje sa primerima, greške, prelazi stanja, format paketa. Isti opisi poruka postoje i kao kod u `contract/`, iz kog nastaju tipovi za telefon i server i provera ulaza na serveru. Svaki folder ima jednog vlasnika.

**Razlog.** Taskovi izrade rade uporedo na tri laptopa. Tekst sa primerima čitaju ljudi i agenti; kod u `contract/` hvata razilaženje pri prevođenju i pri prijemu zahteva.

**Odbačeno.** Samo tekst: dve strane mogu da ga pročitaju različito i to se vidi tek kad se spoje. Samo kod: članovi ga ne bi pročitali za deset minuta. Opis u posebnom formatu iz kog se generiše sve ostalo: alat više na početku kritičnog puta.

**Dokaz.** 4: proba drugog modela, koji je samo iz ugovora pisao lažni server i klijenta; u prvom krugu je našla šest mesta koja su falila, i ona su ispravljena. 5: podela foldera, preuzeta iz grafa taska 00.

| Folder | Vlasnik (task) | Napomena |
|---|---|---|
| `docs/arhitektura.md`, `docs/ugovor.md`, `contract/` | 01, zatim 04 | Izmena je izmena ugovora |
| `sim/` | 04 kostur, 05 pravila | Svaka izmena ponašanja povećava `SIM_VERSION` |
| `client/src/game/`, `client/src/ui/` | 05 | |
| `client/src/net/`, `client/src/hall/`, `client/public/sw.js`, `server/` | 06 | |
| `tablet/`, `operator/` | 07 | Čitaju samo preko `/api` |
| `content/` | 08 | Format je u ugovoru |
| `deploy/` | 03 | |
| `tools/` | 06 | Skripte provere piše model koji nije pisao server |
| `docs/dizajn.md`, `design/` | 02 | |

**Izmena ugovora.** Ko mora da menja ugovor ili tuđi folder, prvo pita Luku. Izmena ide u `docs/ugovor.md` sa novim brojem verzije ugovora i redom u dnevniku izmena na dnu tog fajla.

**Šta ugovor traži od taska 02.** Koje vrste poteza postoje i koje vrednosti nose · šta je visina · koliko sličica ima kod za upis. Ugovor to drži otvorenim: nova vrsta poteza je nov broj i nova verzija simulacije, a oblik zapisa se ne menja.

## 7. Dokazivanje

**Odluka.** Svaki deo merila „Technical Execution" ima svoj mehanizam i jednu proveru koja se pokreće komandom i koja može da padne. Tabela kaže šta merilo traži, čime to ispunjavamo i kojom proverom to pokazujemo.

**Razlog.** Merilo doslovno pita da li igra preživljava. Na to se odgovara izvršenom proverom, a ne opisom.

**Odbačeno.** Ručna proba pred demo kao jedini dokaz: ne ponavlja se i ne hvata ono što se pokvari u poslednjem satu. Alat za opterećenje sa strane: ne ume da odigra rundu pravom simulacijom, pa ne bi prošao proveru rezultata. Testovi samo za `sim/`: ne dokazuju ništa o mreži i restartu.

**Dokaz.** 5: izbor provera je obrazloženje. 4: provere P2, P3, P4, P6 i P7 su pooštrene po nalazima drugog modela. Nijedna provera još nije izvršena; izvršavaju ih taskovi 04 i 06, i tek tada tvrdnje dobijaju nivo 1.

| Deo merila | Mehanizam | Provera |
|---|---|---|
| Mnogo igrača zaredom | Jedan proces, stanje u memoriji, položaj ne ide na disk; stranica za iPad bez pamćenja (I5) | **P1.** `tools/load`: 100 igrača u isto vreme, svaki odigra 10 rundi pravom simulacijom i javlja položaj na 2 s. To je oko 1,3 runde i 50 položaja u sekundi, koliko račun daje za najjači sat. Skripta pamti svaku potvrdu. Prolaz: nijedna greška koju nismo sami izazvali, sve potvrđene runde postoje, a 95% odgovora na rundu stiže za manje od 500 ms. Granica od 500 ms je polazna i menja se posle prvog merenja. Meri vreme odgovora, memoriju pre i posle, trajanje upisa i trajanje ponavljanja najduže runde. Kroz pravi snimač poteza prolazi i najduža dozvoljena runda sa najgušćim potezima: ceo zahtev mora da stane i dobije ishod. Stranica za iPad ostaje otvorena tokom opterećenja i meri se rast memorije |
| Loš Wi-Fi | Komande sa ID-jem, čuvanje na telefonu, pravilo za odgovore (I1, I2) | **P2.** Server u probnom režimu upiše događaj pa prekine vezu bez odgovora. Zatim restart, pa dva ista zahteva u istom trenutku. Prolaz: oba odgovora nose isti ishod, telefon prikaže potvrdu, u tabeli je tačno jedan događaj. Isto za dozvolu: dva regruta za isti poziv, i dve runde sa istom dozvolom; prolaz je jedan regrut i jedan nastavak |
| Pad i restart bez gubitka | Tabela događaja, potvrda posle `COMMIT`, kontejner se sam vraća (I1, I4) | **P3.** `tools/kill`: usred opterećenja `kill -9`, pet puta, i jednom kontrolisano, tačno posle `COMMIT`, a pre izmene memorije. Posle toga `tools/verify` samostalno pročita događaje i uporedi: sve potvrđeno je tu, ničeg nema dvaput, tabela koju server prikazuje jednaka je izračunatoj, a igrač, operater i događaji pokazuju istog regruta i isto stanje dozvole |
| Rad bez mreže (bonus) | Čuvanje na telefonu, poslednji opis runde, service worker (odeljak 4) | **P4.** Playwright: učitaj, isključi mrežu, osveži, odigraj rundu, vidi „Sačuvano", uključi mrežu, vidi „Upisano", tačno jedan događaj. Zatim dve kartice istog browsera bez mreže sačuvaju po jednu rundu; posle osvežavanja obe postoje; jedna dobije 408, pa potvrdu; na kraju po jedan događaj za svaku. Zatim osnovni put bez dodataka (I7): sa isključenim čuvanjem i bez service worker-a runda se odigra i pošalje dok je stranica otvorena. Zatim dve nove kartice otvorene u istom trenutku nad praznim čuvanjem. U browseru sa bravom: obe šalju isti `playerId`. U browseru bez brave: identiteti mogu da budu dva, a nijedna kartica se ne javlja kao regrut |
| Čista arhitektura | Jedna simulacija, četiri upotrebe (I6) | **P5.** Snimljena runda sa otiscima neposredno pre i posle sudara. Isti ishod u Node-u, Chromium-u i WebKit-u kroz Playwright, uz dva ritma crtanja. Jedan promenjen potez mora da promeni ishod. Stranica `/check` radi isto u pravom Safari-ju na Mac mini-ju i javlja otisak serveru |
| Ništa na reč | Ponavljanje na serveru (I3); način provere uz svaki rezultat (I10) | **P6.** Zahtev sa lažnom visinom: server upiše svoju, brojač neslaganja poraste. Zatim svaka ćelija tabele „Šta server radi sa rundom" iz ugovora: ista i druga verzija, oba režima, sa važećom i sa već potrošenom dozvolom, uz različite visine pre i posle pada. Zatim po jedna runda pre prelaska na `lenient`, tokom i posle povratka, preko kraja sata: posle restarta svaka nosi svoj način provere, a tabela sata koji je prošao ostaje ista. Zatim dobitnik: dve istorije u kojima je prvi red tabele isti, a najbolja ponovljena runda nije; dobitnik se razlikuje i ostaje isti posle restarta. Zatim runda iste verzije sa nevažećom dozvolom i visinom iznad moguće u rezervnom režimu: 422. Zatim granica sata: runda i upis na štandu neposredno pre granice, tačno na njoj i neposredno posle; prolaze samo oni pre granice, a dobitnik je isti kojim god redom zahtevi stigli. Zatim gašenje servera na granici: posle pokretanja postoji jedan `hour_final` sa istim dobitnikom. Zatim sakrivanje dobitnika posle granice: prikaz se menja, zapisani dobitnik ne |
| Runda preko objave i preko reseta | Sačuvan ishod pre trenutnih pravila; potpisan opis runde sa brojem događaja (I2, I10) | **P7.** Telefon ima dve runde iste verzije. Prvu je server upisao, ali potvrda nije stigla; druga još nije poslata. Veza se vrati posle objave nove verzije simulacije, u kojoj je i najveća moguća visina manja. Prolaz: prva dobije prvobitni ishod i postoji jednom; druga je potvrđena, nije odbijena i nije na tabeli. Ista proba posle reseta u istom satu: druga pripada starom događaju. Zatim reset između otvaranja oživljavanja, javljanja regruta i prijema runde: brojači dva događaja ostaju odvojeni. Zatim dozvola koja je stigla do `ready`, a runda stigne posle više od 600 s: nastavak važi i troši se jednom. Zatim reset neposredno pre i neposredno posle prelaza u `ready`: pre njega prelaz je odbijen, posle njega dozvola važi. Zatim runda novije verzije sa vrstom poteza koju server ne poznaje: potvrđena je jednom, i posle ponovnog slanja |

- **Red:** P5 i P3 su prvi koraci taska 04, pre nego što se išta drugo osloni na simulaciju i na čuvanje.
- **U demo ide:** P3 uživo, oko dvadeset sekundi: server se ugasi dok neko igra, runda se završi, server se sam vrati, rezultat stigne na kulu. P6 ako ima vremena. Ostalo kao brojevi na slajdu.
- **Ko piše:** `tools/verify` i testove P2 piše model koji nije pisao server.

## 8. Zloupotreba

**Odluka.** Server sam izračuna sve što jeftino može i ništa ne veruje telefonu na reč. Nema naloga, CAPTCHA-e ni prepoznavanja uređaja.

| Pretnja | Šta radimo | Šta prihvatamo |
|---|---|---|
| Lažan rezultat | Ponavljanje na serveru; potpisan opis runde | Bot i igra usporena alatom |
| Oživljavanje samog sebe | Dozvola se troši jednom, u događaju koji prihvata rundu. Regrut je identitet bez ijedne runde, i svoje jedino pravo da oživi troši kad se javi na poziv. Jedan poziv prima jednog regruta. Server ponovi prvih 15 s regrutove runde. Ime regruta se vidi javno | Ista osoba sa dva uređaja. Server garantuje „jednom po sačuvanom identitetu", to jest po profilu browsera, a ne po fizičkom uređaju: privatni prozor ili obrisano čuvanje daju nov identitet. Jače od toga browser ne može bez prepoznavanja uređaja, koje ne radimo |
| Pogađanje koda za upis | Najviše pet pokušaja u minutu po igraču. Kod se menja svakog minuta | Slika iPad-a poslata prijatelju |
| Isti upis se računa više puta | Jedna runda se upisuje jednom, ma koliko pokušaja stiglo. Upis ne donosi život (ugovor, verzija 3) | |
| Čitanje koda sa `/api/tablet` | Stranica za iPad traži ključ prikaza; od ugovora v5 samo ključ linka iz panela koji nije opozvan | |
| Ružan nadimak | I8. Operater može da sakrije jednog igrača, po njegovom identitetu, pa sakrivanje važi i kad promeni ime | Slobodan tekst ostaje (H); provera jezičkim modelom je odložena |
| Tuđa komanda panela, poslata ponovo | Prijava admina se proverava pre nego što se vrati sačuvan ishod (od v5; ranije ključ operatera) | |
| Zatrpavanje | Granice veličine i koraka; ograničenje po igraču, ne po IP adresi, jer cela sala izlazi sa iste adrese | |
| Pristup panelu | Od v5: admin, prijavom preko Google-a; kolačić koji JavaScript ne čita; admin se vezuje za `sub`; ulaze samo Gmail i Workspace adrese. `OPERATOR_KEY` ostaje samo za čitanje, za alate, i ne dobija ga nijedan čovek (task 10) | |

**Zašto ne prepoznavanje uređaja.** Browser nema pouzdan znak uređaja. Otisak iz crtanja, zvuka i ekrana je kod iPhone-a istog modela skoro isti, a Safari ga namerno zamućuje. Posledica bi bila obrnuta od željene: pošten regrut sa istim modelom telefona bio bi odbijen kao „već viđen", a onaj ko vara otvorio bi privatni prozor i dobio nov otisak. Prijava nalogom ili brojem telefona bi radila, ali ukida „igra se otvara odmah" i uvodi lične podatke.

**Identitet u dve kartice.** Identitet se pravi pod bravom browsera (Web Locks), pa dve kartice otvorene u istom trenutku dobijaju isti. Bravu ima Safari od verzije 15.4 (webkit.org/blog/12445; izvor je naveo pregled). Browser bez nje može u tom jednom slučaju da napravi dva identiteta. Zato se telefon bez brave ne javlja kao regrut: igra normalno, ali ne oživljava. Tako pravilo „jednom po sačuvanom browseru" važi bez izuzetka.

**Dokaz.** H: Luka, 2026-12-06 00:38 (dva uređaja se prihvataju; slobodan nadimak) i oko 02:00: „prihvatam predlog, jednom po sacuvanom browseru". 2: Safari dodaje šum u crtanje i zvuk i izjednačava podatke o uređaju (webkit.org/blog/14445, beleške uz Safari 17; apple.com/privacy/features). 4: falsifier i pregled drugog modela. 5: ostalo.

## 9. Pokretanje

**Odluka.**

- Lokalno: `npm install`, pa `npm run dev` za razvoj ili `npm start` za izgrađenu verziju. Bez ijednog podešavanja radi sa podrazumevanim vrednostima i folderom `./data`.
- Na serveru: jedan Docker kontejner iza postojećeg proxy-ja, sa volumenom za podatke i pravilom da se sam vraća posle pada. Komandu i podešavanje proxy-ja daje task 03.
- Javna adresa je poddomen, nikad goli domen (H: Luka, 2026-12-06). Ime bira task 03, a aplikacija ga dobija kroz `PUBLIC_URL`.
- `EVENT_SECRET` se ne menja dok događaj traje. Njime su potpisani opisi rundi, pa bi promena poništila sve runde koje čekaju na telefonima. Reset događaja ga ne menja.
- Operater ništa ne pokreće: otvara adresu panela.

| Podešavanje | Gde | Ko menja |
|---|---|---|
| `PORT`, `DATA_DIR`, `PUBLIC_URL`, `OPERATOR_KEY`, `EVENT_SECRET`, `VERIFY_MODE`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OWNER_EMAIL` | promenljive okruženja | onaj ko podiže server |
| admini, linkovi za iPad | tabele pristupa u istoj bazi, van tabele događaja (task 10) | admin, kroz panel |
| ime događaja, težina, nagrade, paket, oživljavanje uključeno, obavezan upis | tabela događaja, kroz panel | operater |

**Razlog.** Dve vrste podešavanja imaju različite vlasnike i različit vek. Ono što menja operater je stanje i preživljava restart.

**Odbačeno.** Fajl sa podešavanjima koji operater uređuje: netehnički tim ne uređuje fajlove na serveru. Proces pokrenut direktno na serveru, bez kontejnera: zavisio bi od verzije Node-a koja je tamo zatečena. Podešavanja operatera u promenljivim okruženja: tražila bi restart za promenu težine.

**Dokaz.** H: Luka, 2026-12-06 00:38: na serveru su Linux, Docker i proxy sa sertifikatom. 5: ostalo, do taska 03 i taska 04.

## Tvrdnje o browseru na iPhone-u i iPad-u

Uređaj nemamo. Proba ide u Safari-ju na macOS-u, a za iPhone i iPad se oslanjamo na zvaničnu dokumentaciju. Stranice su pročitane 2026-12-06; uz svaku stoji njen datum. Nivo dokaza je 2.

| Tvrdnja | Šta piše | Izvor i datum stranice | Posledica za nas |
|---|---|---|---|
| Service worker postoji | Od Safari-ja 11.1, to jest iOS-a 11.3. Radi u Safari-ju, u aplikacijama koje koriste `SFSafariViewController` i na stranicama dodatim na početni ekran | Apple, beleške uz Safari 11.1, 2018-02-22 · webkit.org/blog/8090, 2018-02-07 | Rad bez mreže je moguć u Safari-ju |
| Service worker u browseru unutar druge aplikacije | U `WKWebView` radi za aplikacije sa dozvolom da budu podrazumevani browser, i za aplikacije koje su naš domen unapred upisale među svoje (*app-bound domains*). Tuđa aplikacija naš domen nema na tom spisku | developer.apple.com, „Preparing your app to be the default browser", bez datuma · bugs.webkit.org/show_bug.cgi?id=232076, komentar od 2022-02-25; drugi izvor je naveo pregled, lead ga nije sam čitao | Ko otvori QR iz druge aplikacije najverovatnije nema service worker. Zato I7 |
| Service worker traži HTTPS ili `localhost` | Dostupan je samo u bezbednom kontekstu | W3C, specifikacija Service Workers, izdanje od 2026-11-23 (w3.org/TR/2026/CRD-service-workers-20261123); izvor i datum je naveo pregled · MDN, Service Worker API, 2026-08-15 | Na lokalnoj mreži bez HTTPS-a ga nema. Zato I7 |
| Wake Lock u kartici Safari-ja | Od Safari-ja 16.4 | Apple, beleške uz Safari 16.4, 2023-03-27 | Ekran sa QR kodom može da ostane upaljen |
| Wake Lock na stranici sa početnog ekrana | Tek od iOS-a i iPadOS-a 18.4 | webkit.org/blog/16574, 2025-03-31 | Važi za iPad ako se stranica doda na početni ekran. DR-8 je ovu verziju pogrešno naveo kao početak podrške uopšte |
| Kada se Wake Lock gubi | Kad dokument nije aktivan ili vidljiv; traži se ponovo na `visibilitychange` | W3C, specifikacija Screen Wake Lock, izdanje od 2026-11-24 (w3.org/TR/2026/WD-screen-wake-lock-20261124); izvor i datum je naveo pregled · MDN, Screen Wake Lock API, 2026-11-12 | Posle povratka na stranicu traži se ponovo |
| Koliko podataka sme da se čuva | Gornja granica je do 60% diska po sajtu, od Safari-ja 17. Granica ne garantuje da će pojedini upis uspeti | webkit.org/blog/14403, 2023-08-10 | Naša količina je daleko ispod granice, ali svaki upis može da ne uspe. Zato telefon „sačuvano" prikazuje tek kad upis uspe |
| Kada se podaci brišu | Pri prekoračenju ukupne granice, pri manjku prostora na uređaju, i posle sedam dana korišćenja Safari-ja bez dodira na sajtu. Sajt sa otvorenom stranicom može da bude izuzet | webkit.org/blog/14403, 2023-08-10 · webkit.org/blog/10218, 2020-03-24 | Za jedan dan nijedno vremensko pravilo ne važi. Brisanje zbog manjka prostora nema dokumentovan najkraći rok |
| Privatni režim | Svaka kartica ima svoju privremenu sesiju; podaci nestaju kad se kartica zatvori | webkit.org/tracking-prevention, bez datuma | Identitet i komande koje čekaju žive koliko i kartica. Zato poruka igraču iz odeljka 4 |
| Režim Lockdown | Service worker je isključen | Apple, beleške uz Safari 16.4, 2023-03-27 | I7 |

**Nije potvrđeno u zvaničnim izvorima:** da li `localStorage` radi u privatnom režimu Safari-ja (samo MDN, uopšteno) · da li `SFSafariViewController` deli čuvanje sa Safari-jem · tačno ponašanje service worker-a u browserima drugih aplikacija. Sve tri pokriva I7: igra ne sme da zavisi ni od jednog.

## Poznati rizici

| Rizik | Šta ga hvata |
|---|---|
| U `sim/` uđe razlomak, sat ili slučajan broj | lint, P5, brojač neslaganja |
| Telefon iz keša igra staru verziju simulacije | runda se potvrđuje kao neproverena i ne ulazi na tabelu; stranica se traži prvo sa mreže; verzija servera u svakom odgovoru; P7 |
| `node:sqlite` zakaže u kontejneru | P3 kao prvi korak; zamena dnevnikom u fajlu |
| Trajni upis je spor na disku servera | P1 meri; više događaja u jednom upisu |
| Ponavljanje duge runde usporava odgovore | P1 meri; granica koraka; `VERIFY_MODE=lenient` |
| Čuvanje na telefonu ne postoji | I7 i poruka igraču |
| Wi-Fi sale vraća svoju stranicu umesto našeg odgovora | računa se samo odgovor sa našim zaglavljem (odeljak 4) |
| Dve kartice istog browsera | svaka komanda ima svoj ključ; P4 |
| Rezultati različitog porekla na istoj tabeli | način provere uz svaki red, vidljiv na telefonu, iPad-u i panelu; tabela prošlog sata se ne menja (odeljak 2); P6 |
| Zakasnela runda vrati staro ime | runde i položaji ne menjaju nadimak. Dve promene nadimka važe redom prijema; to se prihvata |
| Promena tajne servera usred događaja | pravilo u odeljku 9 |
