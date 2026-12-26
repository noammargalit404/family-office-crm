// Server only: takes the text and its positions out of a PDF, inside the app. Nothing is sent anywhere.
import type { TextItem } from "@/lib/statement-layout";

const MAX_PAGES = 200;

/** Text of each page; pages are empty when the PDF is a scan (a picture of a page). */
export async function pdfPages(bytes: Uint8Array): Promise<TextItem[][]> {
  const { getDocumentProxy } = await import("unpdf");
  const doc = await getDocumentProxy(bytes);
  try {
    if (doc.numPages > MAX_PAGES) throw new Error(`PDF has too many pages (${doc.numPages}, up to ${MAX_PAGES})`);
    const pages: TextItem[][] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      const items: TextItem[] = [];
      for (const i of content.items) {
        if (!("str" in i) || !i.str.trim()) continue;
        items.push({ x: Number(i.transform[4]), y: Number(i.transform[5]), w: i.width, h: i.height, str: i.str });
      }
      pages.push(items);
    }
    return pages;
  } finally {
    await doc.loadingTask.destroy();
  }
}
