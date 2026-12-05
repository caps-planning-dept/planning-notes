"use client";

import { toPng } from "html-to-image";
import { Check, Crown, Download, Info, Shuffle, Undo2, UserPlus, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { TeamBoard } from "@/components/capture/team-board";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FormTab } from "@/hooks/use-form";
import {
  addMembers,
  assignedCategories,
  autoSplit,
  categoryKey,
  criteriaTitle,
  type FormTeam,
  formTeamBoard,
  inCategory,
  listCategories,
  MAX_CRITERIA,
  MAX_TEAM_NAME,
  MAX_TEAM_NOTE,
  numberFormTeams,
  removeMember,
  responseNames,
} from "@/lib/form-teams";
import { type FormQuestion, formatAnswer, isChoice, questionTitle } from "@/lib/forms";
import { cn } from "@/lib/utils";

const inputClass =
  "h-9 rounded-md border bg-background px-2 font-normal placeholder:text-muted-foreground/70";

/** 분류 기준으로 쓸 질문을 고른다. 고른 순서대로 분류 이름이 붙는다. */
function CriteriaPicker({
  questions,
  selected,
  onChange,
}: {
  questions: FormQuestion[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  if (questions.length === 0) {
    return <p className="text-sm text-muted-foreground">폼 설정에 질문이 없습니다.</p>;
  }
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm text-muted-foreground">
        고른 질문의 답마다 조를 따로 짭니다. 예: &lsquo;참여 날짜&rsquo;를 고르면 날짜마다 따로 짭니다.
      </legend>
      {questions.map((question, index) => {
        const checked = selected.includes(question.id);
        const order = selected.indexOf(question.id) + 1;
        return (
          <label key={question.id} className="flex min-h-10 items-center gap-3 rounded-md px-2 hover:bg-muted">
            <input
              type="checkbox"
              className="size-4"
              checked={checked}
              disabled={!checked && selected.length >= MAX_CRITERIA}
              onChange={() => onChange(checked ? selected.filter((id) => id !== question.id) : [...selected, question.id])}
            />
            <span className="min-w-0 flex-1">
              {questionTitle(question, index)}
              <span className="ml-2 text-xs text-muted-foreground">
                {isChoice(question.type) ? question.options.join(", ") : "적은 답 그대로"}
              </span>
            </span>
            {checked && selected.length > 1 && <span className="text-xs text-muted-foreground">{order}번째</span>}
          </label>
        );
      })}
    </fieldset>
  );
}

function StartTeams({ form }: { form: FormTab }) {
  const questions = form.settings?.questions ?? [];
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 rounded-md border p-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-medium">조 편성</h2>
        <p className="text-sm text-muted-foreground">
          응답한 사람을 조로 나눕니다. 날짜나 활동처럼 나눠서 짜야 한다면 먼저 분류를 정하세요. 분류는 나중에 바꿀 수 있습니다.
        </p>
      </div>
      {picking && <CriteriaPicker questions={questions} selected={selected} onChange={setSelected} />}
      <div className="flex flex-wrap gap-2">
        {!picking && (
          <Button variant="outline" onClick={() => setPicking(true)}>
            분류하기
          </Button>
        )}
        <Button
          className="chamfer rounded-none"
          onClick={() => form.updateSettings({ teamCriteria: picking ? selected : [] })}
        >
          {picking && selected.length > 0 ? "이 분류로 조 편성 시작하기" : "조 편성 시작하기"}
        </Button>
      </div>
    </div>
  );
}

type Snapshot = { created: string[]; before: Pick<FormTeam, "id" | "responseIds" | "leaderId">[]; added: number };

export function FormTeamsPanel({ form, title }: { form: FormTab; title: string }) {
  const { settings, responses, teams } = form;
  const questions = useMemo(() => settings?.questions ?? [], [settings]);
  const criteria = settings?.teamCriteria ?? null;

  const [chosenKey, setChosenKey] = useState("");
  const [filter, setFilter] = useState<Record<string, string[]>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [teamName, setTeamName] = useState("");
  const [note, setNote] = useState("");
  const [teamCount, setTeamCount] = useState("");
  const [balanceId, setBalanceId] = useState("");
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const [lastSplit, setLastSplit] = useState<Snapshot | null>(null);
  const [cancelling, setCancelling] = useState<(FormTeam & { number: number }) | null>(null);
  const [editingCriteria, setEditingCriteria] = useState<string[] | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [imageError, setImageError] = useState("");
  const tableRef = useRef<HTMLDivElement>(null);

  const names = useMemo(() => responseNames(questions, responses), [questions, responses]);
  const categories = useMemo(
    () => listCategories(questions, criteria ?? [], responses, teams),
    [questions, criteria, responses, teams],
  );
  const numbered = useMemo(() => numberFormTeams(teams, categories), [teams, categories]);
  const assigned = useMemo(() => assignedCategories(teams), [teams]);
  const answersOf = useMemo(() => new Map(responses.map((item) => [item.id, item.answers])), [responses]);

  if (!settings) return null;
  if (criteria === null) return <StartTeams form={form} />;

  const current = categories.find((item) => item.key === chosenKey) ?? categories[0];
  const labelOf = new Map(categories.map((item) => [item.key, item.label]));
  const nameOf = (id: string) => names.get(id) ?? "삭제된 응답";
  const filterQuestions = questions.filter((question) => isChoice(question.type) && !criteria.includes(question.id));

  const pool = responses
    .filter((response) => inCategory(response.answers, current.category))
    .filter((response) =>
      Object.entries(filter).every(([questionId, values]) => {
        if (values.length === 0) return true;
        const answer = response.answers[questionId];
        const picked = Array.isArray(answer) ? answer : answer ? [answer] : [];
        return values.some((value) => picked.includes(value));
      }),
    )
    .sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id), "ko"));
  const inCurrent = (id: string) => assigned.get(id)?.has(current.key) ?? false;
  const assignedPeople = pool.filter((response) => inCurrent(response.id));
  const waitingPeople = pool.filter((response) => !inCurrent(response.id));

  const currentTeams = numbered.filter((team) => categoryKey(team.category) === current.key);
  // 고른 뒤 응답이 지워졌을 수 있으므로 남아 있는 응답만 쓴다.
  const validSelectedIds = selectedIds.filter((id) => names.has(id));
  const alreadyIn = validSelectedIds.filter(inCurrent);
  const createdTeam = numbered.find((team) => team.id === justCreated);
  const effectiveCount = Math.max(Number(teamCount) || 0, currentTeams.length);
  const board = formTeamBoard(numbered, names, categories);

  function togglePerson(id: string) {
    setSelectedIds((list) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]));
  }

  function chooseCategory(key: string) {
    setChosenKey(key);
    setSelectedIds([]);
    setLastSplit(null);
  }

  function createTeam() {
    setJustCreated(form.addTeam(current.category, teamName.trim(), note.trim(), validSelectedIds));
    setSelectedIds([]);
    setTeamName("");
    setNote("");
    setLastSplit(null);
  }

  function runAutoSplit() {
    const result = autoSplit({
      existing: currentTeams,
      people: waitingPeople.map((item) => item.id),
      answersOf,
      teamCount: effectiveCount,
      balanceQuestionId: balanceId || null,
    });
    const created: string[] = [];
    const before: Snapshot["before"] = [];
    for (const item of result) {
      if (item.id === null) {
        created.push(form.addTeam(current.category, "", "", item.responseIds));
      } else if (item.added.length > 0) {
        const team = currentTeams.find((entry) => entry.id === item.id);
        if (!team) continue;
        before.push({ id: team.id, responseIds: team.responseIds, leaderId: team.leaderId });
        form.updateTeam(team.id, addMembers(team, item.added));
      }
    }
    setLastSplit({ created, before, added: waitingPeople.length });
    setSelectedIds([]);
    setJustCreated(null);
  }

  function undoSplit() {
    if (!lastSplit) return;
    form.deleteTeams(lastSplit.created);
    for (const item of lastSplit.before) form.updateTeam(item.id, { responseIds: item.responseIds, leaderId: item.leaderId });
    setLastSplit(null);
  }

  function cancelTeam(teamId: string) {
    form.deleteTeams([teamId]);
    if (teamId === justCreated) setJustCreated(null);
    setLastSplit(null);
    setCancelling(null);
  }

  async function saveImage() {
    if (!tableRef.current) return;
    setImageError("");
    try {
      const dataUrl = await toPng(tableRef.current, { pixelRatio: 2, backgroundColor: "#ffffff" });
      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = `${title || "신청폼"}-조-편성표.png`;
      link.click();
    } catch {
      setImageError("이미지를 만들지 못했습니다. 다시 시도해 주세요.");
    }
  }

  function renderPerson(id: string) {
    const isSelected = selectedIds.includes(id);
    const elsewhere = criteria && criteria.length > 0
      ? [...(assigned.get(id) ?? [])].filter((key) => key !== current.key).map((key) => labelOf.get(key) ?? "")
      : [];
    const team = currentTeams.find((item) => item.responseIds.includes(id));
    return (
      <li
        key={id}
        className={cn("flex items-stretch overflow-hidden rounded-md border", isSelected && "border-(--tab) bg-(--tab) text-(--on-tab)")}
      >
        <button
          aria-pressed={isSelected}
          className={cn("focus-inset flex min-h-12 min-w-0 flex-1 items-center gap-2 px-3 text-left", !isSelected && "hover:bg-muted")}
          onClick={() => togglePerson(id)}
        >
          {isSelected && <Check className="size-4 shrink-0" aria-hidden />}
          <span className="min-w-0">
            <span className="block truncate">{nameOf(id)}</span>
            {team && <span className="block text-xs opacity-80">{team.number}조</span>}
            {elsewhere.length > 0 && <span className="block truncate text-xs opacity-80">{elsewhere.join(", ")} 배정</span>}
          </span>
        </button>
        <button
          aria-label={`${nameOf(id)} 응답 보기`}
          className={cn("focus-inset flex w-9 shrink-0 items-center justify-center", !isSelected && "hover:bg-muted")}
          onClick={() => setOpened(id)}
        >
          <Info className="size-4" aria-hidden />
        </button>
      </li>
    );
  }

  const openedResponse = responses.find((item) => item.id === opened);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 rounded-md border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm">
            <span className="font-medium">분류</span>{" "}
            <span className="text-muted-foreground">{criteria.length > 0 ? criteriaTitle(questions, criteria) : "없음 (모두 한 번에 편성)"}</span>
          </p>
          <Button variant="outline" size="sm" onClick={() => setEditingCriteria(criteria)}>
            분류 바꾸기
          </Button>
        </div>
        {categories.length > 1 && (
          <div role="group" aria-label="분류" className="flex flex-wrap gap-1.5">
            {categories.map((item) => {
              const active = item.key === current.key;
              return (
                <button
                  key={item.key}
                  aria-pressed={active}
                  className={cn(
                    "focus-inset min-h-9 rounded-md border px-3 text-sm",
                    active ? "border-foreground bg-foreground font-medium text-background" : "hover:bg-muted",
                  )}
                  onClick={() => chooseCategory(item.key)}
                >
                  {item.label} <span className="tabular-nums opacity-70">{item.people}명</span>
                </button>
              );
            })}
          </div>
        )}
        {filterQuestions.map((question) => {
          const selected = filter[question.id] ?? [];
          return (
            <fieldset key={question.id} className="flex flex-wrap items-center gap-1.5">
              <legend className="float-left mr-2 max-w-40 truncate text-sm font-medium">
                {questionTitle(question, questions.indexOf(question))}
              </legend>
              {question.options.map((option) => {
                const active = selected.includes(option);
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={active}
                    className={cn(
                      "focus-inset min-h-8 rounded-full border px-3 text-sm",
                      active ? "border-(--tab) bg-(--tab) text-(--on-tab)" : "hover:bg-muted",
                    )}
                    onClick={() =>
                      setFilter({
                        ...filter,
                        [question.id]: active ? selected.filter((value) => value !== option) : [...selected, option],
                      })
                    }
                  >
                    {option}
                  </button>
                );
              })}
            </fieldset>
          );
        })}
      </div>

      <section aria-label="자동으로 나누기" className="flex flex-col gap-2 rounded-md border p-4">
          <div className="flex flex-wrap items-end gap-3">
            <p className="self-center text-sm font-medium">자동으로 나누기</p>
            <label className="flex flex-col gap-1 text-sm font-medium">
              조 개수
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                className={cn(inputClass, "w-20")}
                placeholder={currentTeams.length > 0 ? String(currentTeams.length) : "예: 4"}
                value={teamCount}
                onChange={(e) => setTeamCount(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              고르게 섞을 질문 (선택)
              <select className={cn(inputClass, "max-w-48")} value={balanceId} onChange={(e) => setBalanceId(e.target.value)}>
                <option value="">섞지 않음</option>
                {questions
                  .filter((question) => !criteria.includes(question.id))
                  .map((question) => (
                    <option key={question.id} value={question.id}>{questionTitle(question, questions.indexOf(question))}</option>
                  ))}
              </select>
            </label>
            <Button
              variant="outline"
              disabled={waitingPeople.length === 0 || effectiveCount < 1 || effectiveCount > 100}
              onClick={runAutoSplit}
            >
              <Shuffle data-icon="inline-start" />
              남은 {waitingPeople.length}명 나누기
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            화면에 보이는 사람 중 아직 조가 없는 사람만 무작위로 나눕니다. 이미 있는 조는 그대로 두고 빈자리를 채우며, 모자란 조는 새로 만듭니다.
          </p>
          {lastSplit && (
            <p className="flex flex-wrap items-center gap-2 text-sm" role="status">
              {lastSplit.added}명을 나눴습니다{lastSplit.created.length > 0 && ` (새 조 ${lastSplit.created.length}개)`}.
              <Button variant="outline" size="sm" onClick={undoSplit}>
                <Undo2 data-icon="inline-start" />
                되돌리기
              </Button>
            </p>
          )}
      </section>

      <section className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground" role="status">
          {current.label === "전체" ? "" : `${current.label}: `}
          {current.people}명 중 {pool.length}명 표시. 이름을 눌러 조에 넣을 사람을 고르세요.
        </p>
        {responses.length === 0 ? (
          <p className="py-8 text-center text-muted-foreground">아직 응답이 없습니다.</p>
        ) : pool.length === 0 ? (
          <p className="py-8 text-center text-muted-foreground">조건에 맞는 사람이 없습니다.</p>
        ) : (
          [
            { key: "waiting", title: `아직 조가 없는 사람 ${waitingPeople.length}명`, people: waitingPeople },
            { key: "assigned", title: `조에 들어간 사람 ${assignedPeople.length}명`, people: assignedPeople },
          ]
            .filter((group) => group.people.length > 0)
            .map((group) => (
              <div key={group.key} className="flex flex-col gap-2">
                <h3 className="text-sm font-medium text-muted-foreground">{group.title}</h3>
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {group.people.map((person) => renderPerson(person.id))}
                </ul>
              </div>
            ))
        )}
      </section>

      <section aria-label="조 만들기" className="sticky bottom-0 z-10 flex flex-col gap-2 rounded-md border bg-background p-4">
        <div className="flex flex-wrap items-end gap-3">
          <p className="min-w-16 self-center font-medium" role="status">{validSelectedIds.length}명 선택</p>
          <label className="flex flex-col gap-1 text-sm font-medium">
            조 이름 (선택)
            <input
              className={cn(inputClass, "w-36")}
              placeholder="예: 레크 A"
              maxLength={MAX_TEAM_NAME}
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            메모 (선택)
            <input
              className={cn(inputClass, "w-32")}
              placeholder="예: 음주 X"
              maxLength={MAX_TEAM_NOTE}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <Button className="chamfer rounded-none" disabled={validSelectedIds.length === 0} onClick={createTeam}>
            <UserPlus data-icon="inline-start" />
            조 편성하기
          </Button>
          {validSelectedIds.length > 0 && (
            <Button variant="ghost" onClick={() => setSelectedIds([])}>선택 해제</Button>
          )}
        </div>
        {validSelectedIds.length > 0 && (
          <p className="text-sm text-muted-foreground">
            처음 고른 {nameOf(validSelectedIds[0])} 님이 조장이 됩니다. 만든 뒤 바꿀 수 있습니다.
          </p>
        )}
        {alreadyIn.length > 0 && (
          <p className="text-sm text-destructive">
            {alreadyIn.map(nameOf).join(", ")} 님은 이미 {current.label === "전체" ? "" : `${current.label} `}조에 들어가 있습니다. 새 조에 넣으면 두 조에 함께 들어갑니다.
          </p>
        )}
        {createdTeam && (
          <p className="flex flex-wrap items-center gap-2 text-sm" role="status">
            {createdTeam.number}조를 만들었습니다.
            <Button variant="outline" size="sm" onClick={() => cancelTeam(createdTeam.id)}>
              <Undo2 data-icon="inline-start" />
              되돌리기
            </Button>
          </p>
        )}

      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-medium">만든 조 {numbered.length}개</h2>
        {numbered.length === 0 && <p className="py-4 text-center text-muted-foreground">아직 만든 조가 없습니다.</p>}
        {categories
          .filter((item) => numbered.some((team) => categoryKey(team.category) === item.key))
          .map((item) => (
            <div key={item.key} className="flex flex-col gap-2">
              {item.label !== "전체" && <h3 className="text-sm font-medium text-muted-foreground">{item.label}</h3>}
              <div className="grid gap-3 md:grid-cols-2">
                {numbered
                  .filter((team) => categoryKey(team.category) === item.key)
                  .map((team) => (
                    <article key={team.id} className="flex flex-col gap-3 rounded-md border p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-medium tabular-nums">{team.number}조</h4>
                        <input
                          key={`name-${team.name}`}
                          aria-label={`${team.number}조 이름`}
                          className={cn(inputClass, "h-8 w-28 text-sm")}
                          placeholder="조 이름"
                          maxLength={MAX_TEAM_NAME}
                          defaultValue={team.name}
                          onBlur={(e) => e.target.value.trim() !== team.name && form.updateTeam(team.id, { name: e.target.value.trim() })}
                        />
                        <input
                          key={`note-${team.note}`}
                          aria-label={`${team.number}조 메모`}
                          className={cn(inputClass, "h-8 w-24 text-sm")}
                          placeholder="메모"
                          maxLength={MAX_TEAM_NOTE}
                          defaultValue={team.note}
                          onBlur={(e) => e.target.value.trim() !== team.note && form.updateTeam(team.id, { note: e.target.value.trim() })}
                        />
                        <span className="text-sm text-muted-foreground">{team.responseIds.length}명</span>
                        <span className="flex-1" />
                        <Button variant="outline" size="sm" onClick={() => setCancelling(team)}>
                          <X data-icon="inline-start" />
                          편성 취소
                        </Button>
                      </div>
                      <ul className="flex flex-wrap gap-1.5">
                        {team.responseIds.map((id) => {
                          const isLeader = team.leaderId === id;
                          return (
                            <li
                              key={id}
                              className={cn(
                                "flex items-center rounded-full py-0.5 pr-1 pl-1 text-sm",
                                isLeader ? "bg-(--tab) text-(--on-tab)" : "bg-muted",
                              )}
                            >
                              <button
                                aria-pressed={isLeader}
                                aria-label={isLeader ? `${nameOf(id)}, 현재 조장` : `${nameOf(id)} 님을 조장으로 지정`}
                                title={isLeader ? "현재 조장" : "눌러서 조장으로 지정"}
                                className="focus-inset flex min-h-6 items-center gap-1 rounded-full px-2"
                                onClick={() => form.updateTeam(team.id, { leaderId: id })}
                              >
                                {isLeader && <Crown className="size-3" aria-hidden />}
                                {nameOf(id)}
                              </button>
                              <button
                                aria-label={`${nameOf(id)} 빼기`}
                                className="focus-inset flex size-6 items-center justify-center rounded-full hover:bg-background/30"
                                onClick={() => form.updateTeam(team.id, removeMember(team, id))}
                              >
                                <X className="size-3" aria-hidden />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      {validSelectedIds.length > 0 && item.key === current.key && (
                        <Button
                          variant="outline"
                          className="w-fit"
                          onClick={() => {
                            form.updateTeam(team.id, addMembers(team, validSelectedIds));
                            setSelectedIds([]);
                          }}
                        >
                          <UserPlus data-icon="inline-start" />
                          선택한 {validSelectedIds.length}명 넣기
                        </Button>
                      )}
                    </article>
                  ))}
              </div>
            </div>
          ))}
      </section>

      {board.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">공지용 표</h2>
            <Button variant="outline" onClick={saveImage}>
              <Download data-icon="inline-start" />
              이미지로 저장
            </Button>
          </div>
          {imageError && <p role="alert" className="text-sm text-destructive">{imageError}</p>}
          <div className="overflow-x-auto rounded-md border">
            <TeamBoard ref={tableRef} title={title || "신청폼"} days={board} />
          </div>
        </section>
      )}

      <Dialog open={cancelling !== null} onOpenChange={(open) => !open && setCancelling(null)}>
        <DialogContent>
          {cancelling && (
            <>
              <DialogHeader>
                <DialogTitle>{cancelling.number}조 편성을 취소할까요?</DialogTitle>
                <DialogDescription>
                  {cancelling.responseIds.length > 0 &&
                    `${cancelling.responseIds.map(nameOf).join(", ")} 님은 응답은 그대로 남고 배정만 풀립니다. `}
                  뒤 조들의 번호는 하나씩 당겨집니다.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCancelling(null)}>그대로 두기</Button>
                <Button variant="destructive" onClick={() => cancelTeam(cancelling.id)}>편성 취소</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={editingCriteria !== null} onOpenChange={(open) => !open && setEditingCriteria(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>분류 바꾸기</DialogTitle>
            <DialogDescription>
              아무것도 고르지 않으면 모두 한 번에 편성합니다. 이미 만든 조는 지워지지 않고 예전 분류 이름으로 남습니다.
            </DialogDescription>
          </DialogHeader>
          {editingCriteria && (
            <CriteriaPicker questions={questions} selected={editingCriteria} onChange={setEditingCriteria} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingCriteria(null)}>취소</Button>
            <Button
              onClick={() => {
                if (editingCriteria) form.updateSettings({ teamCriteria: editingCriteria });
                setEditingCriteria(null);
                setChosenKey("");
                setSelectedIds([]);
                setFilter({});
                setLastSplit(null);
              }}
            >
              저장
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={openedResponse !== undefined} onOpenChange={(open) => !open && setOpened(null)}>
        <DialogContent>
          {openedResponse && (
            <>
              <DialogHeader>
                <DialogTitle>{nameOf(openedResponse.id)}</DialogTitle>
                <DialogDescription>
                  {numbered.filter((team) => team.responseIds.includes(openedResponse.id)).map((team) => {
                    const label = labelOf.get(categoryKey(team.category));
                    return `${label && label !== "전체" ? `${label} ` : ""}${team.number}조`;
                  }).join(", ") || "아직 조가 없습니다."}
                </DialogDescription>
              </DialogHeader>
              <dl className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto text-sm">
                {questions.map((question, index) => (
                  <div key={question.id} className="flex flex-col gap-0.5">
                    <dt className="text-muted-foreground">{questionTitle(question, index)}</dt>
                    <dd className="whitespace-pre-line wrap-break-word">{formatAnswer(openedResponse.answers[question.id]) || "(빈칸)"}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
