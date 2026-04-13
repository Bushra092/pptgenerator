import express from 'express';
import multer from 'multer';
import PptxGenJS from 'pptxgenjs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import path from 'path';
import https from 'https';
import http from 'http';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ── PDF text extraction ───────────────────────────────────────────────────────
async function extractPDFText(buffer) {
  const data = new Uint8Array(buffer);
  const pdf  = await pdfjsLib.getDocument({ data, useWorkerFetch:false, isEvalSupported:false, useSystemFonts:true }).promise;
  let text = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page    = await pdf.getPage(i);
    const content = await page.getTextContent();
    text += `\n--- Page ${i} ---\n` + content.items.map(x => x.str).join(' ');
  }
  return { text: text.trim(), pages: pdf.numPages };
}

// ── HTTP/HTTPS fetch helper ───────────────────────────────────────────────────
function fetchURL(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('Too many redirects'));
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if ([301,302,303,307].includes(res.statusCode))
        return fetchURL(res.headers.location, redirects+1).then(resolve).catch(reject);
      if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

// ── Gemini AI call ────────────────────────────────────────────────────────────
function callGemini(prompt, apiKey) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 8192, temperature: 0.2 }
    });
    const req = https.request({
      hostname: 'generativelanguage.googleapis.com',
      path: `/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const p = JSON.parse(d);
          if (p.error) return reject(new Error('Gemini error: ' + p.error.message));
          const text = p.candidates?.[0]?.content?.parts?.[0]?.text || '';
          if (!text) return reject(new Error('Gemini returned empty response'));
          resolve(text);
        } catch(e) { reject(new Error('Could not parse Gemini response: ' + e.message)); }
      });
    });
    req.on('error', e => reject(new Error('Network error: ' + e.message)));
    req.write(body);
    req.end();
  });
}

// ── Routes ────────────────────────────────────────────────────────────────────
app.post('/api/parse-pdf', upload.single('pdf'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file received' });
    const { text, pages } = await extractPDFText(req.file.buffer);
    if (text.length < 50) return res.status(400).json({ error: 'PDF has no readable text (might be scanned image)' });
    res.json({ text, pages, wordCount: text.split(/\s+/).length });
  } catch(e) { res.status(500).json({ error: 'PDF read failed: ' + e.message }); }
});

app.post('/api/fetch-url', async (req, res) => {
  const { url } = req.body;
  if (!url?.startsWith('http')) return res.status(400).json({ error: 'Invalid URL' });
  try {
    const buffer = await fetchURL(url);
    const { text, pages } = await extractPDFText(buffer);
    if (text.length < 50) return res.status(400).json({ error: 'No readable text in this PDF URL' });
    res.json({ text, pages, wordCount: text.split(/\s+/).length });
  } catch(e) { res.status(500).json({ error: 'URL fetch failed: ' + e.message }); }
});

app.post('/api/generate', async (req, res) => {
  const { pdfText, userPrompt, classLevel, slideStyle, apiKey } = req.body;
  if (!apiKey)     return res.status(400).json({ error: 'No API key. Get a free one from aistudio.google.com' });
  if (!pdfText)    return res.status(400).json({ error: 'No PDF content found' });
  if (!userPrompt) return res.status(400).json({ error: 'Please write a prompt' });

  const truncated = pdfText.length > 18000 ? pdfText.substring(0, 18000) + '\n...[content continues]' : pdfText;
  const estSlides = Math.min(40, Math.max(8, Math.round(pdfText.split(/\s+/).length / 100)));

  const prompt = `You are a science teacher creating PowerPoint slides for Class ${classLevel} students in India.

TEACHER'S INSTRUCTIONS:
${userPrompt}

SLIDE STYLE: ${slideStyle || 'concept-wise'}
ESTIMATED SLIDES NEEDED: ~${estSlides} (based on content length, use between 8-40)

PDF CONTENT TO CONVERT INTO SLIDES:
${truncated}

YOUR TASK: Create a complete slide plan from the above PDF content.

STRICT RULES:
- Only use facts from the PDF — never invent information
- Keep bullet points short (1 simple sentence each), max 4 bullets per slide  
- Language must be simple for Class ${classLevel} students
- Slide 1 must be "intro" type, last slide must be "summary" type
- Add a funFact on every 3rd slide
- Add callout (exam tip or Remember:) on definition/formula slides

RETURN ONLY THIS JSON — no explanation, no markdown, no backticks:
{
  "topic": "chapter title from PDF",
  "class": "${classLevel}",
  "subject": "Biology or Physics or Chemistry or General Science",
  "slides": [
    {
      "slideNumber": 1,
      "type": "intro",
      "title": "slide title",
      "emoji": "one emoji",
      "bullets": ["point 1", "point 2"],
      "funFact": null,
      "callout": null,
      "formula": null
    }
  ]
}

Slide types you can use: intro, concept, definition, formula, example, activity, funfact, qa, summary`;

  try {
    const raw  = await callGemini(prompt, apiKey);
    const clean = raw.replace(/```json|```/g, '').trim();
    // Find JSON object in response
    const jsonStart = clean.indexOf('{');
    const jsonEnd   = clean.lastIndexOf('}');
    if (jsonStart === -1) return res.status(500).json({ error: 'AI did not return valid JSON. Try again.' });
    const plan = JSON.parse(clean.substring(jsonStart, jsonEnd + 1));
    if (!plan.slides?.length) return res.status(500).json({ error: 'No slides in AI response. Try again.' });
    res.json(plan);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/build-ppt', async (req, res) => {
  const { slidesData } = req.body;
  if (!slidesData?.slides?.length) return res.status(400).json({ error: 'No slides to build' });
  try {
    const buf      = await buildPPT(slidesData);
    const safeName = (slidesData.topic || 'SciencePPT').replace(/[^a-z0-9]/gi, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}_Class${slidesData.class}.pptx"`);
    res.send(buf);
  } catch(e) { res.status(500).json({ error: 'PPT build error: ' + e.message }); }
});

// ── PPT Builder ───────────────────────────────────────────────────────────────
async function buildPPT(data) {
  const pptx  = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title  = data.topic;

  const C = {
    bg:'0F2645', bgL:'1A3A6B', accent:'F4A261', accent2:'2EC4B6',
    white:'FFFFFF', light:'D6E4F0', muted:'8BACC8',
    fact:'FFF3CD', factTxt:'5C3D00', warn:'FFE5E5', warnTxt:'7B0000',
    darkGreen:'1A3A00', limeGreen:'A8E063'
  };
  const N = data.slides.length;

  for (let i = 0; i < N; i++) {
    const s     = data.slides[i];
    const slide = pptx.addSlide();

    // Base bg + left accent bar
    slide.addShape(pptx.shapes.RECTANGLE, { x:0,    y:0, w:'100%', h:'100%', fill:{ color:C.bg } });
    slide.addShape(pptx.shapes.RECTANGLE, { x:0,    y:0, w:0.18,   h:'100%', fill:{ color:C.accent } });
    // Page number
    slide.addShape(pptx.shapes.RECTANGLE, { x:12.3, y:6.9, w:0.85, h:0.28, fill:{ color:C.bgL } });
    slide.addText(`${i+1} / ${N}`, { x:12.3, y:6.92, w:0.85, h:0.24, fontSize:9, color:C.muted, align:'center' });
    // Subject pill
    if (data.subject) {
      slide.addShape(pptx.shapes.RECTANGLE, { x:0.28, y:0.1, w:2.0, h:0.28, fill:{ color:C.bgL } });
      slide.addText(data.subject.toUpperCase(), { x:0.28, y:0.1, w:2.0, h:0.28, fontSize:8, color:C.accent, align:'center', bold:true });
    }

    if (s.type === 'intro') {
      // Big emoji right side
      slide.addText(s.emoji || '🔬', { x:9.8, y:0.9, w:3.3, h:3.5, fontSize:120, align:'center' });
      // Class badge
      slide.addShape(pptx.shapes.RECTANGLE, { x:0.28, y:0.5, w:2.4, h:0.38, fill:{ color:C.accent } });
      slide.addText(`CLASS ${data.class} · SCIENCE`, { x:0.28, y:0.5, w:2.4, h:0.38, fontSize:10, color:'3A1A00', bold:true, align:'center' });
      // Title
      slide.addText(data.topic || s.title, { x:0.28, y:1.05, w:9.2, h:2.0, fontSize:34, color:C.white, bold:true, wrap:true });
      // Divider
      slide.addShape(pptx.shapes.RECTANGLE, { x:0.28, y:3.15, w:5.5, h:0.05, fill:{ color:C.accent } });
      // Bullets
      if (s.bullets?.length) {
        const items = s.bullets.map((b, j) => ({ text: b, options: { bullet:true, color:C.light, fontSize:14, breakLine: j < s.bullets.length - 1 } }));
        slide.addText(items, { x:0.28, y:3.3, w:9.2, h:2.8 });
      }

    } else if (s.type === 'summary') {
      slide.addShape(pptx.shapes.RECTANGLE, { x:0.18, y:0, w:'100%', h:1.1, fill:{ color:C.bgL } });
      slide.addText((s.emoji||'📋') + '  ' + s.title, { x:0.35, y:0.15, w:12.5, h:0.8, fontSize:26, color:C.accent, bold:true });
      const half = Math.ceil((s.bullets||[]).length / 2);
      (s.bullets||[]).forEach((b, j) => {
        const col = j < half ? 0 : 1, row = j < half ? j : j - half;
        const bx = 0.28 + col * 6.4, by = 1.2 + row * 0.95;
        slide.addShape(pptx.shapes.RECTANGLE, { x:bx, y:by, w:6.1, h:0.82, fill:{ color:C.bgL } });
        slide.addShape(pptx.shapes.RECTANGLE, { x:bx, y:by, w:0.36, h:0.82, fill:{ color:C.accent2 } });
        slide.addText('✓', { x:bx+0.02, y:by+0.17, w:0.33, h:0.45, fontSize:14, color:C.bg, bold:true, align:'center' });
        slide.addText(b, { x:bx+0.44, y:by+0.08, w:5.5, h:0.66, fontSize:13, color:C.white, valign:'middle', wrap:true });
      });

    } else if (s.type === 'funfact') {
      slide.addShape(pptx.shapes.RECTANGLE, { x:0.18, y:0, w:'100%', h:1.1, fill:{ color:C.darkGreen } });
      slide.addText('💡  ' + s.title, { x:0.35, y:0.15, w:12.5, h:0.8, fontSize:26, color:C.limeGreen, bold:true });
      slide.addShape(pptx.shapes.RECTANGLE, { x:0.25, y:1.2, w:12.8, h:5.0, fill:{ color:'152e00' } });
      const items = (s.bullets||[]).map((b, j) => ({ text: '  ' + b, options: { bullet:true, color:'d4f5a0', fontSize:17, breakLine: j < s.bullets.length - 1 } }));
      slide.addText(items, { x:0.4, y:1.45, w:12.4, h:4.6 });

    } else if (s.type === 'formula') {
      slide.addShape(pptx.shapes.RECTANGLE, { x:0.18, y:0, w:'100%', h:1.1, fill:{ color:C.bgL } });
      slide.addText((s.emoji||'⚗️') + '  ' + s.title, { x:0.35, y:0.15, w:12.5, h:0.8, fontSize:26, color:C.accent, bold:true });
      let yp = 1.2;
      if (s.formula) {
        slide.addShape(pptx.shapes.RECTANGLE, { x:1.2, y:yp, w:10.9, h:1.0, fill:{ color:C.accent2 } });
        slide.addText(s.formula, { x:1.2, y:yp, w:10.9, h:1.0, fontSize:28, color:C.bg, bold:true, align:'center', valign:'middle' });
        yp += 1.12;
      }
      (s.bullets||[]).forEach(b => {
        slide.addShape(pptx.shapes.RECTANGLE, { x:0.25, y:yp, w:12.8, h:0.78, fill:{ color:C.bgL } });
        slide.addText('▶  ' + b, { x:0.42, y:yp+0.08, w:12.3, h:0.62, fontSize:14, color:C.white, valign:'middle', wrap:true });
        yp += 0.9;
      });
      if (s.callout && yp < 6.6) {
        slide.addShape(pptx.shapes.RECTANGLE, { x:0.25, y:yp+0.1, w:12.8, h:0.6, fill:{ color:C.warn } });
        slide.addText('📌  ' + s.callout, { x:0.38, y:yp+0.13, w:12.5, h:0.5, fontSize:12, color:C.warnTxt, bold:true, valign:'middle' });
      }

    } else if (s.type === 'qa') {
      slide.addShape(pptx.shapes.RECTANGLE, { x:0.18, y:0, w:'100%', h:1.1, fill:{ color:C.bgL } });
      slide.addText((s.emoji||'❓') + '  ' + s.title, { x:0.35, y:0.15, w:12.5, h:0.8, fontSize:26, color:C.accent, bold:true });
      let yp = 1.2;
      (s.bullets||[]).forEach((b, j) => {
        const isQ = j % 2 === 0;
        slide.addShape(pptx.shapes.RECTANGLE, { x:0.25, y:yp, w:12.8, h:0.78, fill:{ color: isQ ? '0D2D5C' : C.bgL } });
        slide.addShape(pptx.shapes.RECTANGLE, { x:0.25, y:yp, w:0.55, h:0.78, fill:{ color: isQ ? C.accent : C.accent2 } });
        slide.addText(isQ ? 'Q' : 'A', { x:0.25, y:yp, w:0.55, h:0.78, fontSize:14, color:C.bg, bold:true, align:'center', valign:'middle' });
        slide.addText(b, { x:0.88, y:yp+0.1, w:12.0, h:0.6, fontSize:13.5, color:C.white, valign:'middle', wrap:true });
        yp += 0.9;
      });

    } else {
      // concept, definition, example, activity, diagram
      slide.addShape(pptx.shapes.RECTANGLE, { x:0.18, y:0, w:'100%', h:1.1, fill:{ color:C.bgL } });
      slide.addText((s.emoji||'') + '  ' + s.title, { x:0.35, y:0.15, w:12.5, h:0.8, fontSize:26, color:C.accent, bold:true });
      const bCount = s.bullets?.length || 0;
      const bH = bCount <= 2 ? 1.0 : bCount === 3 ? 0.9 : bCount === 4 ? 0.82 : 0.72;
      let yp = 1.2;
      (s.bullets||[]).forEach(b => {
        slide.addShape(pptx.shapes.RECTANGLE, { x:0.25, y:yp, w:12.8, h:bH, fill:{ color:C.bgL } });
        slide.addShape(pptx.shapes.RECTANGLE, { x:0.25, y:yp, w:0.07, h:bH, fill:{ color:C.accent } });
        slide.addText(b, { x:0.44, y:yp + 0.06, w:12.3, h:bH - 0.12, fontSize:15, color:C.white, valign:'middle', wrap:true });
        yp += bH + 0.1;
      });
      if (s.funFact && yp < 6.3) {
        slide.addShape(pptx.shapes.RECTANGLE, { x:0.25, y:yp+0.1, w:12.8, h:0.65, fill:{ color:C.fact } });
        slide.addText('💡 Fun Fact: ' + s.funFact, { x:0.38, y:yp+0.13, w:12.5, h:0.52, fontSize:12.5, color:C.factTxt, valign:'middle' });
        yp += 0.82;
      }
      if (s.callout && yp < 6.6) {
        slide.addShape(pptx.shapes.RECTANGLE, { x:0.25, y:yp+0.1, w:12.8, h:0.6, fill:{ color:C.warn } });
        slide.addText('📌  ' + s.callout, { x:0.38, y:yp+0.13, w:12.5, h:0.5, fontSize:12, color:C.warnTxt, bold:true, valign:'middle' });
      }
    }
  }
  return await pptx.write('nodebuffer');
}

app.listen(3847, () => console.log('\n✅  Open http://localhost:3847 in your browser\n'));
