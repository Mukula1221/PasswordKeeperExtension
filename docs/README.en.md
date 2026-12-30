# Password Keeper

[繁體中文](../README.md) | English | [日本語](README.ja.md)

A browser extension that brings back "save passwords" and "autofill" when the browser's own password manager has been turned off. Works in Edge and Chrome. The Firefox version is still in testing.

Passwords are stored only in this computer's browser and are never uploaded anywhere. The Edge and Chrome versions downloaded from GitHub ask GitHub once a day whether there's a new version. They send no data, and you can turn this off. The Firefox version asks only when you click "Check now". Clicking "Check for breaches" on the manager page checks your passwords against Have I Been Pwned, sending only the first 5 characters of each password's hash. [PRIVACY.md](../PRIVACY.md#privacy-policy) explains what data the extension handles.

![The "Passwords" tab of the manager page, with the account list and health check labels on the left and the selected account on the right](images/en/manage-passwords.webp)

## Features

- Offers to save your password after you sign in, and fills it in the next time you open the sign-in page.
- Press `Ctrl+Shift+L` to fill in the account you used most recently on the current site.
- Handles two-step sign-in (username first, password on the next page) and the browser's own sign-in prompts.
- Generates strong passwords: random characters, or an easy-to-remember password made of a few English words. Passwords you used are kept under "Recently generated", so you can get them back if a site didn't save them.
- Quick sign-in: search the accounts for every site from the popup, and press Enter to open that site and fill in the account.
- Sign in automatically: after autofill, it clicks the sign-in button for you. You choose this for each site.
- Auto-click: after your username and password are filled in, it clicks a button you picked, such as a single sign-on button.
- App lock: lock it when you leave your desk, and encrypt your saved passwords with a custom password or with Windows Hello or Touch ID.
- Previous passwords and Trash: the last 5 passwords of each account are kept, and deleted accounts stay in the Trash for 30 days, so you can still get them back.
- Password health check: lists passwords used on several sites, weak passwords, passwords not changed for over a year, accounts still on HTTP, and duplicates whose sites differ only by www. One click also checks whether your passwords appear in breach lists.
- Encrypted backups and auto backup. You can also move passwords to and from Chrome, Edge, and Firefox with CSV files, or export just a few accounts as an encrypted file for a colleague.
- The interface is available in Traditional Chinese, Taiwanese Hokkien, English, Japanese, Korean, German, Russian, and Thai. It follows your browser language by default, and you can change it at the bottom of the manager page's sidebar. Taiwanese Hokkien can only be chosen there, since browsers have no Taiwanese Hokkien interface.
- Choose a White, Dark, Teal, Midnight, Rose, Amber, Violet, or Wisteria theme. By default it matches your system: Teal in light mode, Dark in dark mode.
- For versions downloaded from GitHub, the popup and the manager page let you know when a new version is out, and you can download it right from the manager page.

## Install

1. Go to [Releases](../../../releases) and download the latest `password-keeper-<version>.zip`. The file ending in `-firefox` is the Firefox version; see "Firefox (for testing)" below. The file ending in `-chromium-store` is for uploading to the stores, so don't install it.
2. Extract it to a folder you won't delete, such as a "Password Keeper" folder under Documents. The browser loads the extension from this folder every time it starts, so deleting the folder stops the extension from working.
3. Open the extensions page:
   - Edge: type `edge://extensions` in the address bar
   - Chrome: type `chrome://extensions` in the address bar
4. Turn on "Developer mode". In Edge it's at the bottom left; in Chrome it's at the top right.
5. Click "Load unpacked" and pick the folder you just extracted, the one that contains `manifest.json`.
6. A blue lock icon appears in the toolbar. Click the puzzle icon in the toolbar to pin it.
7. The first time you install it, a setup page opens with two steps: turning on auto backup and choosing a protection method. You can skip either one and set it later in the "Backup" and "Settings" tabs on the manager page.

   <img src="images/en/welcome.webp" width="560" alt="The setup page that opens after the first install">

Tabs that were already open before you installed need to be refreshed once before the extension works in them.

Edge and Chrome don't let you install `.crx` files from outside their stores, so extract the zip and use "Load unpacked" instead.

To check that the download hasn't been changed, compute its hash in PowerShell and compare it with the `.sha256` file of the same name on the Releases page:

```powershell
Get-FileHash password-keeper-1.14.0.zip
```

From 1.29.0, you can also use [GitHub CLI](https://cli.github.com/) to confirm that the file was built by this project on GitHub:

```powershell
gh attestation verify password-keeper-1.29.0.zip --repo Mukula1221/PasswordKeeperExtension
```

### Firefox (for testing)

The Firefox version isn't published yet. To try it now, load it temporarily in Firefox. A temporarily loaded extension is removed when you close Firefox, so you have to load it again next time. Don't keep the only copy of your passwords in it, and export an encrypted backup of anything you want to keep.

1. Go to [Releases](../../../releases) and download the latest `password-keeper-<version>-firefox.zip`. It's available from 1.19.1.
2. Type `about:debugging#/runtime/this-firefox` in Firefox's address bar.
3. Click "Load Temporary Add-on…" and choose the zip. You don't need to extract it.
4. Reload any tabs that were open before you loaded it.

The Firefox version doesn't check for updates automatically. Click "Check now" in the Versions tab on the manager page. When a new version is out, click "Download", then load the downloaded zip with steps 2 and 3 above. Your saved passwords and settings stay.

How the Firefox version differs from the Edge and Chrome versions:

- App lock has no system verification encryption. You can choose off or custom password encryption.
- It can't be used in private windows. Firefox's add-on policies don't allow storing data from private browsing, so private windows get no autofill and no offer to save passwords.
- Locking the screen locks the extension only when the idle time is up.

## Update

Edge and Chrome release versions check GitHub for a new version once a day. For the Firefox version, see "Firefox (for testing)" above. When one is available, a green notice appears at the top of the popup, and the Versions tab on the manager page lets you download the new zip or click "Check now". Browsers don't let extensions you loaded yourself replace themselves, so after downloading, install it with the steps below.

1. First export an encrypted backup from the "Backup" tab on the manager page, just in case.
2. Download the new zip and extract it. You can extract it over the old folder or into a new folder.
3. If you replaced the old folder, click "Reload" on the Password Keeper card on the extensions page. If you used a new folder, click "Load unpacked" and pick it, then delete the old folder once the new version works.
4. Refresh any open tabs once.

Edge and Chrome release versions downloaded from Releases always have the extension ID `fgmjnolhbeohanamhnomcpmolhdapdkg`. A new version installed from a different folder is still the same extension, so your saved passwords, settings, and app lock stay. If a new version needs new permissions, the browser asks once.

Loading the source folder directly gives you a development version. Its ID depends on the folder location, so it's a different extension from the release version and they don't share data. To switch from the development version to the release version, export an encrypted backup from the development version, install the release version, import the backup, and set up app lock and auto backup again. Don't keep both versions turned on at the same time, or both will autofill.

## How to use

### Save passwords

<p align="center">
  <img src="images/en/save-prompt.webp" width="640" align="top" alt="After you sign in, "Save this password?" appears at the top of the page">
</p>

- **Save**: Sign in to any site once and "Save this password?" appears at the top of the page. Click "Save" to keep it, or "Edit" to change the username or password first. After you click "Never for this site", that site won't ask again. Some sites make you pick from a menu when you sign in, and only then show a field for the answer, such as a forum's security question. Your choice and answer are saved along with the password and filled in next time. If signing in takes three or more fields, such as a company code or a national ID number for online banking, every field is saved and filled in too. You can see or remove these in the account details on the manager page.

### Autofill

<p align="center">
  <img src="images/en/pick-account.webp" width="640" align="top" alt="Clicking the username field lists the accounts saved for this site">
</p>

- **Autofill**: The next time you open the same site's sign-in page, your username and password are filled in. You can turn this off per site in the "Per-site settings" table on the "Settings" tab of the manager page, or with "Autofill" under "This site" in the popup. The autofill switch on the "Settings" tab is the master switch: when it's off, nothing is filled in on any site.
- **Choose an account**: If you saved several accounts for the same site, clicking the username or password field shows a list. A small lock at the right of the username field means this site has saved accounts. Use the arrow keys to choose, Enter to fill, and Esc to close. The list closes when you start typing. Pressing the down arrow in a focused field also opens the list. If there are many accounts, you can scroll the list.
- **Shortcut**: Press `Ctrl+Shift+L` to fill in the most recently used account for the current site. To change the shortcut, go to `edge://extensions/shortcuts` (Chrome: `chrome://extensions/shortcuts`).
- **Sign in automatically**: Check "Sign in after autofill" in the "Per-site settings" table on the "Settings" tab of the manager page, or under "This site" in the popup. From then on, when you open that site's sign-in page, the extension signs in for you right after autofill. It only clicks when autofill succeeded and the page has exactly one sign-in form. Choosing an account from the list by hand doesn't sign in. If there are several buttons, it clicks the one that says "Sign in", never "Sign up", "Forgot password", or "Cancel".
- **The browser's own sign-in prompt**: For sign-in prompts that the browser shows itself (Jenkins and network devices, for example), if that site has a saved account here, the prompt is answered automatically and doesn't appear. If the username or password is wrong, the prompt appears as usual the second time. Credentials typed into that prompt can't be saved; save them first with "Add account" in the popup. It isn't answered automatically when the request comes from another website: one that loads the site in a frame, calls it in the background, or sends it a form with POST. Sites with autofill turned off aren't answered either.
- **Fix wrong fields**: If a sign-in form with three or more fields is filled in wrong, click the username field, then "Wrong fields?" at the bottom of the list. A label next to each field shows what went in. Click a label to change it, then click "Remember" to use your choices from then on.

<p align="center">
  <img src="images/en/field-labels.webp" width="640" align="top" alt="After you click "Wrong fields?", a label next to each field shows what was filled in">
</p>

### Generate strong passwords

<p align="center">
  <img src="images/en/generate.webp" width="640" align="top" alt="Clicking the new password field on a sign-up page offers "Generate a strong password" and "Generate a shorter one"">
</p>

- **Generate a strong password**: When you sign up or change a password, click the new password field. "Generate a strong password" is at the top of the list. It fills in both the new password and the confirmation field, and copies the password to the clipboard. It also appears on sign-up pages with a single password field, with your saved accounts listed below it. After you submit the form, you're asked whether to save it as usual. Set the length and character types under "Generate password" in the toolbar popup. You can also switch to "Easy to remember" there, which joins English words from the EFF wordlist. You can choose the number of words, the separator, capitalization, and adding a number.
- **When a site limits passwords**: "Generate a strong password" follows the site's limits on length and characters, and the list shows the longest length allowed. The limits are read from the password field and the text next to it. If a site only complains after you submit, click the password field and generate again, and the new password follows the site's error message. If a site rejects the strong password without explaining its limits, choose "Generate a shorter one" for 12 letters and digits.
- **Recently generated**: Passwords from "Generate a strong password" on web pages, and ones you copy or fill on the page from the popup, are kept under "Recently generated" in the popup's "Generate password", up to 20. If a site didn't save your new password, you can get it back there. This history is protected by the app lock along with your passwords, and it's included in encrypted backups.

### Toolbar popup

<p align="center">
  <img src="images/en/popup-site.webp" width="32%" align="top" alt="The "This site" tab of the popup">
  <img src="images/en/popup-search.webp" width="32%" align="top" alt="Searching the accounts of all sites in the popup">
  <img src="images/en/popup-generate.webp" width="32%" align="top" alt="The "Generate password" tab of the popup">
</p>

- **Toolbar icon**: Click the lock to open the popup. It has three tabs at the bottom: "This site", "Generate password", and "Manage all passwords". "This site" shows the accounts saved for the current site, and lets you fill them in, copy passwords, and add accounts. If the account you add is already saved, it asks before updating it. The number on the icon is how many accounts the current site has.
- **Quick sign-in**: Type part of a site or username in the search box at the top of the popup to list matching accounts. Click "Open" or press Enter to open that site in a new tab; this account is filled in when the page loads.

### Manager page

- **Manager page**: Click the lock, then "Manage all passwords" to search, edit, delete, back up, and turn off autofill. The tabs are in the sidebar. On the "Passwords" tab, the account list is on the left; click an account to see its details on the right. In a narrow window, only one side is shown at a time. To export a few accounts for a colleague or delete several at once, click "Select" first. You can write a note right in the details without opening "Edit". Click a section title on any tab to collapse it. The "About" tab shows the version, where your data is stored, where the extension connects, GitHub links, and every permission it uses.
- **Share a few with a colleague**: Click "Select" on the "Passwords" tab of the manager page, check the accounts to share, click "Export selected (encrypted)", and set a password. Your colleague imports it with "Import" under Encrypted backup in the Backup tab. Tell them the password separately. The file includes notes, previous passwords, menu answers, and other sign-in fields, but not your settings.
- **Previous passwords**: For accounts whose password you changed, the details on the right of the manager page have "Previous passwords" that you can expand. Up to 5 are kept. If the site didn't actually accept the change, you can get the old password back here.
- **Trash**: Deleted accounts go to the trash first, including ones you select and delete together on the "Passwords" tab and "Delete all passwords". They're kept for 30 days by default and can be restored during that time, then removed automatically. Change the number of days on the "Trash" tab (1–365). You can select several to restore or delete permanently at once.
- **Clear the clipboard after copying**: In the "Autofill" section of the Settings tab on the manager page, you can have the clipboard cleared 30 seconds, 1 minute, or 2 minutes after you copy a password. It's also cleared when the extension locks. It's cleared only if the clipboard still holds that password. The first time you choose this, the browser asks for clipboard permission.

![After you click "Select", check several accounts to export or delete them together](images/en/manage-select.webp)

### Password health check

![Clicking the "Weak" label lists only the accounts with that problem, with the reason on the right](images/en/manage-health.webp)

- **Password health check**: The manager page lists passwords used on several sites, weak passwords, passwords not changed for over a year, addresses still on HTTP, and duplicates whose sites differ only by www and have the same username and password. Tags above the list show how many there are. Click a tag to list only the accounts with that issue, and click it again to show all. Each account's issues are shown at the top of its details on the right. Click "Ignore" for internal devices that only support HTTP, and they won't be listed again.
- **What counts as weak**: passwords that are too short, use only one kind of character, are used by many people (such as `a1b2c3d4`), are a common word with only digits added (`Taiwan2024`), are mostly sequences or repeats (`Qwer1234`), or are the username or site name with a few characters added. The list of common passwords comes with the extension, so nothing goes over the network.
- **Breach check**: "Check for breaches" next to the health check looks up your saved passwords in Have I Been Pwned's breach lists and shows how many times each appears. Only the first 5 characters of each password's hash are sent, so the service can't tell which password it is. Results aren't saved, so check again after reopening the manager page. In the Firefox version, the first click shows Firefox's consent prompt.

### Auto-click

<p align="center">
  <img src="images/en/pick-button.webp" width="720" align="top" alt="After you pick a button on the page, choose when to click it">
</p>

- **Auto-click**: Use this when you still have to click a button after your username and password are filled in, or when the page only has a single sign-on button. Open that page, click "Pick a button to auto-click" in the popup, and click the button on the page. This only selects the button and doesn't actually click it. Then choose whether to click after autofill or as soon as the page opens. From then on, the button is clicked automatically when you open that page. You can pick several buttons on the same page; each rule waits until the previous one is done. Rules are in the "Auto-click" section of the "Settings" tab on the manager page, grouped by site, and each site can be collapsed. You can reorder rules with ▲▼, turn them on or off, delete them, or change the button text, URL, selector, when to click, the interval, and what to do if the button never appears. By default a rule only applies to the page you picked it on. `*` matches any characters, so use `*` for the whole site. Changing the selector clears the button text, and an empty button text means only the selector is used.
- **Add auto-click rules by hand**: In the "Auto-click" section of the "Settings" tab, click "+ Add" and fill in the site, URL, and selector. The button next to the section title adds a rule for a new site. The button inside each site section fills in that site, and the new rule goes to the end of that site. You can paste a full URL into the site field; it's split into the site and the URL automatically, without the query string. You can't add a rule if one with the same site, URL, and selector already exists.

### App lock

!["App lock" on the "Settings" tab, with three protection methods](images/en/manage-lock.webp)

- **App lock**: A lock for the whole tool. Choose a protection method under "App lock" on the "Settings" tab of the manager page:
  - Off: no lock, and passwords on disk aren't encrypted.
  - Encrypt with custom password: set a custom password of at least 12 characters, and your saved passwords are encrypted with it. After the browser restarts, or after an idle or manual lock, unlock with the custom password. No system verification setup is needed.
  - Encrypt with system verification: your saved passwords are encrypted with Windows Hello or Touch ID (or a security key or phone on systems without a built-in authenticator), and you always unlock with system verification, so there's no password to remember. Setup asks for system verification twice; the second time checks that it can provide the secret used for encryption. On Windows, a 45-second countdown runs in between so Windows can add the new passkey to its list; you can also select "Start step 2 with Windows Hello now" instead of waiting. If this computer can't, you can't choose this method and should use custom password encryption instead.

  Both encryption methods need auto backup turned on first. If you haven't set an auto backup password, choosing encryption opens "Set a backup password first". Once it's set, auto backup turns on and saves a copy right away, then encryption setup continues. While it's locked, the popup, the manager page, autofill on web pages, the shortcut, and the browser's sign-in prompts all need to be unlocked first. It locks when you haven't used the computer for a set number of minutes, when Windows goes to the lock screen, when the browser restarts, or when you click "Lock" at the top right of the popup. With encryption on, locking reloads the manager page and the popup, and clears the passwords the extension filled in on web pages. When the app isn't locked, the manager page opens without asking you to verify again. You can unlock from the popup, or by clicking "Locked" under a username or password field on a web page. Either way, a small separate window opens and closes itself once you're unlocked. If Windows Hello doesn't pop up, click "Click here to open it again" in that window. Switching to Off also requires verification.

  If you turned on app lock in 1.15.0 or earlier, it becomes the old "Lock screen only" setting after the update: it still unlocks with system verification, but passwords on disk aren't encrypted. The App lock section asks you to choose another method, and once you switch you can't go back.

<p align="center">
  <img src="images/en/locked-page.webp" width="48%" align="top" alt="Clicking the username field while locked lets you unlock from there">
  <img src="images/en/unlock.webp" width="48%" align="top" alt="The separate unlock window, waiting for Windows Hello">
</p>

### Theme and language

![The eight color themes](images/en/themes.webp)

- **Theme**: Use "Theme" at the bottom of the manager page's sidebar to choose Match system, or White, Dark, Teal, Midnight, Rose, Amber, Violet, or Wisteria. Match system uses Teal in light mode and Dark in dark mode, and switches when your system does. The popup, manager page, unlock window, and prompts on web pages all switch together.
- **Display language**: Use "Language" at the bottom of the manager page's sidebar to choose the browser default, 繁體中文, 台語, English, 日本語, 한국어, Deutsch, Русский, or ไทย. The manager page switches right away, the popup and unlock window use the new language the next time they open, and prompts on open web pages switch too. The extension's name and description on the extensions page, the shortcut description, and the toolbar icon tooltip are shown by the browser, so they still follow the browser language.

## Backup

Your passwords exist only in this browser. If you remove the extension, or clear browsing data with extension data included, your passwords are gone. Back up regularly.

![The "Backup" tab of the manager page](images/en/manage-backup.webp)

- **Encrypted backup (recommended)**: In the Backup tab on the manager page, click "Export" under Encrypted backup, set a backup password, and choose where to save the file. It's saved as a `.pkbak` file. The file can't be opened without this password, and a forgotten password can't be recovered. "Import" under Encrypted backup restores it after you pick the file and enter the password. Existing accounts are merged, not duplicated.
- **What importing restores**: Accounts, settings, auto-click rules, the trash, recently generated passwords, the color theme, and the language. Your settings are replaced with the ones in the file, so importing an old backup takes your settings back to that point. Accounts and rules that exist only on this computer aren't deleted. App lock and auto backup are tied to the computer, so set them up again. Files saved with 1.23.3 or earlier don't contain settings.
- **Auto backup**: Turn it on in the "Backup" section of the manager page. First set an auto backup password (the extension doesn't keep it, so if you forget it you can't open the backup files), choose daily or weekly and a time, and name a subfolder. At that time, if your passwords or settings changed since the last backup, an encrypted file is saved to that subfolder under the browser's Downloads folder. If the time is missed, the backup runs the next time you open the browser. Extensions can only write under Downloads; that's a browser limitation. "Back up now" at the top right of the "Backup" tab saves a copy right away and is recorded as manual.
- **Backup history**: The full path and number of accounts of each backup are recorded in the "Backup history" table on the manager page. You can filter by auto or manual, and up to 100 entries are kept. Changing the auto backup subfolder is also recorded. Older files stay in the old location, so delete them yourself if you want.
- **Delete backup history**: For one entry, click "Delete" on that row. For several, select them and delete them together. You're asked whether to delete the backup files on the computer too. Files that can't be deleted are listed so you can delete them yourself.
- **CSV**: "Export" under CSV file saves an unencrypted CSV file with the same columns that Chrome and Edge use (`name,url,username,password,note`, without menu answers or other sign-in fields). Chrome, Edge, and Firefox can import it directly. Keep it somewhere safe. More than 3000 accounts are split into several files, because Chrome and Edge import at most 3000 at a time. "Import" under CSV file reads these files and the password files exported by Chrome, Edge, Firefox, and Safari, including files saved by Excel in Big5.
- **Move passwords to and from the browser**: Extensions can't read or write the browser's built-in passwords directly, so passwords can only be moved with CSV files, and nothing syncs automatically. The browser password pages are Chrome `chrome://password-manager/settings`, Edge `edge://settings/passwords`, and Firefox `about:logins`; look for export and import there. When you import here, accounts with the same site and username are merged. If the file has an old password that was already changed here, or a Firefox file records an earlier change time, the one here is kept, so moving back and forth won't replace a newer password with an older one. A file without notes won't clear the notes here. Passwords for mobile apps (starting with `android://`) aren't imported. Delete the CSV file when you're done.
- **Reminder**: If you haven't backed up for more than 30 days and passwords were added or changed in that time, a yellow reminder appears at the top of the toolbar popup. Change the number of days in the "Backup" section of the manager page; 0 turns it off.

## Permissions

| Permission | What it's for |
| --- | --- |
| All sites (`http://*/*`, `https://*/*`) | Sign-in forms can be on any site, so the extension needs to find sign-in fields, offer to save, autofill and auto-click on web pages. |
| `storage` | Keeps your accounts, passwords, settings and backup history in this computer's browser. |
| `unlimitedStorage` | Stops the browser from clearing the key that unlocks your passwords when the disk is almost full. |
| `activeTab` | Tells the extension which site the current tab is on when you click the toolbar icon or press the shortcut. |
| `downloads` | Saves exports and auto backups to your computer, and can also delete a backup file when you delete its history entry. |
| `alarms` | Wakes the extension at the set time for auto backup and for the GitHub version's daily update check. |
| `idle` | With app lock on, locks the extension when you haven't used the computer for a while or the screen locks. |
| `webRequest`, `webRequestAuthProvider` | Answers the browser's own sign-in prompt with a saved account, without looking at any other requests. |
| `clipboardRead`, `clipboardWrite`, `offscreen` (optional) | Requested only when you turn on "Clear the clipboard after copying a password". When the time is up, it checks whether the clipboard still holds the password it copied and clears it if so. The Firefox version doesn't use `offscreen`. |

Each page only gets the accounts for its own site. The extension decides which site it is from the address the browser reports, not from anything the page sends. Page content is never sent anywhere.

## Good to know

- **No encryption by default.** When the protection method is "Off" or the old "Lock screen only", passwords are stored in the browser profile with only simple encryption, and the key is kept in the same place, so anyone who gets into your Windows account can see all your passwords. To protect against this, choose custom password or system verification encryption under "App lock". Encrypted backup files are different: they can't be opened without the backup password.
- **Developer mode is required.** If your company has also locked developer mode, you can't install the extension. Edge and Chrome may warn about developer mode extensions when they start; choose to keep the extension.
- **Checking for updates connects to GitHub.** Edge and Chrome release versions ask `api.github.com` for the latest version number once a day. It's a single request without cookies, and it never sends passwords, sites, or settings. You can turn it off in the Versions tab on the manager page. The Firefox version and development versions don't check automatically; they ask only when you click "Check now".
- **The breach check connects to Have I Been Pwned.** It connects to `api.pwnedpasswords.com` only when you click "Check for breaches" on the manager page. For each password it sends only the first 5 characters of its SHA-1 hash. Requests carry no cookies and ask the service to add padding, so others can't guess which range you asked about from the response size.
- **The Firefox version isn't published yet.** To try it now, load it temporarily as described in "Firefox (for testing)" under Install.
- **Sites are matched by their full domain.** jira.example.com and gitlab.example.com are two sites, and their accounts don't show up on each other. www.example.com and example.com also count as two.
- **Verification is tied to the extension ID.** the release version isn't affected by changing folders, but the development version needs app lock set up again after its folder moves. If system verification stops working (for example, your company turns off Windows Hello) or you forget the custom password, you can't unlock. Click "Forgot the custom password, or system verification isn't working?" on the unlock screen to clear your data; with the old lock screen only setting, remove and reinstall the extension. Either way, import a backup afterward, so keep auto backup on. Auto backup still runs while locked.
- **No autofill in cross-site iframes.** For safety, sign-in pages framed inside another site aren't filled in automatically, and the popup's "Fill" button and the shortcut don't fill them either. You can still click a field and choose an account from the list. You'll be asked once before it fills in.
- **No autofill on unencrypted pages.** If the address starts with `http://` but the account was saved on an `https://` address, it isn't filled in automatically, and the shortcut doesn't fill it either. Choosing the account from the list asks once first, and the popup's "Fill" button needs two clicks. Accounts that were saved on an `http://` address are filled in as usual.
- **No autofill into hidden sign-in forms.** Sign-in forms that are transparent or moved off the page aren't filled in automatically, so ad scripts can't quietly collect your login.
- **Nothing is filled in when a page covers the account list.** If a page makes the account list transparent or puts something on top of it, clicking it won't fill anything in, and you'll be asked to use the toolbar button instead. The list has to stay visible for half a second before a click counts. The same can happen while the page has its own dialog or pop-up open. "Fill" in the popup and the shortcut still work.
- **Clipboard history isn't cleared.** Clearing the clipboard only clears what's currently in it. Entries in Windows clipboard history (Win+V) stay.
- **No prompt when sign-in fails.** If you're still on the same URL and the sign-in form is still there after you submit, or the same sign-in box shows up again at another URL, it's treated as a wrong password and you aren't asked to save. Leaving through a link such as "Forgot password" after that doesn't ask either. A few sites still show the same sign-in box after a successful sign-in. Those sites won't ask, so save the account by hand with "Add account" in the popup.
- **One-time passwords aren't filled in or saved.** Fields labeled as a one-time password, verification code, or OTP don't get your sign-in password, and what you type there never replaces your saved password. Fields named only token or code count as a one-time password only on the next page within 2 minutes after you sign in, because some sites use those names for the sign-in password itself. A few VPNs give the one-time password field the same name as the password field. Your sign-in password is still filled in there, so clear it before you type. The digits you type don't replace your saved password.
- **The password isn't shown when you end up on a different address.** For example, you sign in at sso.example.com and land on app.example.com. You're still asked, and the password you just typed is saved. To change it, save first, then edit it on the manager page.
- **Two-step sign-in** (username first, password on the next page, like Microsoft's sign-in page) is supported, but every site does it differently. If a site can't be filled in, use "Fill" or "Copy password" in the toolbar popup.
- **When auto-click doesn't click**: app lock is locked; this tab already clicked the same rule within the interval; this tab clicked sign out and the pause hasn't ended; the button didn't appear within 15 seconds of this rule's turn; or the button text differs from when you picked it. Rules that click after autofill also need the username and password filled in and no empty fields in the form. Pages with a verification code aren't clicked, and empty optional fields count as empty.
- **Auto-click timing**: The "Auto-click" section has a "Default interval" and a "Pause after sign-out", both 300 seconds by default. Set the pause to 0 to turn it off. Each rule can have its own interval; leave it empty to use the default. "Sign in after autofill" also uses the default interval. The interval only decides how soon the button can be clicked again; it's clicked again only after the page reopens or navigates. For sites where you might mistype a password, don't set the interval too short, or your account might get locked.
- **Auto-click order**: Each rule waits up to 15 seconds. If the button doesn't appear, a rule set to skip moves on to the next rule, and a rule set to stop doesn't click the later ones; it starts over when the page changes. Rules that click after autofill join the queue only after the username and password are filled in, and on pages without a sign-in form they don't hold up later rules. Iframes in a page keep their own order and don't wait for the outer page.
- **What auto-click can't do**: If the site checks whether a real person clicked, or the button opens a new window, auto-click does nothing or is blocked by the browser. Buttons inside web components (Shadow DOM) can't be picked. Iframes from other sites aren't clicked.

## Development

Development setup, project structure, tests, and the release process are described in [CONTRIBUTING.md](../CONTRIBUTING.md) (in Traditional Chinese). See [CHANGELOG.md](../CHANGELOG.md) for what changed in each version; the "Versions" tab on the manager page shows the same history.

Please report security issues privately as described in [SECURITY.md](../SECURITY.md) instead of opening a public issue.

## License

[MIT](../LICENSE)

The wordlist for easy-to-remember passwords is the [EFF Large Wordlist](https://www.eff.org/files/2016/07/18/eff_large_wordlist.txt) by the Electronic Frontier Foundation, licensed under [CC BY 4.0](https://www.eff.org/copyright). The changes are removing the dice numbers at the start of each line and the four words that contain a hyphen (drop-down, felt-tip, t-shirt, yo-yo). Each of those words would look like two words when "-" is the separator.

The common password list for the health check is built from these four lists, keeping only what the health check needs:

- [NCSC](https://github.com/danielmiessler/SecLists/blob/master/Passwords/Common-Credentials/100k-most-used-passwords-NCSC.txt): Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- [SecLists](https://github.com/danielmiessler/SecLists) (xato-net): MIT, Copyright (c) 2018 Daniel Miessler
- [Pwdb](https://github.com/ignis-sec/Pwdb-Public): MIT, Copyright (c) 2020 Ata Hakçıl
- [Chinese-Common-Password-List](https://github.com/NihaoKangkang/Chinese-Common-Password-List): MIT, Copyright (c) 2024 Kyi Wong
