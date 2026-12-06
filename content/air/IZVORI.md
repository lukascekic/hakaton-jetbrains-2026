# Izvori za paket „Agents and Air" (`content/air.json`)

Svaka tvrdnja o Air-u u paketu ima ovde izvor: adresu zvanične dokumentacije, doslovan citat i datum stranice. Tvrdnja bez izvora ne ulazi u paket (task 08, kriterijum 6). `check-pack.mjs` proverava da svaki par ima odeljak sa bar jednom adresom.

- **Pročitano:** 2026-12-06 oko 07:05, preko WebFetch-a, za lead-a taska 08. Citati su doslovni.
- **Dokumentacija:** stranice pomoći „Air in IDEs" na `https://www.jetbrains.com/help/air-ides/`. Adresa `https://www.jetbrains.com/help/air/` vraća istu početnu stranicu.
- **Nije korišćeno:** tri objave sa `blog.jetbrains.com` (vratile su 403). Zato paket ne tvrdi ništa što piše samo tamo.
- **Spisak agenata nije potpun:** dokumentacija imenuje Codex, Junie, Claude Agent, Claude Code CLI i OpenCode Agent, plus ACP agente iz `acp.json`. Gemini CLI i GitHub Copilot nisu nađeni, pa ih paket ne pominje.
- **Šta ovde nije:** razlozi za zamke (`why`) govore kako se agenti ponašaju i zašto potez ne pomaže. To nisu tvrdnje o Air-u.

## claims-done

Tvrdnja: izmene agenta se pregledaju kao diff pre nego što se commit-uju (`Review`, `Review diff, then commit`).

- https://www.jetbrains.com/help/air-ides/air-in-ides-review-changes.html (stranica od 03 December 2026): „Air in IDEs helps you review the changes that an agent made and commit them." · „The diffs for changed files open in the Code Review editor tab"
- https://www.jetbrains.com/help/air-ides/air-in-ides-overview.html (02 December 2026): „review, edit, or revert each change before you keep it."

## lost-edits

Tvrdnja: sesija može da radi u svojoj kopiji repoa (Git worktree), pa ne dira fajlove drugih (`Copy`, `New session in worktree`).

- https://www.jetbrains.com/help/air-ides/air-in-ides-start-a-session.html (30 November 2026): „Work on several tasks in parallel, each in its own copy of the repository." · „A Git worktree is a separate working copy of a repository." · „does not modify the files of the checkout that you are using."
- Ista stranica i https://www.jetbrains.com/help/air-ides/air-in-ides-interact-with-the-agent.html (03 December 2026): worktree se bira; podrazumevano je „Local – on your machine, in the project directory." Zato `fixed` kaže da se nova sesija pokreće u worktree-ju.

## acts-unasked

Tvrdnja: agent može da traži dozvolu pre nego što nešto uradi, a korisnik bira šta sme bez pitanja (`Ask`, `Agent asks before acting`).

- https://www.jetbrains.com/help/air-ides/air-in-ides-interact-with-the-agent.html (03 December 2026): „Depending on its mode, an agent might ask for your permission before it performs an action" · „Choose which actions the agent can perform without asking for confirmation."

## self-review

Tvrdnja: u Air-u radi više različitih agenata, pa pregled može da uradi drugi agent (`Other`, `Another agent reviews it`, pitanje „Which agent do you pair for reviews in Air?").

- https://www.jetbrains.com/help/air-ides/air-in-ides-overview.html (02 December 2026): „detects the coding agents installed on your machine, such as Codex or Junie"
- https://www.jetbrains.com/help/air-ides/air-in-ides-interact-with-the-agent.html (03 December 2026): „Claude Code CLI and Codex – press Ctrl+G." · „OpenCode Agent – press Ctrl+X, then E"
- https://www.jetbrains.com/help/air-ides/air-in-ides-manage-agents.html (19 November 2026): „To use an ACP agent that is not listed in the catalog, describe it in the acp.json configuration file."
- Paket ne tvrdi da Air sam poredi dva agenta. Ugrađeno poređenje nije nađeno u dokumentaciji (`00-init`, Air tabela).

## both-waiting

Tvrdnja: lista sesija pokazuje da li sesija još radi ili čeka tvoj odgovor (`Status`, `Check the session list`).

- https://www.jetbrains.com/help/air-ides/air-in-ides-manage-sessions.html (27 November 2026): „shows how long ago it was last active, as well as whether it is still running or waiting for your input." · „See all sessions in one tree"

## wrong-line

Tvrdnja: uz liniju u izmeni ostavlja se beleška i šalje agentu, a on odgovara ili menja kod (`Note`, `Attach line comments`).

- https://www.jetbrains.com/help/air-ides/air-in-ides-review-changes.html (03 December 2026): „in the gutter next to a line, or select several lines first" · „Click Finish & Attach Comments in the Review in progress tab." · „Add a prompt if needed, and send the message. The agent answers your notes or updates the code."
