# Vault Planner

An Obsidian plugin for planning your day: your open tasks on the left, your Outlook week on the
right. Drag a task into a free slot, and a focus block appears in Outlook.

![Tasks from Obsidian, Microsoft Planner, Microsoft To Do and a GitHub Project in one list, dragged into the Outlook calendar as focus blocks](docs/overview.svg)

**Five task sources in one list:**

- <img src="docs/icons/obsidian.svg" width="16" height="16" alt=""> **Obsidian** — the open tasks from your notes, in the format of the Tasks plugin.
- <img src="docs/icons/microsoft-planner.svg" width="16" height="16" alt=""> **Microsoft Planner** — the tasks assigned to you (work account), with plan and bucket. Complete
  them or move them to another bucket without leaving Obsidian.
- <img src="docs/icons/microsoft-to-do.svg" width="16" height="16" alt=""> **Microsoft To Do** — your personal tasks (personal Microsoft account). Their blocks go into your
  private Outlook calendar, which the grid shows next to the work calendar.
- <img src="docs/icons/github.svg" width="16" height="16" alt=""> **GitHub Project** — the open issues of one GitHub organisation project assigned to you, dated by
  its `Fällig` field or its `Woche` iteration. Tick one off to close it.
- **OpenTodo** — the open tasks of your self-hosted [OpenTodo](https://github.com/OpenTodoApp/OpenTodo)
  server. Their blocks go into your private calendar, like To Do's.

Planner, To Do, GitHub and OpenTodo are optional, each behind its own switch.

The plan lives **only in Outlook**. For an Obsidian task the plugin writes a block id
(`^t-3f9a1c`) to the task line once, so the event can find its task again; Planner, To Do, GitHub
and OpenTodo tasks are linked by their id. Whether a task is planned is read live from the calendar, also after you
have moved or deleted a block in Outlook.

## Setup

### 1. Entra app registration (once)

1. Entra admin center → App registrations → **New registration** "Obsidian Vault Planner",
   *Accounts in this organizational directory only*. For To Do with a personal account this is
   changed later (Setup step 5).
2. **Authentication → Add a platform → Mobile and desktop applications**, with two custom redirect
   URIs:
   - `obsidian://vault-planner-auth`
   - `http://localhost` (spare)
3. "Allow public client flows" stays at **No**.
4. **API permissions → Microsoft Graph → Delegated:** `Calendars.ReadWrite` and
   `MailboxSettings.Read` (only for the colours of the Outlook categories), plus `Tasks.ReadWrite`
   for Planner tasks or To Do. If user consent is blocked, grant admin consent.
5. No secret, no application permission.
6. Note the **Application (client) ID** and the **Directory (tenant) ID**. They go into the plugin
   settings, not into the repository.

### 2. Test vault (once, for development only)

1. Build `release/test-vault.zip` (see Development) and unpack it **outside OneDrive** into an empty folder, e.g.
   `C:\dev\test-vault`. Afterwards `10_Kunden` sits directly in that folder. Delete an older copy
   first: unpacked over it, renamed files exist twice and so does every task.
2. In Obsidian: *Open another vault → Open folder as vault*.
3. Settings → Community plugins → turn on, install **Tasks** in the same version as in the live
   vault, and copy its `data.json` over from
   `<live vault>/.obsidian/plugins/obsidian-tasks-plugin/`.

### 3. Install or update the plugin

1. Download `vault-planner.zip` from the
   [latest release](https://github.com/dani3lh3pe/obsidian-vault-planner/releases/latest), or take
   `release/vault-planner.zip` from your own build.
2. Unpack it into `<vault>/.obsidian/plugins/`. The zip contains the folder `vault-planner/` with
   `main.js`, `manifest.json` and `styles.css`. Overwrite existing files.
3. Settings → Community plugins → turn **Vault Planner** off and on again.
4. Check the version shown: a release reads like `0.1.0`, your own build `0.1.0-dev.<timestamp>`.

### 4. Sign in

Settings → Vault Planner: enter the **Tenant id** and **Client id**, then **Sign in**.
The **Planner tasks** switch adds the Planner tasks assigned to you. If consent for it is missing,
the plugin signs out after you switch it on; **Sign in** asks for it. If you cannot consent, switch
it off again and sign in anew. Switching it off stops requesting `Tasks.ReadWrite`, but does not
revoke consent once granted. Only Entra or myapps.microsoft.com can do that.

Since M7 the plugin also requests `MailboxSettings.Read`. After the first update to it, it signs
out once for that reason; **Sign in** asks for consent.

- The browser opens the Microsoft sign-in and asks at the end whether it may open Obsidian.
- While signing in, keep only **one** vault with the plugin open: the `obsidian://` link goes to
  the vault window that was active last.
- The sign-in lasts about 90 days from last use on this device. The token is stored encrypted in
  Obsidian's keychain, not in the vault.

### 5. Personal account for Microsoft To Do (optional, in progress: M9)

The same app registration as for the work account, opened to personal accounts:

1. **Authentication → Supported account types:** "Accounts in any organizational directory and
   personal Microsoft accounts". This opens the app to every Entra tenant; nobody gets at your data
   through it, and other tenants see it as "unverified". If Entra refuses the change, first change
   the property the error message names; the docs say this can be necessary.
2. **API permissions → Microsoft Graph → Delegated:** `Tasks.ReadWrite` and `Calendars.ReadWrite`
   must be in the list, even without Planner.
3. In the plugin, switch on "To Do (personal)", click **Sign in** for the personal account and
   consent with the personal account. The client id is the same.

A problem with the personal account never signs the work account out. Switching it off hides To Do
and the private calendar, but does not sign the personal account out.

### 6. Customer folders (once per vault)

Settings → Vault Planner → **Customers** decides which customer a card names, what the list's
customer filter offers and what the "+" form lists:

- **Customer folder:** every subfolder is a customer, with every note below it, however deep. With
  `Company/Customers`, the note `Company/Customers/Contoso/Projects/Plan.md` reads "Contoso · Plan".
- **Own folder:** the folder itself is one customer, e.g. your internal topics.

A leading number is dropped from the name: `20_Intern` reads "Intern". Every other note is named by
its top folder; no setting hides a task. Both start at "(none)", and "+" asks for them while they
offer no customer. A change relabels the open planner at once. A folder that was renamed or moved shows as
"(not found)": choose it again. In the test vault choose `10_Kunden` and `20_Intern`.

### 7. GitHub Project (optional)

1. On GitHub, **Settings → Developer settings → Personal access tokens → Fine-grained tokens →
   Generate new token**:
   - **Resource owner:** the organisation that owns the project.
   - **Repository access:** only the repositories whose issues are in the project.
   - **Repository permissions:** Issues *Read and write* (Metadata *Read* comes with it).
   - **Organization permissions:** Projects *Read*.

   If the organisation does not let fine-grained tokens see its projects, use a classic token with
   the scopes `repo` and `read:project` instead.
2. In the plugin, switch on "GitHub Project", paste the project's address from the browser (a view
   like `…/projects/9/views/2` is fine) and the token. Each is saved when you leave its field.
3. The project needs these fields, named exactly so (`src/config.ts`): a date field `Fällig`, an
   iteration field `Woche` and a single-select `Status` with the options "In Progress", "Blocked"
   and "Done". A field it lacks reads as unset: no date, or open.

The token is stored on this device only (Obsidian's secret storage), never in `data.json`; paste it
once on every computer. Only organisation projects are supported, one at a time.

### 8. OpenTodo (optional)

For a self-hosted [OpenTodo](https://github.com/OpenTodoApp/OpenTodo) server reachable over https,
e.g. in your tailnet through `tailscale serve`.

1. In OpenTodo, **Settings → Integrations → API tokens → New token**, access **Assistant** (the API
   calls it `agent`), named e.g. "Vault Planner", for all workspaces (a token limited to some cannot
   read who you are, and the list stays empty). Not **Full access**, although the dialog suggests
   it "for the Obsidian plugin": that hint means OpenTodo's own plugin. An Assistant token can
   complete tasks but not delete them or change settings;
   OpenTodo's history shows its changes as "AI assistant (Vault Planner)". For it to write, both
   "Assistants may make changes" (server owner) and "Changes to my tasks" (your account) must be on.
2. In the plugin, under **OpenTodo**, switch on "OpenTodo", enter the server's address
   (`https://<host>[:<port>]`, no path) and paste the token. Each is saved when you leave its field.
3. Sign in the personal account (Setup step 5): OpenTodo's blocks go into the private calendar. The
   "To Do (personal)" switch may stay off.
4. Keep OpenTodo's own calendar sync to Outlook off while you use this, or every planned task shows
   twice in Outlook.

The token is stored on this device only, never in `data.json`; paste it once on every computer. A
project you keep away from assistants in OpenTodo is presumably not visible to the token either, so
its tasks are not listed. The command **M13.0 probe: check OpenTodo** reports whether the server is
reachable from this computer, and with which scope.

## Usage

- **Open:** the calendar icon in the left ribbon, or the command "Open Vault Planner".
- **List:** grouped by date:
  - "Overdue": oldest date on top
  - "Today"
  - "Next 7 days"
  - "Later"
  - "No date"
  - plus "Waiting for" for `WAITING`, collapsed

  The date is `📅`, or `⏳` where `📅` is missing. The card shows which: "due Tue 22/09" or
  "⏳ Wed 08/07". A planned task moves up to the day of its next block: planned for today, it is
  listed under "Today". A block never pushes a task later; an overdue task stays overdue. On the
  same date the higher priority comes first; its symbol stands before the title.

  Search, the customer filter and "unplanned only" sit above the list. A click opens the task in a
  new tab.
- **Colours:** card and block of a vault task have the accent colour; for Planner tasks they are
  green, for To Do turquoise, for GitHub graphite, for OpenTodo amber. Your own blocks are filled. Other events are lightly tinted in the colour of their first
  Outlook category, blue without a category, and hatched when they are "tentative".
- **View:** the buttons above the calendar on the right switch between 1, 2, 3 or 4 work days, the
  work week and the full week with the weekend. In the day views the arrows page by as many work
  days as are visible. The choice is remembered on this device.
- **New task:** the "+" beside "Tasks" opens a form: name, info, customer and project (from the
  customer folders, Setup step 6). "Create"
  adds the task to that note, below its last open task (or at the end), with the info as
  sub-bullets. The list scrolls to the new card, ready to be dragged. The customer filter of the list
  preselects the customer.
- **Plan:** drag a card into the calendar. A block is one hour long; dragging its edge changes the
  length. The card shows "Saving…" until the event appears in the calendar.
- **Move or resize:** drag the block in the calendar, or drag its edge.
- **Delete a block:** right-click the block → "Delete block…". For a Planner, To Do, GitHub or
  OpenTodo block the same menu also opens the task there.
- **Complete:** the checkbox on the card (through the Tasks plugin). The blocks stay in Outlook;
  booked time is history.
- **Past:** a task whose blocks are all over shows "past: …", counts as unplanned again and stands
  under "Overdue" until it is planned again. Blocks older than 28 days are forgotten.
- **Planner tasks** are listed under the customer "Planner", with plan and bucket. "Urgent" and
  "Important" from Planner count as important. A click opens the task in Planner, a right-click
  moves it to another bucket, the checkbox completes it in Planner. If it is also assigned to
  others, a dialog asks first, because it is then completed for everyone. Planner is read every
  minute and on returning to the view (at most every 30 s).
- **To Do tasks** (personal account, switch "To Do (personal)") are listed in turquoise under the
  customer "To Do", with the list as the project. Flagged emails are left out; "Waiting on others"
  and "Deferred" are listed under "Waiting for". A click opens the task in To Do, the checkbox
  completes it there. In a shared list a dialog asks first. Recurring tasks have no checkbox for
  now; tick them off in To Do.
- **Private calendar:** with "To Do (personal)" or "OpenTodo" the grid also shows the events of your
  private calendar, grey with a lock. A dragged To Do or OpenTodo card always lands in the **private** calendar,
  wherever in the grid you drop it; vault, Planner and GitHub tasks always in the work calendar. You move,
  resize and delete private blocks like the others. Once the task is ticked off, its block turns
  pale with a check mark.
- **GitHub issues** (switch "GitHub Project") are listed in graphite under the customer "GitHub",
  with the project's title as the project. Only open issues assigned to you; "In Progress" counts as
  in progress, "Blocked" is listed under "Waiting for", "Done" and closed issues are left out. The
  date is `Fällig`, otherwise the last day of the `Woche` iteration. A click opens the issue, the
  checkbox closes it on GitHub; if it is also assigned to others, a dialog asks first. Blocks go to
  the work calendar. GitHub is read every minute and on returning to the view (at most every 30 s).
- **OpenTodo tasks** (switch "OpenTodo") are listed in amber under the customer "OpenTodo", with the
  project as the project, or "Inbox". Only tasks assigned to you or to nobody; subtasks and tasks of
  archived projects are left out. The date
  is the due date (its time is ignored); priority 1 counts as high, 2 as medium, 3 as low. A click
  opens the task in OpenTodo's web app, the checkbox completes it there. In a project with other
  members a dialog asks first. Recurring tasks have no checkbox; tick them off in OpenTodo. Without
  the signed-in personal account the cards are listed but cannot be dragged. OpenTodo is read every
  minute and on returning to the view (at most every 30 s).

## What the plugin writes to the vault

Exactly three things, and only when you trigger them:

1. **Block id:** on the first booking it appends `^t-xxxxxx` to the end of the task line. It is
   never changed. It stays when you reword or move the task; when you copy or split it, only the
   original keeps it.
2. **Complete:** the Tasks plugin rewrites the line, for `🔁` with the next occurrence above it.
3. **New task:** the form inserts `- [ ] <name> ➕ <today> ^t-xxxxxx`, plus one indented bullet per
   info line, into the note you chose — never into a new file.

Nothing else: no `⏳`, no date, no event id, no writing in the background. Booking a Planner, To Do,
GitHub or OpenTodo task writes nothing to the vault.

## What the plugin writes to To Do

Exactly one thing, and only when you trigger it: completing a task. No other value, no new task, no
move to another list.

## What the plugin writes to GitHub

Exactly one thing, and only when you trigger it: closing an issue as completed. The project's
"Item closed" workflow then sets its Status to Done. No other field, no new issue, no comment.

## What the plugin writes to OpenTodo

Exactly one thing, and only when you trigger it: completing a task. No date, project or title, no
new task, nothing deleted. OpenTodo's history shows the change as "AI assistant (*token name*)".

## What the plugin writes to Planner

Exactly two things, and only when you trigger them: completing a task and moving it to another
bucket. If someone has changed the task in Planner in the meantime, the plugin stops and reads
again instead of overwriting the change.

## Troubleshooting

| Message | Cause | Fix |
| --- | --- | --- |
| "The redirect URI does not match" (AADSTS50011) | `obsidian://vault-planner-auth` is missing or under the wrong platform | Add it under "Mobile and desktop applications" |
| "Entra expects a client secret" (AADSTS7000218) | The app is treated as a confidential client | Set "Allow public client flows" to Yes |
| "The app was not found" (AADSTS700016) | Wrong client id or tenant id | Compare with the registration's overview page |
| "Personal account: the app registration is not open to personal Microsoft accounts" | The registration's account type is still "Accounts in this organizational directory only" | Setup step 5, item 1 |
| "Consent is missing" (AADSTS65001) | User consent is blocked | Grant admin consent |
| "Conditional Access blocks …" (AADSTS53003/53000) | A CA policy applies | Look up the policy in the sign-in logs |
| "This response belongs to no pending sign-in" | The link went to another vault window, or Obsidian was restarted | Keep only one vault open, "Sign in" again |
| "Calendar unreachable – planning status unknown" | Network or Graph trouble | "Retry"; dragging is blocked until then |
| Cards are named by a top folder, e.g. "10_Kunden", instead of their customer | No customer folder is chosen, or the chosen one no longer exists ("(not found)") | Settings → Customers: choose the folders (Setup step 6) |
| Every task sits under one customer named "test-vault" | The test vault was unpacked one level too deep | Move its folders up one level, then turn the plugin off and on |
| "Personal account: No access to To Do" | `Tasks.ReadWrite` is missing from the app registration or not consented for the personal account | Add the permission, sign the personal account out and in again |
| "No access to Planner" | `Tasks.ReadWrite` is missing from the app registration or not consented | Add the permission, sign out, sign in again |
| "… changed in Planner in the meantime" | The task was changed in Planner since the plugin read it | Try again after the reload |
| All other events blue although they have categories in Outlook | The category list was not readable (`MailboxSettings.Read` missing or not consented), or the category is new | Add the permission, sign out, sign in again; a new category shows once the view is reopened |
| "GitHub Project: enter the project URL and a token …" | The switch is on, but no token is stored, or the URL is missing or does not point to an organisation project | Setup step 7 |
| "GitHub token invalid or expired" | The token was revoked, has expired or was mistyped | Create a new one and paste it in the settings |
| "The GitHub project shows no issues …" | The token lacks the Issues permission (or, likely, does not cover the issues' repository): GitHub then leaves the issues out without an error. A project that really has no issue shows it too | Setup step 7, item 1 |
| No hint, but some of your GitHub issues are missing | Probably the token does not cover the repository of those issues, while it covers others | Setup step 7, item 1 |
| "The GitHub token lacks access …" | The token lacks the Projects permission | Setup step 7, item 1 |
| "GitHub project not found, or the token cannot see it" | Wrong URL, or the organisation does not let fine-grained tokens see its projects | Check the URL; else use a classic token (Setup step 7) |
| "GitHub's rate limit is reached" | Too many GitHub requests from your account within the hour | Nothing; the next read tries again |
| "OpenTodo: enter the server URL and an API token …" | The switch is on, but the URL is missing or not `https://host[:port]`, or no token is stored | Setup step 8 |
| "No connection to the OpenTodo server – is Tailscale connected?" | This computer cannot reach the server | Connect Tailscale, then "Retry" |
| "OpenTodo token invalid or revoked" | The token was revoked or mistyped | Create a new one and paste it in the settings |
| "The OpenTodo token may not do this – it must be an "Assistant" token" | The token is a Read only token | Create an Assistant token (Setup step 8) |
| "Assistant changes are off in OpenTodo" | "Assistants may make changes" or "Changes to my tasks" is off | Turn both on in OpenTodo |
| "The OpenTodo token is limited to some workspaces" | The token was created for chosen workspaces only | Create one for all workspaces (Setup step 8) |
| "No OpenTodo server at this address" | The URL points to another web server | Check the server URL |
| "Duplicate block id" on a card | A line with `^t-…` was copied | Remove the block id from the copy |
| Dashed block with "Task not found" | The task line with this block id no longer exists | Delete the block with a right-click, or restore the id |

## Limitations

Desktop only, main window only (no pop-out), default calendar only. The weekend only in the "Week"
view.
No attendees, no events without a task. From Planner only Basic plans: the API does not return
Premium plans. From GitHub only one organisation project, and only its issues (no drafts, no pull
requests).
Built for one vault and one user: one customer folder and one own folder (Setup step 6), and all
times are Europe/Berlin (`src/config.ts`).

## Development

See `CLAUDE.md` and `docs/implementation-plan.md`. In short: `npx npm@11 install`, then
`bash scripts/verify.sh`. The run ends with `release/vault-planner.zip`.

## License

MIT, see `LICENSE`.

Obsidian, Microsoft Outlook, Microsoft Planner, Microsoft To Do and GitHub are trademarks of their
respective owners. Their icons in `docs/icons/` are used unmodified to name the products; Vault
Planner is not affiliated with or endorsed by them.
