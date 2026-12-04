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
| Mac mini | `/Users/scekic/workflow` |
| Laptop (Windows) | `C:\Users\Luka\workflow` |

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

**Autor i recenzent.** Kad model preuzme task od drugog zbog limita, upiši na karticu ko je autor plana i ko je autor isporuke. `challenge` i `review` ne radi autor. Ako nezavisnog modela nema, ta kapija čeka, i to piše na kartici. Ako recenzent nije GPT nego Gemini, piše u `gpt-pass.md` i u zaglavlju navodi koji je model.

**Review taskova izrade.** Novi krug traži samo medium nalaz koji utiče na acceptance kriterijum taska. Ostali medium nalazi se upisuju u `task.md` pod `Deferred`, sa razlogom, i ne traže novi krug. Blocker, high, neispunjen kriterijum i materijalna prepravka idu po bootstrapu. Ovo je jedino odstupanje od bootstrapa.

**Zajednički fajlovi stanja.** U `TASKS.md` menjaj samo red svog taska, ciljanom izmenom odmah posle svežeg čitanja; nikad ne prepisuj ceo fajl. Posle upisa pročitaj red ponovo. U `decisions.md` samo dopisuj na kraj. Ako se red u `TASKS.md` i kartica taska razlikuju, ispravi red prema kartici.
