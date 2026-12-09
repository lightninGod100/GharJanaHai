import { expect,type Page } from '@playwright/test'

// Real hostel supply can fill earlier pages. Find the exact card through the public UI.
export async function findCard(page:Page,title:string) {
  const region=page.getByRole('region',{name:'Results'})
  const list=region.getByRole('list',{name:'Pune listings'})
  const card=list.getByRole('link',{name:title,exact:true})
  await expect(list).toBeVisible()
  for(let pages=0;pages<8 && !await card.isVisible();pages++) {
    const count=await list.getByRole('listitem').count()
    const more=region.getByRole('button',{name:'Load more',exact:true})
    await expect(more,`Pagination needed to reach ${title}`).toBeVisible()
    await more.click()
    await expect.poll(()=>list.getByRole('listitem').count()).toBeGreaterThan(count)
  }
  await expect(card).toBeVisible()
  return card
}
