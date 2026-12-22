/*
  How the post sync's results are told to the client: drafts are counted,
  posts kept private by an unclear draft field and posts with an error are
  named, each with a one-line Korean hint. No dependencies, so the publish
  tool can load it before the packages are known to be installed.
*/

/** A one-line Korean hint for a post that is not published ({file, reason, draft?}), for the client. */
export function postHint(entry) {
  const r = String(entry?.reason ?? '');
  if (entry?.draft === 'unclear') return '`draft: false`라고 적어야 올라갑니다 (따옴표 없이, 소문자로).';
  if (entry?.draft === 'true') return '초안(draft: true)이라 올리지 않습니다.';
  const hints = [
    [/^frontmatter/, '맨 위 --- 두 줄 사이의 설정 줄(제목, 날짜 등) 형식을 확인하세요.'],
    [/^title missing/, '제목(title: ...)을 적어 주세요.'],
    [/^date must/, '날짜를 date: 2026-11-28 처럼 적어 주세요.'],
    [/^lang must/, 'lang 은 en 이나 ko 만 씁니다.'],
    [/^summary/, '요약(summary: ...)을 200자 이내로 적어 주세요.'],
    [/^searchTitle/, '검색용 제목(searchTitle: ...)은 70자 이내로 적거나, 줄을 지우세요.'],
    [/^slug .* is already used/, '다른 글과 주소(slug)가 겹칩니다. 하나를 바꾸세요.'],
    [/^slug/, '주소(slug: ...)는 영어 소문자, 숫자, - 만 씁니다 (예: slug: my-first-post).'],
    [/^image not found/, '그림 파일을 찾지 못했습니다. 이름과 위치(글 폴더나 첨부 폴더)를 확인하세요.'],
    [/^remote image/, '인터넷 주소의 그림은 쓸 수 없습니다. 그림을 첨부 폴더에 넣고 ![[파일이름|설명]]으로 넣으세요.'],
    [/^images? /, '그림 파일에 문제가 있습니다. 위 영어 설명대로 바꾸거나 다른 그림을 쓰세요.'],
    [/^unsafe link/, '링크 주소를 확인하세요 (https:// 로 시작하는 주소만 씁니다).'],
    [/^could not read the file/, '글 파일을 읽지 못했습니다. 파일이 열려 있거나 권한 문제일 수 있습니다.'],
    [/^could not take down/, '사이트에서 글을 내리지 못했습니다. 비서에게 화면을 보여 주세요.'],
  ];
  return hints.find(([re]) => re.test(r))?.[1] ?? '위 영어 설명대로 고친 뒤 다시 실행하세요.';
}

/** The sync result in groups: drafts (draft: true), unclear drafts (named), errors (named). */
export function sortSkipped(skipped) {
  return {
    drafts: skipped.filter((s) => s.draft === 'true'),
    unclear: skipped.filter((s) => s.draft === 'unclear'),
    errors: skipped.filter((s) => !s.draft),
  };
}
