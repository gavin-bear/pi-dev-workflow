import { test, expect } from '@playwright/test';
import { isAbsolute } from 'node:path';

test('label form rejects empty input and saves valid input',async ({page,context,browser},info)=>{
  const origin=new URL(process.env.PI_DEV_BROWSER_ORIGIN ?? 'invalid');
  if (origin.protocol!=='http:' || origin.hostname!=='127.0.0.1' || origin.pathname!=='/' || !origin.port ||
      origin.search || origin.hash || origin.username || origin.password || !isAbsolute(process.env.PI_DEV_BROWSER_OUTPUT ?? '')) {
    throw new Error('Use an isolated loopback fixture');
  }
  const route=process.env.PI_DEV_BROWSER_CASE ?? '/';
  if(!['/','/broken','/page-error','/unavailable','/slow'].includes(route)) throw new Error('Unknown fixture case');
  const messages=[],errors=[];
  await context.route('**/*',request=>new URL(request.request().url()).origin===origin.origin ? request.continue() : request.abort());
  await context.routeWebSocket('**/*',socket=>socket.close());
  page.on('console',message=>messages.push({type:message.type(),text:message.text()}));
  page.on('pageerror',error=>errors.push(error.message));
  try {
    const response=await page.goto(new URL(route,origin).href,{timeout:2500});
    expect(response?.ok()).toBe(true);
    await expect(page.getByRole('heading',{name:'Browser verification'})).toBeVisible();
    await page.getByRole('button',{name:'Save'}).click();
    await expect(page.getByRole('status')).toHaveText('Enter a name',{timeout:1500});
    await page.getByLabel('Name').fill('Fixture User');
    await page.getByRole('button',{name:'Save'}).click();
    await expect(page.getByRole('status')).toHaveText('Saved Fixture User');
    expect(messages.some(message=>message.text==='fixture-saved')).toBe(true);
    expect(messages.filter(message=>['error','warning'].includes(message.type))).toEqual([]);
    expect(errors).toEqual([]);
    await page.screenshot({path:info.outputPath('form.png')});
  } finally {
    await info.attach('browser-observation',{body:JSON.stringify({version:browser.version(),messages,errors}),contentType:'application/json'});
  }
});
