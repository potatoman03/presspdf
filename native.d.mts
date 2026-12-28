import type {PDFOptions, Page} from 'puppeteer';

export class Unsupported extends Error {
  constructor(reason:string);
}
export type NativePDFOptions = Pick<PDFOptions,'path'|'margin'|'landscape'|'timeout'|'preferCSSPageSize'> & {
  format?: 'a4'|'A4'|'Letter'|'letter';
  printBackground?: true;
  tagged?: false;
};
export interface NativePage {
  setContent(html:string, options?:Pick<NonNullable<Parameters<Page['setContent']>[1]>,'waitUntil'|'timeout'>):Promise<void>;
  pdf(options?:NativePDFOptions):Promise<Uint8Array>;
  close():Promise<void>;
}
export interface NativeBrowser {
  newPage():Promise<NativePage>;
  close():Promise<void>;
}
export function executable():Promise<string>;
export function launch(options?:{headless?:true|'shell'}):Promise<NativeBrowser>;
declare const driver:{launch:typeof launch};
export default driver;
