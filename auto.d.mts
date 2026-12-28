import type {LaunchOptions, Page} from 'puppeteer';
export interface AutoPage extends Pick<Page,
  'setContent' | 'pdf' | 'goto' | 'setViewport' | 'setJavaScriptEnabled' |
  'waitForSelector' | 'waitForFunction' | 'evaluate' | 'evaluateHandle' |
  'addStyleTag' | 'addScriptTag' | 'emulateMediaType' | 'screenshot' | 'content'> {
  readonly lastRenderer:'native'|'chromium'|undefined;
  readonly fallbackReason:string|undefined;
  close():Promise<void>;
}
export interface AutoBrowser {
  newPage():Promise<AutoPage>;
  close():Promise<void>;
}
export function launch(options?:LaunchOptions):Promise<AutoBrowser>;
declare const driver:{launch:typeof launch};
export default driver;
