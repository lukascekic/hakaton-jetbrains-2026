# Kodee skače

Igra za štand: Kodee skače naviše, igrač ga vodi palcem. Telefon igra, server sam ponovi svaku rundu i čuva rezultat, iPad pokazuje tabelu.

- Arhitektura: `docs/arhitektura.md`. Ugovor između delova: `docs/ugovor.md` (verzija 3).
- Javna adresa: `https://hakaton.autoservisx.rs`. Objava i vraćanje: `deploy/README.md`.

## Lokalno, jednom komandom

Treba Node 22.13 ili noviji.

```bash
npm install
npm start
```

`npm start` gradi stranice i server i pokreće jedan proces na `http://localhost:8080`, bez ijednog podešavanja. Podaci idu u `./data/events.sqlite`. U terminalu piše:

- igra: `http://localhost:8080/`
- iPad: `http://localhost:8080/tablet/#k=…` (prvi link, „booth"; nove linkove pravi panel)
- panel: `http://localhost:8080/api/op/dev-login` — razvojna prijava kao `dev@localhost`, samo lokalno i samo bez Google podešavanja. Na javnoj adresi admin ulazi preko Google-a (`deploy/README.md`, „Prijava u panel")

Sa telefona u istoj Wi-Fi mreži: `http://<adresa laptopa>:8080/`. Windows pri prvom pokretanju pita za firewall; dozvoli privatnu mrežu.

Drugi port: `PORT=8090 npm start` (u PowerShell-u: `$env:PORT=8090; npm start`).

## Komande

| Komanda | Šta radi |
|---|---|
| `npm start` | gradi i pokreće |
| `npm run serve` | pokreće već izgrađeno |
| `npm test` | svi testovi; jedan folder: `npm test -w sim` |
| `npm run check` | TypeScript provera celog repoa |
| `npm run lint` | pravila za `sim/` (bez sata, slučajnosti i razlomaka) |
| `node tools/kill.mjs --local` | proba 3: image iz `git archive HEAD`, `kill -9` u kontejneru, kopija podataka (traži Docker) |

## Folderi

| Folder | Šta | Vlasnik |
|---|---|---|
| `contract/` | opisi poruka iz ugovora, kao kod | task 04, ranije 01 |
| `sim/` | simulacija koju dele telefon i server | 04 kostur, 05 pravila |
| `client/src/game/`, `client/src/ui/` | igra na telefonu | 05 |
| `client/src/net/`, `server/` | veza i server | 06 |
| `tablet/`, `operator/` | stranica za iPad, panel operatera | 07 |
| `content/` | paketi sadržaja | 08 |
| `deploy/` | objava na server | 03 |
| `tools/` | provere | 06; provere piše model koji nije pisao server |
