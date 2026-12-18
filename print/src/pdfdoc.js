// pdfdoc.js: the only module that imports the PDF library (@cantoo/pdf-lib, a maintained fork of pdf-lib). Everything else goes through here,
// so the library can be swapped in one place.
import { PDFDocument, PDFName, PDFString, PDFHexString, PDFArray, PDFDict, PDFRef, PDFRawStream, PDFObjectCopier, decodePDFRawStream, rgb, StandardFonts } from '@cantoo/pdf-lib';

export { PDFDocument, PDFName, PDFString, PDFHexString, PDFArray, PDFDict, PDFRef, PDFRawStream, PDFObjectCopier, decodePDFRawStream, rgb, StandardFonts };

/** Opens a PDF from its bytes. */
export const loadPdf = (bytes) => PDFDocument.load(bytes);
/** A new empty PDF. */
export const createPdf = () => PDFDocument.create();

/**
 * Throws `glyph-missing: <char>` when `text` holds a character the font cannot draw. The fork writes "?" in silence for such characters
 * (the original library threw), which would corrupt a printed order without any sign: this check runs before every write.
 */
export function assertEncodable(text, font) {
  const ok = new Set(font.getCharacterSet());
  for (const ch of String(text)) if (ch !== '\n' && ch !== '\r' && ch !== '\t' && !ok.has(ch.codePointAt(0))) throw new Error(`glyph-missing: ${ch}`);
}
