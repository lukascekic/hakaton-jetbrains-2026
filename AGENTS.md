# Project instructions

<!-- ===== WORKFLOW BLOCK — do not edit; merge, never overwrite project instructions ===== -->

This project runs under a defined development workflow.

**Before doing anything else, read `.workflow/bootstrap.md`**, and `.workflow/config.md` for this project's settings. `config.md` names where this project's workflow state lives — task folders, `TASKS.md`, `decisions.md`. **That state is outside the repo; never create task files inside the repo.**

Do not start work until Luka gives a gate from the table in `.workflow/bootstrap.md` (`init`, `sealed 03`, `continue 03`, `apply 03` …) or `DIRECT <description>`. A gate without a task id, other than `init`, is ambiguous — ask. In the sealed stage, never open the other model's pass file.

Never write in any `luka.md`. Talk to Luka in Serbian. Code and comments in English.

<!-- ===== END WORKFLOW BLOCK ===== -->

<!-- Project-specific instructions below this line. -->

## Hakaton — pravila za kod

*Važi za sve agente u ovom repou. Workflow podešavanja za tim su u `.workflow/config.md`, odeljak „Hakaton — tim".*

- **Worktree.** Kod se menja samo u worktree-u taska. U glavnom checkout-u (`/Users/scekic/projects/hakaton`) rade samo zajednički taskovi, i oni kod ne menjaju. Ne radi u tuđem worktree-u.
- **Commit.** Commit posle svakog koraka koji radi. Codex u ovom okruženju ne može da piše u `.git`; posle Codex koraka commit radi član ili Claude.
- **Ulazak u `main`.** U worktree-u pokreni `git merge main`, pa ponovi proveru taska nad spojenim sadržajem. Zatim onaj ko vodi task u glavnom checkout-u pokreće `git merge --ff-only <grana>`. Ako Git odbije, `main` se u međuvremenu pomerio: ponovi oba koraka. Ne koristi `--force`.
- **Portovi.** Server sluša na `0.0.0.0`, na portu iz opsega onoga ko vodi task. Adresa za browser člana je `http://100.85.117.15:<port>/`. Upiši je na karticu taska.

| Ko vodi task | Portovi |
|---|---|
| Luka | 4100–4199 |
| kaludev | 4200–4299 |
| Jana | 4300–4399 |

- **Prozor.** Program koji otvara prozor ne pokreći na Macu. Reci članu da povuče granu i pokrene ga na svom laptopu.
- **Sandbox.** Ako komanda padne zbog domena koji nije na listi, reci koji je domen. Listu u `.claude/settings.json` menja čovek iz običnog terminala, ne agent.
