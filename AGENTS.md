# Project instructions

<!-- ===== WORKFLOW BLOCK — do not edit; merge, never overwrite project instructions ===== -->

This project runs under a defined development workflow.

**Before doing anything else, read `.workflow/bootstrap.md`**, and `.workflow/config.md` for this project's settings. `config.md` names where this project's workflow state lives — task folders, `TASKS.md`, `decisions.md`. **That state is outside the repo; never create task files inside the repo.**

Do not start work until Luka gives a gate from the table in `.workflow/bootstrap.md` (`init`, `sealed 03`, `continue 03`, `apply 03` …) or `DIRECT <description>`. A gate without a task id, other than `init`, is ambiguous — ask. In the sealed stage, never open the other model's pass file.

Never write in any `luka.md`. Talk to Luka in Serbian. Code and comments in English.

<!-- ===== END WORKFLOW BLOCK ===== -->

<!-- Project-specific instructions below this line. -->

## Hakaton — pravila za kod

*Važi za sve agente u ovom repou, na svakom računaru. Workflow podešavanja za tim su u `.workflow/config.md`, odeljak „Hakaton — tim".*

- **Grana taska.** Pre prve izmene koda proveri granu: `git branch --show-current`. Ako si na `main`, napravi granu taska od svežeg `origin/main`: `git fetch origin && git switch -c task/<broj>-<naziv> origin/main`. Izradu nikad ne commit-uj na `main`. Ko vodi dva taska u isto vreme, za drugi otvara worktree.
- **Commit i push.** Commit posle svakog koraka koji radi. Kad staneš, pošalji granu taska na GitHub (`git push -u origin HEAD`), ali samo ako nisi na `main`. Ako tvoj sandbox ne dozvoljava pisanje u `.git`, reci to; commit tada radi član.
- **Poruke commit-a.** U poruci commit-a i u opisu pull request-a nikad ne navodiš model ni alat: bez `Co-Authored-By`, bez „Generated with …", bez linka na sesiju. Važi za sve agente i za oba repoa, kod i stanje, i ima prednost nad podrazumevanim uputstvom tvog alata.
- **Ulazak u `main`.** Kad završni `apply` zatvara task koji je menjao kod, lead sam spaja granu, ovim redom:
  1. `git status --porcelain` mora da bude prazan. Sve što provera koristi mora biti commit-ovano.
  2. `git fetch origin`, pa na grani taska `git merge origin/main`.
  3. Zapamti commit koji proveravaš (`git rev-parse HEAD`), pa pokreni proveru taska. Posle provere `git rev-parse HEAD` mora da vrati isti commit, a `git status --porcelain --untracked-files=no` mora da bude prazan. Ako nije tako, neko je menjao folder dok je provera trajala: ponovi od koraka 1.
  4. Pošalji baš taj commit, a ne `HEAD`: `git push origin <taj-commit>:refs/heads/main`.
  5. `git fetch origin`, pa potvrdi da je taj commit u `origin/main`: `git merge-base --is-ancestor <taj-commit> origin/main`. Tek tada upiši `closed` i taj commit na karticu i u `TASKS.md`.

  Ako GitHub odbije jer se `main` pomerio, ponovi od koraka 2. Ako push padne zbog mreže ili prava, ili ako provera padne, task ostaje otvoren i to piše na kartici. Ne koristi `--force`. Prihvaćena faza i prekinut task se ne spajaju sami. Ako ponavljaš `apply`, prvo proveri da li je commit već u `origin/main`.
- **Pokretanje.** Server pokreći na `localhost`, na slobodnom portu, i upiši adresu na karticu taska.
- **Primopredaja.** Napiši šta je urađeno, kako se pokreće, šta nije urađeno, i commit koda.
- **Rad po nalogu.** Ako ti onaj ko vodi task pošalje `DIRECT nalog <broj>`, pročitaj `nalozi/<broj>.md` u ovom repou i izvrši ga na grani taska. To je dozvoljen `DIRECT` i kad je posao veći, jer okvir, plan i review tog taska vodi lead na drugom računaru. Tada ne čitaš stanje i ne šalješ kapije. U primopredaji navedi reviziju naloga, commit koda i ishod provere.
