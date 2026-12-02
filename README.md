<div align="center">

<img src="docs/logo.png" width="96" alt="Needle logo">

# Needle

**Find anyone in a haystack of photos.**

Point Needle at a Google Drive folder, tap a face,
and get every photo of that person, ready to download.

Free and open source. Your photos never leave your computer.

### [⬇ Download Needle](https://github.com/shurutech/needle/releases/latest/download/needle.zip)

<img src="docs/screen-start.png" width="760" alt="Needle's start screen: a big headline, a pile of photo cards with one highlighted in gold, and step 1, Choose the photos">

</div>

## What people use it for

| | |
| --- | --- |
| **A wedding album** | 2,400 photos from three photographers. A guest scans once, then finds the 30 they are in. |
| **A school trip** | Parents get every photo of their own child from the class folder, without scrolling through everyone else's. |
| **An office offsite** | Everyone downloads their own photos for their profile, no "can you send me mine?" messages. |
| **The family archive** | Gather every photo of grandma from decades of scanned albums into one folder. |

It matches by face, so different angles, lighting, glasses and expressions still count.
iPhone HEIC photos work too, and folders inside the folder are searched as well.

## Install it (about 2 minutes)

Needle is not in the Chrome Web Store yet, so you add it by hand. Four steps:

<img src="docs/install.svg" width="100%" alt="Four steps: 1 download needle.zip, 2 unzip to a needle folder, 3 open chrome://extensions and switch on Developer mode, 4 click Load unpacked and pick the needle folder">

1. **Download** [needle.zip](https://github.com/shurutech/needle/releases/latest/download/needle.zip).
2. **Unzip it.** Double-click the file. Move the **needle** folder somewhere you will keep it, like Documents. Do not delete it later.
3. **Open Chrome's extensions page.** Paste `chrome://extensions` into the address bar and press Enter. Switch on **Developer mode** in the top right corner.
4. **Click Load unpacked** (top left) and choose the **needle** folder.

Then click the puzzle piece icon at the top right of Chrome and pin **Needle**, so its icon stays in your toolbar.

> Chrome may mention "developer mode extensions" when it starts. That is normal for extensions added this way.

Works in Chrome on a computer. Other Chrome-based browsers, like Edge and Brave, should work too.

## Use it

<img src="docs/screen-scan.png" width="100%" alt="Needle at step 2, Learn the faces: 7 of 20 photos scanned, with a gold progress bar and a Pause button">

1. **Open the Drive folder** in Chrome, signed in with an account that can see it. **Click the Needle icon.** Needle opens with that folder filled in. You can also paste any folder link, or drop in a folder from your computer.
2. **Click Scan the folder.** Needle looks at every photo once and learns the faces. It goes slowly on purpose, about 35 minutes for 2,000 photos. Keep the tab open; you can use other tabs. Pause any time, it carries on where it stopped.
3. **Add a photo of the person**, or a few. You can do this right after the scan starts: their photos show up straight away and more join while it scans. When the scan is done you can also tap anyone in the list of faces it found.
4. **Check and download.** Their photos appear, best matches first. Move the slider for more or fewer. Tap **Not them** on wrong ones and **It's them** on right ones; each tap teaches it. Then click **Download**.

## How it works, behind the scenes

```mermaid
flowchart LR
  A[Drive folder] -->|one photo a second| B[Find the faces]
  B --> C[Straighten each face]
  C --> D[Turn it into 512 numbers]
  D --> E[(Kept in your browser)]
  F[Your photo] --> G[Its 512 numbers]
  G -->|compare| E
  E --> H[Photos of you, best first]
```

1. **Reading the folder.** Needle asks Google Drive for the list of photos in the folder, and in the folders inside it, using your own Chrome sign-in. It is the same list Drive shows when a folder is embedded on a web page.
2. **Looking at each photo.** It fetches a preview of each photo (1,200 pixels wide, not the original), one a second.
3. **Finding faces.** A small face-finding model looks for faces in the preview and marks 468 points on each one: the corners of the eyes, the tip of the nose, the edges of the mouth, and so on.
4. **Straightening.** Using those points, it turns and resizes each face so the eyes and mouth always sit in the same place, like lining up passport photos.
5. **A face fingerprint.** A face-recognition model turns each straightened face into a list of 512 numbers. Photos of the same person give similar numbers, even with a different angle, light or expression. Different people give very different numbers. The list is numbers, not a picture.
6. **Remembering.** The numbers, and a small preview of each photo, are saved in your browser. That is why a second search is instant, and why a scan can pause and carry on later.
7. **Finding a person.** Your photo goes through steps 3 to 5 too. Needle then compares its numbers with every face it remembers and scores how close each one is. The slider decides how close is close enough.
8. **Learning from your taps.** "It's them" adds that face to the examples of the person, so more of their angles are found. "Not them" adds it to a list of lookalikes, and any face closer to a lookalike than to the person is hidden.
9. **The list of people.** Faces whose numbers are very close are grouped together. Each group is one person, shown by their biggest face. Only people in 2 or more photos are listed.
10. **Downloading.** Needle fetches the original photos one a second and packs them into one zip file, right in your browser.

All of this runs on your computer. The only things Needle asks the internet for are the folder's photos from Google Drive and the page's font from Google Fonts. No photo or face data is ever sent.

## Your privacy

- **Photos are never uploaded.** All face matching runs on your computer, inside Chrome.
- **What it learns stays in your browser.** The face data and a small preview of each photo (about 45 KB each) are kept only in this browser. They are never sent anywhere and never shared, not even with other Needle users on the same folder.
- **No account, no sign-up, no tracking.**
- **Forget anytime.** Click **Forget this folder** to delete what it kept for a folder, or remove the extension to delete everything.

## Gentle with your Google account

Needle reads the folder the way you would, through your own Chrome sign-in, and it is careful about it:

- **One photo a second**, the pace Drive's own guidelines ask automated tools for.
- **Stops at the first warning.** If Google asks it to slow down, Needle stops everything at once and tells you to try tomorrow. If Google does not answer properly (which is also how a "not a robot" check looks to Needle), it tries once more after 20 seconds, then stops. It never retries in a loop.
- **Daily limit** of about 3,000 photos per browser, counting photos scanned and downloaded. Bigger folders carry on the next day.
- **Each photo is fetched once while scanning.** Results then use the small previews kept in your browser. Downloads fetch the originals, at the same pace.

> **Please note:** Needle is not made or approved by Google. It uses the same Drive pages your browser uses, not an official Google tool, so it may not fit Google's terms of service. The usual worst case is that Google pauses downloads for a day; we found no reports of accounts being closed for this. Only use it on folders you own or were shared with you.

## Questions

**It says it cannot open the folder.**
Open the folder in a normal Chrome tab and check you are signed in with an account that can see it. Then try again.

**Do the other people need to install it?**
No. Only the person searching needs Needle.

**It missed some photos.**
Move the slider towards **More**, and tap **It's them** on a few right photos. Very small, blurry or side-on faces can still be missed.

**New photos were added to the folder.**
Open it in Needle again and click **Scan the rest**. Only the new photos are scanned.

**How do I update Needle?**
Download the new zip, replace the old **needle** folder with it, then click the reload arrow on Needle in `chrome://extensions`.

## For developers

Plain HTML and JavaScript in [`extension/`](extension), no build step. Load it unpacked to work on it.

Tests run Needle as a real extension in Chrome, with Google Drive replaced by a fake, so they never touch a real Google account:

```
npm install
npx playwright install chromium
npm test
```

Put about 20 test photos, with a few people appearing more than once, in `tests/photos/folder`, and two photos of one of them in `tests/photos/ref`.

Faces are found with [Human](https://github.com/vladmandic/human), straightened, and turned into 512 numbers by InsightFace's `buffalo_s` model running in [ONNX Runtime Web](https://onnxruntime.ai). Photos are ranked by how close their faces are to the person's.

## Credits and licences

Needle's own code is [MIT](LICENSE). It bundles:

| Part | Licence |
| --- | --- |
| [Human](https://github.com/vladmandic/human), face detection | MIT |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) | MIT |
| [InsightFace](https://github.com/deepinsight/insightface) `buffalo_s`, face recognition | **Non-commercial use only** |
| [heic-to](https://github.com/hoppergee/heic-to), iPhone photos | LGPL-3.0 |
| [JSZip](https://github.com/Stuk/jszip) | MIT |

Because of the InsightFace model, Needle is free for personal and non-commercial use. A paid product built on it must swap the model or get a licence from InsightFace.
