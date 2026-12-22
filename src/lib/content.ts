import { getCollection, type CollectionEntry } from 'astro:content';

export type Writing = CollectionEntry<'writing'>;
export type Building = CollectionEntry<'building'>;

const byDateDesc = (a: { data: { date: Date } }, b: { data: { date: Date } }) =>
  b.data.date.getTime() - a.data.date.getTime();

// Drafts show while running `npm run dev`, never in the built site.
const visible = (e: { data: { draft: boolean } }) => import.meta.env.DEV || !e.data.draft;

export async function getWriting(): Promise<Writing[]> {
  return (await getCollection('writing', visible)).sort(byDateDesc);
}

export async function getBuilding(): Promise<Building[]> {
  return (await getCollection('building', visible)).sort(byDateDesc);
}

// Experiments are listed on the Building page but live at /experiments/.
export const buildingSection = (e: Building) => (e.data.category === 'Experiments' ? 'experiments' : 'building');
export const buildingPath = (e: Building) => `/${buildingSection(e)}/${e.id}/`;

export const isPhotos = (e: Writing) => Boolean(e.data.photos?.length);

const pad = (n: number) => String(n).padStart(2, '0');
// Dates are written as plain days, so read them in UTC to avoid shifting a day.
export const year = (d: Date) => String(d.getUTCFullYear());
export const monthDay = (d: Date) => `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}`;
export const dotted = (d: Date) => `${d.getUTCFullYear()} · ${pad(d.getUTCMonth() + 1)} · ${pad(d.getUTCDate())}`;
