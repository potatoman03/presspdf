import puppeteer, {type Browser, type Page, checkPage, launch} from 'presspdf';
import native, {Unsupported} from 'presspdf/native';
import auto from 'presspdf/auto';

async function checkedFlow() {
  const browser:Browser=await puppeteer.launch({headless:true});
  try {
    const page:Page=checkPage(await browser.newPage());
    await page.setContent('<p>Welcome</p>');
    const output:Uint8Array=await page.pdf({format:'A4',printBackground:true});
    return output;
  }finally{await browser.close()}
}
async function restrictedFlow() {
  const worker=await native.launch({headless:'shell'});
  try {
    const page=await worker.newPage();
    await page.setContent('<h1>Note</h1>',{waitUntil:'load'});
    const pdf:Uint8Array=await page.pdf({tagged:false,printBackground:true});
    // @ts-expect-error Page ranges are a browser feature.
    await page.pdf({pageRanges:'1-3'});
    return pdf;
  }catch(error) {
    if(!(error instanceof Unsupported)) throw error;
  }finally{await worker.close()}
}
async function mixedFlow() {
  const engine=await auto.launch();
  const page=await engine.newPage();
  await page.setContent('<main></main>');
  await page.waitForSelector('main');
  const pdf=await page.pdf({format:'A3',displayHeaderFooter:true});
  await engine.close();
  return [pdf,page.lastRenderer,page.fallbackReason] as const;
}
void [checkedFlow,restrictedFlow,mixedFlow,launch];
