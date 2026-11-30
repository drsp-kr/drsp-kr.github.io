/*
  The dissertation as an RIS record (DESIGN.md, Search and scholarly
  metadata), linked under "How to cite" for EndNote, Mendeley and Zotero.
  Built from the same record as the page's citations (src/lib/scholar.ts).
*/
import type { APIRoute } from 'astro';
import { dissertation } from '../../../lib/cv';
import { dissertationRecord, ris } from '../../../lib/scholar';
import { dissertationDoi, profiles } from '../../../data/links';
import { conceptKeywords } from '../../../data/concepts';
import data from '../../../data/dissertation.json';

export const GET: APIRoute = ({ site }) => {
  const rec = { ...dissertationRecord(dissertation(), data, site!), doi: dissertationDoi, orcid: profiles.orcid.url, keywords: conceptKeywords };
  return new Response(ris(rec), { headers: { 'Content-Type': 'application/x-research-info-systems; charset=utf-8' } });
};
