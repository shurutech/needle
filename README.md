<div align="center">

# Spotted

**Find every photo of one person in a big Google Drive folder.**

Wedding albums, trip folders, school events: point Spotted at the folder,
pick a face, and get all their photos in one place, ready to download.

Free. Open source. Your photos and faces never leave your computer.

[**Download Spotted**](https://github.com/shurutech/spotted/releases/latest)

</div>

---

## What it does

- Works with a **Google Drive folder link**. You only need to be able to open the folder in Chrome.
- Also works with a **folder on your computer**.
- Matches by **face**, so different angles, lighting and expressions still count.
- Handles **iPhone HEIC** photos, plus JPG and PNG.
- Looks inside **folders within the folder** too.
- Downloads the **original photos** of that person as one zip file.

---

## Install it (about 2 minutes)

Spotted is not in the Chrome Web Store yet, so you add it by hand. It is
easier than it sounds.

**1. Download it**
Go to the [latest release](https://github.com/shurutech/spotted/releases/latest)
and click **spotted.zip** to download it.

**2. Unzip it**
Double-click the downloaded file. You get a folder called **spotted**.
Move it somewhere you will keep it, such as your Documents folder.
Do not delete this folder later, or Chrome loses the extension.

**3. Open Chrome's extensions page**
Copy this into Chrome's address bar and press Enter:

```
chrome://extensions
```

**4. Turn on Developer mode**
Flip the **Developer mode** switch in the top right corner of that page.

**5. Add Spotted**
Click **Load unpacked** (top left) and choose the **spotted** folder from step 2.
Spotted now appears in the list.

**6. Pin it to your toolbar**
Click the puzzle piece icon at the top right of Chrome, then the pin next to
**Spotted**. Its icon now stays in your toolbar.

> Chrome may show a note about developer mode extensions when it starts. That
> is normal for extensions added this way. You can close it.

---

## Use it

**1. Open the Drive folder in Chrome**
Sign in with a Google account that can see the folder, and open it.

**2. Click the Spotted icon**
Spotted opens in a new tab with that folder already filled in.
You can also paste any Drive folder link into it yourself.

**3. Click Scan the folder (first time only)**
Spotted looks at each photo once and learns the faces in it. For 2,000
photos this takes around 15 minutes. Keep the tab open; you can use other tabs
meanwhile. If you pause, close the tab or restart, it carries on where it
stopped.

**4. Pick the person**
Tap their face in the list of people it found. Or add one or two clear photos
of them from your computer.

**5. Check the results**
Their photos appear, best matches first.
- Move the slider to show **more** or **fewer** photos.
- Tap **It's them** on photos that are right. Spotted learns from it.
- Tap **Not them** on wrong ones. They move to the **Hidden** section, and
  lookalikes drop out too. **Put back** undoes it.

**6. Download**
Click **Download** to get the original photos as one zip file.

---

## Your privacy

- **Your photos are never uploaded.** All face matching runs on your own computer, inside Chrome.
- **What it learns about faces stays in your browser.** It is never sent anywhere, never saved to Drive and never shared with anyone, not even other Spotted users looking at the same folder. Anyone else who wants to search the folder scans it in their own browser.
- **No account, no sign-up, no tracking.** Spotted only talks to Google Drive, using your normal Chrome sign-in.

To wipe everything it has learned, remove the extension from `chrome://extensions`.

---

## Gentle with your Google account

Spotted loads photo previews the same way Drive does when you scroll
through a folder yourself, a few at a time and slowly (about 3 a second).
If Google asks it to slow down, it waits and shows a countdown before trying
again. If photos keep failing, it stops and tells you, instead of retrying
over and over.

---

## Questions

**It says it cannot reach Google or the photos do not load.**
Open the folder in a normal Chrome tab first and check you are signed in with
an account that can see it. Then try again.

**Do the other people in the photos need to install it?**
No. Only the person searching needs Spotted.

**Does it work in Safari, Firefox or on my phone?**
Not yet. It needs Chrome (or Edge, Brave, Arc) on a computer.

**It missed some photos.**
Move the slider towards **more**, and tap **It's them** on a few of the right
photos. Very small, blurry or side-on faces can still be missed.

**I added new photos to the folder.**
Open the folder in Spotted again and click **Scan the rest**. Only the new
photos are scanned.

**How do I update Spotted?**
Download the new zip, replace the old **spotted** folder with it, then
click the reload arrow on Spotted in `chrome://extensions`.

---

## For developers

The extension is plain HTML and JavaScript in [`extension/`](extension), no
build step. Load it unpacked to work on it. `extension/app.html` also runs as
a normal web page for folders on your computer.

How matching works: faces and their landmarks are found with
[Human](https://github.com/vladmandic/human), each face is straightened to a
standard pose, then turned into 512 numbers by InsightFace's small recognition
model (`buffalo_s`), run with [ONNX Runtime Web](https://onnxruntime.ai).
Photos are ranked by how close their faces are to the person's.

---

## Credits and licences

Spotted's own code is under the [MIT licence](LICENSE). It bundles:

| Part | Licence |
| --- | --- |
| [Human](https://github.com/vladmandic/human) (face detection) | MIT |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) | MIT |
| [InsightFace](https://github.com/deepinsight/insightface) `buffalo_s` model (face recognition) | **Non-commercial use only** |
| [heic-to](https://github.com/hoppergee/heic-to) (iPhone photos) | LGPL-3.0 |
| [JSZip](https://github.com/Stuk/jszip) | MIT |

Because of the InsightFace model, Spotted is free for personal and
non-commercial use. Anyone who wants to build a paid product on it must swap
the model or get a licence from InsightFace.
