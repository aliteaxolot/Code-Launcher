# Code Launcher

Code Launcher is a Windows desktop app that remembers how you work on each project. Pick a folder, review the launch plan, and start your editor, PowerShell command, browser tabs, and other tools together.

[![Code Launcher detects a Vite project, saves a browser tab and previews the launch plan](media/demo.gif)](media/demo.mp4)

[Download the 15-second demo (MP4)](https://raw.githubusercontent.com/aliteaxolot/Code-Launcher/main/media/demo.mp4)

Say you switch between a Vite site and a Python script. The site needs a dev server, a browser, and a few reference tabs. The script just needs an editor and a terminal. Save each setup once and you can switch projects without hunting for the right folder, port, or command. Named profiles let you keep more than one setup for the same folder.

## Run from source

Use Windows with PowerShell and Node.js 24 with npm. Install Git for Windows if you want to clone or push repositories or run the full test suite.

From the Code Launcher directory, run these commands in PowerShell.

```powershell
npm.cmd ci
npm.cmd start
```

The first command installs the launcher's dependencies. Run it again after a lockfile change. For everyday use, just run the second command. Projects you open still need their own runtimes and packages.

## Try your first session

1. Choose **New project → Open a local folder** and select a folder you trust.
2. Enable **Run project** and check the suggested command. For a quick test, replace it with `Get-Location`. PowerShell will print the selected folder without running project code.
3. Pick an editor and any extra apps or links. For a website, enable **Open local site**. Leave the address on Auto if the launcher starts the server, or enter the full local URL for a server you started separately.
4. Optionally set a break reminder and assign apps to window positions. Apps that reuse existing windows can be difficult to position independently.
5. Click **Start** and review the folder, programs, and command before confirming. Confirmation saves your choices. Use **New profile** to keep a separate setup for the same project.

Press **Ctrl+K** to search recent projects by name or path. Right-click a project to pin it, rename its entry, copy its path, or remove it from the list. Renaming or removing an entry leaves the folder on disk alone.

## How command suggestions work

The launcher reads files in the selected folder. You can edit the command before running it.

| Project clues | Suggested action |
| --- | --- |
| Node.js scripts in package.json | Look for dev, start, then serve. Check the declared package manager, lockfiles, and installed tools. |
| Django with manage.py and requirements.txt | Run `python manage.py runserver`. |
| A single Python entry point named main.py or app.py | Run that file. Recognized Flask apps also get a local URL. |
| Static site with index.html | Serve the folder on 127.0.0.1 using Python on port 8000. |
| One Windows executable | Suggest launching that executable. |

Ambiguous projects may need a manual command. For example, a folder with both package.json and requirements.txt leaves the choice to you. Always review scripts before running them.

## Running several services

Under **Run project**, enter up to eight commands, one per line. Each starts in a separate PowerShell window in the project folder. For example, if both subfolders have a dev script, use

```powershell
npm.cmd --prefix frontend run dev
npm.cmd --prefix backend run dev
```

The launcher shows every command before starting. Commands run independently by default. Give each server its own port. If several servers start together, set the browser URL to the frontend address.

### Smart startup order

Put services in dependency order, then expand **Smart startup order** beneath the commands. For example, put the backend first and the frontend second. If the backend listens on TCP port 3000, enter 3000 after command 1. Leave a field blank to continue immediately. The profile saves these settings by line position, so review them if you reorder commands.

The launcher checks the command's own process tree for a listening TCP port. A listening socket does not guarantee that an application has finished loading data. On failure or a 60-second timeout, later commands are skipped and earlier terminals stay open for inspection. **Stop** cancels the sequence. **Restart** runs the same plan again.

### CPU and memory

Open **Project info ? Monitor** during a session to see CPU and RAM by command and in total. The monitor samples about every ten seconds while visible. CPU represents a share of total logical processor capacity. RAM sums working sets in MiB, so shared pages can count more than once. The figures include project PowerShell windows and their child processes. Separately launched editors and browsers are excluded.

### Freeing a busy port

Open **Project info ? Monitor**, enter a TCP port, and choose **Check port**. You can do this before starting a session. If you recognize the process and PID, choose **Free port** and review the warning. This immediately stops the process and can close its other ports. Only supported development runtimes owned by your Windows user in the same session are eligible.

Start or restart your commands with the released port configured in your project. The launcher does not rewrite server configuration or reserve the port. A process supervisor may reclaim it.

### Reading crash reports

The monitor shows launch failures and nonzero exit codes for the selected project. Match the command number to its line in the launch preview and check that terminal for the full error. The launcher keeps the latest 50 reports across projects in local `reports.json`. Reports include a project identifier, profile, time, command label, and failure reason. Terminal output and command text are excluded.

A nonzero code can also mean a deliberate interruption. Closing a terminal abruptly can prevent it from reporting a result. These reports cover project commands, not crashes in Electron or other desktop apps.

## Managing a session

| Control | What happens |
| --- | --- |
| **Stop** / **Restart** | Stop all tracked project terminals and their children or rerun the original commands. The session clock keeps going. |
| **Close all** | End the session and ask tracked apps to close. Save your work first. Shared windows and background apps may remain open. |
| **Resume last session** | Reload saved choices for review. Click Start to launch them again. Unsaved edits and running processes cannot be restored. |
| **X** / **Ctrl+Alt+L** | Hide the launcher in the tray or bring it back. Change the shortcut in Settings. |
| **Quit launcher** | Exit from the tray menu. Other programs keep running and the launcher loses track of them. |

**Project info → Monitor** shows tracked apps, the terminal process ID, session time, and listening ports. Time totals include idle time and are saved every 30 seconds during a session.

## Dependencies and GitHub

**Dependencies** checks direct npm packages and simple Python requirements in a local virtual environment. It checks presence, not version compatibility. Review the install plan before approving it. npm can update the lockfile and skips package scripts. Python installs use binary distributions only.

To clone, choose **New project → Clone from GitHub**, enter a GitHub HTTPS repository URL, and choose a parent folder.

To push, open the repository root and go to **Project info → GitHub**. Configure your Git author name and email first. Review the destination, branch, and files carefully. Confirming stages changes including deletions, commits them, and pushes without force. A failed commit can leave staged files. A rejected push can leave a local commit.

## Local data and privacy

Profiles, preferences, and session totals live in Electron's user data directory. Project browser profiles can retain cookies and sign-ins between sessions. Commands and links are saved as plain text. Keep tokens and passwords out of them. Check your Git changes for secrets yourself because filename checks can miss sensitive content.

## Development

Run `npm.cmd test` to execute the Node.js tests. They use temporary folders, local Git repositories, and a loopback HTTP server.

- [src/main/main.js](src/main/main.js) starts Electron and coordinates project selection, confirmations, and sessions.
- [src/main/detect.js](src/main/detect.js) suggests commands. [launch.js](src/main/launch.js) starts programs and checks server readiness.
- [src/ui](src/ui) contains the launcher and notification windows, their styles, and the preload scripts that connect them to Electron.
- [test](test) covers detection, browser behavior, Git review, package checks, and window layouts.
