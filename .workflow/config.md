# Project configuration

**The only file for per-project workflow settings.** The bootstrap and prompts are copied verbatim and never edited here.

---

## Project and its state

```
Projekat: hakaton
```

**Workflow root** — the folder with the canonical specification, the experiment registry, the template and every project's state. Use the row for the machine you are on:

| Machine | Workflow root |
|---|---|
| Mac mini | `/Users/scekic/workflow/hakaton-stanje` |
| Laptop, macOS ili Linux | `~/hakaton-stanje` |
| Laptop, Windows | `%USERPROFILE%\hakaton-stanje` |

**This project's state** — `<workflow root>/projects/<Projekat>/`, called **`<state>`** in the bootstrap and the prompts:

```
<state>/
├── TASKS.md       → task index, source of truth for status
├── decisions.md   → this project's decisions
├── research/      → deep research and reference inputs, on first use
└── tasks/
    ├── _TEMPLATE/
    └── <id>-<name>/   → task.md · claude-pass.md · gpt-pass.md · luka.md · outcome.md
```

It is not in the repo and not in any git branch, so every worktree, both models, the relay and Luka read and write the same files. Syncthing keeps the workflow root in sync between the Mac, the laptop and Luka's phone.

## Runtime bundle

```
<workflow root>/workflow.md                   ← canonical spec, read for Deep tasks
<workflow root>/workflow-experiments.md       ← experiment registry
<workflow root>/deep_research_meta_prompt.md  ← required for deep research prompts
```

## Default label

```
Fast
```

Change only if this project justifies otherwise — and record why.

## Project-specific triggers

<!-- Example: any change under src/billing/ or src/auth/ → falsifier + security focus -->

*(none yet)*

## Default task type

```
software
```

`research/decision` or `other` if the project is mostly non-implementation. Per-task type overrides it.

---

## Substitute for GPT — Gemini (`agy`)

When GPT/Codex is unavailable (usage limit), Luka may send a gate meant for GPT to **Gemini** (Antigravity CLI) instead: `sealed`, `recommend`, `review`, `confirm`, `challenge`, `falsify`. Gemini never takes `init` or the lead role.

- Gemini writes only **`gemini-pass.md`** in the task folder, created on first use. Wherever a prompt says `gpt-pass.md`, Gemini uses `gemini-pass.md`; it never writes in `gpt-pass.md` or `claude-pass.md`. Its questions are tagged `[Gemini]`.
- **Sealed and recommend:** Gemini takes GPT's seat; it is not a third pass. It opens neither `claude-pass.md` nor `gpt-pass.md` before its own pass ends with its sentinel. If GPT's pass for that stage already ends with `SEALED_READY` / `RECOMMEND_READY`, Gemini is not used for it. For the lead, "both pass files" are then `claude-pass.md` and `gemini-pass.md`.
- A GPT pass or round without its sentinel is unfinished and is not used: Gemini redoes that stage in its own file. A `confirm` reads the previous round's findings from whichever pass file holds them.
- The lead records each substitution in `task.md` — `Zamena: Gemini za GPT — <etapa>, <razlog>, <datum>`, and `Reviewer: Gemini` while Gemini reviews — names Gemini in `Sledeća kapija:`, and reads Gemini's sections from `gemini-pass.md`.
- Same independence rule as for the other models: Gemini reviews only work it did not produce.

---

## Preflight — once per project, before the first task

Each agent, in its own tool, from the repo (and once from a worktree, if the project uses them):

1. **Reads** `workflow.md` — reports its `version:` line and whether it matches `workflow-version` in `.workflow/bootstrap.md`.
2. **Reads and writes** `<state>` — creates and deletes `<state>/tasks/_preflight.txt`.
3. **Reads** `deep_research_meta_prompt.md` — only if deep research may be needed.
4. **Writes** to `workflow-experiments.md`, or cannot and returns rows to Luka ready to paste.

| Tool | Read canonical | Version matches | Write `<state>` | Read meta-prompt | Write registry | Date |
|---|---|---|---|---|---|---|
| Claude Code | | | | | | |
| Codex | | | | | | |

Empty rows mean the preflight has not been run **in this project**.

---

## Hakaton — tim

*Lukina odluka, 2026-12-04 (projekat `hackathon-preparation`, `decisions.md`). Ovaj odeljak je jedino mesto gde je projekat podešen drugačije od ostalih. Bootstrap i promptovi nisu menjani.*

**Ko je „Luka".** U bootstrapu i promptovima „Luka" znači člana koji vodi task. Njegovo ime je u `task.md`, red `Vodi:`. On šalje kapije, čita karticu i jedini piše u `luka.md` tog taska. Zajedničke taskove vodi Luka. Sa svakim članom razgovaraj na srpskom.

**Tip taska.** `continue 00` za svaki child task upisuje dva reda ispod `Graf:`: `Radi: svi` ili `Radi: sam`, i `Vodi: <ime>`. `review 00` proverava oba. Task je zajednički (`Radi: svi`) kad menja rad drugih taskova ili samu podelu rada, kad se skupo vraća, ili kad je vrednosni sud bez čvrste provere. Task koji pogađa druge taskove je zajednički i kad ima čvrstu proveru. Izbor ideje i ključne tehničke odluke nikad nisu `DIRECT`.

**Sealed pass.** Pojedinačni task dobija sealed pass kad god limiti to dozvoljavaju. `Sealed: ne` i `DIRECT` se biraju kad je GPT limit nizak, a Gemini nije dostupan.

**Modeli.** Zajedničke taskove rade Fable i Astra. Pojedinačne taskove izrade rade Opus i Sol.

**Autor i recenzent.** Kad model preuzme task od drugog zbog limita, upiši na karticu ko je autor plana i ko je autor isporuke. `challenge` i `review` ne radi autor. Ako nezavisnog modela nema, ta kapija čeka, i to piše na kartici. Gemini kao zamena za GPT radi po odeljku „Substitute for GPT — Gemini" ovog fajla. Dok tog odeljka ovde nema, Gemini se na ovom projektu ne koristi.

**Review taskova izrade.** Novi krug traži samo medium nalaz koji utiče na acceptance kriterijum taska. Ostali medium nalazi se upisuju u `task.md` pod `Deferred`, sa razlogom, i ne traže novi krug. Blocker, high, neispunjen kriterijum i materijalna prepravka idu po bootstrapu. Ovo je jedino odstupanje od bootstrapa.

**Zajednički fajlovi stanja.** U `TASKS.md` menjaj samo red svog taska, ciljanom izmenom odmah posle svežeg čitanja; nikad ne prepisuj ceo fajl. Posle upisa pročitaj red ponovo. U `decisions.md` samo dopisuj na kraj. Ako se red u `TASKS.md` i kartica taska razlikuju, ispravi red prema kartici.

**Stanje je git repo.** Workflow root na svakom računaru je clone privatnog repoa sa stanjem; putanje su u tabeli na vrhu ovog fajla. Na početku svake kapije, pre čitanja kartice: `git -C <workflow root> pull --rebase --autostash`. Ako je to povlačenje donelo izmenu kartice ovog taska, a u njegovom `luka.md` stoji odgovor koji još nije commit-ovan, stani i reci onome ko vodi task da ponovo pročita karticu. Inače odmah commit-uj taj odgovor. Kad staneš, commit-uj samo fajlove koje si u ovoj kapiji menjao ti: svoj pass fajl; `task.md` i `outcome.md` svog taska ako si lead; `TASKS.md`; `decisions.md` ako si u njega dopisao. Ne koristi `git add -A`, jer na istom računaru drugi model može u tom trenutku da piše svoj fajl. Zatim push. Ako push bude odbijen, ponovi `pull --rebase --autostash`, pa push. Ako je `index.lock` zauzet, sačekaj nekoliko sekundi i ponovi. Pri konfliktu u `TASKS.md` tuđe redove ostavi kakvi jesu, a svoj red uzmi iz svoje verzije. Taj folder je van repoa sa kodom; ako u njega ne možeš da pišeš, stani i reci to onome ko vodi task.

**Verzija zahteva.** Verzija zahteva je commit stanja posle tog prvog commit-a na početku kapije (`git -C <workflow root> rev-parse --short HEAD`). U primopredaji i u nalazu review-a navedi broj taska, tu verziju i commit koda.
