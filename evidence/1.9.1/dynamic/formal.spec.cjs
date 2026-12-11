const {test,expect}=require("/Users/xiong/work.localized/owner-project/pi-dev-workflow/evaluation/browser/node_modules/@playwright/test");
test.use({launchOptions:{executablePath:process.env.CHROME_BINARY,chromiumSandbox:true}});
test('Enter adds exactly one item on the actual React page',async({page})=>{
  await page.goto(process.env.CHECKLIST_ORIGIN);
  const field=page.getByRole('textbox',{name:'Item'});
  await field.fill('Review notes');
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await field.press('Enter');
  await expect(page.getByRole('listitem')).toHaveCount(1,{timeout:4000});
  await expect(page.getByRole('listitem')).toHaveText('Review notes');
});