# 스키마 변경 이력

스키마를 바꾸는 PR은 이 파일과 `VERSION`, 그리고 `.claude/skills/*`의 `schema_version`·지침·예시를 함께 갱신해야 한다 (CI 강제).

- major: 필드 삭제/이름 변경/의미 변경 → `scripts/migrations/<version>.ts` 동반
- minor: 선택 필드·enum 값 추가
- patch: 설명·문서 수정

## 0.6.0 — 2026-12-09
- 추가: `Work.note` (Text) — 작품 전체에 대한 보충 설명 (예: 극장 선행 공개). 작품 페이지 머리에 표시
- 화면: 스포일러 캐릭터 배역의 `Credit.note`를 캐릭터 이름과 같은 방식으로 가린다 (스키마 변경 아님)
- 기존 데이터 변경 없음 (선택 필드 추가)

## 0.5.0 — 2026-11-16
- 추가: `Name.translated` — 공식 표기가 없을 때 이 사이트가 직접 번역(제목)·음역(이름)한 표기. 표시 순서: 원어(같은 언어) → official → aliases[0] → translated → 원어. 화면에 "번역" 표시
- 추가: `Work.cast_follows_anime` (게임 전용) — 애니 원작 게임에서 애니와 다른 배역만 기록했음을 표시 ("애니와 출연진 동일")
- 검증: 작품·프랜차이즈 제목, 캐릭터·성우 이름에 표시 언어(ja/ko/en) 표기가 없으면 경고
- 기존 데이터 변경 없음 (선택 필드 추가)

## 0.4.0 — 2026-11-14
- `Name.latin` 선택 항목으로 변경: 공식 표기·출처의 읽기가 있을 때만 적고 모르면 생략 (성우·캐릭터·작품 제목 공통). 성우 slug는 `latin`이 없으면 내부 ID
- 캐릭터 ID 규칙: 원어 표기의 결정적 로마자 변환(+ 프랜차이즈 안에서 겹치면 `-N`). 스포일러 캐릭터도 같은 규칙 (가림은 화면에서만). 검증 스크립트가 확인
- 삭제: `Credit.episodes`(담당 회차·게임 패치 범위), `Character.first_appearance.episode`
- 추가: `Credit.assumption` (`continued_cast` | `full_run`, 규칙에 따른 추정 배역 표시, 데이터 전용)
- 마이그레이션: `scripts/migrations/0.4.0.ts` — 캐릭터 ID 재생성(대응표 `archive/character-id-map-0.4.0.json`), 회차 삭제 전 `archive/episodes-2026-11-14.json`에 보관 (git 태그 `archive/episodes-2026-11-14`는 삭제 직전 상태)

## 0.3.1 — 2026-11-14
- Credit.episodes 문자열에 게임 패치 범위 허용 ("6.1-6.5", "5.3")

## 0.3.0 — 2026-11-14
- 크로스오버·스핀오프: 캐릭터는 원작 프랜차이즈 한 곳에 정의하고, 다른 프랜차이즈 작품의 Credit은 `franchise-id/character-id`로 참조한다 (`CharacterRef`). 한 작품은 한 프랜차이즈, 한 캐릭터는 여러 프랜차이즈에 등장 가능
- Character.first_appearance.work: 다른 프랜차이즈의 작품도 허용
- 기존 데이터 변경 없음 (같은 프랜차이즈 참조는 그대로 유효)

## 0.2.0 — 2026-11-14
- Person: 내부 ID(`id`)와 표시 ID(`slug`) 분리. `slug` 필수
  - id: 원어 표기를 결정적으로 로마자 변환(scripts/lib/romanize.ts) + 동명이인 번호. 불변
  - slug: 로마자 표기 slug, 동명이인이면 -{출생연도|0000}[-{번호}]
  - 마이그레이션: 기존 id를 slug로 복사(URL 유지). id 재생성은 scripts/cli/migrate-person-ids.ts (한자 읽기 표 필요)
- decision.schema.json 추가 (data/decisions/: 충돌 중재·사용자 결정 기록)
- redirects.persons: 이전 slug/id → 현재 내부 id

## 0.1.0 — 2026-11-12
- 초안: common / person / franchise / work / redirects
- Credit.role 필수화 (main/supporting/minor, 게스트는 minor에 포함), Character.nameless 추가
- 표시용 데이터 3개 언어(ja/ko/en)화: 고유명사는 `Name`(원어·로마자 필수, 타 언어는 공식 표기만), 서술형은 `Text`(3개 언어 필수, 직접 번역 시 `translated` 표기)
- 회사명(제작사·개발사·퍼블리셔·배급사·소속사)도 `Name`
- Person: gender 선택화, languages 제거, image 추가
- Character: image 추가, spoiler_label 제거 (스포일러 캐릭터는 '스포일러'로만 표시, 성우는 표시)
- 다국어 확장 구조: 언어별 고정 필드(ja/ko/en, *_aliases) → 언어 태그(BCP 47 부분집합) 키 맵
  - Name: original_lang + original + latin + official{} + aliases{}
  - Text: original_lang + original + translations{} (원문 언어 제외 표시 언어 ja/ko/en 필수) + translated[]
  - Version.language: LangTag (zh-Hans, yue 등 허용)
- wikipedia 필드 추가: Person, Franchise, Character, Work. Person.links에서 wikipedia_* 제거
- Character.first_appearance {work, episode?} 추가 (첫 음성 출연은 빌드 시 계산)
