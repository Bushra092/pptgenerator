# 🔬 Science PPT Generator

Convert any science textbook PDF into a complete PowerPoint — automatically.

---

## Requirements

- **Node.js** (v16 or above) → https://nodejs.org
- **Anthropic API key** → https://console.anthropic.com

---

## How to Start

### Windows
Double-click **START.bat**

### Mac / Linux
```bash
chmod +x start.sh
./start.sh
```

The app opens automatically at **http://localhost:3847**

---

## How to Use

1. **Enter your API key** at the top of the sidebar (saved in browser, not sent anywhere else)
2. **Upload your PDF** — science textbook chapter, 5–50 pages
3. **Write your prompt** — or click a quick template (Simple / Detailed / Exam / Activity)
4. **Set class and style** — Class 6 to 10, with language and color options
5. **Click Generate PPT** — AI reads the full PDF and plans 8–40 slides
6. **Preview** all slides in the app
7. **Download .pptx** — ready to open in PowerPoint or Google Slides

---

## Slide Types Generated

| Type | Description |
|------|-------------|
| `intro` | Title slide with overview |
| `concept` | Main topic explanation |
| `definition` | Key term definitions |
| `formula` | Physics/Chemistry formulas |
| `example` | Real-life examples |
| `funfact` | Interesting science facts |
| `qa` | Question & Answer format |
| `activity` | Classroom activity slide |
| `summary` | Chapter takeaways |

---

## Notes

- Works best with **text-based PDFs** (not scanned/image PDFs)
- Slide count is automatically decided based on PDF length (8–40 slides)
- Your API key stays in your browser's localStorage — never stored on server
- Each generation uses ~3,000–6,000 tokens (approximately ₹0.30–₹0.60)

---

## Folder Structure

```
scienceppt/
├── server.js          ← Backend (Node.js + Express)
├── public/
│   └── index.html     ← Frontend UI
├── START.bat          ← Windows launcher
├── start.sh           ← Mac/Linux launcher
├── package.json
└── README.md
```
