# Chrome Web Store: Privacy practices tab

## Single purpose
TabSpeaker reads the article on the current web page aloud with a text-to-speech voice that runs
on the user's own computer.

## Permission justifications

**activeTab**
Lets TabSpeaker read the page the user is on, only when the user asks it to (toolbar icon, the
"Read page aloud" / "Read selection aloud" menu items or the keyboard shortcuts). Without it the
extension couldn't get the article text. It has no standing access to any website.

**scripting**
Runs the article extractor (Mozilla Readability plus our own cleanup) in the tab the user asked to
read, to get the article's text, headings and order. The text is turned into speech on the user's
computer and never sent anywhere.

**sidePanel**
The player (play / pause, speed, voice, the article text with the current word highlighted) is
shown in Chrome's side panel next to the page.

**storage**
Saves the user's settings (voice, speed, quality, device) and whether the voice model has been
downloaded, locally in the browser.

**contextMenus**
Adds "Read page aloud" and "Read selection aloud" to the right-click menu.

**Host permissions (optional, `<all_urls>`)**
Not granted at install. Only if the user turns on "Let the panel's Read buttons work on any page"
in the settings does Chrome ask them for access to all sites, so the panel's buttons can read a
page without clicking the toolbar icon first. Turning the setting off removes the permission.

## Are you using remote code?
No, I am not using remote code.
(All JavaScript and WebAssembly ships in the package. The voice model weights and voice files are
downloaded from Hugging Face on first use; they are data, not executable code.)

## Data usage
What user data do you collect? Tick nothing: TabSpeaker collects no user data.

Page text is processed only inside the user's browser, to produce speech, and is never
transmitted, stored on a server, or shared. The only network requests download the voice model
files from huggingface.co. These contain no user data and are cached by the browser.

Certifications (tick all three):
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

## Privacy policy URL
Host store/privacy-policy.html (for example on GitHub Pages) and paste its URL.
