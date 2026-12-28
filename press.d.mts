import type {Page} from 'puppeteer';
export * from 'puppeteer';
export {default} from 'puppeteer';
export function checkPage<T extends Page>(page:T):T;
