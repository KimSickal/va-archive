import type { Franchise, Person, Redirects, Work } from '../types/data';
import type { CreditRef, Db, FirstVoiced, SearchEntry } from './db';
import { charKey, resolveCharRef } from './charRef';
import { maxDate, partialDateStart } from './dates';
import { allNameForms } from './i18n-data';
import { normalize } from './normalize';

export interface BuildInput {
  schemaVersion: string;
  persons: Person[];
  franchises: Franchise[];
  works: Work[];
  redirects: Redirects;
}

const uniq = <T>(xs: T[]) => [...new Set(xs)];
const keysOf = (forms: string[]) => uniq(forms.map(normalize).filter(Boolean));

/** order(음수·소수 가능)를 문자열 비교로도 숫자 순서가 되도록 고정폭으로 바꾼다 (-100000 < order < 900000, 소수 셋째 자리까지) */
const orderKey = (order: number | undefined) =>
  String(Math.round(((order ?? 999) + 100000) * 1000)).padStart(10, '0');

/** 작품 정렬 키: 시작일 → order → id */
export function workSortKey(w: Work): string {
  return `${w.start_date ? partialDateStart(w.start_date) : '9999-99-99'}|${orderKey(w.order)}|${w.id}`;
}

export function buildDb(input: BuildInput, builtAt = new Date().toISOString()): Db {
  const strip = <T extends { $schema?: string }>(o: T): T => {
    const { $schema: _s, ...rest } = o;
    return rest as T;
  };
  const persons = Object.fromEntries(input.persons.map((p) => [p.id, strip(p)]));
  const franchises = Object.fromEntries(input.franchises.map((f) => [f.id, strip(f)]));
  const sortedWorks = [...input.works].sort((a, b) => workSortKey(a).localeCompare(workSortKey(b)));
  const works = Object.fromEntries(sortedWorks.map((w) => [w.id, strip(w)]));

  const idx: Db['idx'] = {
    creditsByPerson: {},
    creditsByCharacter: {},
    personsByWorkLang: {},
    personsByFranchiseLang: {},
    worksByPerson: {},
    worksByFranchise: {},
    franchisesByCharacter: {},
    guestCharactersByFranchise: {},
    personIdBySlug: Object.fromEntries(input.persons.map((p) => [p.slug, p.id])),
    lastReleaseByWork: {},
    firstVoicedByCharacter: {},
  };
  const push = <T>(rec: Record<string, T[]>, k: string, v: T) => (rec[k] ??= []).push(v);
  const addSet = (rec: Record<string, Record<string, string[]>>, k: string, lang: string, pid: string) => {
    const l = ((rec[k] ??= {})[lang] ??= []);
    if (!l.includes(pid)) l.push(pid);
  };

  for (const w of sortedWorks) {
    push(idx.worksByFranchise, w.franchise_id, w.id);
    idx.lastReleaseByWork[w.id] =
      maxDate([w.end_date ?? w.start_date, ...w.versions.map((v) => v.last_release_date ?? v.release_date)]) ?? null;
    w.versions.forEach((v, vi) => {
      v.credits.forEach((c, ci) => {
        const ck = resolveCharRef(c.character, w.franchise_id);
        const ref: CreditRef = {
          work: w.id,
          vi,
          ci,
          lang: v.language,
          franchise: w.franchise_id,
          charFranchise: ck.franchise,
          character: ck.character,
          person: c.person,
        };
        push(idx.creditsByPerson, c.person, ref);
        const key = charKey(ck);
        push(idx.creditsByCharacter, key, ref);
        const fl = (idx.franchisesByCharacter[key] ??= [ck.franchise]);
        if (!fl.includes(w.franchise_id)) fl.push(w.franchise_id);
        if (ck.franchise !== w.franchise_id) {
          const g = (idx.guestCharactersByFranchise[w.franchise_id] ??= []);
          if (!g.includes(key)) g.push(key);
        }
        addSet(idx.personsByWorkLang, w.id, v.language, c.person);
        addSet(idx.personsByFranchiseLang, w.franchise_id, v.language, c.person);
        const wl = (idx.worksByPerson[c.person] ??= []);
        if (!wl.includes(w.id)) wl.push(w.id);
        // 첫 음성 출연: 작품이 정렬되어 있으므로 처음 만난 작품
        const fv = (idx.firstVoicedByCharacter[key] ??= {});
        const cur: FirstVoiced | undefined = fv[v.language];
        if (!cur) fv[v.language] = { work: w.id, vi };
      });
    });
  }

  const search: SearchEntry[] = [];
  for (const p of input.persons) search.push({ kind: 'person', id: p.id, keys: keysOf(allNameForms(p.name)) });
  for (const w of sortedWorks) search.push({ kind: 'work', id: w.id, keys: keysOf(allNameForms(w.title)) });
  for (const f of input.franchises) {
    search.push({ kind: 'franchise', id: f.id, keys: keysOf(allNameForms(f.title)) });
    for (const c of f.characters) {
      search.push({
        kind: 'character',
        id: `${f.id}/${c.id}`,
        keys: keysOf(allNameForms(c.name)),
        ...(c.spoiler ? { spoiler: true } : {}),
      });
    }
  }

  return {
    schemaVersion: input.schemaVersion,
    builtAt,
    persons,
    franchises,
    works,
    redirects: input.redirects,
    idx,
    search,
  };
}
