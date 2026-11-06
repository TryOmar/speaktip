import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Browser } from '../.agents/skills/design-taste-frontend/scripts/lib/cdp.mjs';

async function main() {
  const htmlPath = resolve('task-time-report.html');
  const pdfPath = resolve('task-time-report.pdf');
  const fileUrl = pathToFileURL(htmlPath).href;

  console.log(`Launching headless browser via CDP...`);
  const browser = await Browser.launch();
  const page = await browser.newPage({ width: 1440, height: 900 });

  console.log(`Loading ${fileUrl}...`);
  await page.goto(fileUrl, { timeoutMs: 30000, settleMs: 1000 });

  console.log(`Printing to PDF (A4, printBackground: true)...`);
  const result = await page.send('Page.printToPDF', {
    printBackground: true,
    paperWidth: 8.27, // A4 inches (210mm)
    paperHeight: 11.69, // A4 inches (297mm)
    marginTop: 0.35,
    marginBottom: 0.35,
    marginLeft: 0.35,
    marginRight: 0.35,
    preferCSSPageSize: true
  });

  const buffer = Buffer.from(result.data, 'base64');
  writeFileSync(pdfPath, buffer);
  console.log(`PDF written to ${pdfPath} (${buffer.length} bytes)`);

  try {
    await browser.close();
  } catch {}
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
