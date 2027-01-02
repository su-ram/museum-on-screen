import { ApiError } from "./apiError.ts";
import { MUSEUMS, ORIENTATIONS, type Orientation } from "./devices.ts";
import { isUuid } from "./paging.ts";

/** Reads the query string of the list APIs. An empty value counts as not given; a wrong one is refused, not ignored. */
export function listParams(p: URLSearchParams) {
  const text = (name: string) => p.get(name)?.trim() || undefined;
  const wrong = (name: string, want: string) => new ApiError("bad_request", `${name} 값이 올바르지 않아요. ${want}`);
  const oneOf = (name: string, allowed: string[]) => {
    const v = text(name);
    if (v && !allowed.includes(v)) throw wrong(name, `쓸 수 있는 값: ${allowed.join(", ")}`);
    return v;
  };
  const integer = (name: string) => {
    const v = text(name);
    if (v && !/^[1-9]\d{0,9}$/.test(v)) throw wrong(name, "1 이상의 정수를 적어 주세요.");
    return v ? Number(v) : undefined;
  };
  const id = (name: string) => {
    const v = text(name);
    if (v && !isUuid(v)) throw wrong(name, "작품 id를 적어 주세요.");
    return v;
  };
  const params = {
    q: text("q"),
    museum: oneOf("museum", Object.keys(MUSEUMS)),
    orientation: oneOf("orientation", ORIENTATIONS.map((o) => o.type)) as Orientation | undefined,
    page: integer("page"),
    shuffle: integer("shuffle"),
    after: id("after"),
    before: id("before"),
  };
  if ((params.page ?? 1) > 1 && !params.after && !params.before) {
    throw wrong("page", "다음 쪽은 앞 응답의 lastId를 after에, 이전 쪽은 firstId를 before에 넣어 주세요.");
  }
  return params;
}
