/** 신청폼 탭의 조 편성. 분류 기준(질문)의 답마다 따로 조를 짠다. */
import { type FormAnswers, type FormQuestion, type FormResponse, isChoice, questionTitle } from "./forms";

/** 분류 값: 질문 id → 답 하나. 분류가 없으면 빈 객체다. */
export type TeamCategory = Record<string, string>;

export type FormTeam = {
  id: string;
  category: TeamCategory;
  name: string;
  note: string;
  responseIds: string[];
  leaderId: string | null;
  createdAt: string;
};

export const NO_ANSWER = "답 없음";
export const MAX_CRITERIA = 10;
export const MAX_TEAM_NAME = 100;
export const MAX_TEAM_NOTE = 50;

/** DB의 분류 기준을 읽는다. null은 아직 조 편성을 시작하지 않았다는 뜻이다. */
export function readCriteria(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === "string").slice(0, MAX_CRITERIA);
}

export function readCategory(value: unknown): TeamCategory {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

/** 이름으로 보여 줄 질문: 제목에 "이름"이 들어간 짧은 답, 없으면 첫 짧은 답, 없으면 첫 질문 */
export function nameQuestion(questions: FormQuestion[]): FormQuestion | undefined {
  return (
    questions.find((question) => question.type === "short" && question.label.includes("이름")) ??
    questions.find((question) => question.type === "short") ??
    questions[0]
  );
}

/** 응답에서 사람 이름을 만든다. 이름이 비면 순번으로 부른다. */
export function responseNames(questions: FormQuestion[], responses: FormResponse[]): Map<string, string> {
  const question = nameQuestion(questions);
  return new Map(
    responses.map((response, index) => {
      const answer = question ? response.answers[question.id] : undefined;
      const text = (Array.isArray(answer) ? answer.join(", ") : (answer ?? "")).trim();
      return [response.id, text || `${index + 1}번 응답`];
    }),
  );
}

/** 한 질문에 대한 답을 분류 값 목록으로 바꾼다. 답이 없으면 "답 없음" 하나다. */
export function answerValues(answers: FormAnswers, questionId: string): string[] {
  const answer = answers[questionId];
  const values = (Array.isArray(answer) ? answer : [answer ?? ""]).map((item) => item.trim()).filter(Boolean);
  return values.length > 0 ? [...new Set(values)] : [NO_ANSWER];
}

/** 응답이 속하는 모든 분류. 여러 개 고르기에 둘 이상 답했다면 분류도 여럿이다. */
export function categoriesOf(answers: FormAnswers, criteria: string[]): TeamCategory[] {
  let result: TeamCategory[] = [{}];
  for (const questionId of criteria) {
    const values = answerValues(answers, questionId);
    result = result.flatMap((category) => values.map((value) => ({ ...category, [questionId]: value })));
  }
  return result;
}

export function categoryKey(category: TeamCategory): string {
  return JSON.stringify(Object.keys(category).sort().map((key) => [key, category[key]]));
}

export function inCategory(answers: FormAnswers, category: TeamCategory): boolean {
  return Object.entries(category).every(([questionId, value]) => answerValues(answers, questionId).includes(value));
}

export function categoryLabel(category: TeamCategory): string {
  const values = Object.values(category);
  return values.length > 0 ? values.join(" · ") : "전체";
}

export type CategoryInfo = { key: string; category: TeamCategory; label: string; people: number };

/**
 * 화면에 보일 분류 목록. 응답에서 나온 분류와 이미 만든 조의 분류를 합친다.
 * 고르기 질문은 항목 순서대로, 나머지는 가나다순으로 놓고 "답 없음"은 맨 뒤에 둔다.
 */
export function listCategories(
  questions: FormQuestion[],
  criteria: string[],
  responses: FormResponse[],
  teams: FormTeam[],
): CategoryInfo[] {
  const found = new Map<string, TeamCategory>();
  for (const response of responses) {
    for (const category of categoriesOf(response.answers, criteria)) found.set(categoryKey(category), category);
  }
  for (const team of teams) found.set(categoryKey(team.category), team.category);
  if (found.size === 0) found.set(categoryKey({}), {});

  const byId = new Map(questions.map((question) => [question.id, question]));
  const rank = (questionId: string, value: string) => {
    if (value === NO_ANSWER) return Number.MAX_SAFE_INTEGER;
    const question = byId.get(questionId);
    const index = question && isChoice(question.type) ? question.options.indexOf(value) : -1;
    return index < 0 ? Number.MAX_SAFE_INTEGER - 1 : index;
  };
  const compare = (a: TeamCategory, b: TeamCategory) => {
    // 지금 기준과 같은 질문으로 나뉜 분류를 앞에 두고, 옛 기준의 분류는 뒤로 보낸다.
    const aCurrent = sameKeys(a, criteria);
    const bCurrent = sameKeys(b, criteria);
    if (aCurrent !== bCurrent) return aCurrent ? -1 : 1;
    for (const questionId of [...new Set([...criteria, ...Object.keys(a), ...Object.keys(b)])]) {
      const av = a[questionId] ?? "";
      const bv = b[questionId] ?? "";
      const diff = rank(questionId, av) - rank(questionId, bv) || av.localeCompare(bv, "ko");
      if (diff !== 0) return diff;
    }
    return 0;
  };

  return [...found.values()].sort(compare).map((category) => ({
    key: categoryKey(category),
    category,
    label: categoryLabel(category),
    people: responses.filter((response) => inCategory(response.answers, category)).length,
  }));
}

function sameKeys(category: TeamCategory, criteria: string[]) {
  const keys = Object.keys(category);
  return keys.length === criteria.length && criteria.every((id) => id in category);
}

/** 분류 순서대로, 같은 분류 안에서는 만든 순서대로 겹치지 않는 번호를 매긴다. */
export function numberFormTeams(teams: FormTeam[], categories: CategoryInfo[]): (FormTeam & { number: number })[] {
  const order = new Map(categories.map((item, index) => [item.key, index]));
  return [...teams]
    .sort(
      (a, b) =>
        (order.get(categoryKey(a.category)) ?? Infinity) - (order.get(categoryKey(b.category)) ?? Infinity) ||
        a.createdAt.localeCompare(b.createdAt),
    )
    .map((team, index) => ({ ...team, number: index + 1 }));
}

/** 응답 id → 그 사람이 이미 조에 들어간 분류 key들 */
export function assignedCategories(teams: FormTeam[]): Map<string, Set<string>> {
  const assigned = new Map<string, Set<string>>();
  for (const team of teams) {
    const key = categoryKey(team.category);
    for (const id of team.responseIds) assigned.set(id, (assigned.get(id) ?? new Set()).add(key));
  }
  return assigned;
}

/** 조에서 사람을 뺀다. 조장이 빠지면 다음 사람이 조장이 된다. */
export function removeMember(team: Pick<FormTeam, "responseIds" | "leaderId">, responseId: string) {
  const responseIds = team.responseIds.filter((id) => id !== responseId);
  return { responseIds, leaderId: team.leaderId === responseId ? (responseIds[0] ?? null) : team.leaderId };
}

/** 고른 사람을 조에 더한다. 이미 있는 사람은 건너뛰고, 조장이 없으면 첫 사람이 조장이 된다. */
export function addMembers(team: Pick<FormTeam, "responseIds" | "leaderId">, selectedIds: string[]) {
  const responseIds = [...new Set([...team.responseIds, ...selectedIds])];
  return { responseIds, leaderId: team.leaderId ?? responseIds[0] ?? null };
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * 남은 사람을 조 teamCount개에 무작위로 나눈다. 조가 모자라면 새 조를 만든다(id는 null).
 * 섞을 질문을 고르면 그 답이 조마다 고르게 퍼지도록, 같은 답이 적은 조 → 인원이 적은 조 순서로 넣는다.
 */
export function autoSplit(options: {
  existing: Pick<FormTeam, "id" | "responseIds">[];
  /** 아직 이 분류의 조에 들어가지 않은 응답 id */
  people: string[];
  /** 모든 응답의 답(이미 조에 있는 사람의 답도 고르게 섞는 데 쓴다) */
  answersOf: Map<string, FormAnswers>;
  teamCount: number;
  balanceQuestionId: string | null;
  random?: () => number;
}): { id: string | null; responseIds: string[]; added: string[] }[] {
  const { existing, people, answersOf, balanceQuestionId, random = Math.random } = options;
  const teamCount = Math.max(existing.length, Math.floor(options.teamCount));
  const teams = [
    ...existing.map((team) => ({ id: team.id as string | null, responseIds: [...team.responseIds], added: [] as string[] })),
    ...Array.from({ length: teamCount - existing.length }, () => ({ id: null, responseIds: [] as string[], added: [] as string[] })),
  ];
  if (teams.length === 0) return [];

  const valueOf = new Map<string, string>();
  const balanceValue = (id: string) => {
    if (!balanceQuestionId) return "";
    if (!valueOf.has(id)) {
      const answers = answersOf.get(id);
      valueOf.set(id, answers ? answerValues(answers, balanceQuestionId).join(", ") : "");
    }
    return valueOf.get(id) ?? "";
  };

  // 같은 답끼리 모아 많은 답부터 넣어야 조마다 고르게 나뉜다.
  const groups = new Map<string, string[]>();
  for (const id of shuffle(people, random)) {
    const value = balanceValue(id);
    groups.set(value, [...(groups.get(value) ?? []), id]);
  }
  const ordered = [...groups.values()].sort((a, b) => b.length - a.length).flat();

  // 시작 조를 무작위로 정해 남는 사람이 늘 앞 조로 몰리지 않게 한다.
  const offset = Math.floor(random() * teams.length);
  for (const id of ordered) {
    const value = balanceValue(id);
    let best = -1;
    let bestScore: [number, number] = [Infinity, Infinity];
    for (let step = 0; step < teams.length; step++) {
      const index = (offset + step) % teams.length;
      const team = teams[index];
      const same = balanceQuestionId ? team.responseIds.filter((member) => balanceValue(member) === value).length : 0;
      const score: [number, number] = [team.responseIds.length, same];
      // 인원을 먼저 맞추고, 인원이 같으면 같은 답이 적은 조에 넣는다.
      if (score[0] < bestScore[0] || (score[0] === bestScore[0] && score[1] < bestScore[1])) {
        best = index;
        bestScore = score;
      }
    }
    teams[best].responseIds.push(id);
    teams[best].added.push(id);
  }
  return teams;
}

/** 공지용 표. 분류별로 묶고 이름만 담으며 조장을 맨 위에 둔다. */
export function formTeamBoard(numbered: (FormTeam & { number: number })[], names: Map<string, string>, categories: CategoryInfo[]) {
  const days: {
    date: string;
    label: string;
    teams: { id: string; number: number; activity: string; note: string; leader: string | null; members: string[] }[];
  }[] = [];
  const labels = new Map(categories.map((item) => [item.key, item.label]));
  for (const team of numbered) {
    const key = categoryKey(team.category);
    let day = days.find((item) => item.date === key);
    if (!day) {
      const label = labels.get(key) ?? categoryLabel(team.category);
      day = { date: key, label: label === "전체" ? "" : label, teams: [] };
      days.push(day);
    }
    const leaderId = team.leaderId && team.responseIds.includes(team.leaderId) && names.has(team.leaderId) ? team.leaderId : null;
    day.teams.push({
      id: team.id,
      number: team.number,
      activity: team.name,
      note: team.note,
      leader: leaderId ? (names.get(leaderId) ?? null) : null,
      members: team.responseIds.filter((id) => id !== leaderId).flatMap((id) => names.get(id) ?? []),
    });
  }
  return days;
}

/** 분류 기준 질문들의 제목. 지워진 질문도 알려 준다. */
export function criteriaTitle(questions: FormQuestion[], criteria: string[]): string {
  return criteria
    .map((id) => {
      const index = questions.findIndex((question) => question.id === id);
      return index >= 0 ? questionTitle(questions[index], index) : "지워진 질문";
    })
    .join(" · ");
}
