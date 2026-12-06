# Dizajn igre

**Radni naziv: Kodee Jump** · nacrt, 2026-12-06 · pre pregleda i pre probe čitanja.

Ovaj fajl je dovoljan da task 05 napravi igru, task 07 ekran štanda i panel operatera, a task 08 sadržaj. Ako nešto fali, to je greška ovog fajla: javi onome ko vodi task 02, ne pretpostavljaj.

| Šta | Gde je izvor |
|---|---|
| Brojevi pravila | `design/tuning.json`; proverava ih `node design/check-tuning.mjs` |
| Boje, fontovi, veličine | `design/tokens.css` |
| Prikaz kapija, tri varijante, i proba čitanja | `design/proba.html`; slike u `design/kapije/` |
| Skice ekrana | `design/ekrani.html`; slike u `design/ekrani/` |

Brojevi u ovom tekstu su prepisani iz `tuning.json` da bi se čitalo lakše. Ako se razlikuju, važi fajl.

**Šta je dokazano, a šta nije.** Brojevi su polazne vrednosti. Računom je provereno samo da su međusobno dosledni (22 provere u `check-tuning.mjs`, sve prolaze). Trajanje runde je model sa pretpostavljenim igračima, a ne merenje. Čitljivost kapija nije izmerena: probu radi tim, na stranici `design/proba.html`. Šta od toga zavisi piše u odeljku 11.

---

## 1. Pravila sa brojevima

### Svet i jedinice

- Svet je širok **360 px**. Telefon ga razvlači na širinu ekrana, pa svi igraju isti svet.
- Visina se meri u **linijama**: jedna linija je 12 px. Početna platforma je linija 0. Rezultat je najviša linija koju su Kodee-jeve noge dotakle: `floor(najviša visina nogu u px / 12)`.
- Simulacija radi u koracima od 1/60 s i u celim brojevima, u delovima od 1/256 px (po `docs/arhitektura.md`). Sve vrednosti u `tuning.json` su birane tako da se pretvaraju bez ostatka:

| Veličina | U fajlu | Pretvaranje |
|---|---|---|
| dužina | px | × 256 |
| vreme | ms, umnožak 50 | × 3 / 50 koraka |
| brzina | px/s, umnožak 15 | × 64 / 15 po koraku |
| ubrzanje | px/s², umnožak 225 | × 16 / 225 po koraku² |

**Kako fajl postaje `SimConfig`.** Ugovor traži ravnu mapu celih brojeva. `configFor(difficulty)` je ovaj fajl, izravnat po jednom pravilu:

- Iz blokova `world`, `kodee`, `platforms`, `gates`, `swarm`, `ide`, `air`, `grace` i `continue` ulazi svaki broj, pod ključem „blok + Ključ": `kodeeJumpSpeed`, `platformsThicknessPx`, `gatesThicknessPx`.
- Iz izabranog reda u `difficulty` ulaze brojevi pod svojim imenom: `swarmStartMs`, `threeGatesFromRow`.
- Ne ulaze: `formatVersion`, `about`, `units`, `display` i `label`. `display` čita samo crtanje.
- Vrednosti ostaju u jedinicama iz tabele iznad. `sim/` ih pretvara jednom, kad pravi rundu.
- `node design/check-tuning.mjs --config 2` ispisuje gotovu mapu: 59 ključeva, nijedan dvaput. To je uzor za `configFor`.

### Upravljanje jednim palcem

Igrač vuče palac levo-desno bilo gde u donjoj polovini ekrana. Kodee prati pomeraj, a ne mesto dodira, pa palac ne mora da bude ispod njega i ne zaklanja ga.

- Telefon drži cilj u px sveta: `cilj += pomeraj prsta × 1,5`, u granicama 20 do 340. Pun put preko sveta je oko 215 px pomeraja palca.
- Potez **MOVE** (vrsta 1) nosi `vrednost = round(cilj × 1024 / 360)`, od 0 do 1023. Šalje se samo kad se vrednost promeni, najviše jednom po koraku. Početna vrednost je 512.
- Simulacija: cilj u jedinicama je `vrednost × 90`, pa ga seče na isti opseg, 20 do 340 px (`minCenterPx`, `maxCenterPx`). Tako cela slika Kodee-ja ostaje na ekranu. Kodee ide ka cilju najviše 900 px/s. Na ivicama je zid; nema prelaska na drugu stranu.

### Skok i platforme

| | Vrednost | Posledica |
|---|---|---|
| Brzina skoka | 720 px/s | visina skoka 144 px, let 800 ms |
| Gravitacija | 1800 px/s² | |
| Najveća brzina pada | 1080 px/s | |
| Platforma | debljina 12 px; širina od 72 do 52 px | sužava se tokom prvih 6000 px |
| Razmak platformi po visini | od 56 do 104 px | najviše 72% visine skoka |
| Pomak u stranu do sledeće platforme | najviše 200 px | dohvat u jednom skoku je 550 px |
| Oproštaj pri sletanju | 6 px sa svake strane | ivica radi u korist igrača |

Kodee skače sam, svaki put kad sleti. Kroz platformu prolazi odozdo, a sleće odozgo. U svakom redu postoji jedna platforma koja se sigurno dohvata; uz nju sa 30% šanse stoji još jedna. Najbrže penjanje običnim skokovima je 170 px/s.

### Kamera i pad

Kodee-jeva najviša tačka stoji **240 px iznad donje ivice ekrana**, na svakom telefonu. Viši ekran vidi više iznad, a ispod svi vide isto. Kad noge padnu 240 px ispod najviše dostignute visine, runda je gotova. Isto važi kad ga dotakne roj.

### Kapije

- Red kapija ide preko cele širine, pa ne može da se preskoči: dve kapije po 164 px, ili tri po 108 px. Kapija je debela 44 px.
- Prvi red je na 600 px visine. Sledeći je 840 px iznad mesta gde Kodee prvi put sleti posle prethodnog reda.
- **Prava kapija** lansira Kodee-ja brzinom 1260 px/s: 441 px uvis, kroz neprijatelja koji stoji iznad reda. Roj se vraća na punu daljinu.
- **Pogrešna kapija** daje običan skok, a roj priđe 96 px.
- **Koja kapija važi** odlučuje Kodee-jev centar u trenutku sletanja, a ne ivice nogu: kod dve kapije granica je na 180 px; kod tri na 121 i 239 px. Centar tačno na granici pripada levoj kapiji.
- **Red važi jednom.** Posle prvog dodira red kapija postaje obična platforma preko cele širine: nema drugog lansiranja ni druge kazne.
- Runda koristi 4 para iz paketa. Ponavljaju se u krugovima; redosled u krugu i mesto prave kapije određuje seme.
- **Tri kapije** dolaze od petog reda (Normal), i samo za par koji ima dve zamke.
- Najava kreće kad je Kodee 600 px ispod reda.

### Roj

Roj je ono što tera tempo i što završava rundu.

- Kreće posle zaštite (niže), i penje se stalnom brzinom koja skače za 15 px/s u jednakim razmacima, do 360 px/s.
- Nikad nije više od 320 px ispod Kodee-jeve najviše tačke, to jest 80 px ispod donje ivice ekrana. Ko stane, vidi ga za nekoliko sekundi.
- Pri najvećoj brzini hvata i igrača koji ne greši. Na težini Normal to je oko 150. sekunde. Runda zato ne može da traje beskonačno.

### Zaštita prvih 15 sekundi

Prvih 15 s (900 koraka) roja nema, a pad ne završava rundu: Kodee se vraća na najvišu platformu koju je dotakao. Tako početnik sigurno preživi 15 s, a regrut sigurno stigne do 900 koraka koje traži oživljavanje.

### Moći

| Moć | Kad se dobija (Normal) | Šta radi | Kako se pali |
|---|---|---|---|
| **IDE** | posle 2 tačne kapije | Sijalica stoji iznad prave kapije na sledeća 3 reda. Posle toga se javlja na jedan red posle svake greške | sama |
| **Air** | posle 4 tačne kapije; ponovo posle svake 3 | 5 s tri agenta zidaju stepenice iznad Kodee-ja: red od tri stepenice, po jedna u svakoj koloni, na svakih 168 px. Stepenica odbacuje jače (900 px/s). U svakom drugom redu jedna od tri je „izmišljena": raspadne se pod nogama | dugme AIR, potez **POWER** (vrsta 2) sa vrednošću 1 |

- Sijalica stoji i na prvom redu svake runde, da igrač vidi šta je kapija.
- Sijalica se računa iz stanja simulacije, pa je `view` daje telefonu. Telefon za nju ništa ne pamti.
- Dok Air traje, i 600 px posle, nema novog reda kapija: penjanje je tada prebrzo za čitanje.
- **Red stepenica:** tri stepenice široke 96 px, sa razmakom 12 px i marginom 24 px. Izmišljena je najviše jedna u redu, nikad u prvom redu i nikad u dva reda zaredom. Zato su u redu uvek bar dve prave, a ispod izmišljene uvek stoji prava: ko propadne, padne 168 px na red ispod, a granica pada je 240 px. Kolonu izmišljene bira seme.
- POWER sa vrednošću 1 se ne računa ako Air nije napunjen. Drugi brojevi moći u verziji 1 ne postoje; simulacija ih preskače bez greške.
- Ton: agenti su brzi, a ti pregledaš šta su uradili. Lažna stepenica nije podsmeh Air-u, nego razlog za pregled.

### Nastavak posle pada

Po ugovoru: najviše jedan po rundi, uz dozvolu (`life` iz upisa na štandu, ili `revive` od regruta). Odluka pada u trenutku pada, pre nego što se runda pošalje, na ekranu `tel-pad` (odeljak 4):

- Ekran se pokazuje samo pri prvom padu u rundi, i samo ako igrač ima `life` ili je oživljavanje uključeno. Inače se runda odmah završava i šalje.
- **USE +1 LIFE** troši `life` odmah i radi bez mreže. Život se ne troši sam: igrač bira.
- **Get revived** otvara oživljavanje (`POST /api/revive`) i vodi na ekran sa QR kodom.
- **Finish round** završava rundu i šalje je.

Posle poteza CONTINUE Kodee stoji na novoj platformi širokoj 200 px, na visini sa koje je pao. Roj je na punoj daljini, i 2 s ne može da ga dotakne.

### Težine

| | Easy (1) | Normal (2) | Hard (3) |
|---|---|---|---|
| Roj kreće u | 20 s | 15 s | 10 s |
| Početna brzina roja | 30 px/s | 45 px/s | 60 px/s |
| +15 px/s na svakih | 15 s | 10 s | 8 s |
| Tri kapije od reda | nikad | 5 | 3 |
| IDE posle tačnih | 1 | 2 | 2 |
| Air posle tačnih | 2 | 4 | 5 |

Zaštita traje 15 s na svakoj težini; na Hard roj kreće ranije, ali prvih 15 s ne može da završi rundu.

### Šta kaže model

`check-tuning.mjs` igra 2000 rundi po profilu. Profili su pretpostavke: brzina penjanja, šansa da pogodi kapiju bez sijalice, i šansa pada po sekundi. Zamenjuju se merenjem čim postoji igriva verzija.

| Normal | Medijana | 10% najkraćih | 10% najdužih | Linija | Redova kapija |
|---|---|---|---|---|---|
| početnik (55 px/s, pogađa 50%) | 42 s | 20 s | 52 s | 227 | 3 |
| prosečan (95 px/s, 65%) | 72 s | 25 s | 84 s | 841 | 8 |
| dobar (130 px/s, 85%) | 106 s | 41 s | 118 s | 1809 | 16 |
| vrlo dobar (160 px/s, 95%) | 142 s | 94 s | 142 s | 2922 | 24 |

- Cilj „srednja runda 40 do 90 s" po modelu važi za početnika i prosečnog igrača. Cilj „početnik preživi 15 s" važi po pravilu zaštite, a ne po modelu.
- **Koliko nosi znanje:** pri istoj veštini, igrač koji zna sve parove stiže do 1098. linije, a onaj koji pogađa nasumice do 841. Odnos je 1,31. Znanje se isplati, a sama veština i dalje nosi većinu.
- **Koji se broj menja prvi:** ako su runde predugačke ili prekratke, menja se `swarmStepEveryMs` za tu težinu. Ako početnici padaju pre roja, menjaju se `gapStartPx` i `widthStartPx`. Brzina skoka i gravitacija se ne diraju bez ponovne provere svih pravila.
- Kad task 05 zatvori ovaj task, `tuning.json` prelazi u njegovo vlasništvo. Ovaj tekst se tada ne prepisuje rukom: važi fajl.

---

## 2. Prikaz problema i rešenja

Rešenje je mesto na koje skočiš. Na kapiji je čip: do 6 znakova, JetBrains Mono, 26 px, podebljano. Kapija se od obične platforme razlikuje oblikom: viša je, ima okvir, svetlu gornju ivicu i dva zupca.

### Tri varijante

| | Gde je problem | Kada se vidi | Slika |
|---|---|---|---|
| **A, najava gore** | u traci pri vrhu ekrana: sličica i naziv | pre kapija | `kapije/A-najava-gore@2x.png` |
| **B, problem uz kapije** | na pločici odmah ispod reda kapija, na putu pogleda od Kodee-ja ka kapijama | kad i kapije | `kapije/B-problem-uz-kapije@2x.png` |
| **C, čipovi u najavi** | u traci pri vrhu, zajedno sa malom kopijom čipova u istom redosledu | pre kapija, pa odluka pada ranije | `kapije/C-cipovi-u-najavi@2x.png` |

Varijante se razlikuju po mestu problema i po tome koliko rano se vidi, a ne po boji. Za svaku postoji i slika sa tri kapije i parom iz paketa „agenti i Air" (`*-tri-kapije-air@2x.png`), i jedna na najmanjem ekranu (`B-mali-ekran-528@2x.png`).

Pločica u varijanti B stoji ispod kapija, a ne iznad. Svet na ekranu klizi naniže, pa sve što je iznad reda stiže posle njega: natpis iznad kapija bi se video posle odgovora.

### Pogodak, promašaj, sijalica

- **Pogodak** (`kapije/pogodak@2x.png`): kapija dobija kvačicu i zeleni okvir. Kodee leti kroz neprijatelja, a on postaje ispravljen primer (`user?.name`). Iznad Kodee-ja kratko stoji dobitak u linijama.
- **Promašaj** (`kapije/promasaj@2x.png`): kapija dobija krstić i crveni okvir. Na mestu neprijatelja stoji pravo rešenje u isprekidanom okviru. Roj skoči naviše, uz tri strelice.
- **Sijalica** (`ekrani/tel-igra@2x.png`): stoji iznad prave kapije, a oznaka IDE u vrhu ekrana je upaljena.
- Ispravljen primer u letu se vidi pola sekunde i tu se ne čita. Čita se na ekranu kraja runde.

### Preporuka i izbor

**Izbor tima: C, čipovi u najavi.** Luka, 2026-12-06 oko 02:25: „Najviše nam se sviđa C". Razlog je utisak tima; po njihovoj reči sve tri varijante se vide dovoljno jasno. Ko je od tima gledao osim Luke nije zapisano (kriterijum 8, odeljak 7).

Preporuka lead-a pre probe bila je B, uslovno. Tim je izabrao drugačije, i to važi.

**Kako C radi u igri,** da traka ne pokrije kapije (nalaz iz pregleda):

1. *Najava.* Kad je Kodee 600 px ispod reda, pri vrhu ekrana iskoči traka: sličica i naziv problema, a ispod mala kopija čipova, istim redom kao kapije.
2. *Red je na ekranu.* Čim red kapija uđe u kadar, traka se skupi na jedan red: ostaju sličica i naziv, a kopija čipova nestaje, jer se prave kapije vide.
3. *Posle dodira* traka nestaje.

Slika `kapije/C-cipovi-u-najavi@2x.png` pokazuje trenutak između koraka 1 i 2, kad se vidi oboje. Ekran igre u `ekrani/tel-igra@2x.png` je nacrtan u varijanti C.

### Proba čitanja

Stranica `design/proba.html` meri čitanje, a ne znanje Kotlina. Posle slike pita koji je problem bio, i gde je stajao imenovani čip.

- **Prvo vežba, koja se ne boduje:** tri rasporeda bez ograničenja vremena, pa jedan pokušaj na vreme. Igrač u igri zna gde da gleda; bez vežbe prva sekunda ode na traženje.
- Zatim devet pokušaja po gledaocu, oko dva minuta: mirna slika, kapije u pokretu, pa kapije u pokretu sa tri kapije. U svakom bloku po jednom svaka varijanta.
- **Trajanje se bira na početku:** 4 s (odatle se kreće; toliko igrač ima na početku runde), 6 s, ili bez ograničenja. U pokretu red kapija pređe put od vrha ekrana do Kodee-ja za izabrano vreme.
- **Bez ograničenja** gledalac sam podigne palac kad pročita, a stranica beleži koliko je gledao. To je mera koja razlikuje varijante, jer na 4 s verovatno svi pročitaju sve.
- **Kratko trajanje nije u probi.** Lukina odluka, 2026-12-06 oko 02:00: proba od jedne sekunde nema smisla. Po računu igrač na početku runde ima oko 4 s, a pri najbržem tempu na najmanjem ekranu oko 1 do 1,5 s. Čitanje pri tom tempu se zato meri tek na igrivoj verziji (task 05), a ne ovde.
- Gledalac drži telefon jednom rukom i palcem vuče Kodee-ja levo-desno, kao u igri. Palac ne mora da gleda. Stranica beleži koliko je palac bio na ekranu.
- Redosled varijanti se menja sa brojem gledaoca (1, 2, 3), i nijedan par se ne ponavlja istom gledaocu.
- Parovi na stranici su probni. Prave parove piše task 08.

**Kako se radi:** iz korena repoa pokreni `npx --yes http-server -p 8123 -c-1`, pa na telefonu otvori `http://<adresa laptopa>:8123/design/proba.html`. Telefon i laptop moraju biti na istoj mreži. Svako bira svoj broj gledaoca. Na kraju stranica daje tabelu; prepiši je ovde.

**Prolaz:** varijanta prolazi ako na 4 s dva od tri gledaoca imaju bar 5 od 6 tačnih odgovora za nju. Između onih koje prođu gleda se vreme gledanja u režimu bez ograničenja, pa sud tima. Tri gledaoca daju grubu sliku, a ne rang. Kriterijum 4 je pisan za jednu sekundu; po Lukinoj odluci meri se na dužem vremenu.

**Prvi pokušaj, ne boduje se** (Luka, 2026-12-06 oko 01:50, prva verzija stranice): mirna slika na 1 s, bez vežbe i uz praćenje kruga palcem, bila je prebrza da se pročita. Stranica je posle toga promenjena: dodata je vežba, krug je izbačen, a trajanje je 4 s ili duže. Jedno zapažanje, nivo 5; kaže da hladno čitanje za jednu sekundu ne ide, a ne koja je varijanta bolja.

**Ishod probe** (Luka u ime tima, 2026-12-06 oko 02:25, nova verzija stranice). Tabele nisu popunjene, pa pravilo prolaza nije primenjeno. Po reči tima, sve tri varijante se vide dovoljno jasno. Drugo pitanje, „gde je stajao čip", meri pamćenje, a ne vidljivost: mesto čipa se zaboravi čim slika nestane.

| Varijanta | Vidi li se jasno, bez žurbe | Izvor |
|---|---|---|
| A | da | reč tima, bez brojeva |
| B | da | reč tima, bez brojeva |
| C | da; izabrana | reč tima, bez brojeva |

**Šta je proba pokazala, a šta nije.** Pokazala je da se problem i čipovi na telefonu vide u sve tri varijante, kad se ne žuri. To je utisak tima, nivo 5, bez merenja. Nije pokazala koja se varijanta čita brže, i nije merila čitanje pri tempu sa kraja runde. Greška je u stranici: pitala je posle nestanka slike, a u igri se bira dok se gleda. Stranica se više ne popravlja. Čitanje u brzini meri igriva verzija u tasku 05, gde igrač bira kapiju dok je vidi; nju ujutru gledaju i ljudi van tima.

---

## 3. Izgled

Tamna tema koja liči na editor, sa brojevima linija uz levu ivicu. Brojevi linija su ujedno i merilo visine. Vrednosti su u `design/tokens.css`.

| Značenje | Boja | Oblik, da boja ne nosi sama |
|---|---|---|
| Kapija, glavno dugme | ljubičasta `#8b6cff` | okvir, svetla gornja ivica, dva zupca |
| Tačno, sačuvano | zelena `#3ddc97` | kvačica |
| Neprijatelj, roj, pogrešno | crvena `#ff5d73` | bodlje; testerasta ivica roja; krstić |
| Izmišljena stepenica | žuta `#ffb84d` | šrafiran okvir i znak pitanja |
| Air | plava `#4cc9f0` | tri tačke |
| IDE sijalica | svetložuta `#ffe066` | sijalica |

- **Font:** JetBrains Mono za kod, čipove i brojeve (fajlovi su u `design/fonts/`, licenca OFL 1.1). Za rečenice i dugmad sistemski font telefona.
- **Veličine na telefonu:** čip 26 px · naziv neprijatelja 22 px · HUD 18 px · tekst 15 px, nikad ispod 13 · dodirna površina najmanje 56 px.
- **Kodee:** zvanična slika, koja se pomera i naginje kao celina; ne crtamo svoju verziju (Lukina odluka). Dok zvanični fajlovi ne stignu, stoji geometrijska zamena iz skica. Zamena je jedan fajl, 40×44 px na telefonu. Kodee je po pravilima Kotlin Foundation pod licencom CC BY 4.0, pa na ulaznom ekranu i na ekranu štanda stoji red „Kodee by JetBrains s.r.o. · CC BY 4.0".
- **Platforme:** zaobljena traka sa svetlom gornjom ivicom. **Roj:** traka pri dnu sa testerastom ivicom i sitnim bubama.
- **Sličice neprijatelja** (`enemy.icon`), crtane jednom linijom u polju 32×32: `ghost` · `bomb` · `clone` · `lock` · `maze` · `mask` · `leak` · `robot` · `clock`. Nacrtane su u `design/proba.html`. Nova sličica je nov naziv u ovom spisku.
- **Sličice uz čip** (za paket „agenti i Air", kad reč nije dovoljna): `eye` · `split` · `plan` · `test` · `branch` · `two`. Nisu nacrtane. Crta ih task 05, u `client/src/game/`, kad paket koji ih koristi uđe u igru; task 08 u paketu samo navodi ime.

---

## 4. Ekrani telefona

Svi su 360×640; ima ih šest. Ništa bitno nije u gornjih 40 px ni tamo gde ga palac zaklanja. Najmanja podržana visina je 528 px sveta (iPhone SE u Safariju); glavno dugme je uvek pri dnu.

| Ekran | Skica | Šta nosi |
|---|---|---|
| Ulaz | `ekrani/tel-ulaz@2x.png` | Naziv, Kodee, jedno veliko dugme TAP TO PLAY. Nadimak je već dodeljen (`Kodee-4821`) i menja se jednim dodirom. Dva reda uputstva. Rekord sata. Bez forme i bez prijave |
| Igra | `ekrani/tel-igra@2x.png` | Gore levo linija. Gore desno oznake IDE i AIR. Dugme AIR dole desno, samo kad je napunjen. Donja polovina je zona za palac |
| Pad | `ekrani/tel-pad@2x.png` | Trenutak pada, **pre** slanja runde: USE +1 LIFE, Get revived, Finish round. Pravila kada se pokazuje su u odeljku 1, „Nastavak posle pada" |
| Oživljavanje | `ekrani/tel-ozivljavanje@2x.png` | Veliki QR, vreme do isteka poziva, i jedan red stanja: čeka se · regrut se javio i igra · oživljen si, 3-2-1 · poziv je istekao. Server ne javlja koliko regrutu još treba, pa ekran ne odbrojava njegovih 15 s |
| Kraj runde | `ekrani/tel-kraj@2x.png` | Runda je **već poslata**. „Fell at line 842", stanje slanja, par koji te je najviše mučio (šta si izabrao i zašto ne, pravo rešenje i ispravljen primer), pitanje za čoveka sa štanda, brojevi po činovima. Dugme „Enter booth code" postoji samo kad odgovor nosi `why: "needs_bank"`. PLAY AGAIN je pri dnu |
| Upis na štandu | `ekrani/tel-upis@2x.png` | Tri polja i osam simbola. Tekst greške sa brojem pokušaja. Posle uspeha: mesto na tabeli i život za sledeću rundu |

- PLAY AGAIN počinje novu rundu bez učitavanja stranice.
- **Redosled posle pada:** pad → (`tel-pad`, ako ima šta da se bira) → nastavak ili kraj → runda se šalje → `tel-kraj` → (upis na štandu, ako treba). Oživljavanje i život su pre slanja runde, a upis na štandu posle. Zato ta dugmad nikad nisu na istom ekranu.
- Tekstovi stanja slanja su u ugovoru, odeljak 4, „Šta igrač vidi". Ovde su na engleskom, jer je UI na engleskom:

  | Stanje | Tekst |
  |---|---|
  | sačuvano lokalno, nije potvrđeno | „Saved on this phone, sending" |
  | lokalno čuvanje nije uspelo | „Keep this page open until your score is sent" |
  | 200 | „Saved: 842", uvek sa brojem iz odgovora |
  | `why: "needs_bank"` | „Enter the booth code to get on this hour's table" |
  | `why: "late"` | „This hour's table is closed" |
  | `why: "old_event"` | „This event has ended" |
  | `why: "old_version"` | „The game was updated, so this round is not on the table"; zatim se stranica ponovo učita |
  | `why: "permit_invalid"` | „The continue was not valid, so this round is not on the table" |

- Kad je oživljavanje isključeno ili isečeno, dugme „Get revived" ne postoji. Kad upis nije obavezan, `why` nikad nije `needs_bank`, pa nema dugmeta „Enter booth code", a rezultat odmah ide na tabelu.
- Bedž „+1 life" na ulaznom ekranu stoji dok igrač ima neiskorišćen `life` iz `GET /api/round`.
- Ko dođe preko koda za oživljavanje vidi na ulazu red „Play 15 s to revive Kodee-4821".

**Simboli koda za upis:** osam, ovim redom od 0 do 7: `λ` `#` `@` `&` `%` `?` `{}` `=>`. Kod ima tri simbola. To je `bankSymbols: 8` iz ugovora.

---

## 5. Ekran štanda

Skice: `ekrani/tablet@2x.png` (1024×768) i `ekrani/tablet-1440x900@2x.png`. iPad-a nema, pa se u demou prikazuje na MacBook-u (Luka, 2026-12-06). Stranica se zato razvlači na ceo prozor, a 1024×768 je najmanja mera.

Ekran ima dva sloja po daljini.

- **Sa 3 m:** kula sa Kodee-jem za svakog ko igra, linija rekorda sa imenom, naziv igre, i „Scan to play". Na 9,7 inča slovo čitljivo sa 3 m traži font od 63 do 93 px, pa tu staje najviše nekoliko reči.
- **Izbliza, do 1,5 m:** QR, kod od tri simbola, tabela sata, tabela regruta, brojevi igrača. QR od 10 cm skenira se sa oko 1 m.

Raspored je po Gemini-jevoj preporuci, koju je Luka prihvatio: kula levo, QR i kod desno gore i stalno, tabele desno dole. Kod od tri simbola je krupan koliko staje (oko 112 px po simbolu), ali se ne čita sa 3 m: za to bi svaki simbol trebao oko 272 px. To je prihvaćeno, jer se upisuje na štandu.

- **Tabele:** tabela sata i tabela regruta stoje stalno jedna pored druge, sa po 5 redova, kao na skici. Ne smenjuju se. Kad regruta nema ili je ta tabela isečena, tabela sata zauzima celu širinu i pokazuje do 10 redova. Kad upis nije obavezan (`bank.code` je `null`), mesto koda zauzima veći QR.
- **Šta je server izračunao, a šta samo primio:** red tabele čiji `verify` nije `replay` nosi prazan krug i reč „received", a ispod tabele stoji objašnjenje. Kad je `verifyMode` jednak `lenient`, pali se oznaka „receiving only — scores are not replayed".
- **Kula:** prikazuje najviše 12 igrača, najviših; ostali su broj pri dnu kule („+38 more"). Ugovor šalje do 50. Vrh ose je 1600 linija, ili više kad neko pređe: najviša visina na ekranu, zaokružena naviše na 200.
- **Bez veze:** pre prvog uspešnog čitanja stranica pokazuje samo naziv i „Connecting…" (`ekrani/tablet-povezivanje@2x.png`). Kad kasnije čitanje ne uspe, ostaje poslednja slika i pali se oznaka „offline — showing last data".
- Polja su iz `GET /api/tablet` u ugovoru, odeljak 7.

---

## 6. Panel operatera

Skica: `ekrani/operater@2x.png`. Jedna kolona, radi na telefonu i na laptopu. Polja su iz ugovora, odeljak 8.

- **Podešavanja:** naziv događaja, nagrade, težina (Easy, Normal, Hard), paket sadržaja, oživljavanje, obavezan upis. Jedno dugme SAVE SETTINGS šalje svih šest.
- **Prikaz:** adresa ekrana štanda, sa dugmadima za kopiranje i otvaranje.
- **Sada:** igrači sada, igrači ukupno, runde, runde ovog sata, regruti, upisi po satu. Red o zdravlju: režim provere (`server.verifyMode`), runde koje server nije ponovio (`notReplayed`), neslaganja, odbijene, zakasnele i restarti.
- **Sati i dobitnici,** iz `hours`: za svaki sat oznaka, da li je konačan, dobitnik (`winner`) i prvi red tabele (`top`). Po ovome operater deli nagradu sata. Kad `top` nije rezultat koji je server ponovio, uz njega stoji prazan krug i „received only"; dobitnik se bira samo među ponovljenim rundama, pa može da se razlikuje od prvog reda.
- **Igrači:** pretraga po nadimku nad listom iz `GET /api/op/players`; uz svakog broj rundi, najbolji rezultat i dugme Hide ili Unhide. Dugme šalje `POST /api/op/hide` sa `playerId` i `hidden`. Nadimci nisu jedinstveni, pa se sakriva igrač, a ne nadimak. Sakriven igrač u listi nosi reč „hidden".
- **START NEW EVENT:** briše tabele i statistiku; traži potvrdu. To je „start jednim dodirom" kad štand počinje dan.
- Stanje prekidača piše rečju (ON, OFF), a izabrana težina ima kvačicu.

Intake traži i „reset sata". U ugovoru ga nema: tabela sata se sama zatvara na pun sat, a operater ima samo novi događaj. Predlog je da tako ostane.

---

## 7. Ime

**Kodee Jump** — Lukina odluka, 2026-12-06; potvrđena oko 03:00 („Ime ostaje Kodee Jump"), pošto je video rizik naveden niže.

- Pretraga 2026-12-06 nije našla igru sa tim imenom. Pretraga je bila jedna i obična, nije iscrpna.
- **Rizik koji tim treba da vidi:** ime zvuči kao „Doodle Jump" (Lima Sky, 2009), najpoznatija igra ovog žanra. Kriterijum 7 traži da ime bude naše, a žiri može da pročita ime kao kopiju. Mehanika žanra je slobodna; ime nije.
- Predlog lead-a: zadržati „Kodee", a drugu reč promeniti ako se iko u timu ili organizator usprotivi. Mogućnosti: „Kodee Climb", „Kodee Up", „Kodee vs Bugs".
- Ime je na dva mesta u skicama i u jednom redu `tokens.css`, pa se menja za minut.

Kriterijum 8 traži da sve troje vidi ime i izabranu varijantu: Jana i kaludev su videli varijantu C i ime, i slažu se (prenosi Luka, 2026-12-06 oko 03:00).

## 7a. Izgled posle primedbi tima: predlog, čeka izbor

Luka je 2026-12-06 oko 02:55 tražio da se izgled promeni: pravi Kodee, JetBrains boje i logo, kapije kroz koje se prolazi, i možda izgled JetBrains IDE-a. Predlog je u `design/pravci.html`, sa slikama u `design/pravci/`. **Dok tim ne izabere, odeljci 2 do 6 i skice u `design/ekrani/` opisuju stari izgled.**

Ideja: igra je Kotlin fajl otvoren u JetBrains IDE-u, i svaka stvar u igri je nešto što IDE već ima.

| U igri | U IDE-u |
|---|---|
| visina | broj linije, u gornjoj traci i uz levu ivicu |
| najava problema (varijanta C) | prozorčić inspekcije, sa ponuđenim ispravkama istim redom kao kapije |
| kapije | ponuđene ispravke; prozirne ploče kroz koje Kodee proleti |
| sijalica | sijalica za brzu ispravku |
| roj | panel Problems, koji se diže sa dna |
| ispravljen primer | zelena linija, kao dodat red u diff-u |
| PLAY | dugme Run |

Slike: `pravci/ide-igra-kod@2x.png` (platforme su komadi koda), `pravci/ide-igra-mirno@2x.png` (platforme su obične trake), `pravci/ide-pogodak@2x.png`, `pravci/ide-ulaz@2x.png`. Kodee i logo su zvanični fajlovi; izvori su u `design/brand/IZVORI.md`.

**Šta bi se promenilo u pravilima ako se kapije prolaze:** red kapija više nije platforma. To je traka visoka oko 92 px, podeljena na dve ili tri ploče. Bira ploča kroz koju Kodee-jev centar prvi put prođe naviše. Prava ga lansira, pogrešna ne. Granice ploča, lansiranje i kazna ostaju isti. Ovo još nije uneto u odeljak 1 ni u `tuning.json`.

---

## 8. Osećaj

Lista je iz DR-9, odeljak 5, poređana po tome koliko utiska daje po satu rada. Ovo je redosled za task 05. Na osećaj ide 20 do 25% njegovog vremena.

| # | Stavka | U ovoj igri | Ulazi |
|---|---|---|---|
| 1 | Dodir bez kašnjenja, restart ispod sekunde | `pointerdown` i `pointermove`, nikad `click`. PLAY AGAIN bez učitavanja stranice | obavezno |
| 2 | Popustljivost | 6 px oproštaja pri sletanju. Dodir na AIR do 150 ms pre nego što se napuni se pamti | obavezno |
| 3 | Odgovor u istom frejmu | Kapija blesne, Kodee se kratko uveća i nagne, iznad njega iskoči dobitak u linijama | obavezno |
| 4 | Krive umesto pravog kretanja | Traka najave, skok roja i dugmad: 80 do 120 ms, sa usporenjem na kraju | obavezno |
| 5 | Kratko zamrzavanje i trzaj kamere | 40 do 80 ms na pravoj kapiji, trzaj u pravcu leta. Najviše tri bleska u sekundi. `prefers-reduced-motion` gasi trzaj | ako ima vremena |
| 6 | Najava | Ivica ekrana pulsira pola sekunde pre nego što roj ubrza | ako ima vremena |
| 7 | Trajni trag | Pređeni neprijatelj ostaje kao kvačica uz broj linije | ako ima vremena |
| 8 | Čestice | 6 do 12 kvadratića na pogotku i kad se lažna stepenica raspadne | seče se prvo |
| 9 | Vibracija | Na Androidu, kratko, na pogodak i promašaj. Uvek uz sliku | seče se prvo |

Zvuk nije u obimu. Kodee se ne spljoštava i ne razvlači po jednoj osi, jer se zvanična slika pomera samo kao celina.

---

## 9. Ograničenja sadržaja, za task 08

Slažu se sa formatom paketa u ugovoru, odeljak 9. Ovde je zašto.

| Polje | Granica | Odakle |
|---|---|---|
| `enemy.label` | najviše dve reči i 12 znakova | 12 znakova na 22 px je 158 px |
| čip (`right.chip`, `traps[].chip`) | najviše 6 znakova | kapija od 108 px ima 96 px za tekst; 6 znakova na 26 px je 94 px |
| broj zamki | jedna ili dve | par sa jednom zamkom nikad ne dolazi na tri kapije |
| `fixed` | do 24 znaka, jedan red | čita se na kraju runde, na 18 px |
| `why` | do 80 znakova | dva reda na kraju runde |
| `ask` | do 60 znakova | dva reda na kraju runde |
| `enemy.icon` | naziv iz spiska u odeljku 3 | |
| čip sa sličicom (`icon` uz `chip`) | sličica i najviše 4 znaka | sličica od 18 px i razmak uzimaju 26 px; ostaje 70 px, to jest 4 znaka |
| broj parova u paketu | bar 4; preporuka 8 do 12 | runda koristi 4 para; sa 8 do 12 druga runda donosi nove |
| parovi sa dve zamke | bar 4 | samo oni dolaze na tri kapije |

- **Koliko parova:** ugovor dozvoljava 1 do 20. Za dobru rundu treba bar 4. Paket sa manje od 4 para služi samo za probu: simulacija tada ponavlja parove koje ima.
- **Čip ili sličica:** tekst do 6 znakova bez sličice, ili sličica sa tekstom do 4 znaka, ili sama sličica. Šest znakova i sličica ne staju na kapiju od 108 px.
- Čip je jedan komad koda ili jedna reč, bez razmaka na krajevima. `lateinit`, `data class` i `require()` ne staju; par se tada piše preko kraćeg čipa (`data`) ili ne ulazi.
- Zamke koje se od rešenja razlikuju samo poslednjim znakom (`?.` i `?:`, `as` i `as?`) jesu prave zamke, ali se najteže čitaju. Najviše dva takva para po paketu, dok proba ne pokaže da prolaze.
- Paket „agenti i Air" piše čip kao jednu reč do 6 znakova (`Review`, `Split`, `Plan`), ili kao sličicu sa rečju do 4 znaka (`Plan`, `Diff`).
- **Jezik:** UI je na engleskom. Primer paketa u ugovoru ima `why` i `ask` na srpskom. Koji je jezik tih tekstova odlučuje onaj ko vodi task 08; predlog je engleski, da ekran ne meša jezike.

---

## 10. Šta ovaj dokument daje ugovoru taska 01

Ugovor u odeljku 14 čeka četiri stvari (čitano na `8fab0e2`). Odgovori, i četiri nalaza:

1. **MOVE:** cilj Kodee-jevog centra po širini, 0 do 1023; u simulaciji `vrednost × 90` jedinica, sečeno na 20 do 340 px. Odeljak 1.
2. **POWER:** vrednost 1 je Air. Drugih u verziji 1 nema; simulacija ih preskače. IDE se pali sam i nema potez.
3. **Visina:** najviša linija koju su noge dotakle; linija je 12 px. Odeljak 1.
4. **`bankSymbols`:** 8, simboli i redosled su u odeljku 4.
4a. **Sličice i broj parova:** imena sličica su u odeljku 3; broj parova u odeljku 9: bar 4, preporuka 8 do 12.
4b. **`SimConfig`:** ravna mapa po pravilu iz odeljka 1; `node design/check-tuning.mjs --config 2` je ispisuje.
5. **Nalaz, oživljavanje:** uz zaštitu prvih 15 s regrut ne može da padne, pa stiže do `ready` i ako ne dira ekran. Ako treba da stvarno igra, `ready` može da traži i visinu, na primer bar 20 linija u koraku 900. Odluka je na tasku 01.
6. **Nalaz, sijalica:** računa se iz stanja simulacije, pa `view` treba da je nosi. Nov ključ u `localStorage` nije potreban.
7. **Nalaz, „reset sata":** odeljak 6 ovog fajla.
8. **Nalaz, jezik paketa:** odeljak 9 ovog fajla.

---

## 11. Šta nije provereno

| Šta | Zašto nije | Ko i kada |
|---|---|---|
| Da li se kapija čita na početku runde (4 s) | traži ljude | tim odmah, na `proba.html`; ljudi van tima ujutru |
| Da li se kapija čita pri tempu sa kraja runde (1 do 1,5 s) | proba to po Lukinoj odluci ne meri | prva igriva verzija, task 05 |
| Trajanje runde i preživljavanje početnika | traži igrivu verziju | prvi prolaz taska 04 ili 05, na telefonu |
| Da li je prevlačenje u donjoj polovini prirodno | traži igrivu verziju | isto |
| Visina ekrana na iPhone SE u Safariju (528 px sveta) | nemamo uređaj; broj je iz znanja | kad stigne pozajmljen iPhone |
| Pravila za Kodee-ja | pročitan je sažetak pretrage, ne cela stranica Kotlin Foundation | pre predaje, onaj ko nabavlja slike |
| Skice na pravom telefonu | gledane su samo kao slike na laptopu | tim, uz probu |
