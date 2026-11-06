import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Browser } from '../.agents/skills/design-taste-frontend/scripts/lib/cdp.mjs';

async function main() {
  const htmlPath = resolve('task-time-report.html');
  const pdfLandscapePath = resolve('task-time-report-landscape.pdf');
  const pdfPath = resolve('task-time-report.pdf');
  const fileUrl = pathToFileURL(htmlPath).href;

  console.log(`Launching headless browser via CDP...`);
  const browser = await Browser.launch();
  const page = await browser.newPage({ width: 1440, height: 900 });

  console.log(`Loading ${fileUrl}...`);
  await page.goto(fileUrl, { timeoutMs: 30000, settleMs: 1000 });

  console.log(`Printing to PDF (A4 Landscape, printBackground: true)...`);
  const result = await page.send('Page.printToPDF', {
    printBackground: true,
    landscape: true,
    paperWidth: 11.69, // A4 landscape (297mm)
    paperHeight: 8.27, // A4 landscape (210mm)
    marginTop: 0.31,
    marginBottom: 0.31,
    marginLeft: 0.39,
    marginRight: 0.39,
    preferCSSPageSize: true
  });

  const buffer = Buffer.from(result.data, 'base64');
  writeFileSync(pdfLandscapePath, buffer);
  console.log(`PDF written to ${pdfLandscapePath} (${buffer.length} bytes)`);

  try {
    writeFileSync(pdfPath, buffer);
    console.log(`PDF written to ${pdfPath} (${buffer.length} bytes)`);
  } catch (err) {
    if (err.code === 'EBUSY') {
      console.log(`Note: task-time-report.pdf was open in a viewer; task-time-report-landscape.pdf is fully updated.`);
    } else {
      throw err;
    }
  }

  try {
    await browser.close();
  } catch {}
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
