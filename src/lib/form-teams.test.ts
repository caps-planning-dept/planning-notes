import { describe, expect, it } from "vitest";
import type { FormQuestion, FormResponse } from "./forms";
import {
  addMembers,
  assignedCategories,
  autoSplit,
  categoriesOf,
  categoryKey,
  type FormTeam,
  formTeamBoard,
  inCategory,
  listCategories,
  nameQuestion,
  NO_ANSWER,
  numberFormTeams,
  readCriteria,
  removeMember,
  responseNames,
} from "./form-teams";

const q = (id: string, extra: Partial<FormQuestion> = {}): FormQuestion => ({
  id,
  type: "short",
  label: id,
  help: "",
  required: true,
  options: [],
  ...extra,
});

const questions = [
  q("cohort", { label: "기수" }),
  q("name", { label: "이름" }),
  q("day", { type: "multiple", label: "참여 날짜", options: ["토", "일"] }),
  q("room", { type: "single", label: "방", options: ["남", "여"] }),
];

const r = (id: string, answers: FormResponse["answers"], createdAt = "2026-12-01T00:00:00Z"): FormResponse => ({
  id,
  answers,
  createdAt,
});

const team = (id: string, category: FormTeam["category"], responseIds: string[], createdAt = "2026-12-01T00:00:00Z"): FormTeam => ({
  id,
  category,
  name: "",
  note: "",
  responseIds,
  leaderId: responseIds[0] ?? null,
  createdAt,
});

describe("readCriteria", () => {
  it("목록이 아니면 시작 전(null)이다", () => {
    expect(readCriteria(null)).toBeNull();
    expect(readCriteria([])).toEqual([]);
    expect(readCriteria(["a", 1, "b"])).toEqual(["a", "b"]);
  });
});

describe("이름", () => {
  it("이름 질문을 먼저 찾고, 비면 순번으로 부른다", () => {
    expect(nameQuestion(questions)?.id).toBe("name");
    const names = responseNames(questions, [r("a", { name: " 민수 " }), r("b", {})]);
    expect(names.get("a")).toBe("민수");
    expect(names.get("b")).toBe("2번 응답");
  });
});

describe("분류", () => {
  it("여러 개 고르기는 고른 항목마다, 답이 없으면 '답 없음'에 속한다", () => {
    expect(categoriesOf({ day: ["토", "일"], room: "남" }, ["day", "room"])).toEqual([
      { day: "토", room: "남" },
      { day: "일", room: "남" },
    ]);
    expect(categoriesOf({}, ["room"])).toEqual([{ room: NO_ANSWER }]);
    expect(categoriesOf({ room: "남" }, [])).toEqual([{}]);
  });

  it("key는 질문 순서와 상관없다", () => {
    expect(categoryKey({ a: "1", b: "2" })).toBe(categoryKey({ b: "2", a: "1" }));
  });

  it("분류에 맞는 응답을 고른다", () => {
    expect(inCategory({ day: ["토", "일"] }, { day: "일" })).toBe(true);
    expect(inCategory({ day: ["토"] }, { day: "일" })).toBe(false);
    expect(inCategory({}, {})).toBe(true);
  });

  it("항목 순서대로 놓고 답 없음과 옛 분류는 뒤로 보낸다", () => {
    const responses = [r("a", { day: ["일"] }), r("b", { day: ["토", "일"] }), r("c", {})];
    const old = team("t", { room: "여" }, []);
    const list = listCategories(questions, ["day"], responses, [old]);
    expect(list.map((item) => item.label)).toEqual(["토", "일", NO_ANSWER, "여"]);
    expect(list.map((item) => item.people)).toEqual([1, 2, 1, 0]);
  });

  it("분류가 없으면 '전체' 하나다", () => {
    expect(listCategories(questions, [], [], []).map((item) => item.label)).toEqual(["전체"]);
  });
});

describe("조", () => {
  it("분류 순서, 만든 순서로 번호를 매긴다", () => {
    const categories = listCategories(questions, ["day"], [r("a", { day: ["토", "일"] })], []);
    const teams = [
      team("일1", { day: "일" }, [], "2026-12-01T00:00:00Z"),
      team("토2", { day: "토" }, [], "2026-12-02T00:00:00Z"),
      team("토1", { day: "토" }, [], "2026-12-01T00:00:00Z"),
    ];
    expect(numberFormTeams(teams, categories).map((item) => `${item.id}:${item.number}`)).toEqual(["토1:1", "토2:2", "일1:3"]);
  });

  it("분류마다 배정을 따로 센다", () => {
    const assigned = assignedCategories([team("t1", { day: "토" }, ["a"]), team("t2", { day: "일" }, ["a", "b"])]);
    expect([...(assigned.get("a") ?? [])]).toEqual([categoryKey({ day: "토" }), categoryKey({ day: "일" })]);
    expect(assigned.get("b")?.size).toBe(1);
  });

  it("사람을 넣고 빼며 조장을 이어 준다", () => {
    expect(addMembers({ responseIds: [], leaderId: null }, ["a", "b"])).toEqual({ responseIds: ["a", "b"], leaderId: "a" });
    expect(addMembers({ responseIds: ["a"], leaderId: "a" }, ["a", "c"])).toEqual({ responseIds: ["a", "c"], leaderId: "a" });
    expect(removeMember({ responseIds: ["a", "b"], leaderId: "a" }, "a")).toEqual({ responseIds: ["b"], leaderId: "b" });
  });

  it("공지용 표는 조장을 맨 위에 두고 지워진 응답은 뺀다", () => {
    const categories = listCategories(questions, [], [], []);
    const numbered = numberFormTeams([{ ...team("t", {}, ["a", "b", "gone"]), leaderId: "b", name: "레크" }], categories);
    const board = formTeamBoard(numbered, new Map([["a", "민수"], ["b", "지영"]]), categories);
    expect(board).toEqual([
      { date: categoryKey({}), label: "", teams: [{ id: "t", number: 1, activity: "레크", note: "", leader: "지영", members: ["민수"] }] },
    ]);
  });
});

describe("autoSplit", () => {
  const fixed = () => 0;
  const answersOf = new Map(
    ["a", "b", "c", "d", "e", "f"].map((id, index) => [id, { cohort: index < 3 ? "1기" : "2기" }]),
  );

  it("모자란 조를 새로 만들고 인원을 고르게 나눈다", () => {
    const result = autoSplit({ existing: [], people: ["a", "b", "c", "d", "e"], answersOf, teamCount: 2, balanceQuestionId: null, random: fixed });
    expect(result.map((item) => item.id)).toEqual([null, null]);
    expect(result.map((item) => item.responseIds.length).sort()).toEqual([2, 3]);
    expect(result.flatMap((item) => item.responseIds).sort()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("이미 있는 조를 먼저 채우고 조 수를 줄이지 않는다", () => {
    const result = autoSplit({
      existing: [{ id: "t1", responseIds: ["a", "b"] }, { id: "t2", responseIds: [] }],
      people: ["c", "d"],
      answersOf,
      teamCount: 1,
      balanceQuestionId: null,
      random: fixed,
    });
    expect(result).toEqual([
      { id: "t1", responseIds: ["a", "b"], added: [] },
      { id: "t2", responseIds: ["d", "c"], added: ["d", "c"] },
    ]);
  });

  it("고른 질문의 답이 조마다 고르게 섞인다", () => {
    const result = autoSplit({
      existing: [],
      people: ["a", "b", "c", "d", "e", "f"],
      answersOf,
      teamCount: 3,
      balanceQuestionId: "cohort",
      random: Math.random,
    });
    for (const item of result) {
      const cohorts = item.responseIds.map((id) => answersOf.get(id)?.cohort);
      expect(cohorts.sort()).toEqual(["1기", "2기"]);
    }
  });
});
