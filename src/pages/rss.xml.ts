import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { SITE } from '../site';
import { buildingPath, getWriting, getBuilding } from '../lib/content';

export async function GET(context: APIContext) {
  const writing = (await getWriting()).map((e) => ({ title: e.data.title, pubDate: e.data.date, description: e.data.description, link: `/writing/${e.id}/` }));
  const building = (await getBuilding()).map((e) => ({ title: e.data.title, pubDate: e.data.date, description: e.data.description, link: buildingPath(e) }));
  return rss({
    title: SITE.name,
    description: SITE.description,
    site: context.site ?? SITE.url,
    items: [...writing, ...building].sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime()),
  });
}
