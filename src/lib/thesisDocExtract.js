// Extracts plain text from stored .docx or .pdf thesis drafts safely in-browser
import { getSignedFileUrl } from './files.js';
import { detectThesisFileKind } from './thesisEngine.js';

export async function extractTextFromStoredThesis(filePath, fileName = '', mimeType = '', bucket = 'theses') {
  const kind = detectThesisFileKind(fileName, mimeType);
  if (kind !== 'pdf' && kind !== 'docx') {
    throw new Error(`Text comparison supports PDF and Word (.docx) files. (${fileName || 'Unsupported format'})`);
  }
  const url = await getSignedFileUrl(bucket, filePath);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download ${fileName || 'document'} (${res.status}).`);
  const arrayBuffer = await res.arrayBuffer();

  if (kind === 'docx') {
    const mammothMod = await import('mammoth');
    const mammoth = mammothMod.default || mammothMod;
    const out = await mammoth.extractRawText({ arrayBuffer });
    return String(out?.value || '').trim();
  }

  // PDF text extraction via pdfjs-dist (up to first 120 pages so huge theses stay fast)
  const [pdfjs, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  const doc = await pdfjs.getDocument({ data: arrayBuffer }).promise;
  try {
    const pageLimit = Math.min(doc.numPages, 120);
    const chunks = [];
    for (let p = 1; p <= pageLimit; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const pageText = (tc.items || [])
        .map((it) => (it && typeof it.str === 'string' ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pageText) chunks.push(pageText);
    }
    return chunks.join('\n\n');
  } finally {
    try { doc.destroy?.(); } catch { /* ignore */ }
  }
}
