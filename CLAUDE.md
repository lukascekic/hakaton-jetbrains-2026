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

- **Gde radiš.** Svako radi u svom clone-u ovog repoa, na grani svog taska. Ko vodi dva taska u isto vreme, za drugi otvara worktree.
- **Commit i push.** Commit posle svakog koraka koji radi. Kad staneš, pošalji granu taska na GitHub (`git push -u origin HEAD`), da recenzent na drugom računaru može da je povuče. Ako tvoj sandbox ne dozvoljava pisanje u `.git`, reci to; commit tada radi član.
- **Ulazak u `main`.** Kad `apply` zatvori task koji je menjao kod, lead sam spaja granu taska u `main`, bez posebne komande: `git fetch origin`, pa na grani taska `git merge origin/main` i ponovi proveru taska nad spojenim sadržajem. Zatim `git push origin HEAD:main`. Ako GitHub odbije, `main` se u međuvremenu pomerio: ponovi oba koraka. Ne koristi `--force`. Commit koji je ušao u `main` upiši na karticu taska. Ako provera posle spajanja padne, ne šalji: stani i reci to onome ko vodi task.
- **Pokretanje.** Server pokreći na `localhost`, na slobodnom portu, i upiši adresu na karticu taska.
- **Primopredaja.** Napiši šta je urađeno, kako se pokreće, šta nije urađeno, i commit koda.
