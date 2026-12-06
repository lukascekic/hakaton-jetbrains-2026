# Arhitektura

**Stanje:** nacrt 1, 2026-12-06. Pre falsifier-a i pregleda. Ugovor je u `docs/ugovor.md`.

Nivo dokaza uz svaku odluku: **A** ugovor ili standard · **H** odluka tima · **1** izvršena provera · **2** zvanična dokumentacija · **3** istraživanje · **4** nezavisna kritika drugog modela · **5** obrazloženje bez provere.

## U pet rečenica

Igra se cela vrti na telefonu, a server ništa ne veruje telefonu na reč: iz semena i zapisa poteza sam ponovi rundu i sam izračuna visinu. Ista simulacija, čist TypeScript bez sata i slučajnosti, služi za igru, za proveru na serveru i za nastavak zamrznute runde. Telefon svaku radnju čuva dok je server ne potvrdi i šalje je ponovo pod istim ID-jem, a server isti ID prima najviše jednom. Server potvrđuje tek pošto je događaj trajno upisan u tabelu u koju se samo dodaje, pa sve potvrđeno preživljava `kill -9`. Zato su loš Wi-Fi, pad servera i rad bez mreže za telefon isti slučaj, i pokriva ih isti mehanizam.

```mermaid
flowchart LR
  subgraph Telefon
    UI[Canvas i ekrani] --> SIM1[sim/]
    UI --> RED[red čekanja u čuvanju telefona]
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
| I3 | **Ništa na reč.** Rezultat je visina koju izračuna server. Visina koju javi telefon služi samo za poređenje. |
| I4 | **Stanje je izvedeno.** Stanje u memoriji je uvek jednako onome što se izračuna iz tabele događaja. Ništa drugo se ne čuva. |
| I5 | **Stranice bez pamćenja.** Stranica za iPad i panel operatera posle osvežavanja dobijaju sve jednim čitanjem. |
| I6 | **Simulacija je čista.** Isto seme, paket, podešavanja i potezi daju isti ishod u svakom browseru i na serveru. |
| I7 | **Dodaci su dodaci.** Bez service worker-a, Wake Lock-a i trajnog čuvanja igra se i dalje igra i šalje rezultat dok je stranica otvorena. |
| I8 | **Tuđ tekst je tekst.** Nadimak ima ograničenu dužinu i skup znakova i prikazuje se isključivo kao tekst. |
| I9 | **Nastavak samo uz dozvolu servera.** Runda se nastavlja posle pada samo uz dozvolu koju je izdao server i koja se troši jednom. |

## 1. Stack

**Odluka.** TypeScript svuda. Na serveru Node 24 u Docker kontejneru; lokalno radi i Node 22.13 ili noviji. Jedan repo sa npm radnim prostorima: `contract/`, `sim/`, `server/`, `client/`, `tablet/`, `operator/`, `tools/`.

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
3. **Kod simulacije mora da se poklopi.** Runda sa drugom verzijom simulacije se odbija sa razlogom koji igrač vidi, a telefon preuzima novu verziju. To pogađa samo runde oko objave nove verzije.
4. **Neslaganje pri istoj verziji:** upisuje se serverova visina, runda nosi oznaku `mismatch`, telefon prikaže serverov broj, a operater vidi brojač neslaganja.
5. **Prekidač `VERIFY_MODE=lenient`** je rezerva. Tada server prima javljenu visinu ako je moguća za taj broj koraka. Tvrdnja u demou se tada sužava.
6. **Nastavak posle pada** nije deo ponavljanja. Server zasebno proverava dozvolu (I9). Ako dozvole nema, runda se završava na mestu pada.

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
- Granice: najviše 36.000 koraka (deset minuta), najviše 20.000 poteza, zahtev do 64 KB.

**Razlog.** Uz jedan jezik ponavljanje je skoro besplatno, a daje i nastavak zamrznute runde iz zapisa i „duha". Tvrdnja „lažan rezultat ne prolazi" može da se pokaže jednim zahtevom.

**Odbačeno.** Samo provera mogućeg: prolazi lažan zahtev sa najvećom mogućom visinom. Čuvanje starih verzija koda simulacije na serveru: nijedan slučaj koji se ocenjuje ga ne traži. Primanje stare verzije kao neproverene: ko javi staru verziju, izbegne ponavljanje.

**Svesno ne pokrivamo.** Bot koji igra savršeno i igru usporenu alatom: oba daju ispravan zapis poteza.

**Dokaz.** A: svođenje na 32 bita i `Math.imul` su određeni standardom jezika. 4: oba modela preporučuju ponavljanje. Da naš kod daje isto u Chrome-u, Safari-ju i Node-u nije dokazano; pokazuje ga provera P5 (odeljak 7).

## 3. Stanje i restart

**Odluka.** Jedna SQLite tabela događaja u koju se samo dodaje, u trajnom Docker volumenu. Stanje je u memoriji i pri startu se izračuna iz tabele (I4).

1. **Redosled za svaku komandu:** provera ulaza · da li je ID već viđen · računanje (ponavljanje runde) · upis događaja i `COMMIT` · izmena stanja u memoriji · odgovor. Sve u jednom neprekinutom koraku procesa. Zato dva ista zahteva u istom trenutku ne mogu da se preteknu (I1, I2).
2. **Uz događaj se pamti ishod.** Ponovljen zahtev dobija isti ishod, doslovno.
3. **Mesto čuvanja ima tri operacije:** dodaj događaj, nađi po ID-ju, pročitaj sve. Ako ugrađeni modul `node:sqlite` zakaže u kontejneru, zamenjuje se dnevnikom u fajlu bez izmene ostatka servera.

| Šta | Preživljava restart | Kako |
|---|---|---|
| Potvrđena runda | da | događaj `run_accepted`, sa zapisom poteza |
| Zamrznuta runda | da | na serveru događaji oživljavanja; na telefonu opis runde i potezi do pada |
| Kod za upis | da, bez upisa | računa se iz tajne i tekućeg minuta |
| Podešavanja operatera | da | događaj `settings_changed`; svaka verzija ostaje |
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
| Komanda | runda, upis na štandu, oživljavanje, nadimak | ID pravi telefon. Čuva se na telefonu do odgovora i šalje ponovo sa razmakom 1, 2, 4, 8, pa najviše 15 s. |
| Javljanje | položaj za kulu | Šalje se na 2 s. Nikad se ne ponavlja i ne ide na disk. |
| Čitanje | opis runde, tabela, stanje oživljavanja, stranica za iPad | Sme da se ponovi bilo kad. |

1. **Odgovor odlučuje sudbinu komande.** 2xx: gotovo. 4xx osim 429: komanda izlazi iz reda i igrač vidi razlog. 429, 5xx, istek vremena i greška mreže: komanda ostaje i šalje se ponovo. Tako jedan trajno odbijen zapis ne blokira red.
2. **Šta igrač vidi.** „Sačuvano na telefonu, šalje se" tek kad lokalni upis uspe · „Upisano: 842" kad stigne 2xx · razlog kad stigne odbijanje. Ako telefon ne dozvoljava čuvanje: „Ne zatvaraj stranicu dok se rezultat ne pošalje".
3. **Tvrdnja za rad bez mreže.** Telefon koji je igru već otvorio može bez mreže da odigra još jednu rundu, a potvrdu dobija kad se veza vrati. Koristi poslednji opis runde koji ima. Telefon koji adresu prvi put otvara bez mreže ne može ništa. Oživljavanje i upis na štandu čekaju mrežu.
4. **Runda koja stigne kasno** se prima i računa u statistiku. Na tabelu sata ne ulazi ako je taj sat zatvoren.
5. **Service worker je dodatak** (I7). Stranicu traži prvo sa mreže, a keš koristi kad mreže nema, pa telefon sa mrežom uvek dobije novu verziju.
6. **Čuvanje na telefonu** je `localStorage`: identitet, poslednji opis runde, red čekanja i runda u toku. Zapis runde je 2 do 16 KB.

**Razlog.** Gledano sa telefona, loš Wi-Fi, pad servera i rad bez mreže su isti događaj: zahtev nije potvrđen. Jedan mehanizam pokriva sva tri.

**Odbačeno.** Background Sync: Safari ga nema. IndexedDB: za ovu veličinu ne donosi ništa, a asinhron je.

**Dokaz.** H: obim tvrdnje, Luka, 2026-12-06 00:38. 5: ostalo, do provera P2 i P4.

## 5. Veza sa serverom

**Odluka.** Obični HTTP zahtevi i JSON. Bez stalne veze. iPad čita jednom u sekundi, ekran za oživljavanje na dve sekunde i samo dok je otvoren, telefon javlja položaj na dve sekunde dok runda traje.

**Razlog.** Stalna veza na telefonima puca pri zaključavanju ekrana i promeni mreže, pa traži protokol za nastavak. Obični zahtevi preživljavaju restart servera bez ijednog reda koda.

**Odbačeno.** WebSocket i SSE. Ako stranici za iPad jednom zatreba brže osvežavanje, dodaje se bez promene ostalog.

**Dokaz.** 3: DR-7 i DR-8. Račun opterećenja: oko 62 zahteva u sekundi u najjačem satu, od toga 80% položaj (procena, nivo 5).

## 6. Ugovor i vlasništvo foldera

Ugovor je `docs/ugovor.md`: zapis runde, sve putanje sa primerima, greške, prelazi stanja, format paketa.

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

Šta merilo „Technical Execution" traži, čime to ispunjavamo i kojom proverom to pokazujemo.

| Deo merila | Mehanizam | Provera |
|---|---|---|
| Mnogo igrača zaredom | Jedan proces, stanje u memoriji, položaj ne ide na disk; stranica za iPad bez pamćenja (I5) | **P1.** `tools/load`: N igrača odigra po K rundi pravom simulacijom i pamti svaku potvrdu. Meri vreme odgovora, memoriju pre i posle, trajanje upisa i trajanje ponavljanja najduže runde. Stranica za iPad ostaje otvorena tokom opterećenja i meri se rast memorije |
| Loš Wi-Fi | Komande sa ID-jem, red čekanja, pravilo za odgovore (I1, I2) | **P2.** Server u probnom režimu upiše događaj pa prekine vezu bez odgovora. Zatim restart, pa dva ista zahteva u istom trenutku. Prolaz: oba odgovora nose isti ishod, telefon prikaže potvrdu, u tabeli je tačno jedan događaj |
| Pad i restart bez gubitka | Tabela događaja, potvrda posle `COMMIT`, kontejner se sam vraća (I1, I4) | **P3.** `tools/kill`: usred opterećenja `kill -9`, pet puta. Posle toga `tools/verify` samostalno pročita događaje i uporedi: sve potvrđeno je tu, ničeg nema dvaput, tabela koju server prikazuje jednaka je izračunatoj |
| Rad bez mreže (bonus) | Čuvanje na telefonu, poslednji opis runde, service worker (odeljak 4) | **P4.** Playwright: učitaj, isključi mrežu, osveži, odigraj rundu, vidi „Sačuvano", uključi mrežu, vidi „Upisano", tačno jedan događaj |
| Čista arhitektura | Jedna simulacija, četiri upotrebe (I6) | **P5.** Snimljena runda sa otiscima neposredno pre i posle sudara. Isti ishod u Node-u, Chromium-u i WebKit-u kroz Playwright, uz dva ritma crtanja. Jedan promenjen potez mora da promeni ishod. Stranica `/check` radi isto u pravom Safari-ju na Mac mini-ju i javlja otisak serveru |
| Ništa na reč | Ponavljanje na serveru (I3) | **P6.** Zahtev sa lažnom visinom: server upiše svoju, brojač neslaganja poraste |

- **Red:** P5 i P3 su prvi koraci taska 04, pre nego što se išta drugo osloni na simulaciju i na čuvanje.
- **U demo ide:** P3 uživo, oko dvadeset sekundi: server se ugasi dok neko igra, runda se završi, server se sam vrati, rezultat stigne na kulu. P6 ako ima vremena. Ostalo kao brojevi na slajdu.
- **Ko piše:** `tools/verify` i testove P2 piše model koji nije pisao server.

## 8. Zloupotreba

**Odluka.** Server sam izračuna sve što jeftino može i ništa ne veruje telefonu na reč. Nema naloga, CAPTCHA-e ni prepoznavanja uređaja.

| Pretnja | Šta radimo | Šta prihvatamo |
|---|---|---|
| Lažan rezultat | Ponavljanje na serveru; potpisan opis runde | Bot i igra usporena alatom |
| Oživljavanje samog sebe | Dozvola se troši jednom. Regrut je identitet bez ijedne runde i može da oživi jednom. Server ponovi prvih 15 s regrutove runde. Ime regruta se vidi javno | Ista osoba sa dva uređaja; privatni prozor daje nov identitet |
| Pogađanje koda za upis | Najviše pet pokušaja u minutu po igraču. Kod se menja svakog minuta | Slika iPad-a poslata prijatelju |
| Čitanje koda sa `/api/tablet` | Stranica za iPad traži ključ prikaza | |
| Ružan nadimak | I8. Operater može da sakrije igrača | Slobodan tekst ostaje (H); provera jezičkim modelom je odložena |
| Zatrpavanje | Granice veličine i koraka; ograničenje po igraču, ne po IP adresi, jer cela sala izlazi sa iste adrese | |
| Ključ operatera | Ide u zaglavlju, nikad u adresi. Dolazi iz promenljive okruženja | |

**Dokaz.** H: Luka, 2026-12-06 00:38 (isti uređaj ne može dvaput; dva uređaja se prihvataju; slobodan nadimak). 5: ostalo, do falsifier-a i pregleda.

## 9. Pokretanje

**Odluka.**

- Lokalno: `npm install`, pa `npm run dev` za razvoj ili `npm start` za izgrađenu verziju. Bez ijednog podešavanja radi sa podrazumevanim vrednostima i folderom `./data`.
- Na serveru: jedan Docker kontejner iza postojećeg proxy-ja, sa volumenom za podatke i pravilom da se sam vraća posle pada. Komandu i podešavanje proxy-ja daje task 03.
- Operater ništa ne pokreće: otvara adresu panela.

| Podešavanje | Gde | Ko menja |
|---|---|---|
| `PORT`, `DATA_DIR`, `PUBLIC_URL`, `OPERATOR_KEY`, `EVENT_SECRET`, `VERIFY_MODE` | promenljive okruženja | onaj ko podiže server |
| ime događaja, težina, nagrade, paket, oživljavanje uključeno, obavezan upis | tabela događaja, kroz panel | operater |

**Razlog.** Dve vrste podešavanja imaju različite vlasnike i različit vek. Ono što menja operater je stanje i preživljava restart.

**Dokaz.** 5, do taska 03 i taska 04.

## Tvrdnje o browseru na iPhone-u i iPad-u

Uređaj nemamo. Proba ide u Safari-ju na macOS-u, a za iPhone i iPad se oslanjamo na zvaničnu dokumentaciju. Stranice su pročitane 2026-12-06; uz svaku stoji njen datum. Nivo dokaza je 2.

| Tvrdnja | Šta piše | Izvor i datum stranice | Posledica za nas |
|---|---|---|---|
| Service worker postoji | Od Safari-ja 11.1, to jest iOS-a 11.3. Radi u Safari-ju, u aplikacijama koje koriste `SFSafariViewController` i na stranicama dodatim na početni ekran | Apple, beleške uz Safari 11.1, 2018-02-22 · webkit.org/blog/8090, 2018-02-07 | Rad bez mreže je moguć u Safari-ju |
| Service worker u browseru unutar druge aplikacije | U `WKWebView` zvanično samo za aplikacije sa dozvolom da budu podrazumevani browser | developer.apple.com, „Preparing your app to be the default browser", bez datuma | Ko otvori QR iz druge aplikacije možda nema service worker. Zato I7 |
| Service worker traži HTTPS ili `localhost` | Dostupan je samo u bezbednom kontekstu | MDN, Service Worker API, 2026-08-15. Apple i WebKit to ne navode | Na lokalnoj mreži bez HTTPS-a ga nema. Zato I7 |
| Wake Lock u kartici Safari-ja | Od Safari-ja 16.4 | Apple, beleške uz Safari 16.4, 2023-03-27 | Ekran sa QR kodom može da ostane upaljen |
| Wake Lock na stranici sa početnog ekrana | Tek od iOS-a i iPadOS-a 18.4 | webkit.org/blog/16574, 2025-03-31 | Važi za iPad ako se stranica doda na početni ekran. DR-8 je ovu verziju pogrešno naveo kao početak podrške uopšte |
| Kada se Wake Lock gubi | Kad dokument nije aktivan ili vidljiv; traži se ponovo na `visibilitychange` | MDN, Screen Wake Lock API, 2026-11-12. Apple i WebKit to ne navode | Posle povratka na stranicu traži se ponovo |
| Koliko podataka sme da se čuva | Do 60% diska po sajtu, od Safari-ja 17 | webkit.org/blog/14403, 2023-08-10 | Naših nekoliko stotina KB nije problem |
| Kada se podaci brišu | Pri prekoračenju ukupne granice, pri manjku prostora na uređaju, i posle sedam dana korišćenja Safari-ja bez dodira na sajtu. Sajt sa otvorenom stranicom može da bude izuzet | webkit.org/blog/14403, 2023-08-10 · webkit.org/blog/10218, 2020-03-24 | Za jedan dan nijedno vremensko pravilo ne važi. Brisanje zbog manjka prostora nema dokumentovan najkraći rok |
| Privatni režim | Svaka kartica ima svoju privremenu sesiju; podaci nestaju kad se kartica zatvori | webkit.org/tracking-prevention, bez datuma | Identitet i red čekanja žive koliko i kartica. Zato poruka igraču iz odeljka 4 |
| Režim Lockdown | Service worker je isključen | Apple, beleške uz Safari 16.4, 2023-03-27 | I7 |

**Nije potvrđeno u zvaničnim izvorima:** da li `localStorage` radi u privatnom režimu Safari-ja (samo MDN, uopšteno) · da li `SFSafariViewController` deli čuvanje sa Safari-jem · tačno ponašanje service worker-a u browserima drugih aplikacija. Sve tri pokriva I7: igra ne sme da zavisi ni od jednog.

## Poznati rizici

| Rizik | Šta ga hvata |
|---|---|
| U `sim/` uđe razlomak, sat ili slučajan broj | lint, P5, brojač neslaganja |
| Telefon iz keša igra staru verziju simulacije | odbijanje sa razlogom; stranica se traži prvo sa mreže; verzija servera u svakom odgovoru |
| `node:sqlite` zakaže u kontejneru | P3 kao prvi korak; zamena dnevnikom u fajlu |
| Trajni upis je spor na disku servera | P1 meri; više događaja u jednom upisu |
| Ponavljanje duge runde usporava odgovore | P1 meri; granica koraka; `VERIFY_MODE=lenient` |
| Čuvanje na telefonu ne postoji | I7 i poruka igraču |
