import { partialDateEnd, partialDateStart } from '../../src/data/dates.ts';
import { charKey, resolveCharRef } from '../../src/data/charRef.ts';
import { normalize } from '../../src/data/normalize.ts';
import type { Image, Name, Source, Text, Wikipedia, Work } from '../../src/types/data.ts';
import { characterIdBase, expectedSlugs, personIdScheme } from './ids.ts';
import type { Dataset, Issue } from './load.ts';
import { internalIdBase, MissingHanTableError } from './romanize.ts';

/** JSON Schema로 표현할 수 없는 규칙 (docs/03-data-model.md 7절) */
export function checkIntegrity(ds: Dataset, issues: Issue[]): void {
  const err = (file: string, message: string) => issues.push({ level: 'error', file, message });
  const warn = (file: string, message: string) => issues.push({ level: 'warning', file, message });

  const fileOf = (kind: string, id: string) => ds.files.get(`${kind}:${id}`) ?? `${kind}/${id}`;

  // ---- 공통: 출처·다국어·이미지·위키 검사 ----
  const checkSources = (file: string, sources: Source[]) => {
    const ids = new Set<string>();
    for (const s of sources) {
      if (ids.has(s.id)) err(file, `출처 id 중복: ${s.id}`);
      ids.add(s.id);
    }
    return new Map(sources.map((s) => [s.id, s]));
  };
  const checkRefs = (file: string, where: string, refs: string[] | undefined, src: Map<string, Source>) => {
    for (const r of refs ?? []) if (!src.has(r)) err(file, `${where}: 존재하지 않는 출처 ${r}`);
  };
  const checkImage = (file: string, where: string, img: Image | undefined, src: Map<string, Source>) => {
    if (!img) return;
    const s = src.get(img.source_ref);
    if (!s) err(file, `${where}.image: 존재하지 않는 출처 ${img.source_ref}`);
    else if (s.tier > 2) err(file, `${where}.image: 출처 ${s.id}의 등급이 ${s.tier} (1~2만 허용)`);
  };
  const checkWiki = (file: string, where: string, w: Wikipedia | undefined) => {
    for (const [k, url] of Object.entries(w ?? {})) {
      const sub = new URL(url).hostname.split('.')[0];
      if (sub !== k) err(file, `${where}.wikipedia: 키 ${k}와 URL 언어판 ${sub} 불일치`);
    }
  };
  const checkTag = (file: string, where: string, tag: string) => {
    if (/^zh(-|$)/.test(tag) && !/^zh-(Hans|Hant)/.test(tag))
      err(file, `${where}: 중국어 태그 ${tag}에 문자 표기(Hans/Hant) 필요`);
  };
  const checkName = (file: string, where: string, n: Name | undefined) => {
    if (!n) return;
    checkTag(file, where, n.original_lang);
    if (n.official && n.original_lang in n.official)
      err(file, `${where}: official에 원어(${n.original_lang}) 키가 있음`);
    for (const k of Object.keys(n.official ?? {})) checkTag(file, `${where}.official`, k);
    for (const k of Object.keys(n.aliases ?? {})) checkTag(file, `${where}.aliases`, k);
    for (const k of Object.keys(n.translated ?? {})) checkTag(file, `${where}.translated`, k);
    if (n.translated && n.original_lang in n.translated)
      err(file, `${where}: translated에 원어(${n.original_lang}) 키가 있음`);
    for (const k of Object.keys(n.translated ?? {}))
      if (n.official?.[k]) err(file, `${where}: ${k} 공식 표기가 있는데 translated.${k}도 있음`);
  };
  // 표시 언어(ja/ko/en) 표기가 없는 이름 수 (파일별로 모아 경고)
  const missingDisplay = new Map<string, Record<string, number>>();
  const checkDisplay = (file: string, n: Name | undefined) => {
    if (!n) return;
    for (const L of ['ja', 'ko', 'en']) {
      if (n.original_lang === L || n.official?.[L] || n.aliases?.[L] || n.translated?.[L]) continue;
      const m = missingDisplay.get(file) ?? {};
      m[L] = (m[L] ?? 0) + 1;
      missingDisplay.set(file, m);
    }
  };
  const checkText = (file: string, where: string, t: Text | undefined) => {
    if (!t) return;
    checkTag(file, where, t.original_lang);
    for (const k of Object.keys(t.translations ?? {})) checkTag(file, `${where}.translations`, k);
    for (const l of t.translated ?? []) {
      if (!t.translations || !(l in t.translations)) err(file, `${where}: translated의 ${l}이 translations에 없음`);
    }
  };

  // ---- Person ----
  for (const p of ds.persons.values()) {
    const f = fileOf('persons', p.id);
    const src = checkSources(f, p.sources);
    checkName(f, 'name', p.name);
    checkDisplay(f, p.name);
    p.agencies?.forEach((a, i) => checkName(f, `agencies[${i}].name`, a.name));
    checkImage(f, 'person', p.image, src);
    checkWiki(f, 'person', p.wikipedia);
    if (p.birth && p.death && partialDateStart(p.birth) > partialDateEnd(p.death)) err(f, 'birth가 death보다 늦음');
  }

  // ---- 중복 성우 (오류) ----
  // 한쪽의 원어 표기가 다른 쪽의 원어/공식/별칭 표기와 같고 출생연도가 모순되지 않으면 같은 사람일 가능성이 있다.
  // 동명이인으로 확정된 쌍은 data/decisions 의 different_person 결정으로 예외 처리한다.
  const differentPairs = new Set<string>();
  for (const d of ds.decisions.values()) {
    if (d.kind !== 'different_person') continue;
    const ids = d.subjects.filter((x) => x.kind === 'person').map((x) => x.id);
    for (const a of ids) for (const b of ids) if (a !== b) differentPairs.add(`${a}|${b}`);
  }
  const formsIndex = new Map<string, Set<string>>();
  for (const p of ds.persons.values()) {
    const forms = [
      p.name.original,
      ...Object.values(p.name.official ?? {}),
      ...Object.values(p.name.aliases ?? {}).flat(),
    ];
    for (const k of new Set(forms.map(normalize).filter((x) => x.length >= 2))) {
      formsIndex.set(k, (formsIndex.get(k) ?? new Set()).add(p.id));
    }
  }
  const reported = new Set<string>();
  for (const [key, set] of formsIndex) {
    const ids = [...set];
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const a = ds.persons.get(ids[i])!;
        const b = ds.persons.get(ids[j])!;
        const pair = [a.id, b.id].sort().join('|');
        if (reported.has(pair) || differentPairs.has(`${a.id}|${b.id}`)) continue;
        // 적어도 한쪽은 원어 표기가 겹쳐야 한다 (읽기나 통용 표기만 같은 경우는 제외)
        if (normalize(a.name.original) !== key && normalize(b.name.original) !== key) continue;
        const ya = a.birth?.slice(0, 4);
        const yb = b.birth?.slice(0, 4);
        if (ya && yb && ya !== yb) continue;
        reported.add(pair);
        err(
          fileOf('persons', a.id),
          `중복 의심 성우: ${a.id} ↔ ${b.id} (표기 "${key}", 출생 ${ya ?? '?'}/${yb ?? '?'}) — 같은 사람이면 병합, 다른 사람이면 data/decisions 에 different_person 결정 기록 (resolve-conflict 스킬)`,
        );
      }
  }

  // ---- 성우 ID 규칙 (docs/03-data-model.md "성우 ID") ----
  const baseOf = new Map<string, string>();
  if (personIdScheme() !== 'legacy') {
    for (const p of ds.persons.values()) {
      let base: string;
      try {
        base = internalIdBase(p.name.original, p.name.original_lang);
      } catch (e) {
        if (!(e instanceof MissingHanTableError)) throw e;
        err('data/schema/PERSON_ID_SCHEME', e.message);
        break;
      }
      baseOf.set(p.id, base);
      if (p.id !== base && !(p.id.startsWith(`${base}-`) && /^\d+$/.test(p.id.slice(base.length + 1))))
        err(fileOf('persons', p.id), `내부 ID가 규칙과 다름: ${p.id} (기대: ${base} 또는 ${base}-N)`);
    }
  }
  const slugs = expectedSlugs([...ds.persons.values()], (p) => baseOf.get(p.id));
  const slugOwner = new Map<string, string>();
  for (const p of ds.persons.values()) {
    const f = fileOf('persons', p.id);
    if (slugOwner.has(p.slug)) err(f, `slug 중복: ${p.slug} (${slugOwner.get(p.slug)})`);
    slugOwner.set(p.slug, p.id);
    const exp = slugs.get(p.id);
    if (exp && exp !== p.slug)
      err(f, `slug가 규칙과 다름: ${p.slug} (기대: ${exp}) — scripts/cli/assign-slugs.ts 로 갱신`);
  }

  // ---- Franchise ----
  const worksByFranchise = new Map<string, Work[]>();
  for (const w of ds.works.values())
    worksByFranchise.set(w.franchise_id, [...(worksByFranchise.get(w.franchise_id) ?? []), w]);

  const usedChars = new Set<string>();
  const usedPersons = new Set<string>();

  for (const fr of ds.franchises.values()) {
    const f = fileOf('franchises', fr.id);
    const src = checkSources(f, fr.sources);
    checkName(f, 'title', fr.title);
    checkDisplay(f, fr.title);
    checkWiki(f, 'franchise', fr.wikipedia);
    const ids = new Set<string>();
    for (const c of fr.characters) {
      const where = `characters[${c.id}]`;
      if (ids.has(c.id)) err(f, `캐릭터 id 중복: ${c.id}`);
      ids.add(c.id);
      try {
        const base = characterIdBase(c.name);
        if (c.id !== base && !(c.id.startsWith(`${base}-`) && /^\d+$/.test(c.id.slice(base.length + 1))))
          err(f, `${where}: 캐릭터 ID가 규칙과 다름 (기대: ${base} 또는 ${base}-N)`);
      } catch (e) {
        if (!(e instanceof MissingHanTableError)) throw e;
      }
      checkName(f, `${where}.name`, c.name);
      checkDisplay(f, c.name);
      checkText(f, `${where}.description`, c.description);
      checkImage(f, where, c.image, src);
      checkWiki(f, where, c.wikipedia);
      if (c.first_appearance) {
        const w = ds.works.get(c.first_appearance.work);
        if (!w) err(f, `${where}.first_appearance: 존재하지 않는 작품 ${c.first_appearance.work}`);
      }
    }
  }

  // ---- Work ----
  const roleRank = { main: 0, supporting: 1, minor: 2 } as const;
  const bestRole = new Map<string, number>(); // franchise/char → 가장 높은 role
  const creditedWorks = new Map<string, Work[]>(); // franchise/char → works with credits
  for (const w of ds.works.values()) {
    const f = fileOf('works', w.id);
    const src = checkSources(f, w.sources);
    checkName(f, 'title', w.title);
    checkDisplay(f, w.title);
    [...(w.studios ?? []), ...(w.developers ?? []), ...(w.publishers ?? [])].forEach((n, i) =>
      checkName(f, `company[${i}]`, n),
    );
    checkWiki(f, 'work', w.wikipedia);
    checkText(f, 'note', w.note);
    const fr = ds.franchises.get(w.franchise_id);
    if (!fr) err(f, `존재하지 않는 프랜차이즈 ${w.franchise_id}`);
    if (w.start_date && w.end_date && partialDateStart(w.start_date) > partialDateEnd(w.end_date))
      err(f, 'start_date가 end_date보다 늦음');
    const charIds = new Set(fr?.characters.map((c) => c.id) ?? []);
    const versionIds = new Set<string>();
    for (const v of w.versions) {
      const vw = `versions[${v.id}]`;
      if (versionIds.has(v.id)) err(f, `버전 id 중복: ${v.id}`);
      versionIds.add(v.id);
      checkTag(f, `${vw}.language`, v.language);
      checkText(f, `${vw}.label`, v.label);
      checkName(f, `${vw}.distributor`, v.distributor);
      checkRefs(f, vw, v.source_refs, src);
      if (
        v.release_date &&
        v.last_release_date &&
        partialDateStart(v.release_date) > partialDateEnd(v.last_release_date)
      )
        err(f, `${vw}: release_date가 last_release_date보다 늦음`);
      const combos = new Set<string>();
      v.credits.forEach((c, i) => {
        const cw = `${vw}.credits[${i}]`;
        const ck = resolveCharRef(c.character, w.franchise_id);
        if (ck.franchise === w.franchise_id) {
          if (fr && !charIds.has(ck.character)) err(f, `${cw}: 프랜차이즈에 없는 캐릭터 ${c.character}`);
        } else {
          const home = ds.franchises.get(ck.franchise);
          if (!home)
            err(f, `${cw}: 원작 프랜차이즈 ${ck.franchise} 가 없음 (크로스오버·스핀오프는 원작 프랜차이즈 선행)`);
          else if (!home.characters.some((x) => x.id === ck.character))
            err(f, `${cw}: ${ck.franchise} 에 없는 캐릭터 ${ck.character}`);
        }
        if (!ds.persons.has(c.person)) err(f, `${cw}: 존재하지 않는 성우 ${c.person}`);
        checkRefs(f, cw, c.source_refs, src);
        checkText(f, `${cw}.note`, c.note);
        const combo = JSON.stringify([c.character, c.person, c.part ?? 'regular']);
        if (combos.has(combo)) err(f, `${cw}: 같은 (캐릭터, 성우, part) 배역 중복`);
        combos.add(combo);
        const key = charKey(ck);
        usedChars.add(key);
        usedPersons.add(c.person);
        bestRole.set(key, Math.min(bestRole.get(key) ?? 9, roleRank[c.role]));
        const list = creditedWorks.get(key) ?? [];
        if (!list.includes(w)) creditedWorks.set(key, [...list, w]);
      });
    }
  }

  // ---- 사용되지 않음 / 이미지 누락 / 첫 등장 이상 (경고) ----
  for (const p of ds.persons.values()) {
    if (!usedPersons.has(p.id)) warn(fileOf('persons', p.id), `어떤 배역에서도 참조하지 않는 성우 ${p.id}`);
  }
  for (const fr of ds.franchises.values()) {
    const f = fileOf('franchises', fr.id);
    for (const c of fr.characters) {
      const key = `${fr.id}/${c.id}`;
      if (!usedChars.has(key)) warn(f, `어떤 배역에서도 쓰이지 않는 캐릭터 ${c.id}`);
      if (!c.nameless && (bestRole.get(key) ?? 9) <= 1 && !c.image) warn(f, `주연·조연 캐릭터 ${c.id}에 이미지 없음`);
      const fa = c.first_appearance && ds.works.get(c.first_appearance.work);
      if (fa?.start_date) {
        const faStart = partialDateStart(fa.start_date);
        for (const w of creditedWorks.get(key) ?? []) {
          if (w.start_date && partialDateStart(w.start_date) < faStart)
            warn(f, `캐릭터 ${c.id}: 첫 등장(${fa.id})보다 이른 작품 ${w.id}에 배역이 있음`);
        }
      }
    }
  }

  for (const [file, m] of missingDisplay)
    warn(
      file,
      `표시 언어 표기(공식·통용·번역) 없는 이름: ${Object.entries(m)
        .map(([l, c]) => `${l} ${c}`)
        .join(', ')}`,
    );

  // ---- decisions ----
  for (const d of ds.decisions.values()) {
    for (const sub of d.subjects) {
      const ok =
        sub.kind === 'person'
          ? ds.persons.has(sub.id) || sub.id in ds.redirects.persons
          : sub.kind === 'work'
            ? ds.works.has(sub.id)
            : sub.kind === 'franchise'
              ? ds.franchises.has(sub.id)
              : true;
      if (!ok) warn(fileOf('decisions', d.id), `결정 대상 ${sub.kind}:${sub.id} 가 데이터에 없음`);
    }
  }

  // ---- redirects ----
  // persons: 이전 slug 또는 이전 내부 id → 현재 내부 id
  for (const [from, to] of Object.entries(ds.redirects.persons)) {
    if (slugOwner.has(from) || ds.persons.has(from))
      err('data/redirects.json', `persons.${from}: 현재 사용 중인 slug/id 임`);
    if (!ds.persons.has(to)) err('data/redirects.json', `persons.${from} → ${to}: 대상 내부 id 가 없음`);
  }
  for (const kind of ['franchises', 'works'] as const) {
    for (const [from, to] of Object.entries(ds.redirects[kind])) {
      if ((ds[kind] as Map<string, unknown>).has(from))
        err('data/redirects.json', `${kind}.${from}: 이전 id가 아직 존재함`);
      if (!(ds[kind] as Map<string, unknown>).has(to))
        err('data/redirects.json', `${kind}.${from} → ${to}: 대상이 없음`);
    }
  }
}
